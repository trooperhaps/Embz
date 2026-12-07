import io
import unittest
import zipfile
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

from fastapi import HTTPException
from PIL import Image

import ai_agent
import chat_files


class AgentActionTests(unittest.IsolatedAsyncioTestCase):
    settings = {"ai": {"autonomy": "autonomous", "brand_check": "warn"}, "ai_features": {"agent_actions": True}}
    action = {"type": "update_product", "id": "product-1", "changes": {"price_cents": 15000}}

    async def test_prices_and_other_commercial_changes_require_confirmation(self):
        with patch.object(ai_agent, "db") as db:
            result = await ai_agent.apply_action(self.action, self.settings)
            self.assertEqual(result["type"], "approval_required")
            db.products.update_one.assert_not_called()

    async def test_confirmation_is_checked_before_loading_settings(self):
        with patch.object(ai_agent, "get_settings", new_callable=AsyncMock) as config:
            with self.assertRaises(HTTPException) as error:
                await ai_agent.apply(ai_agent.ActionRequest(action=self.action))
            self.assertEqual(error.exception.status_code, 403)
            config.assert_not_awaited()

    async def test_autonomous_draft_copy_is_validated_and_guarded_when_status_changes(self):
        products = SimpleNamespace(
            find_one=AsyncMock(return_value={"id": "product-1", "name": "Board", "price_cents": 1000,
                                             "status": "draft", "updated_at": "unchanged"}),
            update_one=AsyncMock(return_value=SimpleNamespace(matched_count=1)),
        )
        db = SimpleNamespace(products=products, activity=SimpleNamespace(insert_one=AsyncMock()))
        action = {**self.action, "changes": {"description": "Refined text"}}
        with patch.object(ai_agent, "db", db):
            self.assertEqual((await ai_agent.apply_action(action, self.settings))["type"], "update_product")
        args = products.update_one.await_args.args
        self.assertEqual(args[0], {"id": "product-1", "status": "draft", "updated_at": "unchanged"})
        self.assertEqual(args[1]["$set"]["description"], "Refined text")

    async def test_unsupported_changes_never_write_even_with_approval(self):
        with patch.object(ai_agent, "db") as db:
            result = await ai_agent.apply_action({**self.action, "changes": {"status": "active"}},
                                                 self.settings, approved=True)
            self.assertEqual(result["type"], "error")
            db.products.update_one.assert_not_called()

    async def test_approved_active_price_change_can_write(self):
        products = SimpleNamespace(
            find_one=AsyncMock(return_value={"id": "product-1", "name": "Board", "price_cents": 1000,
                                             "status": "active", "updated_at": "reviewed"}),
            update_one=AsyncMock(return_value=SimpleNamespace(matched_count=1)),
        )
        activity = SimpleNamespace(insert_one=AsyncMock())
        with patch.object(ai_agent, "db", SimpleNamespace(products=products, activity=activity)):
            self.assertEqual((await ai_agent.apply_action(self.action, self.settings, approved=True))["type"],
                             "update_product")
        self.assertEqual(products.update_one.await_args.args[1]["$set"]["price_cents"], 15000)
        self.assertEqual(activity.insert_one.await_args.args[0]["actor"], "admin-approved AI")

    async def test_untrusted_remote_reference_is_rejected_without_a_request(self):
        with patch.object(ai_agent.httpx, "AsyncClient") as client:
            with self.assertRaises(HTTPException) as error:
                await ai_agent.load_image_reference("https://example.invalid/product.jpg")
            self.assertEqual(error.exception.status_code, 400)
            client.assert_not_called()


class UploadTests(unittest.TestCase):
    def test_image_must_decode_and_match_extension(self):
        buf = io.BytesIO()
        Image.new("RGB", (4, 5), "black").save(buf, format="PNG")
        self.assertTrue(chat_files.valid_upload("png", buf.getvalue()))
        self.assertFalse(chat_files.valid_upload("jpeg", buf.getvalue()))
        self.assertFalse(chat_files.valid_upload("png", buf.getvalue()[:15]))
        self.assertEqual(chat_files.shrink(buf.getvalue())[:3], b"\xff\xd8\xff")

    def test_docx_bounded_metadata_and_required_office_parts(self):
        def document(parts):
            buf = io.BytesIO()
            with zipfile.ZipFile(buf, mode="w", compression=zipfile.ZIP_DEFLATED) as zf:
                for name, content in parts.items():
                    zf.writestr(name, content)
            return buf.getvalue()
        base = {"[Content_Types].xml": "<Types/>", "word/document.xml": "<document/>"}
        self.assertTrue(chat_files.valid_upload("docx", document(base)))
        self.assertFalse(chat_files.valid_upload("docx", document({"other.txt": "text"})))
        self.assertFalse(chat_files.valid_upload("docx", document(base | {"word/vbaProject.bin": "not allowed"})))

    def test_text_must_be_utf8_and_filenames_cannot_contain_header_controls(self):
        self.assertTrue(chat_files.valid_upload("txt", ("x" * 4095 + "ā").encode()))
        self.assertFalse(chat_files.valid_upload("csv", b"normal,header\nfoo,\xff"))
        self.assertNotIn("\r", chat_files.clean_filename("logo\r\n.png"))
