const PRODUCTION_API_BASE_URL =
  'https://astrader-app-mono-repo-production.up.railway.app/api';
const SELF_HOSTED_API_BASE_URL = 'https://api.astradelive.net/api';
const PRODUCTION_WEBSOCKET_URL =
  'wss://astrader-app-mono-repo-production.up.railway.app/api/ws';
const SELF_HOSTED_WEBSOCKET_URL = 'wss://api.astradelive.net/api/ws';

export function getApiBaseUrl(): string {
  if (
    typeof window !== 'undefined' &&
    window.location.hostname === 'trade.astradelive.net'
  ) {
    return SELF_HOSTED_API_BASE_URL;
  }

  const configuredUrl = process.env.NEXT_PUBLIC_API_URL?.replace(/\/+$/, '');
  if (configuredUrl) {
    return configuredUrl.endsWith('/api') ? configuredUrl : `${configuredUrl}/api`;
  }

  const isProduction =
    process.env.VERCEL_ENV === 'production' ||
    (typeof window !== 'undefined' && window.location.hostname === 'app.astrader.co.in');

  return isProduction ? PRODUCTION_API_BASE_URL : 'http://localhost:8000/api';
}

export function getWebSocketUrl(): string {
  if (
    typeof window !== 'undefined' &&
    window.location.hostname === 'trade.astradelive.net'
  ) {
    return SELF_HOSTED_WEBSOCKET_URL;
  }

  const configuredUrl = process.env.NEXT_PUBLIC_WS_URL?.replace(/\/+$/, '');
  if (configuredUrl) {
    return configuredUrl;
  }

  const isProduction =
    process.env.VERCEL_ENV === 'production' ||
    (typeof window !== 'undefined' &&
      window.location.hostname === 'app.astrader.co.in');

  return isProduction
    ? PRODUCTION_WEBSOCKET_URL
    : 'ws://localhost:8000/api/ws';
}
