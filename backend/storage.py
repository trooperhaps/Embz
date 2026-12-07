import os
import re
from urllib.parse import quote, urlsplit

import requests

APP_NAME = "embz-street-store"
MIME_TYPES = {"jpg": "image/jpeg", "jpeg": "image/jpeg", "png": "image/png", "gif": "image/gif", "webp": "image/webp"}
MAX_OBJECT_BYTES = 12 * 1024 * 1024


def upload_limit() -> int:
    # Leave room for multipart overhead under the Vercel Functions payload cap.
    return (4 if os.getenv("VERCEL") == "1" else 10) * 1024 * 1024


def storage_key() -> str:
    key = os.environ.get("EMERGENT_STORAGE_KEY")
    if not key:
        raise RuntimeError("Storage is not configured")
    return key


def object_url(path: str) -> str:
    root = (os.getenv("INTEGRATION_PROXY_URL") or "https://integrations.emergentagent.com").strip().rstrip("/")
    base = urlsplit(root)
    if base.scheme != "https" or not base.hostname or base.username or base.password or base.query or base.fragment:
        raise ValueError("Invalid storage service URL")
    parts = path.lstrip("/").split("/")
    if not parts or parts[0] != APP_NAME or not all(
        p not in {".", ".."} and re.fullmatch(r"[A-Za-z0-9_.-]{1,150}", p) for p in parts
    ):
        raise ValueError("Invalid storage path")
    return f"{root}/objstore/api/v1/storage/objects/{quote('/'.join(parts), safe='/')}"


def put_object(path: str, data: bytes, content_type: str) -> dict:
    if len(data) > MAX_OBJECT_BYTES:
        raise ValueError("File is too large")
    with requests.put(object_url(path), headers={"X-Storage-Key": storage_key(), "Content-Type": content_type},
                      data=data, timeout=(8, 25), allow_redirects=False) as response:
        response.raise_for_status()
        if not 200 <= response.status_code < 300:
            raise ValueError("Unexpected storage response")
        doc = response.json()
    if not isinstance(doc, dict) or not isinstance(doc.get("path"), str) or doc["path"].lstrip("/") != path.lstrip("/"):
        raise ValueError("Unexpected storage response")
    return doc


def get_object(path: str) -> tuple[bytes, str]:
    with requests.get(object_url(path), headers={"X-Storage-Key": storage_key()}, timeout=(8, 25),
                      stream=True, allow_redirects=False) as response:
        response.raise_for_status()
        if not 200 <= response.status_code < 300:
            raise ValueError("Unexpected storage response")
        data = bytearray()
        for chunk in response.iter_content(chunk_size=65536):
            data.extend(chunk)
            if len(data) > MAX_OBJECT_BYTES:
                raise ValueError("Stored file is too large")
        return bytes(data), response.headers.get("Content-Type", "application/octet-stream")
