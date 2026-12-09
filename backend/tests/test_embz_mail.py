import asyncio
import copy
import re
from types import SimpleNamespace
from unittest.mock import AsyncMock
from urllib.parse import parse_qs, urlparse

import pytest
from fastapi import HTTPException
from pymongo.errors import DuplicateKeyError

import emailer
import embz_mail
from settings_store import DEFAULT_SETTINGS


def run(coro):
    return asyncio.run(coro)


def _matches(doc, query):
    for key, value in (query or {}).items():
        if isinstance(value, dict) and "$ne" in value:
            if doc.get(key) == value["$ne"]:
                return False
        elif doc.get(key) != value:
            return False
    return True


class Cursor:
    def __init__(self, docs):
        self.docs = docs

    def sort(self, key, direction=1):
        self.docs.sort(key=lambda d: str(d.get(key) or ""), reverse=direction < 0)
        return self

    async def to_list(self, limit):
        return copy.deepcopy(self.docs[:limit])


class FakeCollection:
    UNIQUE = {"subscribers": ("email",), "campaigns": ("id",),
              "campaign_deliveries": ("campaign_id", "email")}

    def __init__(self, name):
        self.name = name
        self.docs = []

    async def find_one(self, query, projection=None):
        for doc in self.docs:
            if _matches(doc, query):
                out = copy.deepcopy(doc)
                for key, keep in (projection or {}).items():
                    if not keep:
                        out.pop(key, None)
                return out
        return None

    def find(self, query=None, projection=None):
        docs = []
        for doc in self.docs:
            if _matches(doc, query):
                out = copy.deepcopy(doc)
                for key, keep in (projection or {}).items():
                    if not keep:
                        out.pop(key, None)
                docs.append(out)
        return Cursor(docs)

    async def insert_one(self, doc):
        keys = self.UNIQUE.get(self.name, ())
        if keys and any(all(d.get(k) == doc.get(k) for k in keys) for d in self.docs):
            raise DuplicateKeyError("duplicate")
        self.docs.append(copy.deepcopy(doc))
        return SimpleNamespace(inserted_id=doc.get("id"))

    async def update_one(self, query, update, upsert=False):
        for doc in self.docs:
            if _matches(doc, query):
                for key, value in (update.get("$set") or {}).items():
                    doc[key] = value
                for key in (update.get("$unset") or {}):
                    doc.pop(key, None)
                for key, value in (update.get("$inc") or {}).items():
                    doc[key] = doc.get(key, 0) + value
                return SimpleNamespace(matched_count=1, modified_count=1)
        if upsert:
            doc = {k: v for k, v in query.items() if not isinstance(v, dict)}
            doc.update(copy.deepcopy(update.get("$setOnInsert") or {}))
            doc.update(copy.deepcopy(update.get("$set") or {}))
            self.docs.append(doc)
            return SimpleNamespace(matched_count=0, modified_count=0, upserted_id=1)
        return SimpleNamespace(matched_count=0, modified_count=0)

    async def delete_one(self, query):
        before = len(self.docs)
        self.docs = [d for d in self.docs if not _matches(d, query)]
        return SimpleNamespace(deleted_count=before - len(self.docs))

    async def count_documents(self, query):
        return sum(1 for d in self.docs if _matches(d, query))


class FakeDB:
    def __init__(self):
        self.subscribers = FakeCollection("subscribers")
        self.campaigns = FakeCollection("campaigns")
        self.campaign_deliveries = FakeCollection("campaign_deliveries")


@pytest.fixture()
def mail(monkeypatch):
    fake = FakeDB()
    monkeypatch.setattr(embz_mail, "db", fake)
    monkeypatch.setattr(embz_mail, "get_settings", AsyncMock(return_value=copy.deepcopy(DEFAULT_SETTINGS)))
    monkeypatch.delenv("VERCEL_ENV", raising=False)
    sent = []

    async def fake_send(**kwargs):
        sent.append(kwargs)
        return f"msg-{len(sent)}"

    monkeypatch.setattr(embz_mail.emailer, "send_email", fake_send)
    monkeypatch.setattr(embz_mail.emailer, "email_configured", lambda: True)
    monkeypatch.setattr(embz_mail.emailer, "email_provider", lambda: "resend")
    return fake, sent


def token_from(url):
    return parse_qs(urlparse(url).query)["token"][0]


def test_double_opt_in_confirm_then_unsubscribe(mail):
    fake, sent = mail
    result = run(embz_mail.subscribe_email("Fan@Example.com", "drop-alert", "https://embz.example"))
    assert result["status"] == "pending" and result["confirmation"] == "sent"
    doc = fake.subscribers.docs[0]
    assert doc["email"] == "fan@example.com" and doc["status"] == "pending"
    # Only hashes at rest — plaintext tokens appear solely in the email.
    confirm_url = re.search(r"https://embz\.example/api/confirm\?token=[^\"< ]+", sent[0]["html"]).group(0)
    token = token_from(confirm_url)
    assert token not in str(doc)
    assert doc["confirm_token_hash"] == embz_mail._token_hash(token)
    assert sent[0]["headers"]["List-Unsubscribe-Post"] == "List-Unsubscribe=One-Click"

    confirmed = run(embz_mail.confirm_token(token))
    assert confirmed["status"] == "confirmed"
    assert fake.subscribers.docs[0]["status"] == "confirmed"
    # Re-subscribing a confirmed address does not downgrade or re-email.
    again = run(embz_mail.subscribe_email("fan@example.com", "drop-alert", "https://embz.example"))
    assert again["confirmation"] == "already_confirmed" and len(sent) == 1

    unsub_url = re.search(r"https://embz\.example/api/unsubscribe\?token=[^\"< ]+", sent[0]["html"]).group(0)
    out = run(embz_mail.unsubscribe_token(token_from(unsub_url)))
    assert out["status"] == "unsubscribed"
    assert fake.subscribers.docs[0]["status"] == "unsubscribed"
    with pytest.raises(HTTPException):
        run(embz_mail.confirm_token("not-a-token"))


def test_subscribe_without_provider_stores_pending_never_claims(mail, monkeypatch):
    fake, sent = mail
    monkeypatch.setattr(embz_mail.emailer, "email_configured", lambda: False)
    result = run(embz_mail.subscribe_email("a@example.com", "vault", "https://embz.example"))
    assert result["status"] == "pending"
    assert result["confirmation"] == "pending_configuration"
    assert fake.subscribers.docs[0]["status"] == "pending"
    assert sent == []


def seed_subscribers(fake):
    fake.subscribers.docs = [
        {"email": "one@example.com", "status": "confirmed", "source": "drop-alert"},
        {"email": "two@example.com", "status": "confirmed", "source": "drop-alert"},
        {"email": "pending@example.com", "status": "pending"},
        {"email": "gone@example.com", "status": "unsubscribed"},
        {"email": "legacy@example.com"},  # pre-EMBZ-Mail row: never confirmed here
    ]


def test_campaign_only_confirmed_and_resume_dedupes(mail):
    fake, sent = mail
    seed_subscribers(fake)
    campaign = run(embz_mail.create_email_campaign(
        embz_mail.CampaignIn(subject="Drop 01", preheader="First look", body="# It's here\n\n**Heavyweight** tee.")))
    result = run(embz_mail.send_email_campaign(campaign["id"], "https://embz.example", batch_size=1))
    assert result["status"] == "sent" and result["counts"]["sent"] == 2
    assert sorted(s["to"][0] for s in sent) == ["one@example.com", "two@example.com"]
    assert all("Unsubscribe" in s["html"] and "List-Unsubscribe" in s["headers"] for s in sent)
    assert all(s["idempotency_key"].startswith(f"campaign-{campaign['id']}-") for s in sent)
    # Footer unsubscribe token is live for the recipient.
    unsub = re.search(r"https://embz\.example/api/unsubscribe\?token=[^\"< ]+", sent[0]["html"]).group(0)
    assert run(embz_mail.unsubscribe_token(token_from(unsub)))["status"] == "unsubscribed"

    sent.clear()
    again = run(embz_mail.send_email_campaign(campaign["id"], "https://embz.example"))
    assert again["counts"] == {"sent": 2, "failed": 0, "skipped": 1}  # one unsubscribed, one already sent
    assert sent == []
    assert len(fake.campaign_deliveries.docs) == 2


def test_campaign_failed_delivery_retries_on_resume(mail, monkeypatch):
    fake, sent = mail
    seed_subscribers(fake)
    campaign = run(embz_mail.create_email_campaign(
        embz_mail.CampaignIn(subject="Drop", body="Hello")))
    calls = {"n": 0}

    async def flaky(**kwargs):
        calls["n"] += 1
        if kwargs["to"] == ["one@example.com"] and calls["n"] <= 2:
            raise HTTPException(502, "Failed to send email")
        sent.append(kwargs)
        return "msg-ok"

    monkeypatch.setattr(embz_mail.emailer, "send_email", flaky)
    first = run(embz_mail.send_email_campaign(campaign["id"], "https://embz.example"))
    assert first["status"] == "failed" and first["counts"]["failed"] == 1
    second = run(embz_mail.send_email_campaign(campaign["id"], "https://embz.example"))
    assert second["status"] == "sent" and second["counts"] == {"sent": 2, "failed": 0, "skipped": 1}
    delivery = next(d for d in fake.campaign_deliveries.docs if d["email"] == "one@example.com")
    assert delivery["attempts"] == 2 and delivery["status"] == "sent"


def test_campaign_preview_hard_block(mail, monkeypatch):
    fake, sent = mail
    seed_subscribers(fake)
    campaign = run(embz_mail.create_email_campaign(
        embz_mail.CampaignIn(subject="Drop", body="Hello")))
    monkeypatch.setenv("VERCEL_ENV", "preview")
    with pytest.raises(HTTPException) as raised:
        run(embz_mail.send_email_campaign(campaign["id"], "https://embz.example"))
    assert raised.value.status_code == 503
    assert sent == [] and fake.campaign_deliveries.docs == []


def test_subscriber_stats_counts_legacy_as_pending(mail):
    fake, _ = mail
    seed_subscribers(fake)
    stats = run(embz_mail.subscriber_stats())
    assert stats["total"] == 5
    assert stats["confirmed"] == 2 and stats["pending"] == 2 and stats["unsubscribed"] == 1
    assert stats["mailchimp"] == {"optional_legacy": True}


# ---------------------------------------------------------------- providers
class FakeResponse:
    def __init__(self, status_code=200, body=None):
        self.status_code = status_code
        self._body = body or {"id": "provider-1"}

    def json(self):
        return self._body


def capture_provider(monkeypatch, response=None):
    captured = {}

    class FakeClient:
        def __init__(self, *a, **kw):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *a):
            return False

        async def post(self, url, headers=None, json=None):
            captured.update(url=url, headers=headers, json=json)
            return response or FakeResponse()

    monkeypatch.setattr(emailer.httpx, "AsyncClient", FakeClient)
    monkeypatch.delenv("VERCEL_ENV", raising=False)
    return captured


def clear_provider_env(monkeypatch):
    for name in ("RESEND_API_KEY", "BREVO_API_KEY", "EMERGENT_EMAIL_KEY", "EMBZ_EMAIL_FROM"):
        monkeypatch.delenv(name, raising=False)


def test_resend_payload_and_priority(monkeypatch):
    clear_provider_env(monkeypatch)
    monkeypatch.setenv("RESEND_API_KEY", "fixture")
    monkeypatch.setenv("BREVO_API_KEY", "fixture")
    monkeypatch.setenv("EMBZ_EMAIL_FROM", "EMBZ <hello@embz.example>")
    captured = capture_provider(monkeypatch)
    assert emailer.email_provider() == "resend"
    run(emailer.send_email(to=["a@example.com"], subject="Hi", html="<p>Hello</p>", text="Hello",
                           from_name="EMBZ", reply_to="support@embz.example",
                           idempotency_key="k1", headers={"List-Unsubscribe": "<https://embz.example/api/unsubscribe?token=x>"}))
    assert captured["url"] == "https://api.resend.com/emails"
    assert captured["headers"]["Idempotency-Key"] == "k1"
    assert captured["json"]["from"] == "EMBZ <hello@embz.example>"
    assert captured["json"]["reply_to"] == "support@embz.example"
    assert "List-Unsubscribe" in captured["json"]["headers"]


def test_brevo_payload(monkeypatch):
    clear_provider_env(monkeypatch)
    monkeypatch.setenv("BREVO_API_KEY", "fixture")
    monkeypatch.setenv("EMBZ_EMAIL_FROM", "hello@embz.example")
    captured = capture_provider(monkeypatch, FakeResponse(201, {"messageId": "brevo-1"}))
    assert emailer.email_provider() == "brevo"
    message_id = run(emailer.send_email(to=["a@example.com"], subject="Hi", html="<p>Hello</p>",
                                        text="Hello", from_name="EMBZ", idempotency_key="k2"))
    assert message_id == "brevo-1"
    assert captured["url"] == "https://api.brevo.com/v3/smtp/email"
    assert captured["json"]["sender"] == {"name": "EMBZ", "email": "hello@embz.example"}
    assert captured["json"]["to"] == [{"email": "a@example.com"}]
    assert captured["json"]["headers"]["X-Idempotency-Key"] == "k2"


def test_key_without_from_address_is_not_configured(monkeypatch):
    clear_provider_env(monkeypatch)
    monkeypatch.setenv("RESEND_API_KEY", "fixture")
    assert emailer.email_provider() is None
    with pytest.raises(HTTPException) as raised:
        run(emailer.send_email(to=["a@example.com"], subject="Hi", html="<p>Hello</p>", from_name="EMBZ"))
    assert raised.value.status_code == 503
    # Emergent legacy still works without a from address.
    monkeypatch.setenv("EMERGENT_EMAIL_KEY", "fixture")
    assert emailer.email_provider() == "emergent"
