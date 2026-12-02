import { getServerUrl } from './api';

const INVIDIOUS_CORS_INSTANCES = [
  'https://yt.chocolatemoo53.com',
  'https://inv.nadeko.net',
  'https://invidious.nerdvpn.de',
  'https://invidious.tiekoetter.com',
  'https://yewtu.be',
  'https://invidious.perennialte.ch',
];

const PIPED_CORS_INSTANCES = [
  'https://pipedapi.kavin.rocks',
  'https://pipedapi.leptons.xyz',
  'https://pipedapi-libre.kavin.rocks',
  'https://api.piped.private.coffee',
  'https://pipedapi.tokhmi.xyz',
  'https://pipedapi.syncpundit.io',
];

const FIRST_CHUNK_BYTES = 64 * 1024;
const NEXT_CHUNK_BYTES = 256 * 1024;

let cachedDynamicInvidious: { urls: string[]; expiresAt: number } = {
  urls: [],
  expiresAt: 0,
};
let lastWorkingClientProvider: { kind: 'invidious' | 'piped'; url: string } | null = null;

interface StreamCandidate {
  url: string;
  mimeType: string;
  bitrate: number;
  durationSec: number;
  contentLength: number;
  instanceHost: string;
  providerKind: 'invidious' | 'piped';
  providerUrl: string;
}

interface InvidiousFormat {
  url?: string;
  type?: string;
  bitrate?: number | string;
  clen?: number | string;
}

interface PipedAudioStream {
  url?: string;
  mimeType?: string;
  bitrate?: number | string;
  contentLength?: number | string;
}

function linkAbortSignals(outerSignal?: AbortSignal, timeoutMs = 8000): {
  signal: AbortSignal;
  cleanup: () => void;
} {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('Request timed out')), timeoutMs);
  const onOuterAbort = () => controller.abort(outerSignal?.reason);
  if (outerSignal) {
    if (outerSignal.aborted) {
      controller.abort(outerSignal.reason);
    } else {
      outerSignal.addEventListener('abort', onOuterAbort, { once: true });
    }
  }
  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      outerSignal?.removeEventListener('abort', onOuterAbort);
    },
  };
}

async function getDynamicInvidiousUrls(outerSignal?: AbortSignal): Promise<string[]> {
  const now = Date.now();
  if (cachedDynamicInvidious.urls.length > 0 && now < cachedDynamicInvidious.expiresAt) {
    return cachedDynamicInvidious.urls;
  }
  const { signal, cleanup } = linkAbortSignals(outerSignal, 3500);
  try {
    const res = await fetch('https://api.invidious.io/instances.json?sort_by=health', {
      headers: { Accept: 'application/json' },
      signal,
    });
    if (!res.ok) return [];
    const raw = await res.json();
    const list = (Array.isArray(raw) ? raw : [])
      .filter((entry) => entry?.[1]?.type === 'https' && typeof entry?.[1]?.uri === 'string')
      .sort((a, b) => Number(Boolean(b?.[1]?.api)) - Number(Boolean(a?.[1]?.api)))
      .map((entry) => String(entry[1].uri).trim().replace(/\/$/, ''))
      .filter(Boolean);
    cachedDynamicInvidious = {
      urls: list,
      expiresAt: now + 15 * 60 * 1000,
    };
    return list;
  } catch {
    return [];
  } finally {
    cleanup();
  }
}

function rankAudioFormats<T extends { url?: string; bitrate?: number | string }>(
  items: T[],
  getMime: (item: T) => string,
): T[] {
  return items
    .filter((item) => item && typeof item.url === 'string' && item.url.length > 0)
    .filter((item) => getMime(item).startsWith('audio/'))
    .sort((a, b) => {
      const mimeA = getMime(a);
      const mimeB = getMime(b);
      const score = (m: string) =>
        m.includes('audio/webm') ? 3 : m.includes('audio/mp4') ? 2 : 1;
      const diff = score(mimeB) - score(mimeA);
      if (diff !== 0) return diff;
      return Number(b.bitrate || 0) - Number(a.bitrate || 0);
    });
}

async function fetchCandidatesFromProvider(
  kind: 'invidious' | 'piped',
  baseUrl: string,
  videoId: string,
  outerSignal?: AbortSignal,
): Promise<StreamCandidate[]> {
  const { signal, cleanup } = linkAbortSignals(outerSignal, 6000);
  try {
    const instanceHost = baseUrl.replace(/^https?:\/\//, '');
    if (kind === 'invidious') {
      const res = await fetch(
        `${baseUrl}/api/v1/videos/${encodeURIComponent(videoId)}?local=true`,
        {
          headers: { Accept: 'application/json' },
          signal,
        },
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const rawFormats: InvidiousFormat[] = Array.isArray(data?.adaptiveFormats)
        ? data.adaptiveFormats
        : [];
      const formats = rankAudioFormats(rawFormats, (f) => String(f?.type || ''));
      if (formats.length === 0) throw new Error('no audio formats');
      return formats.slice(0, 3).map((f) => ({
        url: String(f.url).startsWith('/') ? `${baseUrl}${f.url}` : String(f.url),
        mimeType: String(f.type || 'audio/webm'),
        bitrate: Number(f.bitrate || 0),
        durationSec: Number(data?.lengthSeconds || 0),
        contentLength: Number(f.clen || 0),
        instanceHost,
        providerKind: 'invidious' as const,
        providerUrl: baseUrl,
      }));
    }

    const res = await fetch(`${baseUrl}/streams/${encodeURIComponent(videoId)}`, {
      headers: { Accept: 'application/json' },
      signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const rawStreams: PipedAudioStream[] = Array.isArray(data?.audioStreams)
      ? data.audioStreams
      : [];
    const formats = rankAudioFormats(rawStreams, (s) => String(s?.mimeType || ''));
    if (formats.length === 0) throw new Error('no audioStreams');
    return formats.slice(0, 3).map((s) => ({
      url: String(s.url),
      mimeType: String(s.mimeType || 'audio/webm'),
      bitrate: Number(s.bitrate || 0),
      durationSec: Number(data?.duration || 0),
      contentLength: Number(s.contentLength || 0),
      instanceHost,
      providerKind: 'piped' as const,
      providerUrl: baseUrl,
    }));
  } finally {
    cleanup();
  }
}

async function postRelayChunk(
  serverUrl: string,
  relayId: string,
  relayToken: string,
  seq: number,
  done: boolean,
  durationSec: number,
  instanceHost: string,
  chunkData: Uint8Array,
  signal?: AbortSignal,
): Promise<{ ok: boolean; aborted?: boolean; error?: string }> {
  const qs = new URLSearchParams({
    token: relayToken,
    seq: String(seq),
    done: done ? '1' : '0',
    duration: String(Math.round(durationSec || 0)),
    instance: instanceHost,
  });

  const payload = new Uint8Array(new ArrayBuffer(chunkData.byteLength));
  payload.set(chunkData);

  const { signal: postSignal, cleanup } = linkAbortSignals(signal, 15000);
  try {
    const res = await fetch(
      `${serverUrl}/api/audio-relay/${encodeURIComponent(relayId)}/chunk?${qs.toString()}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: payload,
        signal: postSignal,
      },
    );

    let json: { ok?: boolean; aborted?: boolean; error?: string } = {};
    try {
      json = await res.json();
    } catch {
      // Non-JSON response
    }
    if (res.status === 410 || json.aborted) {
      return { ok: false, aborted: true, error: json.error || 'Relay aborted' };
    }
    if (!res.ok || !json.ok) {
      throw new Error(json.error || `Relay upload HTTP ${res.status}`);
    }
    return { ok: true, aborted: false };
  } finally {
    cleanup();
  }
}

function concatUint8Chunks(chunks: Uint8Array[], totalLength: number): Uint8Array {
  const out = new Uint8Array(new ArrayBuffer(totalLength));
  let offset = 0;
  for (const part of chunks) {
    out.set(part, offset);
    offset += part.byteLength;
  }
  return out;
}

function parseTotalBytesFromContentRange(headerValue: string | null): number {
  if (!headerValue) return 0;
  const match = headerValue.match(/\/(\d+)\s*$/);
  return match ? Number(match[1]) : 0;
}

async function pumpReadableResponse(
  res: Response,
  serverUrl: string,
  relayId: string,
  relayToken: string,
  candidate: StreamCandidate,
  signal: AbortSignal,
  startSeq = 0,
): Promise<{ aborted: boolean; seqSent: number }> {
  let seq = startSeq;
  let sentDone = false;

  if (!res.body) {
    const ab = await res.arrayBuffer();
    if (signal.aborted) return { aborted: true, seqSent: seq };
    const full = new Uint8Array(ab);
    if (full.byteLength === 0) {
      throw new Error('Upstream audio stream was empty');
    }
    for (let off = 0; off < full.byteLength; ) {
      const chunkSize = seq === 0 ? FIRST_CHUNK_BYTES : NEXT_CHUNK_BYTES;
      const end = Math.min(full.byteLength, off + chunkSize);
      const isLast = end >= full.byteLength;
      const result = await postRelayChunk(
        serverUrl,
        relayId,
        relayToken,
        seq++,
        isLast,
        candidate.durationSec,
        candidate.instanceHost,
        full.subarray(off, end),
        signal,
      );
      if (result.aborted || signal.aborted) return { aborted: true, seqSent: seq };
      off = end;
    }
    return { aborted: false, seqSent: seq };
  }

  const reader = res.body.getReader();
  let pending: Uint8Array[] = [];
  let pendingBytes = 0;

  try {
    while (true) {
      if (signal.aborted) {
        await reader.cancel().catch(() => {});
        return { aborted: true, seqSent: seq };
      }
      const { value, done } = await reader.read();
      if (value && value.byteLength > 0) {
        pending.push(value);
        pendingBytes += value.byteLength;
      }

      const targetThreshold = seq === 0 ? FIRST_CHUNK_BYTES : NEXT_CHUNK_BYTES;
      if (
        pendingBytes >= targetThreshold ||
        (done && (pendingBytes > 0 || (seq > 0 && !sentDone)))
      ) {
        const payload = concatUint8Chunks(pending, pendingBytes);
        pending = [];
        pendingBytes = 0;
        const isLast = Boolean(done);
        if (isLast) sentDone = true;

        const result = await postRelayChunk(
          serverUrl,
          relayId,
          relayToken,
          seq++,
          isLast,
          candidate.durationSec,
          candidate.instanceHost,
          payload,
          signal,
        );
        if (result.aborted || signal.aborted) {
          await reader.cancel().catch(() => {});
          return { aborted: true, seqSent: seq };
        }
      }

      if (done) {
        if (seq === 0 && !sentDone) {
          throw new Error('Upstream audio stream was empty');
        }
        return { aborted: false, seqSent: seq };
      }
    }
  } catch (err) {
    await reader.cancel().catch(() => {});
    throw err;
  }
}

async function streamCandidateViaRange(
  candidate: StreamCandidate,
  serverUrl: string,
  relayId: string,
  relayToken: string,
  outerSignal: AbortSignal,
): Promise<{ aborted: boolean }> {
  let seq = 0;
  let offset = 0;
  let totalBytes = candidate.contentLength || 0;

  while (true) {
    if (outerSignal.aborted) return { aborted: true };
    const chunkSize = seq === 0 ? FIRST_CHUNK_BYTES : NEXT_CHUNK_BYTES;
    const requestedEnd =
      totalBytes > 0
        ? Math.min(totalBytes - 1, offset + chunkSize - 1)
        : offset + chunkSize - 1;

    const { signal, cleanup } = linkAbortSignals(outerSignal, 12000);
    let rangeRes: Response;
    try {
      rangeRes = await fetch(candidate.url, {
        headers: { Range: `bytes=${offset}-${requestedEnd}` },
        signal,
      });
    } catch (err) {
      cleanup();
      if (outerSignal.aborted) return { aborted: true };
      if (seq === 0) {
        // Fallback to plain CORS simple GET (no Range preflight) before failing candidate
        const plainRes = await fetch(candidate.url, { signal: outerSignal });
        if (!plainRes.ok) throw new Error(`HTTP ${plainRes.status}`);
        const resPump = await pumpReadableResponse(
          plainRes,
          serverUrl,
          relayId,
          relayToken,
          candidate,
          outerSignal,
        );
        return { aborted: resPump.aborted };
      }
      throw err;
    }

    try {
      if (rangeRes.status === 416 && seq > 0) {
        await postRelayChunk(
          serverUrl,
          relayId,
          relayToken,
          seq++,
          true,
          candidate.durationSec,
          candidate.instanceHost,
          new Uint8Array(0),
          outerSignal,
        );
        return { aborted: false };
      }

      if (rangeRes.status === 200 && seq === 0) {
        // Server ignored Range and returned the full stream body
        const resPump = await pumpReadableResponse(
          rangeRes,
          serverUrl,
          relayId,
          relayToken,
          candidate,
          outerSignal,
        );
        return { aborted: resPump.aborted };
      }

      if (!rangeRes.ok) {
        throw new Error(`HTTP ${rangeRes.status}`);
      }

      const crTotal = parseTotalBytesFromContentRange(rangeRes.headers.get('content-range'));
      if (crTotal > 0) {
        totalBytes = crTotal;
      }

      const buf = new Uint8Array(await rangeRes.arrayBuffer());
      cleanup();
      if (outerSignal.aborted) return { aborted: true };

      if (buf.byteLength === 0) {
        if (seq === 0) throw new Error('Empty audio chunk 0');
        const fin = await postRelayChunk(
          serverUrl,
          relayId,
          relayToken,
          seq++,
          true,
          candidate.durationSec,
          candidate.instanceHost,
          buf,
          outerSignal,
        );
        return { aborted: Boolean(fin.aborted) };
      }

      const prevOffset = offset;
      const requestedLen = requestedEnd - prevOffset + 1;
      offset += buf.byteLength;
      const isLast =
        (totalBytes > 0 && offset >= totalBytes) || buf.byteLength < requestedLen;

      const up = await postRelayChunk(
        serverUrl,
        relayId,
        relayToken,
        seq++,
        isLast,
        candidate.durationSec,
        candidate.instanceHost,
        buf,
        outerSignal,
      );
      if (up.aborted || outerSignal.aborted) return { aborted: true };
      if (isLast) return { aborted: false };
    } finally {
      cleanup();
    }
  }
}

/**
 * Resolves a playable CORS audio stream directly in the user's browser and uploads
 * Range-paced chunks to the SyncWave backend when datacenter IPs are blocked.
 */
export async function relayTrackAudioInBrowser({
  relayId,
  relayToken,
  videoId,
  signal,
}: {
  relayId: string;
  relayToken: string;
  videoId: string;
  signal: AbortSignal;
}): Promise<{ aborted: boolean }> {
  const serverUrl = getServerUrl();
  const dynamicInv = await getDynamicInvidiousUrls(signal);

  const seen = new Set<string>();
  const providers: Array<{ kind: 'invidious' | 'piped'; url: string }> = [];
  const pushProvider = (kind: 'invidious' | 'piped', rawUrl: string) => {
    const clean = rawUrl.trim().replace(/\/$/, '');
    if (!clean || seen.has(clean)) return;
    seen.add(clean);
    providers.push({ kind, url: clean });
  };

  if (lastWorkingClientProvider) {
    pushProvider(lastWorkingClientProvider.kind, lastWorkingClientProvider.url);
  }
  for (const url of INVIDIOUS_CORS_INSTANCES) pushProvider('invidious', url);
  for (const url of dynamicInv) pushProvider('invidious', url);
  for (const url of PIPED_CORS_INSTANCES) pushProvider('piped', url);

  const errors: string[] = [];

  for (const provider of providers) {
    if (signal.aborted) return { aborted: true };

    let candidates: StreamCandidate[] = [];
    try {
      candidates = await fetchCandidatesFromProvider(
        provider.kind,
        provider.url,
        videoId,
        signal,
      );
    } catch (err) {
      if (signal.aborted) return { aborted: true };
      const msg = err instanceof Error ? err.message : String(err);
      errors.push(`${provider.url.replace(/^https?:\/\//, '')} (${msg})`);
      continue;
    }

    for (const candidate of candidates) {
      if (signal.aborted) return { aborted: true };
      try {
        lastWorkingClientProvider = {
          kind: candidate.providerKind,
          url: candidate.providerUrl,
        };
        const res = await streamCandidateViaRange(
          candidate,
          serverUrl,
          relayId,
          relayToken,
          signal,
        );
        return res;
      } catch (err) {
        if (signal.aborted) return { aborted: true };
        const msg = err instanceof Error ? err.message : String(err);
        errors.push(`${candidate.instanceHost} (${msg})`);
      }
    }
  }

  if (signal.aborted) return { aborted: true };
  throw new Error(
    `Browser audio relay failed (${errors.slice(0, 3).join('; ') || 'no working CORS providers'})`,
  );
}
