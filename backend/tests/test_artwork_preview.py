import base64
import io
import json
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import httpx
from fastapi import HTTPException
from PIL import Image

import ai_agent
import artwork_preview as artwork


def sample_png():
    out = io.BytesIO()
    Image.new("RGB", (12, 12), "red").save(out, format="PNG")
    return out.getvalue()


class ArtworkTests(unittest.IsolatedAsyncioTestCase):
    async def test_rest_uses_fixed_model_and_multipart(self):
        def handler(request):
            self.assertEqual(request.url.host, "api.cloudflare.com")
            self.assertTrue(request.url.path.endswith(artwork.MODEL))
            self.assertIn("multipart/form-data", request.headers["content-type"])
            self.assertIn(b"test brief", request.content)
            self.assertIn(b'name="input_image_0"', request.content)
            return httpx.Response(200, json={
                "success": True, "result": {"image": base64.b64encode(sample_png()).decode()},
            })

        client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
        with patch.object(artwork.httpx, "AsyncClient", return_value=client):
            preview, mime = await artwork.render_preview("test brief", ("0" * 32, "test-fixture"),
                                                         artwork.prepare_reference(sample_png()))
        self.assertEqual(preview, sample_png())
        self.assertEqual(mime, "image/png")

    async def test_quota_stops_before_cloudflare_call(self):
        db = SimpleNamespace(ai_preview_usage=SimpleNamespace(
            find_one_and_update=AsyncMock(return_value={"count": artwork.DAILY_LIMIT + 1}),
        ))
        with patch.object(ai_agent, "artwork_credentials", return_value=("0" * 32, "test-fixture")), \
             patch.object(ai_agent, "render_preview", new_callable=AsyncMock) as render, \
             patch.object(ai_agent, "db", db):
            with self.assertRaises(HTTPException) as error:
                await ai_agent.artwork_preview("test brief", None)
            self.assertEqual(error.exception.status_code, 429)
            render.assert_not_awaited()

    async def test_check_availability_makes_no_gpu_call(self):
        with patch.object(ai_agent, "artwork_credentials", return_value=None), \
             patch.object(ai_agent, "render_preview", new_callable=AsyncMock) as render:
            self.assertEqual(await ai_agent.artwork_availability(), {"enabled": False})
            render.assert_not_awaited()

    def test_reject_non_image_inputs_and_outputs(self):
        with self.assertRaises(artwork.ArtworkError):
            artwork.prepare_reference(b"<svg/>")
        data = json.dumps({"success": True, "result": {"image": "not an image"}})
        with self.assertRaises(ValueError):
            artwork.decode_preview(data.encode())
