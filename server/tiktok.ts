import crypto from 'node:crypto';
import type { LiveLookupResponse, StreamQuality } from '../src/types/live.ts';

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const ALLOWED_CDN_SUFFIXES = [
  '.tiktokcdn.com',
  '.tiktokcdn-us.com',
  '.byteoversea.com',
  '.ttlivecdn.com',
  '.fcdnstatic-intl.com',
  '.akamaized.net',
];

const QUALITY_LABELS: Record<string, string> = {
  origin: 'Original',
  uhd_60: '1080p60',
  uhd: '1080p',
  hd_60: '720p60',
  hd: '720p',
  sd: '540p',
  ld: '360p',
  HD1: 'HD',
  SD1: 'SD',
  SD2: 'LD',
  FULL_HD1: '1080p',
};

const QUALITY_ORDER = ['origin', 'uhd_60', 'uhd', 'FULL_HD1', 'hd_60', 'hd', 'HD1', 'sd', 'SD1', 'ld', 'SD2'];

export interface StreamSource {
  flvUrl: string;
  hlsUrl?: string;
  resolution: string | null;
  bitrate: number | null;
}

export interface StreamSession {
  streamId: string;
  username: string;
  roomId: string;
  sources: Map<string, StreamSource>;
  defaultQuality: string;
  directHlsUrl: string | null;
  createdAt: number;
  expiresAt: number;
}

const streamRegistry = new Map<string, StreamSession>();
const lookupCache = new Map<string, { data: LiveLookupResponse; cachedAt: number }>();
const discoveredProfiles = new Map<string, { profile: import('../src/types/live.ts').ProfileSuggestion; updatedAt: number }>();

let cachedTtwid: { value: string; fetchedAt: number } | null = null;

function rememberRealProfile(profile: import('../src/types/live.ts').ProfileSuggestion): void {
  const key = profile.uniqueId.toLowerCase();
  if (!key) return;
  discoveredProfiles.set(key, { profile, updatedAt: Date.now() });
  if (discoveredProfiles.size > 150) {
    const oldestKey = discoveredProfiles.keys().next().value;
    if (oldestKey) discoveredProfiles.delete(oldestKey);
  }
}

export function sanitizeUsername(raw: string): string | null {
  const cleaned = raw.trim().replace(/^@+/, '');
  if (!/^[a-zA-Z0-9._]{1,24}$/.test(cleaned)) {
    return null;
  }
  return cleaned;
}

export function isAllowedCdnUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
    ) {
      return false;
    }
    return ALLOWED_CDN_SUFFIXES.some((suffix) => host.endsWith(suffix));
  } catch {
    return false;
  }
}

export function getStreamSession(streamId: string): StreamSession | null {
  const now = Date.now();
  for (const [id, session] of streamRegistry.entries()) {
    if (session.expiresAt < now || now - session.createdAt > 4 * 60 * 60 * 1000) {
      streamRegistry.delete(id);
    }
  }
  return streamRegistry.get(streamId) ?? null;
}

export function getRequestHeaders(cookie?: string): Record<string, string> {
  const headers: Record<string, string> = {
    'User-Agent': USER_AGENT,
    Accept: 'application/json, text/plain, */*',
    'Accept-Language': 'pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7',
    Referer: 'https://www.tiktok.com/',
  };
  if (cookie) {
    headers.Cookie = cookie;
  }
  return headers;
}

async function getTtwidCookie(): Promise<string | undefined> {
  const now = Date.now();
  if (cachedTtwid && now - cachedTtwid.fetchedAt < 30 * 60 * 1000) {
    return cachedTtwid.value;
  }
  try {
    const res = await fetch('https://www.tiktok.com/live', {
      headers: {
        'User-Agent': USER_AGENT,
        'Accept-Language': 'pt-BR,pt;q=0.9,en-US;q=0.8',
      },
      signal: AbortSignal.timeout(6000),
    });
    const setCookies = res.headers.getSetCookie?.() ?? [];
    const ttwidCookie = setCookies.find((c) => c.startsWith('ttwid='));
    if (ttwidCookie) {
      const value = ttwidCookie.split(';')[0];
      cachedTtwid = { value, fetchedAt: now };
      return value;
    }
  } catch {
    // Non-fatal: api-live/user/room works even without ttwid in most regions
  }
  return cachedTtwid?.value;
}

function parseExpireFromUrl(url: string): number | null {
  try {
    const u = new URL(url);
    const exp = u.searchParams.get('expire');
    if (exp && /^\d+$/.test(exp)) {
      const num = Number(exp);
      return num > 1e12 ? num : num * 1000;
    }
  } catch {
    // ignore
  }
  return null;
}

interface RawApiLiveUser {
  id?: string;
  uniqueId?: string;
  nickname?: string;
  avatarLarger?: string;
  avatarMedium?: string;
  avatarThumb?: string;
  roomId?: string;
}

interface RawApiLiveRoom {
  status?: number;
  title?: string;
  coverUrl?: string;
  startTime?: number;
  liveSubOnly?: number;
  paidEvent?: { paid_type?: number };
  liveRoomStats?: { userCount?: number; enterCount?: number };
  streamData?: {
    pull_data?: {
      options?: {
        default_quality?: { sdk_key?: string };
      };
      stream_data?: string;
    };
  };
}

async function fetchApiLiveUserRoom(
  username: string,
  cookie?: string
): Promise<{
  kind: 'ok' | 'not_found' | 'rate_limited' | 'error';
  user?: RawApiLiveUser;
  liveRoom?: RawApiLiveRoom;
  isAgeGate?: boolean;
  httpStatus?: number;
}> {
  const url = `https://www.tiktok.com/api-live/user/room/?aid=1988&uniqueId=${encodeURIComponent(username)}&sourceType=54`;
  const res = await fetch(url, {
    headers: getRequestHeaders(cookie),
    signal: AbortSignal.timeout(8000),
  });

  if (res.status === 429) {
    return { kind: 'rate_limited', httpStatus: 429 };
  }

  const text = await res.text();
  if (!text) {
    return { kind: 'error', httpStatus: res.status };
  }

  let json: Record<string, unknown>;
  try {
    json = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return { kind: 'error', httpStatus: res.status };
  }

  const statusCode = typeof json.statusCode === 'number' ? json.statusCode : -1;
  if (statusCode === 19881007 || json.message === 'user_not_found') {
    return { kind: 'not_found' };
  }
  if (statusCode === 10000 || statusCode === 19880429) {
    return { kind: 'rate_limited' };
  }

  const data = json.data as Record<string, unknown> | undefined;
  if (!data || !data.user) {
    return { kind: 'not_found' };
  }

  return {
    kind: 'ok',
    user: data.user as RawApiLiveUser,
    liveRoom: data.liveRoom as RawApiLiveRoom | undefined,
  };
}

async function fetchHtmlFallbackUserRoom(
  username: string,
  cookie?: string
): Promise<{
  kind: 'ok' | 'not_found' | 'error';
  user?: RawApiLiveUser;
  liveRoom?: RawApiLiveRoom;
  isAgeGate?: boolean;
}> {
  const url = `https://www.tiktok.com/@${encodeURIComponent(username)}/live`;
  const res = await fetch(url, {
    headers: {
      ...getRequestHeaders(cookie),
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    },
    signal: AbortSignal.timeout(8000),
  });

  if (res.status === 404) {
    return { kind: 'not_found' };
  }

  const html = await res.text();
  const sigiMatch = html.match(/<script id="SIGI_STATE" type="application\/json">(.*?)<\/script>/);
  if (!sigiMatch) {
    return { kind: 'error' };
  }

  try {
    const sigi = JSON.parse(sigiMatch[1]) as {
      LiveRoom?: {
        isAgeGateRoom?: boolean;
        liveRoomUserInfo?: {
          user?: RawApiLiveUser;
          liveRoom?: RawApiLiveRoom;
        };
      };
    };
    const info = sigi.LiveRoom?.liveRoomUserInfo;
    if (!info?.user) {
      return { kind: 'not_found' };
    }
    return {
      kind: 'ok',
      user: info.user,
      liveRoom: info.liveRoom,
      isAgeGate: Boolean(sigi.LiveRoom?.isAgeGateRoom),
    };
  } catch {
    return { kind: 'error' };
  }
}

interface WebcastRoomInfo {
  status?: number;
  title?: string;
  user_count?: number;
  create_time?: number;
  cover?: { url_list?: string[] };
  live_sub_only?: number;
  stats?: {
    total_user?: number;
    enter_count?: number;
    replay_viewers?: number;
  };
  stream_url?: {
    hls_pull_url?: string;
    hls_pull_url_map?: Record<string, string>;
    flv_pull_url?: Record<string, string>;
    default_resolution?: string;
    live_core_sdk_data?: {
      pull_data?: {
        options?: {
          default_quality?: { sdk_key?: string };
        };
        stream_data?: string;
      };
    };
  };
}

async function fetchWebcastRoomInfo(roomId: string, cookie?: string): Promise<WebcastRoomInfo | null> {
  try {
    const url = `https://webcast.tiktok.com/webcast/room/info/?aid=1988&room_id=${encodeURIComponent(roomId)}`;
    const res = await fetch(url, {
      headers: getRequestHeaders(cookie),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { data?: WebcastRoomInfo };
    return json.data ?? null;
  } catch {
    return null;
  }
}

function collectSourcesFromPullData(
  streamDataStr: string | undefined,
  sources: Map<string, StreamSource>
): void {
  if (!streamDataStr) return;
  try {
    const parsed = JSON.parse(streamDataStr) as {
      data?: Record<
        string,
        {
          main?: {
            flv?: string;
            hls?: string;
            sdk_params?: string;
          };
        }
      >;
    };
    const entries = Object.entries(parsed.data ?? {});
    for (const [key, entry] of entries) {
      if (key === 'ao') continue;
      const flv = entry.main?.flv;
      const hls = entry.main?.hls;
      if (!flv || !isAllowedCdnUrl(flv)) continue;

      let resolution: string | null = null;
      let bitrate: number | null = null;
      if (entry.main?.sdk_params) {
        try {
          const params = JSON.parse(entry.main.sdk_params) as {
            VCodec?: string;
            resolution?: string;
            vbitrate?: number;
          };
          if (params.VCodec && params.VCodec.toLowerCase() === 'h265') {
            continue;
          }
          if (typeof params.resolution === 'string' && params.resolution.length > 0) {
            resolution = params.resolution;
          }
          if (typeof params.vbitrate === 'number' && params.vbitrate > 0) {
            bitrate = params.vbitrate;
          }
        } catch {
          // ignore sdk_params parse issues
        }
      }

      sources.set(key, {
        flvUrl: flv,
        hlsUrl: hls && isAllowedCdnUrl(hls) ? hls : undefined,
        resolution,
        bitrate,
      });
    }
  } catch {
    // ignore malformed stream_data JSON
  }
}

const profileDetailsCache = new Map<
  string,
  { data: import('../src/types/live.ts').UserProfileDetails; cachedAt: number }
>();

function normalizeSearchText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

export async function searchProfileSuggestions(
  rawQuery: string
): Promise<import('../src/types/live.ts').ProfileSuggestion[]> {
  const cleaned = rawQuery.trim().replace(/^@+/, '');
  if (cleaned.length < 2 || cleaned.length > 32) {
    return [];
  }

  const normalizedQuery = normalizeSearchText(cleaned);
  const byKey = new Map<string, import('../src/types/live.ts').ProfileSuggestion>();

  const cookie = await getTtwidCookie();

  // 1. Consulta real no diretório público de buscas AO VIVO do TikTok (suporta correspondência parcial de nome e @username)
  try {
    const searchUrl = `https://www.tiktok.com/api/search/live/full/?aid=1988&keyword=${encodeURIComponent(cleaned)}&count=24`;
    const res = await fetch(searchUrl, {
      headers: {
        ...getRequestHeaders(cookie),
        Referer: `https://www.tiktok.com/search/live?q=${encodeURIComponent(cleaned)}`,
      },
      signal: AbortSignal.timeout(6500),
    });

    if (res.ok) {
      const json = (await res.json()) as {
        status_code?: number;
        data?: Array<{
          live_info?: {
            raw_data?: string;
          };
        }>;
      };

      for (const item of json.data ?? []) {
        const rawStr = item.live_info?.raw_data;
        if (!rawStr) continue;
        try {
          const raw = JSON.parse(rawStr) as {
            status?: number;
            user_count?: number;
            owner?: {
              display_id?: string;
              unique_id?: string;
              nickname?: string;
              avatar_thumb?: { url_list?: string[] };
              avatar_medium?: { url_list?: string[] };
            };
          };

          if (raw.status !== 2 || !raw.owner) continue;
          const uniqueId = String(raw.owner.display_id || raw.owner.unique_id || '').trim();
          if (!uniqueId) continue;

          const nickname = String(raw.owner.nickname || uniqueId).trim();
          const avatarRaw =
            raw.owner.avatar_medium?.url_list?.[0] ||
            raw.owner.avatar_thumb?.url_list?.[0] ||
            null;

          const uidNorm = normalizeSearchText(uniqueId);
          const nickNorm = normalizeSearchText(nickname);
          if (!uidNorm.includes(normalizedQuery) && !nickNorm.includes(normalizedQuery)) {
            continue;
          }

          const suggestion: import('../src/types/live.ts').ProfileSuggestion = {
            uniqueId,
            nickname,
            avatarUrl: avatarRaw && isAllowedCdnUrl(avatarRaw) ? avatarRaw : null,
            isLive: true,
            viewerCount: typeof raw.user_count === 'number' ? raw.user_count : null,
          };
          rememberRealProfile(suggestion);
          byKey.set(uniqueId.toLowerCase(), suggestion);
        } catch {
          // Ignorar item malformado
        }
      }
    }
  } catch {
    // Fallback para verificação direta e perfis já verificados
  }

  // 2. Se o termo for um @username válido, verificar diretamente se está AO VIVO no momento
  const validHandle = sanitizeUsername(cleaned);
  if (validHandle && !byKey.has(validHandle.toLowerCase())) {
    const existing = discoveredProfiles.get(validHandle.toLowerCase());
    if (existing && Date.now() - existing.updatedAt < 12_000) {
      if (existing.profile.isLive) {
        byKey.set(existing.profile.uniqueId.toLowerCase(), existing.profile);
      }
    } else {
      try {
        const res = await fetchApiLiveUserRoom(validHandle, cookie);
        if (res.kind === 'ok' && res.user) {
          const avatarRaw =
            res.user.avatarMedium || res.user.avatarThumb || res.user.avatarLarger || null;
          const isLive = res.liveRoom?.status === 2;
          const profile: import('../src/types/live.ts').ProfileSuggestion = {
            uniqueId: res.user.uniqueId || validHandle,
            nickname: res.user.nickname || res.user.uniqueId || validHandle,
            avatarUrl: avatarRaw && isAllowedCdnUrl(avatarRaw) ? avatarRaw : null,
            isLive,
            viewerCount:
              isLive && typeof res.liveRoom?.liveRoomStats?.userCount === 'number'
                ? res.liveRoom.liveRoomStats.userCount
                : null,
          };
          rememberRealProfile(profile);
          if (isLive) {
            byKey.set(profile.uniqueId.toLowerCase(), profile);
          }
        }
      } catch {
        // Ignorar falha transitória
      }
    }
  }

  // 3. Incluir outros perfis reais AO VIVO recentemente vistos no cache que correspondam parcialmente
  for (const { profile, updatedAt } of discoveredProfiles.values()) {
    if (!profile.isLive) continue;
    if (Date.now() - updatedAt > 5 * 60 * 1000) continue;
    const uidLower = profile.uniqueId.toLowerCase();
    if (byKey.has(uidLower)) continue;
    const uidNorm = normalizeSearchText(profile.uniqueId);
    const nickNorm = normalizeSearchText(profile.nickname);
    if (uidNorm.includes(normalizedQuery) || nickNorm.includes(normalizedQuery)) {
      byKey.set(uidLower, profile);
    }
  }

  // Ordenar colocando correspondências que começam com o termo primeiro e depois maior audiência
  return [...byKey.values()]
    .sort((a, b) => {
      const aStarts =
        normalizeSearchText(a.uniqueId).startsWith(normalizedQuery) ||
        normalizeSearchText(a.nickname).startsWith(normalizedQuery);
      const bStarts =
        normalizeSearchText(b.uniqueId).startsWith(normalizedQuery) ||
        normalizeSearchText(b.nickname).startsWith(normalizedQuery);
      if (aStarts !== bStarts) return aStarts ? -1 : 1;
      return (b.viewerCount ?? 0) - (a.viewerCount ?? 0);
    })
    .slice(0, 15);
}

export async function fetchUserProfileDetails(
  rawUsername: string
): Promise<import('../src/types/live.ts').UserProfileDetails | null> {
  const username = sanitizeUsername(rawUsername);
  if (!username) return null;

  const cacheKey = username.toLowerCase();
  const cached = profileDetailsCache.get(cacheKey);
  if (cached && Date.now() - cached.cachedAt < 30_000) {
    return cached.data;
  }

  const cookie = await getTtwidCookie();

  try {
    const res = await fetch(`https://www.tiktok.com/@${encodeURIComponent(username)}`, {
      headers: {
        ...getRequestHeaders(cookie),
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      },
      signal: AbortSignal.timeout(7000),
    });

    if (res.ok) {
      const html = await res.text();
      const match = html.match(
        /<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>(.*?)<\/script>/
      );
      if (match) {
        const json = JSON.parse(match[1]) as {
          __DEFAULT_SCOPE__?: {
            'webapp.user-detail'?: {
              userInfo?: {
                user?: {
                  uniqueId?: string;
                  nickname?: string;
                  avatarLarger?: string;
                  avatarMedium?: string;
                  avatarThumb?: string;
                };
                stats?: {
                  followerCount?: number;
                  followingCount?: number;
                  heartCount?: number;
                  heart?: number;
                };
              };
            };
          };
        };

        const userInfo = json.__DEFAULT_SCOPE__?.['webapp.user-detail']?.userInfo;
        if (userInfo?.user) {
          const avatarRaw =
            userInfo.user.avatarLarger ||
            userInfo.user.avatarMedium ||
            userInfo.user.avatarThumb ||
            null;
          const totalLikesRaw =
            typeof userInfo.stats?.heartCount === 'number'
              ? userInfo.stats.heartCount
              : typeof userInfo.stats?.heart === 'number'
                ? userInfo.stats.heart
                : null;

          const details: import('../src/types/live.ts').UserProfileDetails = {
            uniqueId: userInfo.user.uniqueId || username,
            nickname: userInfo.user.nickname || userInfo.user.uniqueId || username,
            avatarUrl: avatarRaw && isAllowedCdnUrl(avatarRaw) ? avatarRaw : null,
            followerCount:
              typeof userInfo.stats?.followerCount === 'number'
                ? userInfo.stats.followerCount
                : null,
            followingCount:
              typeof userInfo.stats?.followingCount === 'number'
                ? userInfo.stats.followingCount
                : null,
            totalLikes: totalLikesRaw,
          };

          profileDetailsCache.set(cacheKey, { data: details, cachedAt: Date.now() });
          if (profileDetailsCache.size > 200) {
            const oldest = profileDetailsCache.keys().next().value;
            if (oldest) profileDetailsCache.delete(oldest);
          }
          return details;
        }
      }
    }
  } catch {
    // Tentar fallback básico abaixo
  }

  // Fallback para nome/avatar via api-live/user/room (sem inventar contagens)
  try {
    const fallback = await fetchApiLiveUserRoom(username, cookie);
    if (fallback.kind === 'ok' && fallback.user) {
      const avatarRaw =
        fallback.user.avatarLarger ||
        fallback.user.avatarMedium ||
        fallback.user.avatarThumb ||
        null;
      return {
        uniqueId: fallback.user.uniqueId || username,
        nickname: fallback.user.nickname || fallback.user.uniqueId || username,
        avatarUrl: avatarRaw && isAllowedCdnUrl(avatarRaw) ? avatarRaw : null,
        followerCount: null,
        followingCount: null,
        totalLikes: null,
      };
    }
  } catch {
    // ignorar
  }

  return null;
}

export async function lookupLiveRoom(rawUsername: string, bypassCache = false): Promise<LiveLookupResponse> {
  const checkedAt = Date.now();
  const username = sanitizeUsername(rawUsername);
  if (!username) {
    return {
      status: 'invalid_username',
      username: rawUsername.trim(),
      message: 'Digite um nome de usuário válido do TikTok (letras, números, underlines ou pontos).',
      checkedAt,
    };
  }

  const cacheKey = username.toLowerCase();
  if (!bypassCache) {
    const cached = lookupCache.get(cacheKey);
    if (cached && checkedAt - cached.cachedAt < 4000) {
      return cached.data;
    }
  }

  try {
    const cookie = await getTtwidCookie();
    let primary = await fetchApiLiveUserRoom(username, cookie);

    if (primary.kind === 'error') {
      const fallback = await fetchHtmlFallbackUserRoom(username, cookie);
      if (fallback.kind === 'ok' || fallback.kind === 'not_found') {
        primary = fallback;
      }
    }

    if (primary.kind === 'rate_limited') {
      return {
        status: 'rate_limited',
        username,
        message: 'O TikTok limitou temporariamente as consultas. Aguarde alguns segundos e tente novamente.',
        checkedAt,
      };
    }

    if (primary.kind === 'not_found') {
      const result: LiveLookupResponse = {
        status: 'not_found',
        username,
        message: `Nenhuma conta pública encontrada para @${username}.`,
        checkedAt,
      };
      lookupCache.set(cacheKey, { data: result, cachedAt: checkedAt });
      return result;
    }

    if (primary.kind === 'error' || !primary.user) {
      return {
        status: 'error',
        username,
        message: 'Não foi possível consultar os dados da sala no TikTok agora. Tente novamente.',
        checkedAt,
      };
    }

    const user = primary.user;
    const liveRoom = primary.liveRoom;
    const avatarRaw = user.avatarMedium || user.avatarThumb || user.avatarLarger || null;
    const userProfile = {
      uniqueId: user.uniqueId || username,
      nickname: user.nickname || user.uniqueId || username,
      avatarUrl: avatarRaw && isAllowedCdnUrl(avatarRaw) ? avatarRaw : null,
    };

    rememberRealProfile({
      uniqueId: userProfile.uniqueId,
      nickname: userProfile.nickname,
      avatarUrl: userProfile.avatarUrl,
      isLive: liveRoom?.status === 2,
      viewerCount:
        liveRoom?.status === 2 && typeof liveRoom.liveRoomStats?.userCount === 'number'
          ? liveRoom.liveRoomStats.userCount
          : null,
    });

    if (primary.isAgeGate) {
      return {
        status: 'restricted',
        username: userProfile.uniqueId,
        user: userProfile,
        message: 'Esta transmissão possui restrição de idade no TikTok e não pode ser exibida sem login.',
        checkedAt,
      };
    }

    if (liveRoom?.liveSubOnly === 1) {
      return {
        status: 'restricted',
        username: userProfile.uniqueId,
        user: userProfile,
        message: 'Esta transmissão é exclusiva para assinantes e não está disponível publicamente.',
        checkedAt,
      };
    }

    if (liveRoom?.paidEvent && typeof liveRoom.paidEvent.paid_type === 'number' && liveRoom.paidEvent.paid_type > 0) {
      return {
        status: 'restricted',
        username: userProfile.uniqueId,
        user: userProfile,
        message: 'Esta transmissão é um evento pago.',
        checkedAt,
      };
    }

    const roomId = user.roomId;
    if (!roomId || liveRoom?.status !== 2) {
      const result: LiveLookupResponse = {
        status: 'offline',
        username: userProfile.uniqueId,
        user: userProfile,
        message: `@${userProfile.uniqueId} não está ao vivo no momento.`,
        checkedAt,
      };
      lookupCache.set(cacheKey, { data: result, cachedAt: checkedAt });
      return result;
    }

    // Cross-verify via webcast/room/info and collect full stream_url options
    const webcastInfo = await fetchWebcastRoomInfo(roomId, cookie);
    if (webcastInfo && typeof webcastInfo.status === 'number' && webcastInfo.status !== 2) {
      const result: LiveLookupResponse = {
        status: 'offline',
        username: userProfile.uniqueId,
        user: userProfile,
        message: `@${userProfile.uniqueId} não está ao vivo no momento.`,
        checkedAt,
      };
      lookupCache.set(cacheKey, { data: result, cachedAt: checkedAt });
      return result;
    }

    if (webcastInfo?.live_sub_only === 1) {
      return {
        status: 'restricted',
        username: userProfile.uniqueId,
        user: userProfile,
        message: 'Esta transmissão é exclusiva para assinantes e não está disponível publicamente.',
        checkedAt,
      };
    }

    const sources = new Map<string, StreamSource>();

    collectSourcesFromPullData(
      webcastInfo?.stream_url?.live_core_sdk_data?.pull_data?.stream_data,
      sources
    );
    collectSourcesFromPullData(liveRoom.streamData?.pull_data?.stream_data, sources);

    if (sources.size === 0 && webcastInfo?.stream_url?.flv_pull_url) {
      for (const [key, flvUrl] of Object.entries(webcastInfo.stream_url.flv_pull_url)) {
        if (flvUrl && isAllowedCdnUrl(flvUrl) && !sources.has(key)) {
          sources.set(key, {
            flvUrl,
            hlsUrl: webcastInfo.stream_url.hls_pull_url_map?.[key],
            resolution: null,
            bitrate: null,
          });
        }
      }
    }

    if (sources.size === 0) {
      return {
        status: 'error',
        username: userProfile.uniqueId,
        user: userProfile,
        message: 'LIVE detectada, mas nenhuma URL de transmissão pública reproduzível foi retornada.',
        checkedAt,
      };
    }

    const sortedKeys = [...sources.keys()].sort((a, b) => {
      const ia = QUALITY_ORDER.indexOf(a);
      const ib = QUALITY_ORDER.indexOf(b);
      return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib);
    });

    const preferredDefault =
      webcastInfo?.stream_url?.live_core_sdk_data?.pull_data?.options?.default_quality?.sdk_key ||
      liveRoom.streamData?.pull_data?.options?.default_quality?.sdk_key;
    const defaultQuality =
      preferredDefault && sources.has(preferredDefault)
        ? preferredDefault
        : sortedKeys.includes('hd')
          ? 'hd'
          : sortedKeys[0];

    const qualities: StreamQuality[] = sortedKeys.map((key) => {
      const src = sources.get(key)!;
      return {
        key,
        label: QUALITY_LABELS[key] || key.toUpperCase(),
        resolution: src.resolution,
        bitrate: src.bitrate,
      };
    });

    const defaultFlv = sources.get(defaultQuality)!.flvUrl;
    const parsedExpire = parseExpireFromUrl(defaultFlv);
    const expiresAt = parsedExpire ?? checkedAt + 10 * 60 * 1000;

    const directHls =
      webcastInfo?.stream_url?.hls_pull_url && isAllowedCdnUrl(webcastInfo.stream_url.hls_pull_url)
        ? webcastInfo.stream_url.hls_pull_url
        : null;

    const streamId = crypto.randomBytes(16).toString('hex');
    streamRegistry.set(streamId, {
      streamId,
      username: userProfile.uniqueId,
      roomId,
      sources,
      defaultQuality,
      directHlsUrl: directHls,
      createdAt: checkedAt,
      expiresAt,
    });

    const coverRaw = liveRoom.coverUrl || webcastInfo?.cover?.url_list?.[0] || null;
    const startedAtRaw = liveRoom.startTime || webcastInfo?.create_time || null;

    const result: LiveLookupResponse = {
      status: 'live',
      username: userProfile.uniqueId,
      user: userProfile,
      room: {
        roomId,
        title: webcastInfo?.title || liveRoom.title || `@${userProfile.uniqueId} AO VIVO`,
        viewerCount:
          typeof webcastInfo?.user_count === 'number'
            ? webcastInfo.user_count
            : typeof liveRoom.liveRoomStats?.userCount === 'number'
              ? liveRoom.liveRoomStats.userCount
              : null,
        totalViewers:
          typeof webcastInfo?.stats?.total_user === 'number'
            ? webcastInfo.stats.total_user
            : typeof webcastInfo?.stats?.enter_count === 'number'
              ? webcastInfo.stats.enter_count
              : typeof liveRoom.liveRoomStats?.enterCount === 'number'
                ? liveRoom.liveRoomStats.enterCount
                : null,
        startedAt: startedAtRaw ? (startedAtRaw > 1e12 ? startedAtRaw : startedAtRaw * 1000) : null,
        coverUrl: coverRaw && isAllowedCdnUrl(coverRaw) ? coverRaw : null,
      },
      stream: {
        streamId,
        flvUrl: `/api/stream/${streamId}/live.flv?q=${encodeURIComponent(defaultQuality)}`,
        hlsUrl: `/api/stream/${streamId}/index.m3u8?q=${encodeURIComponent(defaultQuality)}`,
        qualities,
        defaultQuality,
        expiresAt,
      },
      checkedAt,
    };

    lookupCache.set(cacheKey, { data: result, cachedAt: checkedAt });
    return result;
  } catch {
    return {
      status: 'error',
      username,
      message: 'Falha de rede ao consultar o status da LIVE no TikTok.',
      checkedAt,
    };
  }
}
