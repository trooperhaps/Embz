import base64
import os
from typing import Iterable

from openai import AsyncOpenAI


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
    custom = str(settings.get("ai", {}).get("custom_api_key") or "").strip()
    if custom:
        return custom
    provider = settings.get("ai", {}).get("provider", "openai")
    if provider == "openai":
        key = os.environ.get("OPENAI_API_KEY") or os.environ.get("EMERGENT_LLM_KEY")
    elif provider == "anthropic":
        key = os.environ.get("ANTHROPIC_API_KEY") or os.environ.get("EMERGENT_LLM_KEY")
    elif provider == "gemini":
        key = os.environ.get("GOOGLE_API_KEY") or os.environ.get("GEMINI_API_KEY") or os.environ.get("EMERGENT_LLM_KEY")
    else:
        key = os.environ.get("EMERGENT_LLM_KEY")
    if not key:
        raise RuntimeError(
            f"No {provider} API key configured. Add OPENAI_API_KEY/GOOGLE_API_KEY/ANTHROPIC_API_KEY "
            "on the server or enter a provider key in AI settings."
        )
    return key


class OpenAIChat:
    def __init__(self, api_key: str, model: str, system: str, history: list[dict]):
        self.client = AsyncOpenAI(api_key=api_key)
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

    async def send_message(self, message: UserMessage) -> str:
        messages = [*self.messages, {"role": "user", "content": self._prompt(message)}]
        response = await self.client.chat.completions.create(model=self.model, messages=messages)
        return response.choices[0].message.content or ""

    async def stream_message(self, message: UserMessage):
        messages = [*self.messages, {"role": "user", "content": self._prompt(message)}]
        stream = await self.client.chat.completions.create(
            model=self.model,
            messages=messages,
            stream=True,
        )
        async for chunk in stream:
            delta = chunk.choices[0].delta.content if chunk.choices else None
            if delta:
                yield TextDelta(delta)
        yield StreamDone()
