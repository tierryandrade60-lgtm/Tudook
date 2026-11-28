import type { Request, Response } from 'express';
import { ControlEvent, TikTokLiveConnection, WebcastEvent } from 'tiktok-live-connector';
import type {
  LiveCommentItem,
  LiveFeedSnapshot,
  LiveGiftItem,
  LiveParticipant,
  LiveSseMessage,
  LiveStats,
} from '../src/types/live.ts';
import { getRequestHeaders, isAllowedCdnUrl, sanitizeUsername } from './tiktok.ts';

const MAX_COMMENTS = 300;
const MAX_GIFTS = 100;
const MAX_VIEWERS = 250;
const IDLE_DISCONNECT_MS = 15_000;

interface RawProtoUser {
  id?: string | number;
  idStr?: string;
  uniqueId?: string;
  displayId?: string;
  nickname?: string;
  avatarThumb?: { urlList?: string[] };
  avatarMedium?: { urlList?: string[] };
  avatarLarge?: { urlList?: string[] };
  userAttr?: {
    isAdmin?: boolean;
    isSuperAdmin?: boolean;
    isChannelAdmin?: boolean;
  };
}

interface RawUserIdentity {
  isModeratorOfAnchor?: boolean;
  isAnchor?: boolean;
}

interface RoomLiveHub {
  key: string;
  username: string;
  connection: TikTokLiveConnection | null;
  subscribers: Set<Response>;
  connected: boolean;
  connecting: boolean;
  streamEnded: boolean;
  error?: string;
  stats: LiveStats;
  comments: LiveCommentItem[];
  commentIds: Set<string>;
  moderators: Map<string, LiveParticipant>;
  viewers: Map<string, LiveParticipant>;
  topViewerIds: string[];
  gifts: LiveGiftItem[];
  giftCombos: Map<string, { repeatCount: number; diamondUnit: number }>;
  guests: Map<string, import('../src/types/live.ts').LiveGuestWindow>;
  cohostDetected: boolean;
  idleTimer: ReturnType<typeof setTimeout> | null;
  lastActivityAt: number;
}

const hubs = new Map<string, RoomLiveHub>();

function pickSafeAvatar(user?: RawProtoUser): string | null {
  if (!user) return null;
  const candidates = [
    ...(user.avatarThumb?.urlList ?? []),
    ...(user.avatarMedium?.urlList ?? []),
    ...(user.avatarLarge?.urlList ?? []),
  ];
  for (const url of candidates) {
    if (typeof url === 'string' && isAllowedCdnUrl(url)) {
      return url;
    }
  }
  return null;
}

function extractParticipant(
  user?: RawProtoUser,
  identity?: RawUserIdentity,
  score?: number
): LiveParticipant | null {
  if (!user) return null;
  const userId = String(user.id ?? user.idStr ?? user.displayId ?? user.uniqueId ?? '');
  const uniqueId = String(user.displayId ?? user.uniqueId ?? '');
  const nickname = String(user.nickname ?? uniqueId ?? '');
  if (!userId && !uniqueId && !nickname) return null;

  const isSuperMod = Boolean(user.userAttr?.isSuperAdmin);
  const isModerator = Boolean(
    user.userAttr?.isAdmin ||
      user.userAttr?.isSuperAdmin ||
      user.userAttr?.isChannelAdmin ||
      identity?.isModeratorOfAnchor
  );

  return {
    userId: userId || uniqueId || nickname,
    uniqueId,
    nickname: nickname || uniqueId || 'Espectador',
    avatarUrl: pickSafeAvatar(user),
    isModerator,
    isSuperMod,
    isHost: Boolean(identity?.isAnchor),
    points: typeof score === 'number' && Number.isFinite(score) && score > 0 ? score : 0,
    lastSeenAt: Date.now(),
  };
}

function sortedViewers(hub: RoomLiveHub): LiveParticipant[] {
  return [...hub.viewers.values()]
    .sort((a, b) => {
      if (a.points !== b.points) {
        return b.points - a.points;
      }
      return b.lastSeenAt - a.lastSeenAt;
    })
    .slice(0, MAX_VIEWERS);
}

function sortedModerators(hub: RoomLiveHub): LiveParticipant[] {
  return [...hub.moderators.values()].sort((a, b) => {
    if (Boolean(a.isSuperMod) !== Boolean(b.isSuperMod)) {
      return a.isSuperMod ? -1 : 1;
    }
    if (a.points !== b.points) {
      return b.points - a.points;
    }
    return b.lastSeenAt - a.lastSeenAt;
  });
}

function buildSnapshot(hub: RoomLiveHub): LiveFeedSnapshot {
  return {
    username: hub.username,
    connected: hub.connected,
    streamEnded: hub.streamEnded,
    error: hub.error,
    stats: { ...hub.stats },
    comments: [...hub.comments],
    moderators: sortedModerators(hub),
    viewers: sortedViewers(hub),
    gifts: [...hub.gifts],
    guests: [...hub.guests.values()],
    cohostDetected: hub.cohostDetected,
  };
}

function broadcast(hub: RoomLiveHub, msg: LiveSseMessage): void {
  const payload = `data: ${JSON.stringify(msg)}\n\n`;
  for (const res of hub.subscribers) {
    if (!res.writableEnded) {
      res.write(payload);
    }
  }
}

function upsertParticipant(
  hub: RoomLiveHub,
  p: LiveParticipant | null
): { viewer?: LiveParticipant; moderator?: LiveParticipant } {
  if (!p) return {};

  const existingViewer = hub.viewers.get(p.userId);
  const merged: LiveParticipant = {
    ...existingViewer,
    ...p,
    avatarUrl: p.avatarUrl || existingViewer?.avatarUrl || null,
    uniqueId: p.uniqueId || existingViewer?.uniqueId || '',
    nickname: p.nickname || existingViewer?.nickname || 'Espectador',
    isModerator: Boolean(existingViewer?.isModerator || p.isModerator),
    isSuperMod: Boolean(existingViewer?.isSuperMod || p.isSuperMod),
    points: Math.max(existingViewer?.points ?? 0, p.points),
  };

  hub.viewers.set(p.userId, merged);
  if (hub.viewers.size > MAX_VIEWERS * 2) {
    const keepIds = new Set(sortedViewers(hub).map((v) => v.userId));
    for (const key of hub.viewers.keys()) {
      if (!keepIds.has(key)) hub.viewers.delete(key);
    }
  }

  let moderator: LiveParticipant | undefined;
  if (merged.isModerator) {
    hub.moderators.set(merged.userId, merged);
    moderator = merged;
  }

  return { viewer: merged, moderator };
}

function applyRoomInfoData(hub: RoomLiveHub, d: Record<string, unknown> | undefined): void {
  if (!d) return;
  const stats = d.stats as Record<string, unknown> | undefined;

  if (typeof d.user_count === 'number') {
    hub.stats.viewerCount = Number(d.user_count);
  }
  const likeTotal = Number(d.like_count ?? stats?.like_count ?? 0);
  if (likeTotal > hub.stats.likeCount) {
    hub.stats.likeCount = likeTotal;
  }
  const totalViewers = Number(stats?.total_user ?? stats?.enter_count ?? stats?.replay_viewers ?? 0);
  if (totalViewers > hub.stats.totalViewers) {
    hub.stats.totalViewers = totalViewers;
  }
  const followTotal = Number(stats?.follow_count ?? 0);
  if (followTotal > hub.stats.followCount) {
    hub.stats.followCount = followTotal;
  }
  const shareTotal = Number(stats?.share_count ?? 0);
  if (shareTotal > hub.stats.shareCount) {
    hub.stats.shareCount = shareTotal;
  }

  const linkMic = d.link_mic as
    | {
        channel_id?: number;
        linked_user_list?: unknown[];
        audience_id_list?: unknown[];
        battle_scores?: unknown[];
      }
    | undefined;
  if (
    linkMic &&
    (Number(linkMic.channel_id || 0) > 0 ||
      (Array.isArray(linkMic.linked_user_list) && linkMic.linked_user_list.length > 0) ||
      (Array.isArray(linkMic.audience_id_list) && linkMic.audience_id_list.length > 0) ||
      (Array.isArray(linkMic.battle_scores) && linkMic.battle_scores.length > 0))
  ) {
    hub.cohostDetected = true;
  }
}

async function seedInitialStats(hub: RoomLiveHub, roomId: string): Promise<void> {
  try {
    const res = await fetch(
      `https://webcast.tiktok.com/webcast/room/info/?aid=1988&room_id=${encodeURIComponent(roomId)}`,
      {
        headers: getRequestHeaders(),
        signal: AbortSignal.timeout(6000),
      }
    );
    if (!res.ok) return;
    const json = (await res.json()) as { data?: Record<string, unknown> };
    if (!json.data) return;
    applyRoomInfoData(hub, json.data);
    broadcast(hub, { type: 'stats', payload: { stats: { ...hub.stats } } });
  } catch {
    // Non-fatal
  }
}

async function startHubConnection(hub: RoomLiveHub): Promise<void> {
  if (hub.connecting || hub.connected) return;
  hub.connecting = true;
  hub.error = undefined;

  const conn = new TikTokLiveConnection(hub.username, {
    processInitialData: true,
    enableExtendedGiftInfo: false,
    fetchRoomInfoOnConnect: true,
  });
  hub.connection = conn;

  conn.on(WebcastEvent.CHAT, (raw: unknown) => {
    const d = raw as {
      common?: { msgId?: string; createTime?: string };
      content?: string;
      user?: RawProtoUser;
      userIdentity?: RawUserIdentity;
    };
    const text = (d.content ?? '').trim();
    if (!text) return;

    const participant = extractParticipant(d.user, d.userIdentity);
    const msgId = String(
      d.common?.msgId || `${participant?.userId || 'u'}_${d.common?.createTime || Date.now()}_${text}`
    );
    if (hub.commentIds.has(msgId)) return;

    hub.commentIds.add(msgId);
    if (hub.commentIds.size > MAX_COMMENTS * 3) {
      const first = hub.commentIds.values().next().value;
      if (first) hub.commentIds.delete(first);
    }

    const { viewer, moderator } = upsertParticipant(hub, participant);
    hub.stats.commentCount += 1;

    const item: LiveCommentItem = {
      id: msgId,
      userId: participant?.userId ?? msgId,
      uniqueId: participant?.uniqueId ?? '',
      nickname: participant?.nickname ?? 'Espectador',
      avatarUrl: participant?.avatarUrl ?? null,
      isModerator: Boolean(participant?.isModerator),
      isHost: Boolean(participant?.isHost),
      comment: text,
      timestamp: Number(d.common?.createTime || Date.now()),
    };

    hub.comments.push(item);
    if (hub.comments.length > MAX_COMMENTS) {
      hub.comments.shift();
    }
    hub.lastActivityAt = Date.now();

    broadcast(hub, {
      type: 'comment',
      payload: {
        comment: item,
        stats: { ...hub.stats },
        moderator,
        viewer,
      },
    });
  });

  conn.on(WebcastEvent.ROOM_USER, (raw: unknown) => {
    const d = raw as {
      total?: number | string;
      totalUser?: number | string;
      ranks?: Array<{
        score?: number | string;
        user?: RawProtoUser;
      }>;
    };

    if (d.total !== undefined) {
      hub.stats.viewerCount = Math.max(0, Number(d.total) || 0);
    }
    if (d.totalUser !== undefined) {
      hub.stats.totalViewers = Math.max(hub.stats.totalViewers, Number(d.totalUser) || 0);
    }

    const topIds: string[] = [];
    const moderatorsAdded: LiveParticipant[] = [];
    for (const entry of d.ranks ?? []) {
      const p = extractParticipant(entry.user, undefined, Number(entry.score || 0));
      if (!p) continue;
      topIds.push(p.userId);
      const { moderator } = upsertParticipant(hub, p);
      if (moderator) moderatorsAdded.push(moderator);
    }
    if (topIds.length > 0) {
      hub.topViewerIds = topIds;
    }

    hub.lastActivityAt = Date.now();
    broadcast(hub, {
      type: 'room_user',
      payload: {
        stats: { ...hub.stats },
        viewers: sortedViewers(hub),
        moderatorsAdded,
      },
    });
  });

  conn.on(WebcastEvent.LIKE, (raw: unknown) => {
    const d = raw as {
      count?: number | string;
      total?: number | string;
      user?: RawProtoUser;
    };
    const total = Number(d.total ?? 0);
    const count = Number(d.count ?? 0);
    if (total > hub.stats.likeCount) {
      hub.stats.likeCount = total;
    } else if (count > 0) {
      hub.stats.likeCount += count;
    }

    const participant = extractParticipant(d.user);
    const { viewer, moderator } = upsertParticipant(hub, participant);
    hub.lastActivityAt = Date.now();

    broadcast(hub, {
      type: 'like',
      payload: {
        stats: { ...hub.stats },
        moderator,
        viewer,
      },
    });
  });

  conn.on(WebcastEvent.GIFT, (raw: unknown) => {
    const d = raw as {
      common?: { msgId?: string; createTime?: string };
      giftId?: string | number;
      groupId?: string;
      repeatCount?: number;
      comboCount?: number;
      repeatEnd?: number;
      user?: RawProtoUser;
      gift?: {
        name?: string;
        diamondCount?: number;
        image?: { urlList?: string[] };
      };
      giftDetails?: {
        giftName?: string;
        diamondCount?: number;
        giftImage?: { giftPictureUrl?: string };
      };
    };

    const participant = extractParticipant(d.user);
    const { viewer, moderator } = upsertParticipant(hub, participant);

    const giftId = String(d.giftId ?? '0');
    const giftName =
      d.gift?.name || d.giftDetails?.giftName || `Presente #${giftId}`;
    const diamondUnit = Number(d.gift?.diamondCount ?? d.giftDetails?.diamondCount ?? 0);
    const repeatCount = Math.max(1, Number(d.repeatCount ?? d.comboCount ?? 1));
    const groupId = String(d.groupId || d.common?.msgId || `${participant?.userId}_${giftId}_${Date.now()}`);

    const rawGiftUrl =
      d.gift?.image?.urlList?.[0] || d.giftDetails?.giftImage?.giftPictureUrl || '';
    const giftImageUrl = rawGiftUrl && isAllowedCdnUrl(rawGiftUrl) ? rawGiftUrl : null;

    const prevCombo = hub.giftCombos.get(groupId);
    if (prevCombo) {
      const deltaRepeat = Math.max(0, repeatCount - prevCombo.repeatCount);
      hub.stats.diamondCount += deltaRepeat * diamondUnit;
      prevCombo.repeatCount = Math.max(prevCombo.repeatCount, repeatCount);
    } else {
      hub.giftCombos.set(groupId, { repeatCount, diamondUnit });
      hub.stats.giftCount += 1;
      hub.stats.diamondCount += repeatCount * diamondUnit;
      if (hub.giftCombos.size > MAX_GIFTS * 4) {
        const first = hub.giftCombos.keys().next().value;
        if (first) hub.giftCombos.delete(first);
      }
    }

    const giftItem: LiveGiftItem = {
      id: String(d.common?.msgId || groupId),
      groupId,
      userId: participant?.userId ?? groupId,
      uniqueId: participant?.uniqueId ?? '',
      nickname: participant?.nickname ?? 'Espectador',
      avatarUrl: participant?.avatarUrl ?? null,
      giftId,
      giftName,
      giftImageUrl,
      repeatCount,
      diamondCount: diamondUnit * repeatCount,
      timestamp: Number(d.common?.createTime || Date.now()),
    };

    const existingIdx = hub.gifts.findIndex((g) => g.groupId === groupId);
    if (existingIdx >= 0) {
      hub.gifts[existingIdx] = giftItem;
    } else {
      hub.gifts.unshift(giftItem);
      if (hub.gifts.length > MAX_GIFTS) {
        hub.gifts.pop();
      }
    }

    hub.lastActivityAt = Date.now();
    broadcast(hub, {
      type: 'gift',
      payload: {
        gift: giftItem,
        stats: { ...hub.stats },
        moderator,
        viewer,
      },
    });
  });

  conn.on(WebcastEvent.MEMBER, (raw: unknown) => {
    const d = raw as {
      user?: RawProtoUser;
      actionId?: number;
    };
    const participant = extractParticipant(d.user);
    const { viewer, moderator } = upsertParticipant(hub, participant);
    if (!viewer) return;
    hub.lastActivityAt = Date.now();
    broadcast(hub, {
      type: 'member',
      payload: { viewer, moderator },
    });
  });

  const handleShareEvent = (raw: unknown) => {
    const d = raw as {
      shareCount?: number | string;
      user?: RawProtoUser;
    };
    const explicitCount = Number(d.shareCount ?? 0);
    hub.stats.shareCount =
      Number.isFinite(explicitCount) && explicitCount > hub.stats.shareCount
        ? explicitCount
        : hub.stats.shareCount + 1;
    upsertParticipant(hub, extractParticipant(d.user));
    hub.lastActivityAt = Date.now();
    broadcast(hub, { type: 'stats', payload: { stats: { ...hub.stats } } });
  };

  const handleFollowEvent = (raw: unknown) => {
    const d = raw as {
      followCount?: number | string;
      user?: RawProtoUser;
    };
    const explicitCount = Number(d.followCount ?? 0);
    hub.stats.followCount =
      Number.isFinite(explicitCount) && explicitCount > hub.stats.followCount
        ? explicitCount
        : hub.stats.followCount + 1;
    upsertParticipant(hub, extractParticipant(d.user));
    hub.lastActivityAt = Date.now();
    broadcast(hub, { type: 'stats', payload: { stats: { ...hub.stats } } });
  };

  conn.on(WebcastEvent.SHARE, handleShareEvent);
  conn.on(WebcastEvent.FOLLOW, handleFollowEvent);
  conn.on(WebcastEvent.SOCIAL, (raw: unknown) => {
    const d = raw as {
      common?: { displayText?: { key?: string } };
      action?: string | number;
      shareCount?: number | string;
      followCount?: number | string;
    };
    const key = String(d.common?.displayText?.key || '').toLowerCase();
    if (key.includes('share') || Number(d.shareCount || 0) > 0) {
      handleShareEvent(raw);
    } else if (key.includes('follow') || Number(d.followCount || 0) > 0) {
      handleFollowEvent(raw);
    }
  });

  const markCohost = () => {
    if (!hub.cohostDetected) {
      hub.cohostDetected = true;
      broadcast(hub, {
        type: 'guests',
        payload: { guests: [...hub.guests.values()], cohostDetected: true },
      });
    }
  };

  conn.on(WebcastEvent.LINK_MIC_LAYOUT_STATE, markCohost);
  conn.on(WebcastEvent.LINK_MIC_ARMIES, markCohost);
  conn.on(WebcastEvent.LINK_MIC_BATTLE, markCohost);

  conn.on(WebcastEvent.LINK_STATE, (raw: unknown) => {
    const d = raw as {
      userStates?: Array<{
        user?: RawProtoUser & { userId?: string; nickName?: string };
        audioMuted?: number;
        videoMuted?: number;
      }>;
    };
    hub.cohostDetected = true;
    const nextMap = new Map<string, import('../src/types/live.ts').LiveGuestWindow>();
    for (const st of d.userStates ?? []) {
      const uid = String(st.user?.id ?? st.user?.idStr ?? st.user?.userId ?? '');
      if (!uid) continue;
      const uniqueId = String(st.user?.displayId ?? st.user?.uniqueId ?? '');
      const nickname = String(st.user?.nickname ?? st.user?.nickName ?? uniqueId ?? 'Convidado');
      nextMap.set(uid, {
        userId: uid,
        uniqueId,
        nickname,
        avatarUrl: pickSafeAvatar(st.user),
        streamUrl: null,
        audioMuted: Boolean(st.audioMuted),
        videoMuted: Boolean(st.videoMuted),
        isSpeaking: false,
      });
    }
    if (nextMap.size > 0) {
      hub.guests = nextMap;
    }
    broadcast(hub, {
      type: 'guests',
      payload: { guests: [...hub.guests.values()], cohostDetected: true },
    });
  });

  const handleEnded = () => {
    hub.streamEnded = true;
    hub.connected = false;
    hub.connecting = false;
    broadcast(hub, {
      type: 'status',
      payload: { connected: false, streamEnded: true },
    });
  };

  conn.on(WebcastEvent.STREAM_END, handleEnded);

  conn.on(ControlEvent.DISCONNECTED, () => {
    hub.connected = false;
    hub.connecting = false;
    broadcast(hub, {
      type: 'status',
      payload: { connected: false, streamEnded: hub.streamEnded },
    });
  });

  conn.on(ControlEvent.ERROR, (err: unknown) => {
    const message = err instanceof Error ? err.message : 'Falha na conexão do feed em tempo real.';
    hub.error = message;
    broadcast(hub, {
      type: 'status',
      payload: { connected: hub.connected, streamEnded: hub.streamEnded, error: message },
    });
  });

  try {
    const state = await conn.connect();
    hub.connected = true;
    hub.connecting = false;
    hub.streamEnded = false;
    hub.error = undefined;

    applyRoomInfoData(hub, (state?.roomInfo as { data?: Record<string, unknown> } | null)?.data);
    if (state?.roomId) {
      await seedInitialStats(hub, String(state.roomId));
    }

    broadcast(hub, {
      type: 'snapshot',
      payload: buildSnapshot(hub),
    });
  } catch (err) {
    hub.connected = false;
    hub.connecting = false;
    hub.error =
      err instanceof Error
        ? err.message
        : 'Não foi possível conectar ao feed em tempo real desta transmissão.';
    broadcast(hub, {
      type: 'status',
      payload: {
        connected: false,
        streamEnded: false,
        error: hub.error,
      },
    });
  }
}

function getOrCreateHub(username: string): RoomLiveHub {
  const key = username.toLowerCase();
  const existing = hubs.get(key);
  if (existing) {
    if (existing.idleTimer) {
      clearTimeout(existing.idleTimer);
      existing.idleTimer = null;
    }
    return existing;
  }

  const hub: RoomLiveHub = {
    key,
    username,
    connection: null,
    subscribers: new Set(),
    connected: false,
    connecting: false,
    streamEnded: false,
    stats: {
      viewerCount: 0,
      totalViewers: 0,
      likeCount: 0,
      commentCount: 0,
      giftCount: 0,
      diamondCount: 0,
      shareCount: 0,
      followCount: 0,
    },
    comments: [],
    commentIds: new Set(),
    moderators: new Map(),
    viewers: new Map(),
    topViewerIds: [],
    gifts: [],
    giftCombos: new Map(),
    guests: new Map(),
    cohostDetected: false,
    idleTimer: null,
    lastActivityAt: Date.now(),
  };

  hubs.set(key, hub);
  return hub;
}

function teardownHub(key: string): void {
  const hub = hubs.get(key);
  if (!hub) return;
  hubs.delete(key);
  if (hub.idleTimer) {
    clearTimeout(hub.idleTimer);
    hub.idleTimer = null;
  }
  try {
    hub.connection?.disconnect();
  } catch {
    // ignore disconnect errors
  }
}

export function cleanupAllLiveHubs(): void {
  for (const key of [...hubs.keys()]) {
    teardownHub(key);
  }
}

export function handleLiveEventsSse(req: Request, res: Response): void {
  const username = sanitizeUsername(req.params.username);
  if (!username) {
    res.status(400).json({ error: 'Nome de usuário do TikTok inválido.' });
    return;
  }

  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  const hub = getOrCreateHub(username);
  hub.subscribers.add(res);

  // Send immediate snapshot so UI renders right away
  const initMsg: LiveSseMessage = {
    type: 'snapshot',
    payload: buildSnapshot(hub),
  };
  res.write(`data: ${JSON.stringify(initMsg)}\n\n`);

  if (!hub.connected && !hub.connecting && !hub.streamEnded) {
    void startHubConnection(hub);
  }

  const heartbeat = setInterval(() => {
    if (!res.writableEnded) {
      res.write(': ping\n\n');
    }
  }, 20_000);

  req.on('close', () => {
    clearInterval(heartbeat);
    hub.subscribers.delete(res);
    if (hub.subscribers.size === 0) {
      hub.idleTimer = setTimeout(() => {
        if (hub.subscribers.size === 0) {
          teardownHub(hub.key);
        }
      }, IDLE_DISCONNECT_MS);
    }
  });
}
