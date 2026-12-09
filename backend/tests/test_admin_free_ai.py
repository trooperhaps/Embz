import json
import unittest
from unittest.mock import AsyncMock, patch

import httpx
from fastapi import HTTPException

import admin_free_ai
import ai_agent


class FreeAITests(unittest.IsolatedAsyncioTestCase):
    async def test_sends_only_current_text_to_fixed_model(self):
        request_body = {}

        def handler(req):
            request_body.update(json.loads(req.content))
            self.assertEqual(str(req.url), admin_free_ai.ENDPOINT)
            return httpx.Response(200, json={"choices": [{"message": {"content": "Example reply"}}]})

        client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
        with patch.dict("os.environ", {"GROQ_API_KEY": "fixture-not-a-credential"}):
            with patch.object(admin_free_ai.httpx, "AsyncClient", return_value=client):
                self.assertEqual(await admin_free_ai.free_ai_reply("Example question"), "Example reply")
        self.assertEqual(request_body["model"], "openai/gpt-oss-120b")
        self.assertEqual(request_body["messages"][1:], [{"role": "user", "content": "Example question"}])
        self.assertNotIn("tools", request_body)
        self.assertFalse(request_body["include_reasoning"])

    async def test_rate_limit_has_no_fallback(self):
        handler = unittest.mock.Mock(return_value=httpx.Response(429))
        client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
        with patch.dict("os.environ", {"GROQ_API_KEY": "fixture-not-a-credential"}):
            with patch.object(admin_free_ai.httpx, "AsyncClient", return_value=client):
                with self.assertRaisesRegex(admin_free_ai.FreeAIError, "usage limit"):
                    await admin_free_ai.free_ai_reply("Example question")
        self.assertEqual(handler.call_count, 1)

    async def test_route_does_not_access_existing_chat_data(self):
        with patch.dict("os.environ", {"EMBZ_FREE_ADMIN_AI": "true", "GROQ_API_KEY": "fixture-not-a-credential"}):
            with patch.object(ai_agent, "db") as db, patch.object(
                ai_agent, "free_ai_reply", new=AsyncMock(return_value="Draft copy")
            ) as reply:
                response = await ai_agent.chat(ai_agent.ChatRequest(message="Draft a tagline"))
                events = [item async for item in response.body_iterator]
            reply.assert_awaited_once_with("Draft a tagline")
            self.assertIn("Draft copy", events[0])
            self.assertTrue(json.loads(events[1].removeprefix("data: "))["done"])
            self.assertEqual(db.mock_calls, [])

    async def test_route_rejects_attachments_and_actions(self):
        with patch.dict("os.environ", {"EMBZ_FREE_ADMIN_AI": "true", "GROQ_API_KEY": "fixture-not-a-credential"}):
            with self.assertRaises(HTTPException) as attachments:
                await ai_agent.chat(ai_agent.ChatRequest(message="Review it", attachments=["file-1"]))
            self.assertEqual(attachments.exception.status_code, 400)
            with self.assertRaises(HTTPException) as action:
                await ai_agent.apply(ai_agent.ActionRequest(action={"type": "update_product"}, approved=True))
            self.assertEqual(action.exception.status_code, 403)

    async def test_listing_draft_returns_only_copy_without_database_access(self):
        with patch.dict("os.environ", {"EMBZ_FREE_ADMIN_AI": "true", "GROQ_API_KEY": "fixture-not-a-credential"}):
            with patch.object(ai_agent, "db") as db, patch.object(
                ai_agent, "free_ai_reply", new=AsyncMock(return_value=json.dumps({
                    "name": "Blackout Board", "description": "Black timber board.", "price_cents": 1,
                }))
            ) as reply:
                result = await ai_agent.draft_listing(ai_agent.ListingDraftRequest(
                    name="Board", description="Black timber", brief="Keep it minimal."
                ))
            self.assertEqual(result, {"name": "Blackout Board", "description": "Black timber board."})
            self.assertEqual(set(json.loads(reply.await_args.args[0])), {"name", "description", "brief"})
            self.assertEqual(db.mock_calls, [])

    async def test_invalid_listing_draft_fails_without_writes(self):
        with patch.dict("os.environ", {"EMBZ_FREE_ADMIN_AI": "true", "GROQ_API_KEY": "fixture-not-a-credential"}):
            with patch.object(ai_agent, "free_ai_reply", new=AsyncMock(return_value='{"name":99}')):
                with self.assertRaises(HTTPException) as error:
                    await ai_agent.draft_listing(ai_agent.ListingDraftRequest(name="Board", brief="Rewrite"))
                self.assertEqual(error.exception.status_code, 502)


class FreeAIModeTests(unittest.IsolatedAsyncioTestCase):
    async def test_free_mode_requires_flag_and_key(self):
        cases = [
            ({}, False, False),
            ({"EMBZ_FREE_ADMIN_AI": "true"}, False, False),
            ({"GROQ_API_KEY": "fixture-not-a-credential"}, False, True),
            ({"EMBZ_FREE_ADMIN_AI": "true", "GROQ_API_KEY": "fixture-not-a-credential"}, True, True),
        ]
        for env, enabled, configured in cases:
            with patch.dict("os.environ", env, clear=True):
                result = await ai_agent.free_mode()
            self.assertEqual(result["enabled"], enabled, env)
            self.assertEqual(result["configured"], configured, env)
            self.assertNotIn("fixture-not-a-credential", str(result))
