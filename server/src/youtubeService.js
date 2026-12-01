import { config } from './config.js';

const SIX_HOURS_MS = 6 * 60 * 60 * 1000;
const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;
const MAX_SEARCH_CACHE_ENTRIES = 500;

function ytTrack(videoId, title, artist, durationSec = 0) {
  return {
    videoId,
    title,
    artist,
    artwork: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    durationSec,
  };
}

const HINDI_TRACKS = [
  ytTrack('Bny_XVCn8Ks', 'Kesariya', 'Arijit Singh & Pritam', 268),
  ytTrack('ElZfdgyqnRU', 'Apna Bana Le', 'Arijit Singh & Sachin-Jigar', 261),
  ytTrack('VwPtruuVtCY', 'Chaleya', 'Arijit Singh, Shilpa Rao & Anirudh', 200),
  ytTrack('zDknxGb00I4', 'Satranga (Animal)', 'Arijit Singh & Shreyas Puranik', 271),
  ytTrack('k3g_WjLCsXM', 'Sajni (Laapataa Ladies)', 'Arijit Singh & Ram Sampath', 170),
  ytTrack('Umqb9Kengmk', 'Tum Hi Ho', 'Arijit Singh & Mithoon', 262),
];

const ENGLISH_TRACKS = [
  ytTrack('kPa7bsKwL-c', 'Die With A Smile', 'Lady Gaga & Bruno Mars', 252),
  ytTrack('4NRXx6U8ABQ', 'Blinding Lights', 'The Weeknd', 202),
  ytTrack('nyuo9-OjNNg', 'I Wanna Be Yours', 'Arctic Monkeys', 184),
  ytTrack('mRD0-C5tjiU', 'Heat Waves', 'Glass Animals', 239),
  ytTrack('TEdELFYzskg', 'Levitating', 'Dua Lipa', 204),
  ytTrack('yKNxeF4KMsY', 'Yellow', 'Coldplay', 272),
  ytTrack('DyDfgMOUjCI', 'bad guy', 'Billie Eilish', 206),
  ytTrack('8ex38L8xtNI', 'House Of Balloons / Glass Table Girls', 'The Weeknd', 412),
];

const PUNJABI_TRACKS = [
  ytTrack('LK7-_dgAVQE', 'Tauba Tauba', 'Karan Aujla', 207),
  ytTrack('cWMxCE2HTag', 'Softly', 'Karan Aujla & Ikky', 155),
  ytTrack('4tywp83zkmk', 'Cheques', 'Shubh', 184),
  ytTrack('mZQH8CPQ-wo', 'With You', 'AP Dhillon', 155),
  ytTrack('mH_LFkWxpI0', 'Lover', 'Diljit Dosanjh', 191),
  ytTrack('yQiUodvbyW0', 'Born to Shine', 'Diljit Dosanjh', 213),
  ytTrack('R50fL-huicM', 'Excuses', 'AP Dhillon & Gurinder Gill', 177),
  ytTrack('VNs_cCtdbPc', 'Brown Munde', 'AP Dhillon, Gurinder Gill & Shinda Kahlon', 254),
];

const HARYANVI_TRACKS = [
  ytTrack('-bgbuzLohck', 'Russian Bandana', 'Dhanda Nyoliwala', 198),
  ytTrack('69-yupf0pAY', 'Knife Brows', 'Dhanda Nyoliwala', 190),
  ytTrack('CZt-rVn2BJs', '52 Gaj Ka Daman', 'Renuka Panwar & Pranjal Dahiya', 195),
  ytTrack('ztNkwPMCfqc', 'Filter Shot', 'Gulzaar Chhaniwala', 192),
  ytTrack('tKLcFy1HDUA', 'Gypsy (Balam Thanedar)', 'GD Kaur & Pranjal Dahiya', 172),
  ytTrack('O9N5_UsWcIU', 'Teri Aakhya Ka Yo Kajal', 'DC Madana & Sapna Choudhary', 240),
];

const SOFT_TRACKS = [
  ytTrack('Pi8-H1KM0pQ', 'Jo Tum Mere Ho', 'Anuv Jain', 252),
  ytTrack('gJLVTKhTnog', 'Husn', 'Anuv Jain', 218),
  ytTrack('AX6OrbgS8lI', 'Tu Hai Kahan', 'AUR', 263),
  ytTrack('PJWemSzExXs', 'Baarishein', 'Anuv Jain', 208),
  ytTrack('j59HcK4g1_U', 'Kasoor', 'Prateek Kuhad', 199),
  ytTrack('5qap5aO4i9A', 'lofi hip hop mix - beats to relax/study to', 'Lofi Girl', 0),
];

const CURATED_PLAYLISTS = [
  {
    id: 'must-listen',
    name: 'Latest & Must-Listen',
    tag: 'All-in-One Mix',
    description: 'Viral Hindi, English, Punjabi, Haryanvi & Soft crowd favorites',
    tracks: [
      HINDI_TRACKS[0],
      ENGLISH_TRACKS[0],
      PUNJABI_TRACKS[0],
      HARYANVI_TRACKS[0],
      SOFT_TRACKS[0],
      PUNJABI_TRACKS[1],
      ENGLISH_TRACKS[2],
      HINDI_TRACKS[2],
      HARYANVI_TRACKS[1],
      PUNJABI_TRACKS[2],
      SOFT_TRACKS[1],
      ENGLISH_TRACKS[1],
    ],
  },
  {
    id: 'hindi',
    name: 'Hindi Hits',
    tag: 'Bollywood & Indie',
    description: 'Chart-topping romantic & upbeat Hindi essentials',
    tracks: HINDI_TRACKS,
  },
  {
    id: 'punjabi',
    name: 'Punjabi Bangers',
    tag: 'Bass & Drive',
    description: 'Karan Aujla, Diljit, AP Dhillon & Shubh anthems',
    tracks: PUNJABI_TRACKS,
  },
  {
    id: 'haryanvi',
    name: 'Haryanvi Swag',
    tag: 'Desi Beats',
    description: 'Dhanda Nyoliwala, Renuka Panwar & high-energy Haryanvi hits',
    tracks: HARYANVI_TRACKS,
  },
  {
    id: 'english',
    name: 'English Pop & Vibes',
    tag: 'Global Top',
    description: 'The Weeknd, Arctic Monkeys, Bruno Mars, Dua Lipa & Coldplay',
    tracks: ENGLISH_TRACKS,
  },
  {
    id: 'soft',
    name: 'Soft & Late Night',
    tag: 'Chill & Acoustic',
    description: 'Anuv Jain, AUR, Prateek Kuhad & midnight lofi comfort',
    tracks: SOFT_TRACKS,
  },
];

const MOCK_CATALOG = CURATED_PLAYLISTS[0].tracks;

let catalogCache = {
  data: null,
  playlists: CURATED_PLAYLISTS,
  source: 'curated',
  expiresAt: 0,
};

const searchCache = new Map();

function parseIsoDuration(iso) {
  if (!iso || typeof iso !== 'string') return 0;
  const match = iso.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/);
  if (!match) return 0;
  const hours = Number(match[1] || 0);
  const minutes = Number(match[2] || 0);
  const seconds = Number(match[3] || 0);
  return hours * 3600 + minutes * 60 + seconds;
}

function pickThumbnail(thumbnails, videoId) {
  return (
    thumbnails?.maxres?.url ||
    thumbnails?.standard?.url ||
    thumbnails?.high?.url ||
    thumbnails?.medium?.url ||
    thumbnails?.default?.url ||
    `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`
  );
}

function decodeHtmlEntities(str) {
  if (!str) return '';
  return str
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

function mapVideoItem(item) {
  const videoId = typeof item.id === 'string' ? item.id : item.id?.videoId;
  const snippet = item.snippet || {};
  return {
    videoId,
    title: decodeHtmlEntities(snippet.title || 'Untitled Track'),
    artist: decodeHtmlEntities(snippet.channelTitle || 'YouTube Music'),
    artwork: pickThumbnail(snippet.thumbnails, videoId),
    durationSec: parseIsoDuration(item.contentDetails?.duration),
  };
}

function setSearchCache(normalizedQuery, entry) {
  if (searchCache.size >= MAX_SEARCH_CACHE_ENTRIES && !searchCache.has(normalizedQuery)) {
    const oldestKey = searchCache.keys().next().value;
    searchCache.delete(oldestKey);
  }
  searchCache.set(normalizedQuery, entry);
}

/**
 * Fetches exact durations for video IDs (1 quota unit per batch of up to 50 videos).
 */
async function enrichTrackDurations(tracks) {
  if (!config.youtubeApiKey || tracks.length === 0) return tracks;
  try {
    const ids = tracks.map((t) => t.videoId).filter(Boolean).slice(0, 50);
    if (ids.length === 0) return tracks;

    const url = new URL('https://www.googleapis.com/youtube/v3/videos');
    url.searchParams.set('part', 'contentDetails');
    url.searchParams.set('id', ids.join(','));
    url.searchParams.set('key', config.youtubeApiKey);

    const response = await fetch(url);
    if (!response.ok) return tracks;

    const json = await response.json();
    const durationMap = new Map();
    for (const item of json.items || []) {
      if (item.id) {
        durationMap.set(item.id, parseIsoDuration(item.contentDetails?.duration));
      }
    }

    return tracks.map((track) => ({
      ...track,
      durationSec: durationMap.get(track.videoId) ?? track.durationSec,
    }));
  } catch {
    return tracks;
  }
}

/**
 * Home screen trending music catalog.
 * Strictly uses YouTube Data API v3 `videos.list` (1 quota unit) with a 6-hour in-memory cache.
 */
export async function getCatalog() {
  const now = Date.now();
  if (catalogCache.data && now < catalogCache.expiresAt) {
    return {
      tracks: catalogCache.data,
      playlists: catalogCache.playlists,
      source: catalogCache.source,
      cached: true,
      expiresAt: catalogCache.expiresAt,
    };
  }

  if (!config.youtubeApiKey) {
    catalogCache = {
      data: CURATED_PLAYLISTS[0].tracks,
      playlists: CURATED_PLAYLISTS,
      source: 'curated',
      expiresAt: now + SIX_HOURS_MS,
    };
    return {
      tracks: catalogCache.data,
      playlists: catalogCache.playlists,
      source: catalogCache.source,
      cached: false,
      expiresAt: catalogCache.expiresAt,
    };
  }

  let trendingTracks = [];
  try {
    const url = new URL('https://www.googleapis.com/youtube/v3/videos');
    url.searchParams.set('part', 'snippet,contentDetails');
    url.searchParams.set('chart', 'mostPopular');
    url.searchParams.set('videoCategoryId', '10');
    url.searchParams.set('maxResults', '12');
    url.searchParams.set('regionCode', 'IN');
    url.searchParams.set('key', config.youtubeApiKey);

    const response = await fetch(url);
    if (response.ok) {
      const json = await response.json();
      trendingTracks = (json.items || []).map(mapVideoItem).filter((t) => Boolean(t.videoId));
    } else {
      const bodyText = await response.text().catch(() => '');
      console.warn(`[youtubeService] videos.list failed (${response.status}): ${bodyText}`);
    }
  } catch (err) {
    console.warn('[youtubeService] videos.list error:', err?.message || err);
  }

  const playlists =
    trendingTracks.length > 0
      ? [
          ...CURATED_PLAYLISTS,
          {
            id: 'trending-live',
            name: 'YouTube Music Trending',
            tag: 'Live Charts',
            description: 'Fresh trending music videos from YouTube',
            tracks: trendingTracks,
          },
        ]
      : CURATED_PLAYLISTS;

  catalogCache = {
    data: playlists[0].tracks,
    playlists,
    source: trendingTracks.length > 0 ? 'curated+youtube' : 'curated',
    expiresAt: now + SIX_HOURS_MS,
  };

  return {
    tracks: catalogCache.data,
    playlists: catalogCache.playlists,
    source: catalogCache.source,
    cached: false,
    expiresAt: catalogCache.expiresAt,
  };
}

/**
 * Explicit form-submit search only.
 * Caches normalized queries in memory for 24 hours to protect the 100 searches/day free limit.
 */
export async function searchTracks(rawQuery) {
  const normalized = String(rawQuery || '').trim().toLowerCase();
  if (!normalized) {
    return { tracks: [], query: '', source: 'empty', cached: false };
  }

  const now = Date.now();
  const cachedEntry = searchCache.get(normalized);
  if (cachedEntry && now < cachedEntry.expiresAt) {
    return {
      tracks: cachedEntry.data,
      query: normalized,
      source: cachedEntry.source,
      cached: true,
      expiresAt: cachedEntry.expiresAt,
    };
  }

  if (!config.youtubeApiKey) {
    const filtered = MOCK_CATALOG.filter(
      (track) =>
        track.title.toLowerCase().includes(normalized) ||
        track.artist.toLowerCase().includes(normalized),
    );
    const data = filtered.length > 0 ? filtered : MOCK_CATALOG;
    const entry = {
      data,
      source: 'mock',
      expiresAt: now + TWENTY_FOUR_HOURS_MS,
    };
    setSearchCache(normalized, entry);
    return {
      tracks: entry.data,
      query: normalized,
      source: entry.source,
      cached: false,
      expiresAt: entry.expiresAt,
    };
  }

  const url = new URL('https://www.googleapis.com/youtube/v3/search');
  url.searchParams.set('part', 'snippet');
  url.searchParams.set('type', 'video');
  url.searchParams.set('videoCategoryId', '10');
  url.searchParams.set('maxResults', '12');
  url.searchParams.set('q', normalized);
  url.searchParams.set('key', config.youtubeApiKey);

  const response = await fetch(url);
  if (!response.ok) {
    const bodyText = await response.text().catch(() => '');
    console.warn(`[youtubeService] search.list failed (${response.status}): ${bodyText}`);
    const fallback = MOCK_CATALOG.filter(
      (track) =>
        track.title.toLowerCase().includes(normalized) ||
        track.artist.toLowerCase().includes(normalized),
    );
    return {
      tracks: fallback.length > 0 ? fallback : MOCK_CATALOG.slice(0, 4),
      query: normalized,
      source: 'mock-fallback',
      cached: false,
    };
  }

  const json = await response.json();
  const rawTracks = (json.items || []).map(mapVideoItem).filter((t) => Boolean(t.videoId));
  const tracks = await enrichTrackDurations(rawTracks);

  const entry = {
    data: tracks,
    source: 'youtube',
    expiresAt: now + TWENTY_FOUR_HOURS_MS,
  };
  setSearchCache(normalized, entry);

  return {
    tracks: entry.data,
    query: normalized,
    source: entry.source,
    cached: false,
    expiresAt: entry.expiresAt,
  };
}

export function getQuotaStats() {
  return {
    apiKeyConfigured: Boolean(config.youtubeApiKey),
    catalogCached: Boolean(catalogCache.data && Date.now() < catalogCache.expiresAt),
    catalogExpiresAt: catalogCache.expiresAt || null,
    searchCacheEntries: searchCache.size,
  };
}
