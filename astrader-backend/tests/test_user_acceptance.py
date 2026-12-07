import asyncio
from types import SimpleNamespace
from unittest.mock import MagicMock

from app.routers import users


def test_accept_terms_requests_updated_profile_row(monkeypatch):
    query = MagicMock()
    query.eq.return_value = query

    table = MagicMock()
    table.update.return_value = query
    supabase = MagicMock()
    supabase.table.return_value = table

    async def execute_update(builder):
        returning = table.update.call_args.kwargs.get("returning")
        rows = [{"id": "user-uuid"}] if returning == "representation" else []
        return SimpleNamespace(data=rows)

    monkeypatch.setattr(users, "supabase", supabase)
    monkeypatch.setattr(users, "sb", execute_update)
    monkeypatch.setattr(users, "invalidate_user_profile", MagicMock())

    result = asyncio.run(users.accept_terms({"id": "user-uuid"}))

    assert result["success"] is True
    table.update.assert_called_once()
    assert table.update.call_args.kwargs["returning"] == "representation"
