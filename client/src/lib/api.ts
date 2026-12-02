import type { CatalogResponse, ClientDeviceInfo, SearchResponse } from './types';

function isLocalhostHostname(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1';
}

export function getServerUrl(): string {
  const envUrl = (
    process.env.NEXT_PUBLIC_API_URL ||
    process.env.NEXT_PUBLIC_SERVER_URL ||
    ''
  )
    .trim()
    .replace(/\/$/, '');

  if (typeof window !== 'undefined') {
    const pageHost = window.location.hostname;
    if (!envUrl) {
      return `http://${pageHost}:4000`;
    }
    try {
      const parsed = new URL(envUrl);
      if (isLocalhostHostname(parsed.hostname) && !isLocalhostHostname(pageHost)) {
        parsed.hostname = pageHost;
        return parsed.toString().replace(/\/$/, '');
      }
      return envUrl;
    } catch {
      return envUrl;
    }
  }

  return envUrl || 'http://localhost:4000';
}

export function resolveLivekitUrl(serverProvidedUrl?: string): string {
  const envUrl = (process.env.NEXT_PUBLIC_LIVEKIT_URL || '').trim();
  const candidate = envUrl || (serverProvidedUrl || '').trim();

  if (typeof window !== 'undefined') {
    const pageHost = window.location.hostname;
    if (!candidate) {
      return `ws://${pageHost}:7880`;
    }
    try {
      const parsed = new URL(candidate);
      if (isLocalhostHostname(parsed.hostname) && !isLocalhostHostname(pageHost)) {
        parsed.hostname = pageHost;
        return parsed.toString().replace(/\/$/, '');
      }
      return candidate;
    } catch {
      return candidate;
    }
  }

  return candidate || 'ws://localhost:7880';
}

const CLIENT_ID_STORAGE_KEY = 'syncwave_client_id_v1';
const DISPLAY_NAME_STORAGE_KEY = 'syncwave_display_name_v1';
const CATALOG_LOCAL_CACHE_KEY = 'syncwave_catalog_cache_v1';
const SEARCH_LOCAL_CACHE_KEY = 'syncwave_search_cache_v1';

export function getOrCreateClientId(): string {
  if (typeof window === 'undefined') return 'client-ssr';
  try {
    const existing = window.localStorage.getItem(CLIENT_ID_STORAGE_KEY);
    if (existing && existing.length >= 8) return existing;
    const next =
      typeof crypto !== 'undefined' && crypto.randomUUID
        ? `client-${crypto.randomUUID()}`
        : `client-${Math.random().toString(36).slice(2)}-${Date.now()}`;
    window.localStorage.setItem(CLIENT_ID_STORAGE_KEY, next);
    return next;
  } catch {
    return `client-${Math.random().toString(36).slice(2)}-${Date.now()}`;
  }
}

export function getSavedDisplayName(): string {
  if (typeof window === 'undefined') return '';
  try {
    return window.localStorage.getItem(DISPLAY_NAME_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

export function saveDisplayName(name: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(DISPLAY_NAME_STORAGE_KEY, name.trim().slice(0, 32));
  } catch {
    // Ignore storage issues
  }
}

export function detectDeviceInfo(): ClientDeviceInfo {
  if (typeof navigator === 'undefined' || typeof document === 'undefined') {
    return { isMobile: false, hidden: false };
  }
  const ua = navigator.userAgent || '';
  const uaDataMobile = (navigator as Navigator & { userAgentData?: { mobile?: boolean } })
    .userAgentData?.mobile;
  const isMobile =
    Boolean(uaDataMobile) ||
    /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(ua) ||
    (typeof window !== 'undefined' && window.innerWidth < 768 && 'ontouchstart' in window);
  return {
    isMobile,
    hidden: document.visibilityState === 'hidden',
  };
}

function readLocalJson<T>(key: string): T | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function writeLocalJson(key: string, value: unknown): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore
  }
}

async function fetchWithRetry(
  url: string,
  init: RequestInit,
  attempts = 2,
): Promise<Response> {
  let lastErr: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fetch(url, init);
    } catch (err) {
      lastErr = err;
      if (i < attempts - 1) {
        await new Promise((r) => setTimeout(r, 350));
      }
    }
  }
  const detail = lastErr instanceof Error ? lastErr.message : 'Network error';
  throw new Error(`Cannot reach server (${url}): ${detail}`);
}

export async function fetchCatalog(): Promise<CatalogResponse> {
  const endpoint = `${getServerUrl()}/api/catalog`;
  try {
    const res = await fetchWithRetry(endpoint, { cache: 'no-store' }, 2);
    if (!res.ok) {
      throw new Error(`Failed to load catalog (HTTP ${res.status})`);
    }
    const data = (await res.json()) as CatalogResponse;
    writeLocalJson(CATALOG_LOCAL_CACHE_KEY, data);
    return data;
  } catch (err) {
    const cached = readLocalJson<CatalogResponse>(CATALOG_LOCAL_CACHE_KEY);
    if (cached && Array.isArray(cached.tracks) && cached.tracks.length > 0) {
      return { ...cached, cached: true };
    }
    throw err;
  }
}

export async function searchCatalog(query: string): Promise<SearchResponse> {
  const normalized = query.trim().toLowerCase();
  const cachedMap =
    readLocalJson<Record<string, { expiresAt: number; data: SearchResponse }>>(
      SEARCH_LOCAL_CACHE_KEY,
    ) || {};
  const localHit = cachedMap[normalized];
  if (localHit && Date.now() < localHit.expiresAt && localHit.data?.tracks?.length > 0) {
    return { ...localHit.data, cached: true };
  }

  const url = new URL(`${getServerUrl()}/api/search`);
  url.searchParams.set('q', query);
  const res = await fetchWithRetry(url.toString(), { cache: 'no-store' }, 2);
  if (!res.ok) {
    throw new Error(`Search request failed (HTTP ${res.status})`);
  }
  const data = (await res.json()) as SearchResponse;
  if (normalized && Array.isArray(data.tracks) && data.tracks.length > 0) {
    cachedMap[normalized] = {
      expiresAt: Date.now() + 24 * 60 * 60 * 1000,
      data,
    };
    const keys = Object.keys(cachedMap);
    if (keys.length > 40) {
      delete cachedMap[keys[0]];
    }
    writeLocalJson(SEARCH_LOCAL_CACHE_KEY, cachedMap);
  }
  return data;
}
