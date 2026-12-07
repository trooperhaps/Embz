import copy

from fastapi import HTTPException

from core import db, now_iso

DEFAULT_SETTINGS = {
    "brand": {
        "name": "EMBZ",
        "slogan": "Street-born. Atelier-finished.",
        "manifesto": "We cut for the ones who move first. Limited runs, heavyweight fabrics, no restocks without reason.",
        "support_email": "",
        "logo_text": "EMBZ",
        "announcement": "FREE SHIPPING OVER THE THRESHOLD // NEW DROPS ANNOUNCED HERE FIRST",
        "instagram_handle": "",
    },
    "hero": {
        "eyebrow": "DROP 01 // CURRENT SEASON",
        "headline": "WEAR THE CITY LOUD",
        "tagline": "Custom-designed streetwear engineered for presence. Every piece cut in small batches.",
        "cta_label": "ENTER THE DROP",
        "image_url": "https://images.unsplash.com/photo-1559697242-a465f2578a95?crop=entropy&cs=srgb&fm=jpg&q=85&w=1400",
        "ticker": "LIMITED RUN // HEAVYWEIGHT COTTON // NO RESTOCKS // SHIPPED WORLDWIDE",
        "marquee_speed": 30,
        "show_countdown": False,
        "countdown_to": "",
    },
    "motion": {
        "game_mode": True,
        "custom_cursor": True,
        "tilt_cards": True,
        "grain_overlay": True,
        "magnetic_buttons": True,
        "page_transitions": True,
        "scroll_reveals": True,
        "glitch_headline": True,
        "reduced_motion_respect": True,
    },
    "theme": {
        "accent": "#FF3B30",
        "secondary_accent": "#00F0FF",
        "highlight": "#FFB800",
        "mode": "dark",
    },
    "commerce": {
        "currency": "usd",
        "pod_markup": 2.5,
        "shipping_flat_cents": 800,
        "free_shipping_threshold_cents": 15000,
        "shipping_countries": ["US", "CA", "GB", "IE", "AU", "NZ", "DE", "FR", "NL", "ES", "IT", "SE", "ZA"],
        "default_sizes": ["XS", "S", "M", "L", "XL", "XXL"],
        "low_stock_threshold": 5,
        "allow_backorder": False,
        "max_qty_per_item": 10,
        "show_compare_price": True,
        "show_stock_badges": True,
        "collect_phone": False,
    },
    "seo": {
        "title": "EMBZ — Street-Inspired Fashion",
        "description": "Custom-designed street-inspired clothing in limited drops.",
        "keywords": "streetwear, fashion, hoodies, tees, limited drop",
    },
    "ai": {
        "provider": "openai",
        "model": "gpt-5.4",
        "autonomy": "copilot",
        "persona": "Creative director, growth marketer and operations lead for a street-inspired fashion brand.",
        "tone": "confident, sharp, street-smart, never cheesy",
        "custom_api_key": "",
        "image_style": "editorial streetwear product photography, studio lighting, dark seamless background",
        "auto_publish_products": False,
        "use_brand_logo": True,
        "logo_position": "auto",
        "brand_check": "warn",
    },
    "social": {
        "instagram": "", "tiktok": "", "x": "", "facebook": "", "youtube": "", "pinterest": "",
        "snapchat": "", "threads": "", "discord": "", "whatsapp": "", "linkedin": "", "website_press": "",
    },
    "local_media": [],
    "pod": {
        "printful": {"enabled": False, "auto_confirm": True},
        "printify": {"enabled": False, "api_key": "", "shop_id": ""},
        "printdoors": {"enabled": False, "account_email": ""},
        "yoycol": {"enabled": False, "store_name": ""},
        "merchize": {"enabled": False, "store_url": ""},
        "gelato": {"enabled": False, "api_key": ""},
        "gooten": {"enabled": False, "api_key": ""},
        "custom": {"enabled": False, "name": "", "api_base": "", "api_key": ""},
    },
    "mailchimp": {
        "enabled": True,
        "list_id": "",
        "tag": "drop-alert",
        "double_opt_in": True,
        "reply_to": "",
    },
    "game": {
        "reward_enabled": True,
        "reward_percent": 15,
        "reward_days_valid": 7,
    },
    "rewards": {
        "enabled": True,
        "max_stack_percent": 50,
        "cashback_percent": 5,
        "days_valid": 30,
        "tiers": [
            {"id": "p5", "label": "5% off", "kind": "percent", "value": 5, "xp": 2500},
            {"id": "ship", "label": "Free shipping", "kind": "free_shipping", "value": 0, "xp": 3000},
            {"id": "p10", "label": "10% off", "kind": "percent", "value": 10, "xp": 5000},
            {"id": "p15", "label": "15% off", "kind": "percent", "value": 15, "xp": 8000},
            {"id": "p20", "label": "20% off", "kind": "percent", "value": 20, "xp": 10000},
        ],
    },
    "notifications": {
        "order_email": "",
        "customer_confirmation_email": True,
        "customer_shipped_email": True,
        "daily_brief": False,
        "low_stock_alerts": True,
    },
    "ai_features": {},
}

SECRET_FIELDS = [("ai", "custom_api_key")]


def merge(base: dict, override: dict) -> dict:
    out = copy.deepcopy(base)
    for k, v in (override or {}).items():
        if isinstance(v, dict) and isinstance(out.get(k), dict) and k != "ai_features":
            out[k] = merge(out[k], v)
        else:
            out[k] = v
    return out


async def get_settings() -> dict:
    doc = await db.settings.find_one({"key": "store"}, {"_id": 0})
    return merge(DEFAULT_SETTINGS, (doc or {}).get("data", {}))


async def save_settings(data: dict) -> dict:
    data = copy.deepcopy(data)
    for section, value in data.items():
        if isinstance(DEFAULT_SETTINGS.get(section), dict) and not isinstance(value, dict):
            raise HTTPException(400, "Invalid settings section")
    for name, cfg in (data.get("pod") or {}).items():
        if not isinstance(cfg, dict) or ("api_key" in cfg and not isinstance(cfg["api_key"], str)):
            raise HTTPException(400, "Invalid print provider settings")
    if "custom_api_key" in data.get("ai", {}) and not isinstance(data["ai"]["custom_api_key"], str):
        raise HTTPException(400, "Invalid AI provider key")
    current = await get_settings()
    # Keep stored secrets when the client sends a masked value back.
    for sec, field in SECRET_FIELDS:
        if str(data.get(sec, {}).get(field, "")).startswith("••••"):
            data[sec][field] = current[sec][field]
    for name, cfg in (data.get("pod") or {}).items():
        if str(cfg.get("api_key", "")).startswith("••••"):
            cfg["api_key"] = current["pod"].get(name, {}).get("api_key", "")
    merged = merge(current, data)
    await db.settings.update_one({"key": "store"}, {"$set": {"data": merged, "updated_at": now_iso()}}, upsert=True)
    return merged


def mask(v: str) -> str:
    return "••••" if v else ""


def admin_view(s: dict) -> dict:
    s = copy.deepcopy(s)
    s["ai"]["custom_api_key"] = mask(s["ai"]["custom_api_key"])
    for cfg in s["pod"].values():
        if cfg.get("api_key"):
            cfg["api_key"] = mask(cfg["api_key"])
    return s


def public_view(s: dict) -> dict:
    public = {
        section: {key: s[section][key] for key in DEFAULT_SETTINGS[section]}
        for section in ("brand", "hero", "motion", "theme", "seo", "social", "game", "rewards")
    }
    return public | {
        "commerce": {k: s["commerce"][k] for k in ("currency", "shipping_flat_cents", "free_shipping_threshold_cents",
                                                    "default_sizes", "low_stock_threshold", "max_qty_per_item",
                                                    "show_compare_price", "show_stock_badges")},
        "ai_stylist": bool(s["ai_features"].get("smart_size_recommendation", True)),
    }
