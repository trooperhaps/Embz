"""Private, bounded Cloudflare FLUX image previews for EMBZ admins."""

import base64
import binascii
import io
import json
import os
import re

import httpx
from PIL import Image, ImageOps, UnidentifiedImageError

MODEL = "@cf/black-forest-labs/flux-2-klein-4b"
API_ROOT = "https://api.cloudflare.com/client/v4/accounts"
MAX_REFERENCE = 1024 * 1024
MAX_BODY = 5 * 1024 * 1024
MAX_PREVIEW = 3 * 1024 * 1024
DAILY_LIMIT = 20


class ArtworkError(Exception):
    def __init__(self, message: str, status: int):
        super().__init__(message)
        self.status = status


def artwork_credentials() -> tuple[str, str] | None:
    if os.getenv("EMBZ_FLUX_PREVIEWS", "").strip().lower() != "true":
        return None
    account = os.getenv("CLOUDFLARE_ACCOUNT_ID", "").strip()
    token = os.getenv("CLOUDFLARE_WORKERS_AI_TOKEN", "").strip()
    return (account, token) if re.fullmatch(r"[a-fA-F0-9]{32}", account) and token else None


def prepare_reference(raw: bytes) -> bytes:
    if not raw or len(raw) > MAX_REFERENCE:
        raise ArtworkError("Choose a reference image smaller than 1 MB.", 400)
    try:
        with Image.open(io.BytesIO(raw)) as source:
            if source.format not in {"PNG", "JPEG", "WEBP"} or source.width * source.height > 12_000_000:
                raise ValueError("Unsupported image")
            image = ImageOps.exif_transpose(source).convert("RGB")
            image.thumbnail((511, 511))
            out = io.BytesIO()
            image.save(out, format="JPEG", quality=90)
            return out.getvalue()
    except (UnidentifiedImageError, OSError, ValueError, Image.DecompressionBombError):
        raise ArtworkError("Choose a valid PNG, JPEG or WebP reference.", 400) from None


def decode_preview(payload: bytes) -> tuple[bytes, str]:
    data = json.loads(payload)
    if data.get("success") is not True:
        raise ValueError("Provider returned failure")
    preview = base64.b64decode(data["result"]["image"], validate=True)
    if not preview or len(preview) > MAX_PREVIEW:
        raise ValueError("Invalid image size")
    with Image.open(io.BytesIO(preview)) as image:
        mime = {"PNG": "image/png", "JPEG": "image/jpeg", "WEBP": "image/webp"}.get(image.format)
        if not mime or max(image.size) > 1920:
            raise ValueError("Unsupported output")
        image.verify()
    return preview, mime


async def render_preview(prompt: str, credentials: tuple[str, str], reference: bytes | None = None):
    account, token = credentials
    form = {"prompt": (None, prompt), "width": (None, "1024"), "height": (None, "1024")}
    if reference is not None:
        form["input_image_0"] = ("reference.jpg", reference, "image/jpeg")
    try:
        async with httpx.AsyncClient(timeout=45, follow_redirects=False) as client:
            async with client.stream("POST", f"{API_ROOT}/{account}/ai/run/{MODEL}",
                                     headers={"Authorization": f"Bearer {token}"}, files=form) as reply:
                if reply.status_code == 429:
                    raise ArtworkError("Cloudflare’s artwork allowance is unavailable. Try later or use ChatGPT.", 429)
                if reply.status_code in {401, 403}:
                    raise ArtworkError("Cloudflare declined access. Check the token and Free plan; don’t upgrade.", 503)
                reply.raise_for_status()
                payload = bytearray()
                async for block in reply.aiter_bytes():
                    payload.extend(block)
                    if len(payload) > MAX_BODY:
                        raise ValueError("Artwork response too large")
        return decode_preview(payload)
    except (httpx.HTTPError, OSError, ValueError, TypeError, AttributeError, KeyError, binascii.Error, Image.DecompressionBombError):
        raise ArtworkError("FLUX didn’t return a usable preview. Try again or use ChatGPT.", 502) from None
