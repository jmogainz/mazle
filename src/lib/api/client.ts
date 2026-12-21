import { fetchJson } from './http';
import { getGuestDisplayName } from '@/utils/storage';
import type { GameMode } from '@/game/types';
import type {
  ArchiveDaysResponse,
  ArchiveOfferResponse,
  ArchivePuzzleResponse,
  CheckoutRequest,
  CheckoutResponse,
  ClaimRequest,
  ClaimResponse,
  GuestResponse,
  HallOfFamePodiumResponse,
  LeaderboardAroundResponse,
  LeaderboardMeResponse,
  LeaderboardSubmitRequest,
  LeaderboardSubmitResponse,
  LeaderboardTopResponse,
  MeResponse,
  TrailLeaderboardAroundResponse,
  TrailLeaderboardBoard,
  TrailLeaderboardMeResponse,
  TrailLeaderboardSubmitRequest,
  TrailLeaderboardSubmitResponse,
  TrailLeaderboardTopResponse,
  ProfileUpdateRequest,
  ProfileUpdateResponse,
  ResultsDayResponse,
  ResultsHistoryResponse,
  ResultsImportRequest,
  ResultsImportResponse,
  AnalyticsStartRequest,
  AnalyticsStartResponse,
  AnalyticsShareRequest,
  AnalyticsShareResponse,
  AnalyticsViewRequest,
  AnalyticsViewResponse,
  ResultsRecordRequest,
  ResultsRecordResponse,
  SettingsUpdateRequest,
  SettingsUpdateResponse,
} from './types';

export const api = {
  me: async (mode?: GameMode, opts?: { fresh?: boolean }): Promise<MeResponse> => {
    const guestName = getGuestDisplayName();
    const params = new URLSearchParams();
    if (mode) params.set('mode', mode);
    if (guestName) params.set('guestName', guestName);
    // Send guest prefs so new accounts inherit them on first creation
    try {
      const raw = localStorage.getItem('mazle_prefs_v1');
      if (raw) {
        const prefs = JSON.parse(raw);
        if (prefs.themePreference) params.set('theme', prefs.themePreference);
        if (typeof prefs.leaderboardAutoSubmitWins === 'boolean') {
          params.set('autoSubmit', String(prefs.leaderboardAutoSubmitWins));
        }
      }
    } catch { /* ignore */ }
    if (opts?.fresh) params.set('_t', String(Date.now()));
    const qs = params.toString();
    return fetchJson(`/api/me${qs ? `?${qs}` : ''}`, { method: 'GET', cache: 'no-store' });
  },

  guest: async (): Promise<GuestResponse> => {
    const guestName = getGuestDisplayName();
    return fetchJson('/api/guest', {
      method: 'POST',
      headers: guestName ? { 'x-guest-name': guestName } : undefined,
    });
  },

  claim: async (body: ClaimRequest): Promise<ClaimResponse> =>
    fetchJson('/api/claim', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),

  leaderboardTop: async (date: string, limit = 50, offset = 0): Promise<LeaderboardTopResponse> => {
    const params = new URLSearchParams({
      date,
      limit: String(limit),
      offset: String(offset),
    });
    return fetchJson(`/api/leaderboard/top?${params.toString()}`, { method: 'GET' });
  },

  leaderboardMe: async (date: string): Promise<LeaderboardMeResponse> =>
    fetchJson(`/api/leaderboard/me?date=${encodeURIComponent(date)}`, { method: 'GET' }),

  leaderboardAround: async (date: string, rank: number, window = 5): Promise<LeaderboardAroundResponse> =>
    fetchJson(
      `/api/leaderboard/around?date=${encodeURIComponent(date)}&rank=${rank}&window=${window}`,
      { method: 'GET' }
    ),

  leaderboardSubmit: async (body: LeaderboardSubmitRequest): Promise<LeaderboardSubmitResponse> =>
    fetchJson('/api/leaderboard/submit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),

  trailLeaderboardTop: async (
    date: string,
    board: TrailLeaderboardBoard = 'fastest',
    limit = 50,
    offset = 0
  ): Promise<TrailLeaderboardTopResponse> => {
    const params = new URLSearchParams({
      date,
      board,
      limit: String(limit),
      offset: String(offset),
    });
    return fetchJson(`/api/trail/leaderboard/top?${params.toString()}`, { method: 'GET' });
  },

  trailLeaderboardMe: async (
    date: string,
    board: TrailLeaderboardBoard = 'fastest'
  ): Promise<TrailLeaderboardMeResponse> =>
    fetchJson(
      `/api/trail/leaderboard/me?date=${encodeURIComponent(date)}&board=${encodeURIComponent(board)}`,
      { method: 'GET' }
    ),

  trailLeaderboardAround: async (
    date: string,
    board: TrailLeaderboardBoard = 'fastest',
    rank = 1,
    window = 5
  ): Promise<TrailLeaderboardAroundResponse> =>
    fetchJson(
      `/api/trail/leaderboard/around?date=${encodeURIComponent(date)}&board=${encodeURIComponent(board)}&rank=${rank}&window=${window}`,
      { method: 'GET' }
    ),

  trailLeaderboardSubmit: async (
    body: TrailLeaderboardSubmitRequest
  ): Promise<TrailLeaderboardSubmitResponse> =>
    fetchJson('/api/trail/leaderboard/submit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),

  resultsRecord: async (body: ResultsRecordRequest): Promise<ResultsRecordResponse> =>
    fetchJson('/api/results/record', {
      keepalive: body.isArchive === true,
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),

  analyticsStart: async (body: AnalyticsStartRequest): Promise<AnalyticsStartResponse> =>
    fetchJson('/api/analytics/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),

  analyticsShare: async (body: AnalyticsShareRequest): Promise<AnalyticsShareResponse> =>
    fetchJson('/api/analytics/share', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),

  analyticsView: async (body: AnalyticsViewRequest): Promise<AnalyticsViewResponse> =>
    fetchJson('/api/analytics/view', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),

  resultsDay: async (date?: string, mode?: GameMode): Promise<ResultsDayResponse> => {
    const params = new URLSearchParams();
    if (date) params.set('date', date);
    if (mode) params.set('mode', mode);
    const qs = params.toString();
    return fetchJson(`/api/results/day${qs ? `?${qs}` : ''}`, { method: 'GET' });
  },

  resultsHistory: async (mode?: GameMode | 'all'): Promise<ResultsHistoryResponse> => {
    const qs = mode ? `?mode=${encodeURIComponent(mode)}` : '';
    return fetchJson(`/api/results/history${qs}`, { method: 'GET' });
  },

  resultsImport: async (body: ResultsImportRequest): Promise<ResultsImportResponse> =>
    fetchJson('/api/results/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),

  hallOfFamePodium: async (date: string, mode?: GameMode): Promise<HallOfFamePodiumResponse> => {
    const params = new URLSearchParams({ date });
    if (mode) params.set('mode', mode);
    return fetchJson(`/api/hall-of-fame/podium?${params.toString()}`, { method: 'GET' });
  },

  settingsUpdate: async (body: SettingsUpdateRequest): Promise<SettingsUpdateResponse> =>
    fetchJson('/api/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),

  profileUpdate: async (body: ProfileUpdateRequest): Promise<ProfileUpdateResponse> =>
    fetchJson('/api/profile', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),

  archiveOffer: async (): Promise<ArchiveOfferResponse> =>
    fetchJson('/api/stripe/archive-offer', { method: 'GET' }),

  createCheckout: async (body: CheckoutRequest): Promise<CheckoutResponse> =>
    fetchJson('/api/stripe/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),

  archiveDays: async (from: string, to: string): Promise<ArchiveDaysResponse> =>
    fetchJson(`/api/archive/days?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`, { method: 'GET' }),

  archivePuzzle: async (date: string): Promise<ArchivePuzzleResponse> =>
    fetchJson(`/api/archive/${encodeURIComponent(date)}`, { method: 'GET' }),
};
