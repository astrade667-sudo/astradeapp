'use client';

import { createClient } from '@/lib/supabase/client';
import { getApiBaseUrl } from '@/lib/api/base-url';

const API_BASE_URL = getApiBaseUrl();
export interface ApiResponse<T> {
  success: boolean;
  data?: T;
  error?: string;
  message?: string;
}

export interface TCStatus {
  tc_accepted: boolean;
  tc_version: string;
  tc_accepted_at?: string;
  privacy_accepted: boolean;
  privacy_accepted_at?: string;
}

export interface TCAcceptResponse {
  success: boolean;
  message: string;
  tc_accepted: boolean;
  tc_version: string;
}

/**
 * Get authentication headers with Supabase JWT token
 */
async function getAuthHeaders(): Promise<HeadersInit> {
  const supabase = createClient();
  const {
    data: { session },
  } = await supabase.auth.getSession();

  const headers: HeadersInit = {
    'Content-Type': 'application/json',
  };

  if (session?.access_token) {
    headers['Authorization'] = `Bearer ${session.access_token}`;
  }

  return headers;
}

/**
 * Generic API request wrapper
 */
async function apiRequest<T>(
  endpoint: string,
  options?: RequestInit
): Promise<ApiResponse<T>> {
  // Abort hung requests so callers (and pollers) never stack up forever.
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 20000);
  try {
    const headers = await getAuthHeaders();

    const response = await fetch(`${API_BASE_URL}${endpoint}`, {
      ...options,
      signal: options?.signal ?? controller.signal,
      headers: {
        ...headers,
        ...options?.headers,
      },
    });

    const data = await response.json();

    if (!response.ok) {
      return {
        success: false,
        error: data.detail || data.message || `HTTP ${response.status}: ${response.statusText}`,
      };
    }

    return {
      success: true,
      data: data,
    };
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      return { success: false, error: 'Request timed out. Please try again.' };
    }
    console.error('API request failed:', error);
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Network error',
    };
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * Get user's T&C acceptance status
 */
export async function getTCStatus(): Promise<ApiResponse<TCStatus>> {
  return apiRequest<TCStatus>('/users/tc-status');
}

/**
 * Accept Terms & Conditions and Privacy Policy
 */
export async function acceptTC(): Promise<ApiResponse<TCAcceptResponse>> {
  return apiRequest<TCAcceptResponse>('/users/accept-tc', {
    method: 'POST',
  });
}
