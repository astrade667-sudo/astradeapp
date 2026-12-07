# app/models/statement.py
from typing import Optional
from pydantic import BaseModel


class LedgerEntry(BaseModel):
    kind: str = "ledger"
    transaction_type: str
    amount: float
    balance_before: float
    balance_after: float
    description: str
    reference_id: Optional[str] = None
    created_at: str


class TradeEntry(BaseModel):
    kind: str = "trade"
    symbol: str
    exchange: str
    side: str
    quantity: int
    entry_price: float
    exit_price: Optional[float] = None
    pnl: Optional[float] = None
    status: str
    opened_at: Optional[str] = None
    closed_at: Optional[str] = None


class ReconciliationSummary(BaseModel):
    is_reconciled: bool
    first_break_at: Optional[str] = None
    expected_balance: float
    actual_balance: float
    delta: float
    note: Optional[str] = None


class StatementResponse(BaseModel):
    user_id: str
    timeline: list[dict]          # merged ledger+trade entries, time-ordered
    reconciliation: ReconciliationSummary


class TradesResponse(BaseModel):
    user_id: str
    trades: list[TradeEntry]
    total: int
    page: int
    page_size: int
