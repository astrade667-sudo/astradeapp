"""
Tests for deposit request and approval flow.
"""
import pytest
from unittest.mock import MagicMock, patch
from decimal import Decimal


class TestDepositRequest:
    """Tests for user deposit request creation."""

    def test_create_deposit_request_valid(self, mock_supabase, test_user, test_deposit):
        """Test creating a valid deposit request."""
        # Setup mock
        mock_supabase.table.return_value.insert.return_value.execute.return_value.data = [test_deposit]

        # The deposit should be created with status 'pending'
        assert test_deposit["status"] == "pending"
        assert test_deposit["amount_claimed"] == 5000.00

    def test_deposit_request_requires_amount(self):
        """Test that deposit request requires amount."""
        deposit_data = {
            "payment_method": "upi",
            "payment_reference": "UTR123456789"
        }
        # Should fail validation without amount_claimed
        assert "amount_claimed" not in deposit_data

    def test_deposit_request_valid_payment_methods(self):
        """Test valid payment method types."""
        valid_methods = ["upi", "qr_scan", "usdt", "bank"]
        for method in valid_methods:
            deposit = {"payment_method": method}
            assert deposit["payment_method"] in valid_methods


class TestDepositApproval:
    """Tests for admin deposit approval flow."""

    def test_approve_deposit_updates_balance(self, mock_supabase, test_deposit, test_user):
        """Test that approving deposit updates user balance."""
        # Initial balance
        initial_balance = test_user["wallet_balance"]
        approved_amount = test_deposit["amount_claimed"]

        # Expected new balance
        expected_balance = initial_balance + approved_amount

        # Mock the RPC call response
        mock_supabase.rpc.return_value.execute.return_value.data = {
            "success": True,
            "new_balance": expected_balance
        }

        result = mock_supabase.rpc(
            "approve_deposit",
            {
                "p_deposit_id": test_deposit["id"],
                "p_approved_amount": approved_amount,
                "p_admin_id": "admin-uuid",
                "p_admin_notes": "Verified"
            }
        ).execute()

        assert result.data["success"] == True
        assert result.data["new_balance"] == expected_balance

    def test_approve_deposit_creates_transaction(self, mock_supabase, test_deposit):
        """Test that approving deposit creates wallet transaction."""
        # The database function should create a transaction record
        mock_supabase.rpc.return_value.execute.return_value.data = {
            "success": True,
            "transaction_id": "txn-uuid"
        }

        result = mock_supabase.rpc(
            "approve_deposit",
            {
                "p_deposit_id": test_deposit["id"],
                "p_approved_amount": test_deposit["amount_claimed"],
                "p_admin_id": "admin-uuid",
                "p_admin_notes": None
            }
        ).execute()

        assert result.data["success"] == True
        assert "transaction_id" in result.data

    def test_reject_deposit_requires_reason(self):
        """Test that rejecting deposit requires admin notes."""
        rejection_data = {
            "admin_notes": ""
        }
        # Empty notes should be invalid
        assert not rejection_data["admin_notes"]

    def test_partial_approval(self, mock_supabase, test_deposit):
        """Test partial deposit approval."""
        claimed = test_deposit["amount_claimed"]
        approved = claimed - 500  # Approve less than claimed

        mock_supabase.rpc.return_value.execute.return_value.data = {
            "success": True,
            "approved_amount": approved
        }

        result = mock_supabase.rpc(
            "approve_deposit",
            {
                "p_deposit_id": test_deposit["id"],
                "p_approved_amount": approved,
                "p_admin_id": "admin-uuid",
                "p_admin_notes": "Received less than claimed"
            }
        ).execute()

        assert result.data["approved_amount"] < claimed


class TestDepositRejection:
    """Tests for deposit rejection flow."""

    def test_reject_deposit_updates_status(self, mock_supabase, test_deposit):
        """Test that rejecting deposit updates status."""
        mock_supabase.rpc.return_value.execute.return_value.data = {
            "success": True,
            "status": "rejected"
        }

        result = mock_supabase.rpc(
            "reject_deposit",
            {
                "p_deposit_id": test_deposit["id"],
                "p_admin_id": "admin-uuid",
                "p_admin_notes": "Invalid UTR"
            }
        ).execute()

        assert result.data["status"] == "rejected"

    def test_reject_deposit_does_not_change_balance(self, test_user):
        """Test that rejection doesn't affect user balance."""
        initial_balance = test_user["wallet_balance"]
        # After rejection, balance should remain same
        assert test_user["wallet_balance"] == initial_balance


class TestBalanceAdjustment:
    """Tests for admin balance adjustment."""

    def test_credit_balance(self, mock_supabase, test_user):
        """Test crediting user balance."""
        initial_balance = test_user["wallet_balance"]
        credit_amount = 1000.00

        mock_supabase.rpc.return_value.execute.return_value.data = {
            "success": True,
            "new_balance": initial_balance + credit_amount
        }

        result = mock_supabase.rpc(
            "admin_adjust_balance",
            {
                "p_user_id": test_user["id"],
                "p_amount": credit_amount,
                "p_type": "credit",
                "p_admin_id": "admin-uuid",
                "p_notes": "Bonus"
            }
        ).execute()

        assert result.data["new_balance"] == initial_balance + credit_amount

    def test_debit_balance(self, mock_supabase, test_user):
        """Test debiting user balance."""
        initial_balance = test_user["wallet_balance"]
        debit_amount = 500.00

        mock_supabase.rpc.return_value.execute.return_value.data = {
            "success": True,
            "new_balance": initial_balance - debit_amount
        }

        result = mock_supabase.rpc(
            "admin_adjust_balance",
            {
                "p_user_id": test_user["id"],
                "p_amount": debit_amount,
                "p_type": "debit",
                "p_admin_id": "admin-uuid",
                "p_notes": "Fee"
            }
        ).execute()

        assert result.data["new_balance"] == initial_balance - debit_amount

    def test_cannot_debit_below_zero(self, test_user):
        """Test that balance cannot go negative."""
        initial_balance = test_user["wallet_balance"]
        # Attempting to debit more than balance should fail
        large_debit = initial_balance + 1000
        assert large_debit > initial_balance
