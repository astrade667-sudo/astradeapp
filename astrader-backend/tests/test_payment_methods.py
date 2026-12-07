from app.core.payment_methods import build_payment_methods
from app.models.deposit import DepositRequestCreate


def test_usdt_payment_method_includes_wallet_qr_and_network_when_enabled():
    methods = build_payment_methods({
        "payment_usdt_enabled": "true",
        "payment_usdt_qr_image": "data:image/png;base64,abc",
        "payment_usdt_network": "TRC20",
        "payment_usdt_wallet_address": "TExampleWallet",
    })

    assert methods == [{
        "id": "usdt",
        "label": "USDT",
        "image": "data:image/png;base64,abc",
        "network": "TRC20",
        "wallet_address": "TExampleWallet",
    }]


def test_usdt_method_is_not_returned_without_qr_or_network():
    assert build_payment_methods({
        "payment_usdt_enabled": "true",
        "payment_usdt_qr_image": "data:image/png;base64,abc",
    }) == []


def test_deposit_request_accepts_usdt_and_requires_transaction_reference():
    deposit = DepositRequestCreate(
        usdt_amount=25,
        payment_method="usdt",
        payment_reference="blockchain-transaction-hash",
    )

    assert deposit.payment_method == "usdt"
    assert deposit.payment_reference == "blockchain-transaction-hash"
