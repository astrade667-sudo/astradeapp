"""Admin per-user statement + trade log (design Piece 2)."""
from unittest.mock import patch, MagicMock, AsyncMock
from fastapi.testclient import TestClient


def _client(monkeypatch_admin):
    from app.main import app
    from app.core.auth import get_admin_user
    app.dependency_overrides[get_admin_user] = lambda: {"id": "admin-1", "role": "admin"}
    return TestClient(app)


class TestStatementEndpoint:
    def test_reconciled_account_reports_ok(self):
        client = _client(True)
        ledger_rows = [
            {"transaction_type": "deposit", "amount": 10000, "balance_before": 0,
             "balance_after": 10000, "description": "d", "reference_id": None,
             "created_at": "t1"},
            {"transaction_type": "trade_sell", "amount": 2300, "balance_before": 10000,
             "balance_after": 12300, "description": "GOLD", "reference_id": None,
             "created_at": "t2"},
        ]
        with patch("app.routers.admin.sb", new=AsyncMock(return_value=MagicMock(data=ledger_rows))), \
             patch("app.routers.admin._fetch_user_balance", new=AsyncMock(return_value=12300)), \
             patch("app.routers.admin._fetch_user_trades", new=AsyncMock(return_value=([], []))):
            r = client.get("/api/admin/users/u-1/statement")
        assert r.status_code == 200
        body = r.json()
        assert body["reconciliation"]["is_reconciled"] is True
        assert len(body["timeline"]) == 2

    def test_tampered_account_reports_break(self):
        client = _client(True)
        ledger_rows = [
            {"transaction_type": "deposit", "amount": 10000, "balance_before": 0,
             "balance_after": 10000, "description": "d", "reference_id": None,
             "created_at": "t1"},
        ]
        with patch("app.routers.admin.sb", new=AsyncMock(return_value=MagicMock(data=ledger_rows))), \
             patch("app.routers.admin._fetch_user_balance", new=AsyncMock(return_value=500000)), \
             patch("app.routers.admin._fetch_user_trades", new=AsyncMock(return_value=([], []))):
            r = client.get("/api/admin/users/u-1/statement")
        assert r.json()["reconciliation"]["is_reconciled"] is False
        assert r.json()["reconciliation"]["first_break_at"] == "endpoint"

    def test_unknown_user_returns_404(self):
        client = _client(True)
        # The existence check (`_ensure_user_exists`) queries via `sb` first;
        # an empty result means no matching user_profiles row.
        with patch("app.routers.admin.sb", new=AsyncMock(return_value=MagicMock(data=[]))), \
             patch("app.routers.admin._fetch_user_balance", new=AsyncMock(return_value=0)), \
             patch("app.routers.admin._fetch_user_trades", new=AsyncMock(return_value=([], []))):
            r = client.get("/api/admin/users/unknown-user/statement")
        assert r.status_code == 404


class TestTradesEndpoint:
    def test_trades_endpoint_returns_closed_trade(self):
        client = _client(True)
        hist_docs = [
            {"symbol": "GOLD", "exchange": "MCX", "side": "BUY", "quantity": 10,
             "entry_price": 5000.0, "exit_price": 5100.0, "pnl": 1000.0,
             "opened_at": "t1", "closed_at": "t2"},
        ]
        with patch("app.routers.admin.sb", new=AsyncMock(return_value=MagicMock(data=[{"id": "u-1"}]))), \
             patch("app.routers.admin._fetch_user_trades", new=AsyncMock(return_value=([], hist_docs))):
            r = client.get("/api/admin/users/u-1/trades")
        assert r.status_code == 200
        body = r.json()
        assert len(body["trades"]) == 1
        trade = body["trades"][0]
        assert trade["symbol"] == "GOLD"
        assert trade["pnl"] == 1000.0
        assert trade["status"] == "closed"
