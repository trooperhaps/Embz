import base64
import json
import logging
import re
import uuid

from emergentintegrations.llm.chat import ImageContent, StreamDone, TextDelta, UserMessage
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from starlette.concurrency import run_in_threadpool

from ai_features import FEATURES, enabled
from chat_files import brand_context, load_attachments
from core import Product, db, now_iso, require_admin
from settings_store import get_settings
from storage import APP_NAME, put_object
from ai_client import (
    StreamDone as NativeStreamDone,
    TextDelta as NativeTextDelta,
    image_as_jpeg,
    new_text_chat,
    resolve_api_key,
)

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/admin/ai", dependencies=[Depends(require_admin)])
IMAGE_MODEL = "gemini-nano-banana-2.1"
LOGO_POSITIONS = {
    "auto": "on the garment where it fits the design best (chest print, embroidery or woven label)",
    "chest": "as a centred chest print on the front of the garment",
    "left_chest": "small on the left chest, like an embroidered badge",
    "back": "as a large back print — show the BACK of the garment",
    "sleeve": "printed down the sleeve — angle the shot so the sleeve is visible",
    "label": "on a woven neck label / hem tag — include a close-up detail of the label",
}
ACTION_RE = re.compile(r"```action\s*(\{.*?\})\s*```", re.S)

MODES = {
    "agent": "You run the whole store: orders, products, funnels, marketing, analytics, operations and dev planning.",
    "marketing": "Focus: marketing. Produce ready-to-post campaigns, captions, ad copy, scripts, hashtags and calendars.",
    "analytics": "Focus: analytics. Be brief. Use only the real numbers given. Give 3-5 sharp insights and next actions.",
    "dev": "Focus: act as a senior web/app development agency. Give specs, architecture and code when asked.",
}


def money(c: int, cur: str) -> str:
    return f"{c / 100:.2f} {cur.upper()}"


async def store_snapshot(settings: dict) -> str:
    cur = settings["commerce"]["currency"]
    products = await db.products.find({}, {"_id": 0}).sort("created_at", -1).to_list(60)
    paid = await db.orders.find({"payment_status": "paid", "status": {"$nin": ["cancelled", "refund_requested"]}}, {"_id": 0}).to_list(2000)
    pending = await db.orders.count_documents({"payment_status": {"$ne": "paid"}})
    views = await db.events.count_documents({"type": "page_view"})
    pviews = await db.events.count_documents({"type": "product_view"})
    carts = await db.events.count_documents({"type": "add_to_cart"})
    checkouts = await db.events.count_documents({"type": "checkout_start"})
    subs = await db.subscribers.count_documents({})
    revenue = sum(o["total_cents"] for o in paid)
    plines = "\n".join(
        f"- id={p['id']} | {p['name']} | {money(p['price_cents'], cur)} | stock {p['stock']} | {p['status']}"
        for p in products) or "- (no products yet)"
    return (f"Brand: {settings['brand']['name']} — {settings['brand']['slogan']}\n"
            f"Currency: {cur.upper()} | Flat shipping {money(settings['commerce']['shipping_flat_cents'], cur)}\n"
            f"Paid orders: {len(paid)} | Revenue: {money(revenue, cur)} | Unpaid/abandoned checkouts: {pending}\n"
            f"Tracking: page views {views}, product views {pviews}, add-to-cart {carts}, checkout starts {checkouts}, "
            f"drop subscribers {subs}\nProducts ({len(products)}):\n{plines}")


async def build_system(mode: str) -> tuple[str, dict]:
    s = await get_settings()
    feats = enabled(s)
    names = ", ".join(f["name"] for f in feats)
    ai = s["ai"]
    can_act = any(f["id"] == "agent_actions" for f in feats)
    actions = ""
    if can_act:
        actions = (
            "\n\nACTIONS: Products are designed only in the print-on-demand store and imported — you can NOT create products; "
            "if asked, tell the operator to design it in their print store and import it. To edit an existing product output:\n"
            "```action\n{\"type\":\"update_product\",\"id\":str,\"changes\":{\"name\":str,\"description\":str,\"price_cents\":int,"
            "\"compare_at_cents\":int|null,\"sizes\":[str],\"colors\":[{\"name\":str,\"hex\":str}],\"tags\":[str],"
            "\"materials\":str,\"fit_notes\":str,\"drop_label\":str}}\n```\n"
            "Only use ids from the product list. Prices are integers in cents. Never invent sales numbers.")
    guard = "\nNever invent orders, revenue or customers. Use only the store data below; say clearly when data is empty." \
        if any(f["id"] == "hallucination_filter" for f in feats) else ""
    system = (f"You are the AI operator of an online street-inspired fashion store. Persona: {ai['persona']}. "
              f"Tone: {ai['tone']}. Autonomy level: {ai['autonomy']}. {MODES.get(mode, MODES['agent'])}\n"
              f"Enabled skills: {names}. If asked for something tied to a disabled skill, say it's switched off "
              f"in Settings.{guard}{actions}\nUse markdown. Be concrete and ready-to-use.\n\n"
              f"STORE DATA (live):\n{await store_snapshot(s)}")
    return system, s


def new_chat(system: str, s: dict, session_id: str, history: list[dict]):
    return new_text_chat(s, system, session_id, history)


async def apply_action(a: dict, s: dict) -> dict | None:
    if a.get("type") == "create_product":
        return {"type": "error", "error": "Products come from your print-on-demand store — design it there and import it"}
    if a.get("type") == "update_product":
        allowed = set(Product.model_fields) - {"id", "created_at", "created_by", "images", "supplier", "variant_map", "brand_check"}
        changes = {k: v for k, v in (a.get("changes") or {}).items() if k in allowed}
        if s["ai"].get("brand_check") == "block":
            changes.pop("status", None)
            if await db.products.count_documents({"id": a.get("id"), "status": "active"}) and set(changes) & {"name", "description", "materials", "fit_notes", "tags", "colors", "drop_label"}:
                changes["status"] = "draft"
        changes["updated_at"] = now_iso()
        res = await db.products.update_one({"id": a.get("id")}, {"$set": changes})
        if res.matched_count:
            await db.activity.insert_one({"id": str(uuid.uuid4()), "actor": "ai", "action": f"Updated product {a.get('id')}", "at": now_iso()})
            return {"type": "update_product", "id": a.get("id")}
    return None


class ChatRequest(BaseModel):
    session_id: str | None = None
    message: str = ""
    mode: str = "agent"
    attachments: list[str] = []


@router.post("/chat")
async def chat(req: ChatRequest):
    session_id = req.session_id or str(uuid.uuid4())
    history = await db.ai_messages.find({"session_id": session_id}, {"_id": 0, "role": 1, "content": 1}).sort("at", 1).to_list(200)
    if not req.message.strip() and not req.attachments:
        raise HTTPException(400, "Write a message or attach a file")
    meta, extra, images = await load_attachments(req.attachments) if req.attachments else ([], "", [])
    prompt = (req.message.strip() or "Review the attached file(s).") + ("\n\n" + extra if extra else "")
    system, s = await build_system(req.mode)
    brand_text, brand_images = await brand_context()
    system += brand_text
    images = brand_images + images
    await db.ai_messages.insert_one({"session_id": session_id, "role": "user", "content": prompt, "text": req.message, "attachments": meta,
                                     "mode": req.mode, "at": now_iso()})
    title = req.message[:60] or (meta[0]["name"] if meta else "Files")
    await db.ai_sessions.update_one({"id": session_id}, {"$setOnInsert": {"id": session_id, "title": title, "mode": req.mode, "created_at": now_iso()},
                                                         "$set": {"updated_at": now_iso()}}, upsert=True)
    llm = new_chat(system, s, session_id, history)

    async def events():
        reply = []
        try:
            files = [ImageContent(image_base64=b) for b in images] or None
            async for ev in llm.stream_message(UserMessage(text=prompt, file_contents=files)):
                if isinstance(ev, (TextDelta, NativeTextDelta)):
                    reply.append(ev.content)
                    yield f"data: {json.dumps({'delta': ev.content})}\n\n"
                elif isinstance(ev, (StreamDone, NativeStreamDone)):
                    break
            text = "".join(reply)
            await db.ai_messages.insert_one({"session_id": session_id, "role": "assistant", "content": text, "mode": req.mode, "at": now_iso()})
            if s["ai"]["autonomy"] == "autonomous":
                applied = []
                for m in ACTION_RE.finditer(text):
                    try:
                        r = await apply_action(json.loads(m.group(1)), s)
                        if r:
                            applied.append(r)
                    except Exception as e:  # bad action json from the model
                        logger.warning("action failed: %s", e)
                if applied:
                    yield f"data: {json.dumps({'applied': applied})}\n\n"
            yield f"data: {json.dumps({'done': True, 'session_id': session_id})}\n\n"
        except Exception as e:
            logger.error("AI chat error: %s", e)
            yield f"data: {json.dumps({'error': str(e)[:300]})}\n\n"

    return StreamingResponse(events(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


@router.get("/sessions")
async def sessions():
    return await db.ai_sessions.find({}, {"_id": 0}).sort("updated_at", -1).to_list(50)


@router.get("/sessions/{sid}")
async def session_messages(sid: str):
    return await db.ai_messages.find({"session_id": sid}, {"_id": 0}).sort("at", 1).to_list(500)


class ActionRequest(BaseModel):
    action: dict


@router.post("/apply")
async def apply(req: ActionRequest):
    s = await get_settings()
    try:
        r = await apply_action(req.action, s)
    except Exception as e:
        raise HTTPException(400, f"Could not apply: {e}")
    if not r:
        raise HTTPException(400, "Unknown action or product")
    if r["type"] == "error":
        raise HTTPException(400, r["error"])
    return r


@router.get("/features")
async def features():
    return FEATURES


@router.post("/sanity")
async def ai_sanity():
    s = await get_settings()
    try:
        llm = new_text_chat(s, "You are an availability-checking assistant.", str(uuid.uuid4()))
        response = await llm.send_message(UserMessage(text="Reply with exactly: OK"))
        if not str(response).strip():
            raise RuntimeError("Provider returned an empty response")
        return {
            "ok": True,
            "provider": s["ai"]["provider"],
            "model": s["ai"]["model"],
            "response": str(response).strip()[:200],
        }
    except Exception as e:
        logger.error("AI sanity check failed: %s", e)
        raise HTTPException(503, f"AI sanity check failed: {str(e)[:200]}")


class ImageRequest(BaseModel):
    prompt: str
    reference_path: str | None = None
    use_logo: bool | None = None
    logo_position: str | None = None


@router.post("/image")
async def generate_image(req: ImageRequest):
    s = await get_settings()
    if not s["ai_features"].get("image_generator", True):
        raise HTTPException(403, "AI Product Image Generator is switched off in Settings")
    files = None
    if req.reference_path:
        if req.reference_path.startswith("https://"):
            import httpx
            async with httpx.AsyncClient(timeout=30, follow_redirects=True) as c:
                r = await c.get(req.reference_path)
            if r.status_code != 200 or len(r.content) > 15_000_000:
                raise HTTPException(400, "Couldn't load the product image from the print store")
            data = r.content
        else:
            from storage import get_object
            data, _ = await run_in_threadpool(get_object, req.reference_path)
        files = [ImageContent(image_base64=base64.b64encode(data).decode())]
    logo_note = ""
    if (s["ai"].get("use_brand_logo", True) if req.use_logo is None else req.use_logo):
        from chat_files import brand_logo
        logo = await brand_logo()
        if logo:
            files = (files or []) + [ImageContent(image_base64=base64.b64encode(logo).decode())]
            pos = req.logo_position or s["ai"].get("logo_position", "auto")
            where = LOGO_POSITIONS.get(pos, LOGO_POSITIONS["auto"])
            logo_note = (f" The LAST reference image is the brand logo: place it cleanly and accurately {where}. "
                         "Keep the logo's exact shape and colours; make sure that placement is clearly visible in the shot.")
    prompt = f"{req.prompt}. Style: {s['ai']['image_style']}. No extra text, no watermark.{logo_note}"
    try:
        if s["ai"]["provider"] == "openai":
            from io import BytesIO
            from openai import AsyncOpenAI

            client = AsyncOpenAI(api_key=resolve_api_key(s))
            if files:
                primary = BytesIO(image_as_jpeg(files[0].image_base64))
                primary.name = "reference.jpg"
                result = await client.images.edit(
                    model="gpt-image-1",
                    image=primary,
                    prompt=prompt,
                )
            else:
                result = await client.images.generate(
                    model="gpt-image-1",
                    prompt=prompt,
                    size="1024x1024",
                )
            images = [{
                "mime_type": "image/png",
                "data": item.b64_json,
            } for item in (result.data or []) if item.b64_json]
            text = ""
        elif s["ai"]["provider"] == "gemini":
            from google import genai
            from google.genai import types

            parts = [{"text": prompt}]
            for file in files or []:
                parts.append(types.Part.from_bytes(
                    data=image_as_jpeg(file.image_base64),
                    mime_type="image/jpeg",
                ))
            client = genai.Client(api_key=resolve_api_key(s))
            result = await client.aio.models.generate_content(
                model=IMAGE_MODEL,
                contents=[{"role": "user", "parts": parts}],
                config=types.GenerateContentConfig(response_modalities=["TEXT", "IMAGE"]),
            )
            text = result.text or ""
            images = []
            for candidate in result.candidates or []:
                for part in (candidate.content.parts if candidate.content else []) or []:
                    if part.inline_data and part.inline_data.data:
                        images.append({
                            "mime_type": part.inline_data.mime_type or "image/png",
                            "data": base64.b64encode(part.inline_data.data).decode(),
                        })
        else:
            raise HTTPException(400, "Choose OpenAI or Gemini for AI image generation")
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(502, f"Image generation failed: {str(e)[:200]}")
    if not images:
        raise HTTPException(502, text or "No image was generated")
    img = images[0]
    ext = "png" if "png" in img["mime_type"] else "jpg"
    path = f"{APP_NAME}/products/{uuid.uuid4()}.{ext}"
    result = await run_in_threadpool(put_object, path, base64.b64decode(img["data"]), img["mime_type"])
    await db.files.insert_one({"id": str(uuid.uuid4()), "storage_path": result["path"], "content_type": img["mime_type"],
                               "source": "ai", "prompt": req.prompt, "is_deleted": False, "created_at": now_iso()})
    return {"path": result["path"], "logo_used": bool(logo_note)}
