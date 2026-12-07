"""
Market data and trading calculations.
"""

import random
from typing import Dict, Any

# Simulated market data
MARKET_DATA: Dict[str, Dict[str, Any]] = {
    "MCX:GOLD": {"name": "Gold", "price": 62500.0, "change": 150.0},
    "MCX:SILVER": {"name": "Silver", "price": 74200.0, "change": -120.0},
    "MCX:CRUDEOIL": {"name": "Crude Oil", "price": 6450.0, "change": 85.0},
    "MCX:NATURALGAS": {"name": "Natural Gas", "price": 245.0, "change": -5.0},
    "MCX:COPPER": {"name": "Copper", "price": 785.0, "change": 12.0},
    "FOREX:USDINR": {"name": "USD/INR", "price": 83.25, "change": 0.15},
    "FOREX:EURINR": {"name": "EUR/INR", "price": 90.45, "change": -0.25},
    "FOREX:GBPINR": {"name": "GBP/INR", "price": 105.75, "change": 0.50},
    "FOREX:JPYINR": {"name": "JPY/INR", "price": 0.56, "change": 0.01},
}


def get_market_price(symbol: str) -> float:
    """
    Get current market price with random fluctuation.

    Args:
        symbol: The market symbol (e.g., "MCX:GOLD")

    Returns:
        Current price with small random fluctuation
    """
    if symbol in MARKET_DATA:
        base_price = MARKET_DATA[symbol]["price"]
        # Add small random fluctuation (±0.5%)
        fluctuation = random.uniform(-0.5, 0.5) / 100
        return round(base_price * (1 + fluctuation), 2)
    return 0.0


def calculate_margin(symbol: str, quantity: int, price: float, position_type: str) -> float:
    """
    Calculate margin requirement for a position.

    Args:
        symbol: The market symbol
        quantity: Number of units
        price: Price per unit
        position_type: "INTRADAY" or "CARRY_FORWARD"

    Returns:
        Required margin amount
    """
    if position_type == "INTRADAY":
        margin_percent = 0.20  # 20% for intraday
    else:
        margin_percent = 0.50  # 50% for carry forward
    return quantity * price * margin_percent


def get_instrument_info(symbol: str) -> dict:
    """
    Get full instrument information.

    Args:
        symbol: The market symbol

    Returns:
        Dict with name, price, change, and change_percent
    """
    if symbol not in MARKET_DATA:
        return {}

    data = MARKET_DATA[symbol]
    base_price = data["price"]
    change = data["change"]
    change_percent = round((change / base_price) * 100, 2)

    return {
        "symbol": symbol,
        "name": data["name"],
        "price": get_market_price(symbol),
        "change": change,
        "change_percent": change_percent
    }
