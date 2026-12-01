import type { CatalogResponse, JoinRoomResponse, SearchResponse } from './types';

function isLocalhostHostname(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1';
}

/**
 * Resolves the Express / Socket.io backend URL dynamically so phones on LAN/hotspot
 * automatically hit `http://<window.location.hostname>:4000` instead of `localhost`.
 */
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

/**
 * Resolves the LiveKit WebSocket URL for the current browser host.
 * Rewrites `localhost` / `127.0.0.1` to `window.location.hostname` when accessed from a phone on LAN.
 */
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

const CATALOG_LOCAL_CACHE_KEY = 'syncwave_catalog_cache_v1';
const SEARCH_LOCAL_CACHE_KEY = 'syncwave_search_cache_v1';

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
    // Ignore storage quota issues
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

export async function joinRoom(pin: string, clientName?: string): Promise<JoinRoomResponse> {
  const endpoint = `${getServerUrl()}/api/room/join`;
  const res = await fetchWithRetry(
    endpoint,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin, clientName }),
    },
    2,
  );

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(
      `HTTP ${res.status}: ${data.error || res.statusText || 'Failed to join room'}`,
    );
  }
  return data as JoinRoomResponse;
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
