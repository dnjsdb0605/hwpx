/**
 * Base-path aware routing helpers for root ('/') and subpath ('/hwpx/') static deployments.
 */

export function normalizeBaseUrl(rawBase: string | undefined): string {
  const trimmed = (rawBase || '/').trim();
  if (!trimmed || trimmed === '/') return '/';
  const withLeading = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  return withLeading.endsWith('/') ? withLeading : `${withLeading}/`;
}

export function getBaseUrl(): string {
  return normalizeBaseUrl(import.meta.env.BASE_URL);
}

/**
 * Strips the configured Vite BASE_URL prefix from a browser pathname,
 * returning an app-relative path starting with '/' (e.g. '/' or '/room/<id>').
 */
export function stripBasePath(pathname: string, baseUrl: string = getBaseUrl()): string {
  const normalizedBase = normalizeBaseUrl(baseUrl);
  const cleanPath = pathname || '/';

  if (normalizedBase === '/') {
    return cleanPath.startsWith('/') ? cleanPath : `/${cleanPath}`;
  }

  const baseNoTrailing = normalizedBase.slice(0, -1); // e.g. '/hwpx'
  if (cleanPath === baseNoTrailing || cleanPath === normalizedBase) {
    return '/';
  }
  if (cleanPath.startsWith(normalizedBase)) {
    return `/${cleanPath.slice(normalizedBase.length)}`;
  }
  return cleanPath.startsWith('/') ? cleanPath : `/${cleanPath}`;
}

/**
 * Prepends the configured Vite BASE_URL prefix to an app-relative path
 * (e.g. '/room/abc' -> '/hwpx/room/abc' when BASE_URL is '/hwpx/').
 */
export function withBasePath(appPath: string, baseUrl: string = getBaseUrl()): string {
  const normalizedBase = normalizeBaseUrl(baseUrl);
  const cleaned = appPath.replace(/^\/+/, '');
  if (!cleaned) {
    return normalizedBase;
  }
  return `${normalizedBase}${cleaned}`;
}

/**
 * Builds the canonical full share URL for a collaborative room,
 * e.g. https://dnjsdb0605.github.io/hwpx/room/<id>.
 */
export function buildRoomShareUrl(
  roomId: string,
  origin: string = typeof window !== 'undefined' ? window.location.origin : '',
  baseUrl: string = getBaseUrl()
): string {
  const path = withBasePath(`/room/${encodeURIComponent(roomId)}`, baseUrl);
  return `${origin.replace(/\/+$/, '')}${path}`;
}
