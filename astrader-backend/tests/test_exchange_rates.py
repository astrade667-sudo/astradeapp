import asyncio
from datetime import datetime, timezone
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest

from app.core.exchange_rates import (
    UsdtInrQuote,
    convert_usdt_to_inr,
    parse_usdt_inr_rate,
)
from app.models.deposit import DepositRequestCreate
from app.routers import deposits


def test_usdt_conversion_rounds_half_up_to_whole_rupees():
    assert convert_usdt_to_inr(Decimal("1.005"), Decimal("100")) == Decimal("101")
    assert convert_usdt_to_inr(Decimal("1.004"), Decimal("100")) == Decimal("100")


def test_quote_parser_rounds_to_stored_rate_precision():
    assert parse_usdt_inr_rate({
        "tether": {"inr": "92.670000005"}
    }) == Decimal("92.67000001")


def test_quote_parser_rejects_missing_or_non_positive_rate():
    for payload in ({}, {"tether": {"inr": "0"}}):
        with pytest.raises(ValueError):
            parse_usdt_inr_rate(payload)


def test_usdt_deposit_persists_server_rate_and_rounded_inr(monkeypatch):
    settings_query = object()
    insert_query = object()
    settings_table = MagicMock()
    deposit_table = MagicMock()
    settings_table.select.return_value.in_.return_value = settings_query
    deposit_table.insert.return_value = insert_query

    supabase_client = MagicMock()
    supabase_client.table.side_effect = lambda name: (
        settings_table if name == "platform_settings" else deposit_table
    )
    monkeypatch.setattr(deposits, "supabase", supabase_client)

    inserted_record = {
        "id": "deposit-id",
        "user_id": "user-id",
        "amount_claimed": "101",
        "payment_method": "usdt",
        "usdt_amount": "1.005",
        "exchange_rate_inr": "100",
        "exchange_rate_updated_at": "2025-01-01T00:00:00+00:00",
        "payment_reference": "transaction-hash",
        "payment_proof_url": None,
        "status": "pending",
        "approved_amount": None,
        "admin_notes": None,
        "created_at": "2025-01-01T00:00:00Z",
        "reviewed_at": None,
        "reviewed_by": None,
    }

    async def fake_sb(query):
        if query is settings_query:
            return SimpleNamespace(data=[
                {"setting_key": "payment_usdt_enabled", "setting_value": "true"},
                {"setting_key": "payment_usdt_qr_image", "setting_value": "qr"},
                {"setting_key": "payment_usdt_network", "setting_value": "TRC20"},
            ])
        assert query is insert_query
        return SimpleNamespace(data=[inserted_record])

    async def fake_quote(*, force_refresh=False):
        assert force_refresh is True
        return UsdtInrQuote(
            rate=Decimal("100"),
            fetched_at=datetime(2025, 1, 1, tzinfo=timezone.utc),
        )

    monkeypatch.setattr(deposits, "sb", fake_sb)
    monkeypatch.setattr(deposits, "get_usdt_inr_quote", fake_quote)

    request = DepositRequestCreate(
        usdt_amount=Decimal("1.005"),
        payment_method="usdt",
        payment_reference="transaction-hash",
    )
    result = asyncio.run(deposits.create_deposit_request(
        request,
        current_user={"id": "user-id"},
    ))

    inserted_values = deposit_table.insert.call_args.args[0]
    assert inserted_values["amount_claimed"] == "101"
    assert inserted_values["usdt_amount"] == "1.005"
    assert inserted_values["exchange_rate_inr"] == "100"
    assert inserted_values["exchange_rate_updated_at"] == "2025-01-01T00:00:00+00:00"
    assert result["amount_claimed"] == "101"
