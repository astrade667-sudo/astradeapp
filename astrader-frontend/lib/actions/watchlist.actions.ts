'use server';

import { createClient } from '@/lib/supabase/server';
import { getApiBaseUrl } from '@/lib/api/base-url';

export async function getWatchlistSymbolsByEmail(email: string): Promise<string[]> {
  if (!email) return [];

  try {
    const supabase = await createClient();

    // Get user by email from Supabase
    const {
      data: { users },
      error: userError,
    } = await supabase.auth.admin.listUsers();

    if (userError) {
      console.error("Error fetching users:", userError);
      return [];
    }

    const user = users.find((u) => u.email === email);
    if (!user) return [];

    // Fetch watchlist from backend API
    const apiUrl = getApiBaseUrl();
    const { data: sessionData } = await supabase.auth.getSession();

    if (!sessionData.session) return [];

    const response = await fetch(`${apiUrl}/watchlist`, {
      headers: {
        Authorization: `Bearer ${sessionData.session.access_token}`,
      },
    });

    if (!response.ok) return [];

    const result = await response.json();
    if (result.success && result.data) {
      return result.data.map((item: { symbol: string }) => item.symbol);
    }

    return [];
  } catch (err) {
    console.error('getWatchlistSymbolsByEmail error:', err);
    return [];
  }
}
