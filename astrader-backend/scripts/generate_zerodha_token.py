#!/usr/bin/env python3
"""
Zerodha Kite Connect Access Token Generator

This script helps you generate an access token for Zerodha Kite Connect API.
Access tokens are required to authenticate with Zerodha's market data APIs.

Usage:
    1. Make sure you have created a Kite Connect app at https://developers.kite.trade/
    2. Add your API key and API secret to the .env file
    3. Run this script: python scripts/generate_zerodha_token.py
    4. Follow the instructions to login and authorize
    5. Copy the generated access token to your .env file

Note: Access tokens are valid until you logout or the market closes (for trading APIs).
      For market data, tokens typically last longer.
"""

import os
import sys
from pathlib import Path

# Add parent directory to path to import app modules
sys.path.insert(0, str(Path(__file__).parent.parent))

from kiteconnect import KiteConnect
from dotenv import load_dotenv

# Load environment variables
load_dotenv()

def main():
    """Generate Zerodha access token via OAuth flow"""

    print("=" * 70)
    print("Zerodha Kite Connect - Access Token Generator")
    print("=" * 70)
    print()

    # Get credentials from environment
    api_key = os.getenv("ZERODHA_API_KEY")
    api_secret = os.getenv("ZERODHA_API_SECRET")

    # Validate credentials
    if not api_key:
        print("ERROR: ZERODHA_API_KEY not found in .env file!")
        print("Please add your API key to the .env file and try again.")
        return

    if not api_secret:
        print("ERROR: ZERODHA_API_SECRET not found in .env file!")
        print("Please add your API secret to the .env file and try again.")
        return

    print(f"✓ Found API Key: {api_key[:8]}...")
    print(f"✓ Found API Secret: {api_secret[:8]}...")
    print()

    # Initialize Kite Connect
    kite = KiteConnect(api_key=api_key)

    # Generate login URL
    login_url = kite.login_url()

    print("STEP 1: Login to Zerodha")
    print("-" * 70)
    print("Open the following URL in your browser:")
    print()
    print(f"  {login_url}")
    print()
    print("1. Login with your Zerodha credentials")
    print("2. Authorize the app")
    print("3. You will be redirected to a URL (may show an error page)")
    print("4. Copy the 'request_token' parameter from the URL")
    print()
    print("Example redirect URL:")
    print("  http://localhost:8000?request_token=XXXXX&action=login&status=success")
    print("                                      ^^^^^ (copy this part)")
    print()

    # Get request token from user
    request_token = input("STEP 2: Enter the request_token from the redirect URL: ").strip()

    if not request_token:
        print("ERROR: No request token provided!")
        return

    print()
    print("STEP 3: Generating access token...")
    print("-" * 70)

    try:
        # Generate session (exchange request token for access token)
        data = kite.generate_session(request_token, api_secret=api_secret)

        access_token = data["access_token"]

        print()
        print("✓ SUCCESS! Access token generated successfully!")
        print()
        print("=" * 70)
        print("ACCESS TOKEN:")
        print("=" * 70)
        print(access_token)
        print("=" * 70)
        print()
        print("NEXT STEPS:")
        print("-" * 70)
        print("1. Copy the access token above")
        print("2. Open your backend .env file")
        print("3. Add/update the following line:")
        print(f"   ZERODHA_ACCESS_TOKEN={access_token}")
        print()
        print("4. Set the market data provider:")
        print("   MARKET_DATA_PROVIDER=zerodha")
        print()
        print("5. Restart your backend server")
        print("   uvicorn app.main:app --reload")
        print()
        print("=" * 70)
        print()

        # Optionally update .env file automatically
        update = input("Do you want to automatically update the .env file? (y/n): ").strip().lower()

        if update == 'y':
            env_path = Path(__file__).parent.parent / ".env"

            # Read existing .env
            with open(env_path, 'r') as f:
                lines = f.readlines()

            # Update or add access token line
            updated = False
            for i, line in enumerate(lines):
                if line.startswith("ZERODHA_ACCESS_TOKEN="):
                    lines[i] = f"ZERODHA_ACCESS_TOKEN={access_token}\n"
                    updated = True
                    break

            if not updated:
                # Find the line after ZERODHA_API_SECRET and insert there
                for i, line in enumerate(lines):
                    if line.startswith("ZERODHA_API_SECRET="):
                        lines.insert(i + 2, f"ZERODHA_ACCESS_TOKEN={access_token}\n")
                        break

            # Write back to .env
            with open(env_path, 'w') as f:
                f.writelines(lines)

            print()
            print("✓ .env file updated successfully!")
            print()
            print("Don't forget to set: MARKET_DATA_PROVIDER=zerodha")
            print("Then restart your backend server.")

    except Exception as e:
        print()
        print("ERROR: Failed to generate access token!")
        print(f"Details: {e}")
        print()
        print("Common issues:")
        print("- Invalid request token (try generating a new one)")
        print("- Request token already used (generate a fresh one)")
        print("- Incorrect API secret in .env file")
        print()

if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        print("\n\nOperation cancelled by user.")
        sys.exit(0)
