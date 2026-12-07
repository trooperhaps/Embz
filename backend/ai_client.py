import base64
import io
import json
import os
from typing import Iterable

import httpx
from openai import AsyncOpenAI

GEMINI_OPENAI_URL = "https://generativelanguage.googleapis.com/v1beta/openai/"
CLAUDE_MESSAGES_URL = "https://api.anthropic.com/v1/messages"


class ImageContent:
    def __init__(self, image_base64: str):
        self.image_base64 = image_base64


class UserMessage:
    def __init__(self, text: str = "", file_contents: Iterable[ImageContent] | None = None):
        self.text = text
        self.file_contents = file_contents


class TextDelta:
    def __init__(self, content: str):
        self.content = content


class StreamDone:
    pass


def resolve_api_key(settings: dict) -> str:
    config = settings.get("ai", {})
    custom = str(config.get("custom_api_key") or "").strip()
    if custom:
        return custom
    provider = config.get("provider", "openai")
    names = {
        "openai": ("OPENAI_API_KEY",),
        "anthropic": ("ANTHROPIC_API_KEY",),
        "gemini": ("GOOGLE_API_KEY", "GEMINI_API_KEY"),
    }
    for name in names.get(provider, ()):
        if key := os.getenv(name):
            return key
    raise RuntimeError("No native AI provider API key configured")


def image_as_jpeg(encoded: str) -> bytes:
    from PIL import Image, ImageOps

    with Image.open(io.BytesIO(base64.b64decode(encoded, validate=True))) as image:
        if image.width * image.height > 24_000_000:
            raise ValueError("Image too large")
        image = ImageOps.exif_transpose(image)
        image.thumbnail((2048, 2048))
        out = io.BytesIO()
        image.convert("RGB").save(out, format="JPEG", quality=88)
        return out.getvalue()


class OpenAIChat:
    def __init__(self, api_key: str, model: str, system: str, history: list[dict], base_url=None):
        self.api_key, self.base_url = api_key, base_url
        self.model = model
        self.messages = [{"role": "system", "content": system}, *history]

    @staticmethod
    def _prompt(message: UserMessage) -> list[dict] | str:
        files = list(message.file_contents or [])
        if not files:
            return message.text
        content = [{"type": "text", "text": message.text}]
        for file in files:
            content.append({
                "type": "image_url",
                "image_url": {"url": f"data:image/jpeg;base64,{file.image_base64}"},
            })
        return content

    def _client(self):
        return AsyncOpenAI(api_key=self.api_key, base_url=self.base_url, timeout=60, max_retries=1)

    async def send_message(self, message: UserMessage) -> str:
        messages = [*self.messages, {"role": "user", "content": self._prompt(message)}]
        async with self._client() as client:
            response = await client.chat.completions.create(model=self.model, messages=messages)
        return response.choices[0].message.content or ""

    async def stream_message(self, message: UserMessage):
        messages = [*self.messages, {"role": "user", "content": self._prompt(message)}]
        async with self._client() as client:
            stream = await client.chat.completions.create(model=self.model, messages=messages, stream=True)
            async with stream:
                async for chunk in stream:
                    delta = chunk.choices[0].delta.content if chunk.choices else None
                    if delta:
                        yield TextDelta(delta)
        yield StreamDone()


class AnthropicChat:
    def __init__(self, api_key: str, model: str, system: str, history: list[dict]):
        self.headers = {"x-api-key": api_key, "anthropic-version": "2023-06-01"}
        self.model, self.system, self.history = model, system, history

    def _data(self, message: UserMessage, stream: bool = False) -> dict:
        files = [{"type": "image", "source": {"type": "base64", "media_type": "image/jpeg", "data": f.image_base64}}
                 for f in (message.file_contents or [])]
        prompt = [*files, {"type": "text", "text": message.text}] if files else message.text
        return {"model": self.model, "system": self.system, "max_tokens": 4096, "stream": stream,
                "messages": [*self.history, {"role": "user", "content": prompt}]}

    async def send_message(self, message: UserMessage) -> str:
        async with httpx.AsyncClient(timeout=60) as client:
            response = await client.post(CLAUDE_MESSAGES_URL, headers=self.headers, json=self._data(message))
            response.raise_for_status()
            return "".join(block["text"] for block in response.json()["content"] if block["type"] == "text")

    async def stream_message(self, message: UserMessage):
        async with httpx.AsyncClient(timeout=60) as client, client.stream(
            "POST", CLAUDE_MESSAGES_URL, headers=self.headers, json=self._data(message, stream=True)
        ) as response:
            response.raise_for_status()
            async for line in response.aiter_lines():
                if not line.startswith("data:"):
                    continue
                event = json.loads(line[5:])
                if event["type"] == "error":
                    raise RuntimeError("Provider stream failed")
                if event["type"] == "message_stop":
                    yield StreamDone()
                    return
                if event["type"] == "content_block_delta" and event["delta"]["type"] == "text_delta":
                    yield TextDelta(event["delta"]["text"])
        raise RuntimeError("Provider stream ended before completion")


def new_text_chat(settings: dict, system: str, session_id: str, history: list[dict] | None = None):
    config = settings["ai"]
    provider = config.get("provider", "openai")
    # Only genuine prior conversation roles can be carried into a new request.
    history = [{"role": m["role"], "content": m["content"][:15000]} for m in (history or [])[-20:]
               if m.get("role") in ("user", "assistant") and isinstance(m.get("content"), str) and m["content"].strip()]
    key, model = resolve_api_key(settings), config["model"]
    if provider == "anthropic":
        return AnthropicChat(key, model, system, history)
    if provider in ("openai", "gemini"):
        return OpenAIChat(key, model, system, history, GEMINI_OPENAI_URL if provider == "gemini" else None)
    raise RuntimeError("Unsupported AI provider")
