import asyncio
import json
import logging
import os
import re
import uuid

from emergentintegrations.llm.chat import ImageContent, LlmChat, UserMessage
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

from chat_files import brand_context
from core import db, now_iso, require_admin
from jobs import progress, start_job
from settings_store import get_settings

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/admin/ai", dependencies=[Depends(require_admin)])


async def ask_json(system: str, prompt: str, images: list[str]) -> dict:
    s = await get_settings()
    key = s["ai"].get("custom_api_key") or os.environ["EMERGENT_LLM_KEY"]
    llm = LlmChat(api_key=key, session_id=str(uuid.uuid4()), system_message=system).with_model(s["ai"]["provider"], s["ai"]["model"])
    files = [ImageContent(image_base64=b) for b in images] or None
    try:
        text = await llm.send_message(UserMessage(text=prompt, file_contents=files))
    except Exception as e:
        logger.error("AI json call failed: %s", e)
        raise HTTPException(502, f"AI request failed: {str(e)[:150]}")
    m = re.search(r"\{.*\}", text or "", re.S)
    try:
        return json.loads(m.group(0)) if m else {}
    except json.JSONDecodeError:
        raise HTTPException(502, "AI returned an unreadable answer, try again")


def to_int(v) -> int:
    if isinstance(v, (int, float)):
        return int(v)
    m = re.search(r"\d[\d,]*(?:\.\d+)?", str(v or ""))
    return int(float(m.group(0).replace(",", ""))) if m else 0


class GuideReq(BaseModel):
    notes: str = ""


@router.post("/brand-guide")
async def start_brand_guide(req: GuideReq):
    job = str(uuid.uuid4())
    await db.ai_jobs.insert_one({"id": job, "kind": "brand_guide", "status": "running", "at": now_iso()})
    asyncio.create_task(_guide_job(job, req))
    return {"job_id": job}


@router.get("/brand-guide/{job}")
async def brand_guide_status(job: str):
    j = await db.ai_jobs.find_one({"id": job}, {"_id": 0})
    if not j:
        raise HTTPException(404, "Job not found")
    return j


async def _guide_job(job: str, req: GuideReq) -> None:
    try:
        r = await build_brand_guide(req)
        await db.ai_jobs.update_one({"id": job}, {"$set": {"status": "done", "file": r["file"], "preview": r["preview"]}})
    except HTTPException as e:
        await db.ai_jobs.update_one({"id": job}, {"$set": {"status": "failed", "error": str(e.detail)}})
    except Exception as e:
        logger.error("brand guide job failed: %s", e)
        await db.ai_jobs.update_one({"id": job}, {"$set": {"status": "failed", "error": "Unexpected error, try again"}})


async def build_brand_guide(req: GuideReq) -> dict:
    from ai_agent import store_snapshot
    from chat_files import save_text_file
    s = await get_settings()
    campaigns = await db.campaigns.find({}, {"_id": 0, "title": 1, "content": 1}).sort("created_at", -1).to_list(5)
    brand_text, brand_images = await brand_context()
    b, t = s["brand"], s["theme"]
    context = (f"Brand: {b['name']} | Slogan: {b['slogan']} | Manifesto: {b['manifesto']}\nHero: {s['hero']['headline']} — {s['hero']['tagline']}\n"
               f"Colours: primary {t['accent']}, secondary {t['secondary_accent']}, highlight {t['highlight']}, base #08080A dark\n"
               f"AI tone setting: {s['ai']['tone']}\nOwner notes: {req.notes or '-'}\n\n{await store_snapshot(s)}\n\nRecent campaigns:\n"
               + "\n".join(f"- {c['title']}: {c['content'][:600]}" for c in campaigns))
    key = s["ai"].get("custom_api_key") or os.environ["EMERGENT_LLM_KEY"]
    llm = LlmChat(api_key=key, session_id=str(uuid.uuid4()), system_message=(
        "You are a senior brand strategist for street fashion. Write a complete, practical brand guide in plain text with clear headings: "
        "1 Brand essence & positioning, 2 Audience, 3 Voice & tone (do/don't word lists), 4 Naming rules for products and drops, "
        "5 Colour palette with hex codes and usage, 6 Typography, 7 Logo usage rules (placement, clear space, never-dos), "
        "8 Photography & product imagery, 9 Copy rules for product pages, 10 Social & campaign rules per channel, 11 Pricing & drop "
        "principles, 12 Quick checklist. Base it on the real store data; don't invent facts like founders or history." + brand_text)
    ).with_model(s["ai"]["provider"], s["ai"]["model"])
    try:
        text = await llm.send_message(UserMessage(text=context, file_contents=[ImageContent(image_base64=x) for x in brand_images] or None))
    except Exception as e:
        raise HTTPException(502, f"AI request failed: {str(e)[:150]}")
    f = await save_text_file(f"{b['name']}-brand-guide-{now_iso()[:10]}.txt", text, brand=True, note="AI-built brand guide")
    return {"file": f, "preview": text[:1200]}


class BrandCheckReq(BaseModel):
    product_id: str | None = None
    kind: str
    title: str = ""
    content: str
    image_paths: list[str] = []


def product_copy(p: dict) -> str:
    tags = p.get("tags")
    tags = ", ".join(tags) if isinstance(tags, list) else (tags or "")
    colours = ", ".join(f"{c.get('name')} {c.get('hex')}" for c in p.get("colors") or [])
    return "\n".join([f"Name: {p.get('name', '')}", f"Description: {p.get('description', '')}", f"Materials: {p.get('materials') or ''}",
                      f"Fit: {p.get('fit_notes') or ''}", f"Colours: {colours}", f"Tags: {tags}", f"Drop label: {p.get('drop_label') or ''}"])


async def run_brand_check(kind: str, title: str, content: str, image_count: bool = True) -> dict:
    s = await get_settings()
    mode = s["ai"].get("brand_check", "warn")
    if mode == "off":
        return {"mode": "off", "verdict": "pass", "score": 100, "issues": [], "suggestions": [], "skipped": "Brand check is off"}
    brand_text, brand_images = await brand_context()
    if not brand_text:
        return {"mode": mode, "verdict": "pass", "score": 100, "issues": [], "suggestions": [], "skipped": "No brand files in the Brand Vault yet"}
    system = ("You are the brand guardian of a street fashion label. Check the item strictly against the brand files (tone of voice, "
              "naming, colours, logo use, claims, spelling). Return ONLY JSON: {\"score\": 0-100, \"verdict\": \"pass\"|\"fix\", "
              "\"issues\": [str], \"suggestions\": [str], \"rewrite\": str (improved copy, empty if fine)}. Verdict 'fix' only for "
              "real brand-guide violations, not personal taste." + brand_text)
    try:
        data = await ask_json(system, f"Type: {kind}\nTitle: {title}\nContent:\n{content[:15000]}", brand_images if image_count else [])
    except HTTPException as e:
        return {"mode": mode, "verdict": "error", "error": str(e.detail), "score": 0, "issues": [], "suggestions": []}
    if data.get("verdict") not in ("pass", "fix"):
        return {"mode": mode, "verdict": "error", "error": "The AI didn't return a clear verdict", "score": 0, "issues": [], "suggestions": []}
    return {"mode": mode, "verdict": data["verdict"], "score": max(0, min(100, to_int(data.get("score")))),
            "issues": [str(x) for x in data.get("issues") or []][:10], "suggestions": [str(x) for x in data.get("suggestions") or []][:10],
            "rewrite": str(data.get("rewrite") or "")}


@router.post("/brand-check")
async def brand_check(req: BrandCheckReq):
    result = await run_brand_check(req.kind, req.title, req.content)
    if result["verdict"] not in ("pass", "fix") or result.get("skipped"):
        return result
    if req.product_id:
        await db.products.update_one({"id": req.product_id}, {"$set": {"brand_check": {"score": result["score"], "verdict": result["verdict"],
                                                                                       "copy": req.content, "at": now_iso()}}})
    await db.activity.insert_one({"id": str(uuid.uuid4()), "actor": "ai", "action": f"Brand check {req.kind} '{req.title[:60]}': {result['verdict']} ({result['score']})", "at": now_iso()})
    return result


# ---------- bulk brand fix ----------
FIX_FIELDS = ("name", "description", "materials", "fit_notes", "drop_label", "tags")


async def fix_one(sem, job, done, total, p: dict, brand_text: str) -> dict | None:
    async with sem:
        system = ("You are the brand copy chief of a street fashion label. Rewrite the product listing so it fully follows the brand files. "
                  "Keep every factual detail (fabric, GSM, fit, sizes, colours) — fix only voice, naming, claims and wording. "
                  "Return ONLY JSON {\"name\": str, \"description\": str, \"materials\": str, \"fit_notes\": str, \"drop_label\": str, "
                  "\"tags\": [str], \"why\": str (one line: what you changed)}." + brand_text)
        try:
            data = await ask_json(system, product_copy(p), [])
        except HTTPException:
            data = {}
        changes = {k: data[k] for k in FIX_FIELDS if k in data and data[k] not in (None, "")}
        if k := changes.get("tags"):
            changes["tags"] = [str(t) for t in k][:12] if isinstance(k, list) else p.get("tags", [])
        new = {**p, **{k: str(v) if k != "tags" else v for k, v in changes.items()}}
        check = await run_brand_check("product", new["name"], product_copy(new), image_count=False) if changes else None
        done[0] += 1
        await progress(job, f"Rewrote {done[0]} of {total}")
    if not changes or not check or check["verdict"] not in ("pass", "fix"):
        return {"product_id": p["id"], "name": p["name"], "error": "Rewrite failed — try again"}
    return {"product_id": p["id"], "name": p["name"], "old_score": p["brand_check"]["score"], "new_score": check["score"], "verdict": check["verdict"],
            "why": str(data.get("why") or ""), "old": {k: p.get(k) for k in FIX_FIELDS}, "new": {k: new.get(k) for k in FIX_FIELDS},
            "copy": product_copy(new)}


async def run_brand_fix(job: str) -> dict:
    brand_text, _ = await brand_context()
    if not brand_text:
        raise HTTPException(400, "Add your brand guide to the Brand Vault first")
    products = await db.products.find({"status": {"$ne": "archived"}, "brand_check.score": {"$lt": 60}}, {"_id": 0}).to_list(50)
    if not products:
        raise HTTPException(400, "No red-scored products (below 60) — nothing to fix")
    sem, done = asyncio.Semaphore(3), [0]
    await progress(job, f"Rewriting {len(products)} product{'s' if len(products) != 1 else ''}…")
    items = await asyncio.gather(*[fix_one(sem, job, done, len(products), p, brand_text) for p in products])
    return {"items": [i for i in items if i]}


@router.post("/brand-fix")
async def start_brand_fix():
    return {"job_id": await start_job("brand_fix", run_brand_fix)}


class FixApply(BaseModel):
    job_id: str
    product_ids: list[str]


@router.post("/brand-fix/apply")
async def apply_brand_fix(req: FixApply):
    j = await db.ai_jobs.find_one({"id": req.job_id, "kind": "brand_fix", "status": "done"}, {"_id": 0})
    if not j:
        raise HTTPException(404, "Rewrite batch not found")
    block = (await get_settings())["ai"].get("brand_check") == "block"
    applied = 0
    for it in j["result"]["items"]:
        if it.get("error") or it["product_id"] not in req.product_ids:
            continue
        p = await db.products.find_one({"id": it["product_id"], "status": {"$ne": "archived"}}, {"_id": 0})
        if not p:
            continue
        changes = {**it["new"], "updated_at": now_iso(),
                   "brand_check": {"score": it["new_score"], "verdict": it["verdict"], "copy": product_copy({**p, **it["new"]}), "at": now_iso()}}
        if block and it["verdict"] != "pass" and p["status"] == "active":
            changes["status"] = "draft"
        await db.products.update_one({"id": p["id"]}, {"$set": changes})
        applied += 1
    await db.activity.insert_one({"id": str(uuid.uuid4()), "actor": "ai", "action": f"Bulk brand fix applied to {applied} product(s)", "at": now_iso()})
    return {"applied": applied}
