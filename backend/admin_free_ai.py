"""Opt-in, text-only reasoning for the authenticated EMBZ admin chat."""

import os

import httpx

MODEL = "openai/gpt-oss-120b"
ENDPOINT = "https://api.groq.com/openai/v1/chat/completions"
SYSTEM_PROMPT = (
    "You advise the EMBZ streetwear store owner. Draft copy and explain next steps. "
    "You have no live store access or tools. Never claim you changed products, "
    "sent emails, placed orders or checked live records. Keep answers concise."
)


class FreeAIError(RuntimeError):
    """Safe, actionable text for the admin interface."""


def free_ai_configured() -> bool:
    """True when a Groq key is present. Never expose the value itself."""
    return bool(os.getenv("GROQ_API_KEY", "").strip())


def free_ai_enabled() -> bool:
    return os.getenv("EMBZ_FREE_ADMIN_AI", "").strip().lower() == "true" and free_ai_configured()


async def free_ai_reply(prompt: str, *, instructions: str = SYSTEM_PROMPT) -> str:
    key = os.getenv("GROQ_API_KEY", "").strip()
    if not key:
        raise FreeAIError("Free AI needs a Groq key in the server settings.")
    try:
        async with httpx.AsyncClient(timeout=20, follow_redirects=False) as client:
            response = await client.post(
                ENDPOINT,
                headers={"Authorization": f"Bearer {key}"},
                json={
                    "model": MODEL,
                    "messages": [
                        {"role": "system", "content": instructions},
                        {"role": "user", "content": prompt},
                    ],
                    "include_reasoning": False,
                    "max_completion_tokens": 1200,
                },
            )
        if response.status_code == 429:
            raise FreeAIError("Free AI has reached its usage limit. Try again later.")
        if response.status_code in (401, 403):
            raise FreeAIError("Groq rejected the key or model access. Check the server settings.")
        response.raise_for_status()
        reply = response.json()["choices"][0]["message"]["content"]
        if not isinstance(reply, str) or not reply.strip():
            raise ValueError("Empty content")
        return reply.strip()
    except (httpx.HTTPError, KeyError, IndexError, TypeError, ValueError):
        raise FreeAIError("Free AI didn’t return a reply. Try again later.") from None
