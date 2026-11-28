import { useEffect, useState } from 'react';
import type { LiveFeedSnapshot, LiveParticipant, LiveSseMessage } from '../types/live';

const MAX_COMMENTS = 300;
const MAX_GIFTS = 100;
const MAX_VIEWERS = 250;

const EMPTY_SNAPSHOT: LiveFeedSnapshot = {
  username: '',
  connected: false,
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
  moderators: [],
  viewers: [],
  gifts: [],
  guests: [],
  cohostDetected: false,
};

function mergeAndSortViewers(
  prev: LiveParticipant[],
  incoming?: LiveParticipant
): LiveParticipant[] {
  if (!incoming) return prev;
  const existing = prev.find((v) => v.userId === incoming.userId);
  const merged: LiveParticipant = {
    ...existing,
    ...incoming,
    avatarUrl: incoming.avatarUrl || existing?.avatarUrl || null,
    uniqueId: incoming.uniqueId || existing?.uniqueId || '',
    nickname: incoming.nickname || existing?.nickname || 'Espectador',
    isModerator: Boolean(existing?.isModerator || incoming.isModerator),
    isSuperMod: Boolean(existing?.isSuperMod || incoming.isSuperMod),
    points: Math.max(existing?.points ?? 0, incoming.points ?? 0),
  };

  return [...prev.filter((v) => v.userId !== incoming.userId), merged]
    .sort((a, b) => {
      if (a.points !== b.points) {
        return b.points - a.points;
      }
      return b.lastSeenAt - a.lastSeenAt;
    })
    .slice(0, MAX_VIEWERS);
}

function mergeModerators(
  prev: LiveParticipant[],
  incoming?: LiveParticipant
): LiveParticipant[] {
  if (!incoming) return prev;
  const existing = prev.find((m) => m.userId === incoming.userId);
  const merged: LiveParticipant = {
    ...existing,
    ...incoming,
    points: Math.max(existing?.points ?? 0, incoming.points ?? 0),
    isModerator: true,
    isSuperMod: Boolean(existing?.isSuperMod || incoming.isSuperMod),
  };
  return [merged, ...prev.filter((m) => m.userId !== incoming.userId)].sort((a, b) => {
    if (Boolean(a.isSuperMod) !== Boolean(b.isSuperMod)) {
      return a.isSuperMod ? -1 : 1;
    }
    if (a.points !== b.points) return b.points - a.points;
    return b.lastSeenAt - a.lastSeenAt;
  });
}

export function useLiveFeed(
  username: string | null,
  enabled: boolean,
  initialViewerCount?: number | null,
  initialTotalViewers?: number | null,
  onStreamEnded?: () => void
) {
  const [feed, setFeed] = useState<LiveFeedSnapshot>(() => ({
    ...EMPTY_SNAPSHOT,
    stats: {
      ...EMPTY_SNAPSHOT.stats,
      viewerCount: initialViewerCount ?? 0,
      totalViewers: initialTotalViewers ?? 0,
    },
  }));

  useEffect(() => {
    if (!username || !enabled) {
      setFeed(EMPTY_SNAPSHOT);
      return;
    }

    setFeed({
      ...EMPTY_SNAPSHOT,
      username,
      stats: {
        ...EMPTY_SNAPSHOT.stats,
        viewerCount: initialViewerCount ?? 0,
        totalViewers: initialTotalViewers ?? 0,
      },
    });

    const source = new EventSource(`/api/live/${encodeURIComponent(username)}/events`);

    source.onmessage = (evt) => {
      let msg: LiveSseMessage;
      try {
        msg = JSON.parse(evt.data) as LiveSseMessage;
      } catch {
        return;
      }

      if (msg.type === 'snapshot') {
        const snap = msg.payload;
        setFeed({
          ...snap,
          stats: {
            ...snap.stats,
            viewerCount:
              snap.stats.viewerCount > 0
                ? snap.stats.viewerCount
                : (initialViewerCount ?? 0),
            totalViewers:
              snap.stats.totalViewers > 0
                ? snap.stats.totalViewers
                : (initialTotalViewers ?? 0),
          },
        });
        if (snap.streamEnded) {
          onStreamEnded?.();
        }
        return;
      }

      if (msg.type === 'comment') {
        const { comment, stats, moderator, viewer } = msg.payload;
        setFeed((prev) => {
          const exists = prev.comments.some((c) => c.id === comment.id);
          const nextComments = exists
            ? prev.comments
            : [...prev.comments.slice(-(MAX_COMMENTS - 1)), comment];

          return {
            ...prev,
            connected: true,
            stats,
            comments: nextComments,
            moderators: mergeModerators(prev.moderators, moderator),
            viewers: mergeAndSortViewers(prev.viewers, viewer),
          };
        });
        return;
      }

      if (msg.type === 'gift') {
        const { gift, stats, moderator, viewer } = msg.payload;
        setFeed((prev) => {
          const idx = prev.gifts.findIndex((g) => g.groupId === gift.groupId);
          const nextGifts =
            idx >= 0
              ? prev.gifts.map((g, i) => (i === idx ? gift : g))
              : [gift, ...prev.gifts].slice(0, MAX_GIFTS);

          return {
            ...prev,
            connected: true,
            stats,
            gifts: nextGifts,
            moderators: mergeModerators(prev.moderators, moderator),
            viewers: mergeAndSortViewers(prev.viewers, viewer),
          };
        });
        return;
      }

      if (msg.type === 'like') {
        const { stats, moderator, viewer } = msg.payload;
        setFeed((prev) => ({
          ...prev,
          connected: true,
          stats,
          moderators: mergeModerators(prev.moderators, moderator),
          viewers: mergeAndSortViewers(prev.viewers, viewer),
        }));
        return;
      }

      if (msg.type === 'room_user') {
        const { stats, viewers, moderatorsAdded } = msg.payload;
        setFeed((prev) => {
          let nextMods = prev.moderators;
          for (const m of moderatorsAdded) {
            nextMods = mergeModerators(nextMods, m);
          }
          return {
            ...prev,
            connected: true,
            stats,
            viewers,
            moderators: nextMods,
          };
        });
        return;
      }

      if (msg.type === 'member') {
        const { viewer, moderator } = msg.payload;
        setFeed((prev) => ({
          ...prev,
          connected: true,
          viewers: mergeAndSortViewers(prev.viewers, viewer),
          moderators: mergeModerators(prev.moderators, moderator),
        }));
        return;
      }

      if (msg.type === 'guests') {
        setFeed((prev) => ({
          ...prev,
          connected: true,
          guests: msg.payload.guests,
          cohostDetected: msg.payload.cohostDetected,
        }));
        return;
      }

      if (msg.type === 'stats') {
        setFeed((prev) => ({ ...prev, connected: true, stats: msg.payload.stats }));
        return;
      }

      if (msg.type === 'status') {
        setFeed((prev) => ({
          ...prev,
          connected: msg.payload.connected,
          streamEnded: msg.payload.streamEnded,
          error: msg.payload.error,
        }));
        if (msg.payload.streamEnded) {
          onStreamEnded?.();
        }
      }
    };

    source.onerror = () => {
      setFeed((prev) => ({
        ...prev,
        connected: false,
      }));
    };

    return () => {
      source.close();
    };
  }, [username, enabled, initialViewerCount, initialTotalViewers, onStreamEnded]);

  return feed;
}
