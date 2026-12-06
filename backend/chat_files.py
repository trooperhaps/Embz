import base64
import io
import uuid

from fastapi import APIRouter, Depends, File, HTTPException, Response, UploadFile
from pydantic import BaseModel
from starlette.concurrency import run_in_threadpool

from core import db, now_iso, require_admin
from storage import APP_NAME, get_object, put_object

router = APIRouter(prefix="/api/admin/chat", dependencies=[Depends(require_admin)])
MB = 1024 * 1024
TYPES = {  # ext: (mime, kind, max bytes)
    "jpg": ("image/jpeg", "image", 10 * MB), "jpeg": ("image/jpeg", "image", 10 * MB),
    "png": ("image/png", "image", 10 * MB), "webp": ("image/webp", "image", 10 * MB),
    "pdf": ("application/pdf", "document", 20 * MB), "txt": ("text/plain", "document", 20 * MB),
    "csv": ("text/csv", "document", 20 * MB), "doc": ("application/msword", "document", 20 * MB),
    "docx": ("application/vnd.openxmlformats-officedocument.wordprocessingml.document", "document", 20 * MB),
}
MAX_TEXT = 200000


def sniff_ok(ext: str, data: bytes) -> bool:
    if ext in ("jpg", "jpeg"):
        return data[:3] == b"\xff\xd8\xff"
    if ext == "png":
        return data[:8] == b"\x89PNG\r\n\x1a\n"
    if ext == "webp":
        return data[:4] == b"RIFF" and data[8:12] == b"WEBP"
    if ext == "pdf":
        return data[:5] == b"%PDF-"
    if ext == "docx":
        return data[:4] == b"PK\x03\x04"
    if ext == "doc":
        return data[:8] == b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"
    if b"\x00" in data[:4096]:
        return False
    try:
        data[:4096].decode("utf-8")
        return True
    except UnicodeDecodeError:
        return False


def doc_text(data: bytes) -> str:
    """Reads text from a legacy Word 97-2003 .doc via its piece table."""
    import struct
    import olefile
    ole = olefile.OleFileIO(io.BytesIO(data))
    wd = ole.openstream("WordDocument").read()
    flags = struct.unpack_from("<H", wd, 0x0A)[0]
    table = ole.openstream("1Table" if flags & 0x0200 else "0Table").read()
    fc_clx, lcb_clx = struct.unpack_from("<II", wd, 0x01A2)
    clx, i = table[fc_clx:fc_clx + lcb_clx], 0
    while i < len(clx) and clx[i] == 0x01:
        i += 3 + struct.unpack_from("<H", clx, i + 1)[0]
    if i >= len(clx) or clx[i] != 0x02:
        return ""
    lcb = struct.unpack_from("<I", clx, i + 1)[0]
    plc = clx[i + 5:i + 5 + lcb]
    n = (lcb - 4) // 12
    cps = struct.unpack_from(f"<{n + 1}I", plc, 0)
    out = []
    for k in range(n):
        fc = struct.unpack_from("<I", plc, 4 * (n + 1) + 8 * k + 2)[0]
        length = cps[k + 1] - cps[k]
        if fc & 0x40000000:
            start = (fc & ~0x40000000) // 2
            out.append(wd[start:start + length].decode("cp1252", errors="replace"))
        else:
            out.append(wd[fc:fc + 2 * length].decode("utf-16-le", errors="replace"))
    text = "".join(out).replace("\r", "\n").replace("\x07", " | ").replace("\x0b", "\n").replace("\x0c", "\n")
    return "".join(ch for ch in text if ch in "\n\t" or ord(ch) >= 32)


def extract_text(ext: str, data: bytes) -> str:
    try:
        if ext == "pdf":
            from pypdf import PdfReader
            return "\n".join((p.extract_text() or "") for p in PdfReader(io.BytesIO(data)).pages[:300])[:MAX_TEXT]
        if ext == "docx":
            from docx import Document
            d = Document(io.BytesIO(data))
            parts = [p.text for p in d.paragraphs]
            for t in d.tables:
                parts += [" | ".join(c.text.strip() for c in row.cells) for row in t.rows]
            return "\n".join(parts)[:MAX_TEXT]
        if ext == "doc":
            return doc_text(data)[:MAX_TEXT]
        if ext in ("txt", "csv"):
            return data.decode("utf-8", errors="replace")[:MAX_TEXT]
    except Exception:
        return ""
    return ""


def shrink(data: bytes) -> bytes:
    from PIL import Image
    im = Image.open(io.BytesIO(data))
    if max(im.size) <= 2048:
        return data
    im.thumbnail((2048, 2048))
    out = io.BytesIO()
    im.convert("RGB").save(out, "JPEG", quality=88)
    return out.getvalue()


@router.post("/upload")
async def upload(file: UploadFile = File(...)):
    name = (file.filename or "file").replace("/", "_")[-120:]
    ext = name.rsplit(".", 1)[-1].lower() if "." in name else ""
    if ext not in TYPES:
        raise HTTPException(400, "Unsupported file type. Use JPG, PNG, WEBP, PDF, DOC, DOCX, TXT or CSV")
    mime, kind, limit = TYPES[ext]
    data = await file.read()
    if len(data) > limit:
        raise HTTPException(413, f"File too large — {kind}s can be up to {limit // MB} MB")
    if not data or not sniff_ok(ext, data):
        raise HTTPException(400, "File content doesn't match its type")
    fid = str(uuid.uuid4())
    path = f"{APP_NAME}/chat/{fid}.{ext}"
    try:
        result = await run_in_threadpool(put_object, path, data, mime)
    except Exception:
        raise HTTPException(502, "Upload failed, please retry")
    text = await run_in_threadpool(extract_text, ext, data) if kind == "document" else ""
    doc = {"id": fid, "storage_path": result["path"], "name": name, "mime": mime, "type": kind, "ext": ext, "size": len(data),
           "text": text, "is_deleted": False, "created_at": now_iso()}
    await db.chat_files.insert_one(doc.copy())
    return {"success": True, "file": public(doc)}


def public(d: dict) -> dict:
    return {"id": d["id"], "name": d["name"], "mime": d["mime"], "type": d["type"], "size": d["size"], "url": f"/api/admin/chat/files/{d['id']}"}


@router.get("/files/{fid}")
async def download(fid: str):
    d = await db.chat_files.find_one({"id": fid, "is_deleted": False}, {"_id": 0})
    if not d:
        raise HTTPException(404, "File not found")
    data, _ = await run_in_threadpool(get_object, d["storage_path"])
    return Response(content=data, media_type=d["mime"], headers={"Content-Disposition": f'inline; filename="{d["name"]}"', "Cache-Control": "private, max-age=3600"})


PDF_PAGES = 6
DOCX_IMAGES = 4
MAX_IMAGES = 10


def _page_jpeg(pdf, i: int) -> bytes:
    img = pdf[i].render(scale=1.4).to_pil().convert("RGB")
    img.thumbnail((1600, 1600))
    buf = io.BytesIO()
    img.save(buf, "JPEG", quality=80)
    return buf.getvalue()


def render_pages(ext: str, data: bytes) -> list[bytes]:
    """JPEG renders of the first PDF pages, or embedded images from a DOCX."""
    out = []
    try:
        if ext == "pdf":
            import pypdfium2 as pdfium
            pdf = pdfium.PdfDocument(data)
            out = [_page_jpeg(pdf, i) for i in range(min(PDF_PAGES, len(pdf)))]
        elif ext == "docx":
            import zipfile
            with zipfile.ZipFile(io.BytesIO(data)) as z:
                media = [n for n in z.namelist() if n.startswith("word/media/") and n.lower().rsplit(".", 1)[-1] in ("png", "jpg", "jpeg")]
                out = [shrink(z.read(n)) for n in media[:DOCX_IMAGES]]
    except Exception:
        return []
    return out


async def doc_visuals(d: dict) -> list[str]:
    if d.get("ext") not in ("pdf", "docx"):
        return []
    raw, _ = await run_in_threadpool(get_object, d["storage_path"])
    return [base64.b64encode(b).decode() for b in await run_in_threadpool(render_pages, d["ext"], raw)]


async def save_text_file(name: str, text: str, brand: bool = False, note: str = "") -> dict:
    fid = str(uuid.uuid4())
    data = text.encode("utf-8")
    result = await run_in_threadpool(put_object, f"{APP_NAME}/chat/{fid}.txt", data, "text/plain")
    doc = {"id": fid, "storage_path": result["path"], "name": name.replace("/", "_")[:120], "mime": "text/plain", "type": "document", "ext": "txt",
           "size": len(data), "text": text[:MAX_TEXT], "is_deleted": False, "created_at": now_iso(),
           "brand": brand, "brand_active": brand, "brand_note": note}
    await db.chat_files.insert_one(doc.copy())
    return public(doc)


async def brand_logo() -> bytes | None:
    files = await db.chat_files.find({"brand": True, "brand_active": True, "is_deleted": False, "type": "image"}, {"_id": 0}).sort("created_at", 1).to_list(20)
    if not files:
        return None
    logo = next((f for f in files if "logo" in (f["name"] + " " + f.get("brand_note", "")).lower()), files[0])
    raw, _ = await run_in_threadpool(get_object, logo["storage_path"])
    return await run_in_threadpool(shrink, raw)


async def load_attachments(ids: list[str]) -> tuple[list[dict], str, list[str]]:
    """Returns (metadata list, extra prompt text, base64 images)."""
    if len(ids) > 5:
        raise HTTPException(400, "Max 5 files per message")
    files = await db.chat_files.find({"id": {"$in": ids}, "is_deleted": False}, {"_id": 0}).to_list(5)
    meta, extra, images = [], [], []
    for d in files:
        meta.append(public(d))
        if d["type"] == "image":
            raw, _ = await run_in_threadpool(get_object, d["storage_path"])
            images.append(base64.b64encode(await run_in_threadpool(shrink, raw)).decode())
            extra.append(f"[Attached image: {d['name']}]")
            continue
        visuals = (await doc_visuals(d))[:max(0, MAX_IMAGES - len(images))]
        images += visuals
        if visuals:
            extra.append(f"[{len(visuals)} page/drawing image(s) from {d['name']} are attached so you can see sketches, artwork and layouts]")
        if d["text"].strip():
            extra.append(f"\n--- Attached document: {d['name']} ---\n{d['text']}\n--- end of {d['name']} ---")
        elif not visuals:
            extra.append(f"[Attached document {d['name']}: its text could not be read (scanned or protected file). Say so and ask for a readable version.]")
    return meta, "\n".join(extra), images


# ---------- shared brand files ----------
BRAND_TEXT_BUDGET = 80000
BRAND_IMAGES = 4


class BrandUpdate(BaseModel):
    active: bool = True
    note: str = ""


@router.get("/brand")
async def brand_list():
    files = await db.chat_files.find({"brand": True, "is_deleted": False}, {"_id": 0}).sort("created_at", 1).to_list(100)
    usage, imgs, budget = {}, 0, BRAND_TEXT_BUDGET
    for d in files:
        if not d.get("brand_active", True):
            usage[d["id"]] = "off"
        elif d["type"] == "image":
            imgs += 1
            usage[d["id"]] = "full" if imgs <= BRAND_IMAGES else "skipped"
        elif not d["text"].strip():
            usage[d["id"]] = "unreadable"
        else:
            usage[d["id"]] = "full" if len(d["text"]) <= budget else ("partial" if budget > 0 else "skipped")
            budget -= min(budget, len(d["text"]))
    return [public(d) | {"active": d.get("brand_active", True), "note": d.get("brand_note", ""), "usage": usage[d["id"]],
                         "readable": d["type"] == "image" or bool(d["text"].strip())} for d in reversed(files)]


@router.put("/brand/{fid}")
async def brand_set(fid: str, u: BrandUpdate):
    res = await db.chat_files.update_one({"id": fid, "is_deleted": False}, {"$set": {"brand": True, "brand_active": u.active, "brand_note": u.note[:300]}})
    if not res.matched_count:
        raise HTTPException(404, "File not found")
    return {"ok": True}


@router.delete("/brand/{fid}")
async def brand_remove(fid: str):
    await db.chat_files.update_one({"id": fid}, {"$set": {"brand": False, "brand_active": False}})
    return {"ok": True}


async def brand_context() -> tuple[str, list[str]]:
    """Brand guide text for the system prompt + up to 4 brand images (base64) for every message."""
    files = await db.chat_files.find({"brand": True, "brand_active": True, "is_deleted": False}, {"_id": 0}).sort("created_at", 1).to_list(50)
    parts, images, budget = [], [], BRAND_TEXT_BUDGET
    for d in files:
        note = f" (note: {d['brand_note']})" if d.get("brand_note") else ""
        if d["type"] == "image":
            if len(images) < BRAND_IMAGES:
                raw, _ = await run_in_threadpool(get_object, d["storage_path"])
                images.append(base64.b64encode(await run_in_threadpool(shrink, raw)).decode())
                parts.append(f"- Brand image attached to every message: {d['name']}{note}")
        elif d["text"].strip() and budget > 0:
            chunk = d["text"][:budget]
            budget -= len(chunk)
            parts.append(f"--- Brand file: {d['name']}{note} ---\n{chunk}\n--- end ---")
    if not parts:
        return "", []
    return "\n\nBRAND VAULT (always follow these brand files):\n" + "\n".join(parts), images
