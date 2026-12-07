"""Chain-continuity reconciliation (design Piece 4).

A user's ledger is honest iff each row's balance_before equals the previous
row's balance_after, and the last row's balance_after equals the live wallet
balance. Any break means money moved outside the ledger.
"""
from decimal import Decimal
from app.core.reconciliation import check_chain_continuity


def _row(before, after, at):
    return {"balance_before": before, "balance_after": after, "created_at": at}


def _unrec(before, after, at, amount):
    """An 'unreconciled' ledger row: amount != 0 is the tamper tripwire,
    amount == 0 is the benign zero-delta baseline marker."""
    return {
        "balance_before": before,
        "balance_after": after,
        "created_at": at,
        "transaction_type": "unreconciled",
        "amount": amount,
    }


class TestChainContinuity:
    def test_clean_chain_reconciles(self):
        rows = [
            _row(0, 10000, "t1"),      # deposit
            _row(10000, 12300, "t2"),  # trade win
            _row(12300, 12250, "t3"),  # brokerage
        ]
        r = check_chain_continuity(rows, current_balance=12250)
        assert r["is_reconciled"] is True
        assert r["first_break_at"] is None
        assert r["expected"] == Decimal("12250")

    def test_internal_break_flagged_at_that_row(self):
        rows = [
            _row(0, 10000, "t1"),
            _row(10000, 12300, "t2"),
            _row(99999, 100000, "t3"),  # before != prev after -> injected money
        ]
        r = check_chain_continuity(rows, current_balance=100000)
        assert r["is_reconciled"] is False
        assert r["first_break_at"] == "t3"

    def test_endpoint_mismatch_flagged(self):
        rows = [_row(0, 10000, "t1")]  # ledger says 10000...
        r = check_chain_continuity(rows, current_balance=500000)  # ...but live is 500000
        assert r["is_reconciled"] is False
        assert r["first_break_at"] == "endpoint"
        assert r["delta"] == Decimal("490000")

    def test_no_history_is_inconclusive_not_a_break(self):
        r = check_chain_continuity([], current_balance=0)
        assert r["is_reconciled"] is True
        assert r["note"] == "no_ledger_history"

    def test_first_row_opening_is_trusted(self):
        # Pre-ledger account whose first row starts mid-life; not a break.
        rows = [_row(25000, 26000, "t1"), _row(26000, 25950, "t2")]
        r = check_chain_continuity(rows, current_balance=25950)
        assert r["is_reconciled"] is True

    def test_tolerance_absorbs_sub_paisa_rounding(self):
        rows = [_row(0, 10000, "t1"), _row(Decimal("10000.004"), 10500, "t2")]
        r = check_chain_continuity(rows, current_balance=10500)
        assert r["is_reconciled"] is True


class TestTamperAndBaseline:
    def test_nonzero_unreconciled_row_flags_tamper(self):
        # Chain-continuous (before == prev after, after == live) but the tripwire
        # fired: a non-zero 'unreconciled' row means money moved out of band.
        rows = [
            _row(0, 10000, "t1"),                        # deposit
            _unrec(10000, 500000, "t2", amount=490000),  # tamper (+490000)
        ]
        r = check_chain_continuity(rows, current_balance=500000)
        assert r["is_reconciled"] is False
        assert r["first_break_at"] == "t2"

    def test_zero_amount_baseline_marker_is_not_a_tamper(self):
        # Clean chain ending in a zero-delta baseline marker: the marker is the
        # trusted opening cutoff, not a tamper.
        rows = [
            _row(0, 10000, "t1"),
            _row(10000, 12250, "t2"),
            _unrec(12250, 12250, "t3", amount=0),  # baseline marker
        ]
        r = check_chain_continuity(rows, current_balance=12250)
        assert r["is_reconciled"] is True
        assert r["first_break_at"] is None

    def test_baseline_cutoff_ignores_pre_epoch_internal_breaks(self):
        # Pre-011 account: a real internal break BEFORE the baseline marker must
        # be ignored (unjournaled historical brokerage), reconciling from the
        # marker's balance_after forward.
        rows = [
            _row(0, 10000, "t1"),
            _row(9000, 12000, "t2"),               # broken: 9000 != 10000
            _unrec(12000, 12000, "t3", amount=0),  # baseline marker (cutoff)
        ]
        r = check_chain_continuity(rows, current_balance=12000)
        assert r["is_reconciled"] is True
        assert r["first_break_at"] is None

    def test_tamper_after_baseline_is_caught(self):
        # A baseline gives a clean opening, but a post-baseline tamper is still
        # caught (and pre-baseline gaps stay ignored).
        rows = [
            _row(0, 10000, "t1"),
            _row(9000, 10000, "t2"),               # pre-baseline break (ignored)
            _unrec(10000, 10000, "t3", amount=0),  # baseline marker
            _unrec(10000, 50000, "t4", amount=40000),  # tamper (+40000)
        ]
        r = check_chain_continuity(rows, current_balance=50000)
        assert r["is_reconciled"] is False
        assert r["first_break_at"] == "t4"
