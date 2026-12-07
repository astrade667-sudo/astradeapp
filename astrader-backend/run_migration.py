#!/usr/bin/env python3
"""
Simple migration runner for Supabase SQL migrations.
Usage: python run_migration.py <migration_file>
"""

import sys
import os
from pathlib import Path
from dotenv import load_dotenv
from supabase import create_client, Client

# Load environment variables
load_dotenv()

def run_migration(migration_file: str):
    """Run a SQL migration file against Supabase."""

    # Get Supabase credentials
    url = os.environ.get("SUPABASE_URL")
    service_key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY")

    if not url or not service_key:
        print("Error: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set in .env")
        sys.exit(1)

    # Create Supabase client
    supabase: Client = create_client(url, service_key)

    # Read migration file
    migration_path = Path(migration_file)
    if not migration_path.exists():
        print(f"Error: Migration file not found: {migration_file}")
        sys.exit(1)

    with open(migration_path, 'r') as f:
        sql_content = f.read()

    print(f"Running migration: {migration_path.name}")
    print("-" * 60)

    try:
        # Execute the SQL
        result = supabase.rpc('exec_sql', {'query': sql_content}).execute()
        print(f"✓ Migration completed successfully!")
        print(f"  File: {migration_path}")
        return True

    except Exception as e:
        # If exec_sql RPC doesn't exist, try using postgrest API directly
        print(f"Note: exec_sql RPC not available, trying direct execution...")
        print(f"Error details: {e}")
        print()
        print("⚠️  Manual migration required:")
        print(f"   Please run this SQL manually in Supabase SQL Editor:")
        print(f"   {migration_path}")
        print()
        print("Migration SQL:")
        print("-" * 60)
        print(sql_content)
        print("-" * 60)
        return False

if __name__ == "__main__":
    if len(sys.argv) != 2:
        print("Usage: python run_migration.py <migration_file>")
        print("Example: python run_migration.py database/migrations/005_add_brokerage_system.sql")
        sys.exit(1)

    migration_file = sys.argv[1]
    success = run_migration(migration_file)
    sys.exit(0 if success else 1)
