const PRODUCTION_API_BASE_URL =
  'https://astrader-app-mono-repo-production.up.railway.app/api';

export function getApiBaseUrl(): string {
  const configuredUrl = process.env.NEXT_PUBLIC_API_URL?.replace(/\/+$/, '');
  if (configuredUrl) {
    return configuredUrl.endsWith('/api') ? configuredUrl : `${configuredUrl}/api`;
  }

  const isProduction =
    process.env.VERCEL_ENV === 'production' ||
    (typeof window !== 'undefined' && window.location.hostname === 'app.astrader.co.in');

  return isProduction ? PRODUCTION_API_BASE_URL : 'http://localhost:8000/api';
}
