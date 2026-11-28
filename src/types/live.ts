export type LiveLookupStatus =
  | 'live'
  | 'offline'
  | 'not_found'
  | 'restricted'
  | 'invalid_username'
  | 'rate_limited'
  | 'error';

export interface StreamQuality {
  key: string;
  label: string;
  resolution: string | null;
  bitrate: number | null;
}

export interface LiveUserProfile {
  uniqueId: string;
  nickname: string;
  avatarUrl: string | null;
}

export interface UserProfileDetails {
  uniqueId: string;
  nickname: string;
  avatarUrl: string | null;
  followerCount: number | null;
  followingCount: number | null;
  totalLikes: number | null;
  unavailable?: boolean;
}

export interface ProfileSuggestion {
  uniqueId: string;
  nickname: string;
  avatarUrl: string | null;
  isLive: boolean;
  viewerCount: number | null;
}

export interface LiveRoomMeta {
  roomId: string;
  title: string;
  viewerCount: number | null;
  totalViewers?: number | null;
  startedAt: number | null;
  coverUrl: string | null;
}

export interface LiveStreamInfo {
  streamId: string;
  flvUrl: string;
  hlsUrl: string;
  qualities: StreamQuality[];
  defaultQuality: string;
  expiresAt: number | null;
}

export interface LiveLookupResponse {
  status: LiveLookupStatus;
  username: string;
  message?: string;
  user?: LiveUserProfile;
  room?: LiveRoomMeta;
  stream?: LiveStreamInfo;
  checkedAt: number;
}

export interface LiveParticipant {
  userId: string;
  uniqueId: string;
  nickname: string;
  avatarUrl: string | null;
  isModerator: boolean;
  isSuperMod?: boolean;
  isHost?: boolean;
  points: number;
  lastSeenAt: number;
}

export interface LiveGuestWindow {
  userId: string;
  uniqueId: string;
  nickname: string;
  avatarUrl: string | null;
  streamUrl: string | null;
  audioMuted: boolean;
  videoMuted: boolean;
  isSpeaking: boolean;
}

export interface LiveCommentItem {
  id: string;
  userId: string;
  uniqueId: string;
  nickname: string;
  avatarUrl: string | null;
  isModerator: boolean;
  isHost?: boolean;
  comment: string;
  timestamp: number;
}

export interface LiveGiftItem {
  id: string;
  groupId: string;
  userId: string;
  uniqueId: string;
  nickname: string;
  avatarUrl: string | null;
  giftId: string;
  giftName: string;
  giftImageUrl: string | null;
  repeatCount: number;
  diamondCount: number;
  timestamp: number;
}

export interface LiveStats {
  viewerCount: number;
  totalViewers: number;
  likeCount: number;
  commentCount: number;
  giftCount: number;
  diamondCount: number;
  shareCount: number;
  followCount: number;
}

export interface LiveFeedSnapshot {
  username: string;
  connected: boolean;
  streamEnded: boolean;
  error?: string;
  stats: LiveStats;
  comments: LiveCommentItem[];
  moderators: LiveParticipant[];
  viewers: LiveParticipant[];
  gifts: LiveGiftItem[];
  guests: LiveGuestWindow[];
  cohostDetected: boolean;
}

export type LiveSseMessage =
  | { type: 'snapshot'; payload: LiveFeedSnapshot }
  | {
      type: 'comment';
      payload: {
        comment: LiveCommentItem;
        stats: LiveStats;
        moderator?: LiveParticipant;
        viewer?: LiveParticipant;
      };
    }
  | {
      type: 'gift';
      payload: {
        gift: LiveGiftItem;
        stats: LiveStats;
        moderator?: LiveParticipant;
        viewer?: LiveParticipant;
      };
    }
  | {
      type: 'like';
      payload: {
        stats: LiveStats;
        moderator?: LiveParticipant;
        viewer?: LiveParticipant;
      };
    }
  | {
      type: 'room_user';
      payload: {
        stats: LiveStats;
        viewers: LiveParticipant[];
        moderatorsAdded: LiveParticipant[];
      };
    }
  | {
      type: 'member';
      payload: {
        viewer: LiveParticipant;
        moderator?: LiveParticipant;
      };
    }
  | {
      type: 'guests';
      payload: {
        guests: LiveGuestWindow[];
        cohostDetected: boolean;
      };
    }
  | { type: 'stats'; payload: { stats: LiveStats } }
  | { type: 'status'; payload: { connected: boolean; streamEnded: boolean; error?: string } };
