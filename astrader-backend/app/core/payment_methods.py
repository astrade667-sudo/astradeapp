"""Shape the platform payment settings into what the deposit modal renders.

This module is a whitelist by construction: it names every field it emits, so a
disabled method contributes nothing and no unrelated platform setting (brokerage
rates, margin requirements) can reach a user even if it is passed in.
"""

PAYMENT_SETTING_KEYS = [
    "payment_qr_enabled",
    "payment_qr_image",
    "payment_qr_payee_name",
    "payment_usdt_enabled",
    "payment_usdt_qr_image",
    "payment_usdt_network",
    "payment_usdt_wallet_address",
    "payment_upi_enabled",
    "payment_upi_id",
    "payment_upi_payee_name",
    "payment_bank_enabled",
    "payment_bank_account_name",
    "payment_bank_account_number",
    "payment_bank_ifsc",
    "payment_bank_name",
]


def _is_on(settings: dict, key: str) -> bool:
    return str(settings.get(key, "")).strip().lower() == "true"


def _text(settings: dict, key: str) -> str:
    return settings.get(key) or ""


def build_payment_methods(settings: dict) -> list[dict]:
    """Return the enabled payment methods, in a fixed display order."""
    methods: list[dict] = []

    if _is_on(settings, "payment_qr_enabled"):
        methods.append({
            "id": "qr_scan",
            "label": "Scan QR",
            "image": _text(settings, "payment_qr_image"),
            "payee_name": _text(settings, "payment_qr_payee_name"),
        })

    if (
        _is_on(settings, "payment_usdt_enabled")
        and _text(settings, "payment_usdt_qr_image")
        and _text(settings, "payment_usdt_network")
    ):
        methods.append({
            "id": "usdt",
            "label": "USDT",
            "image": _text(settings, "payment_usdt_qr_image"),
            "network": _text(settings, "payment_usdt_network"),
            "wallet_address": _text(settings, "payment_usdt_wallet_address"),
        })

    if _is_on(settings, "payment_upi_enabled"):
        methods.append({
            "id": "upi",
            "label": "UPI ID",
            "upi_id": _text(settings, "payment_upi_id"),
            "payee_name": _text(settings, "payment_upi_payee_name"),
        })

    if _is_on(settings, "payment_bank_enabled"):
        methods.append({
            "id": "bank",
            "label": "Bank Transfer",
            "account_name": _text(settings, "payment_bank_account_name"),
            "account_number": _text(settings, "payment_bank_account_number"),
            "ifsc": _text(settings, "payment_bank_ifsc"),
            "bank_name": _text(settings, "payment_bank_name"),
        })

    return methods
