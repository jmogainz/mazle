export type ApiError = {
  errorCode: string;
  message: string;
};

export type ThemePreference = 'system' | 'light' | 'dark';
export type ArchiveViewMode = 'calendar' | 'list';

export type UserProfile = {
  characterId: string;
  skinId: string;
};

export type UserSettings = {
  theme: ThemePreference;
  leaderboardAutoSubmit: boolean;
  archiveViewMode?: ArchiveViewMode;
};

export type UserStats = {
  playedStreak: number;
  winStreak: number;
  maxPlayedStreak: number;
  totalPlayed: number;
  totalWins: number;
  avgSolveTimeMs: number | null;
  goldCount: number;
  silverCount: number;
  bronzeCount: number;
  mode?: 'classic' | 'trail';
  avgMoveCount?: number | null;
  cleanParCount?: number;
};

export type MeResponse = {
  mode: 'guest' | 'user';
  userId?: string | null;
  displayName: string;
  entitlements: {
    archiveAccess: boolean;
    adsRemoved: boolean;
    unlockedSkins: string[];
  };
  profile?: UserProfile;
  settings?: UserSettings;
  stats?: UserStats;
  provider?: string | null;
};

export type GuestResponse = {
  displayName: string;
};

export type ClaimRequest = {
  displayName?: string;
};

export type ClaimResponse = {
  displayName: string;
};

export type ArchiveOfferResponse = {
  plans: Array<{
    id: 'lifetime';
    priceId: string;
    formattedPrice: string;
    currency: string;
    purchaseType: 'one_time';
  }>;
  defaultPlanId: 'lifetime';
  grants: Array<'archive_access' | 'ads_removed'>;
};

export type CheckoutRequest = {
  priceId: string;
  date: string;
};

export type CheckoutResponse = {
  url?: string;
  alreadyOwned?: boolean;
};

export type LeaderboardEntry = {
  rank: number;
  displayName: string;
  timeMs: number;
  attemptsUsed: number;
  isMe?: boolean;
};

export type LeaderboardPodiumEntry = {
  rank: 1 | 2 | 3;
  displayName: string;
  timeMs: number;
  attemptsUsed?: number | null;
  characterId: string;
  skinId: string;
  isMe?: boolean;
  moveCount?: number | null;
  par?: number | null;
  cleanPar?: boolean | null;
};

export type LeaderboardTopResponse = {
  date: string;
  entries: LeaderboardEntry[];
  podium?: LeaderboardPodiumEntry[];
  total?: number;
  nextOffset?: number | null;
};

export type LeaderboardMeResponse =
  | {
    date: string;
    rank: number;
    displayName: string;
    timeMs: number;
    attemptsUsed: number;
  }
  | null;

export type LeaderboardAroundResponse = {
  date: string;
  entries: LeaderboardEntry[];
};

export type LeaderboardSubmitRequest = {
  date: string;
};

export type LeaderboardSubmitResponse = {
  ok: true;
  rank?: number;
  updated: boolean;
};

export type TrailLeaderboardBoard = 'fastest' | 'strokes';

export type TrailLeaderboardEntry = {
  rank: number;
  displayName: string;
  activeTimeMs: number;
  moveCount: number;
  par: number;
  cleanPar: boolean;
  submittedAt: string;
  characterId: string;
  skinId: string;
  isMe?: boolean;
};

export type TrailLeaderboardPodiumEntry = {
  rank: 1 | 2 | 3;
  displayName: string;
  activeTimeMs: number;
  moveCount: number;
  par: number;
  cleanPar: boolean;
  submittedAt: string;
  characterId: string;
  skinId: string;
  isMe?: boolean;
};

export type TrailLeaderboardTopResponse = {
  date: string;
  board: TrailLeaderboardBoard;
  entries: TrailLeaderboardEntry[];
  podium?: TrailLeaderboardPodiumEntry[];
  total?: number;
  nextOffset?: number | null;
};

export type TrailLeaderboardMeResponse =
  | {
    date: string;
    board: TrailLeaderboardBoard;
    rank: number;
    displayName: string;
    activeTimeMs: number;
    moveCount: number;
    par: number;
    cleanPar: boolean;
    submittedAt: string;
    characterId: string;
    skinId: string;
  }
  | null;

export type TrailLeaderboardAroundResponse = {
  date: string;
  board: TrailLeaderboardBoard;
  entries: TrailLeaderboardEntry[];
};

export type TrailLeaderboardSubmitRequest = {
  date: string;
  /** Legacy experimental metric fields: accepted but ignored server-side. */
  activeTimeMs?: number;
  moveCount?: number;
  par?: number;
  cleanPar?: boolean;
  puzzleNumber?: number;
  seed?: string;
};

export type TrailLeaderboardSubmitResponse = {
  ok: true;
  created: boolean;
  alreadyLocked: boolean;
  updated: boolean;
  ranks: {
    fastest: number | null;
    strokes: number | null;
  };
  entry: {
    date: string;
    displayName: string;
    activeTimeMs: number;
    moveCount: number;
    par: number;
    cleanPar: boolean;
    submittedAt: string;
  } | null;
};

export type ResultsAttempt = {
  moveCount: number;
  correctMoves?: number;
  deviationIndex?: number;
  failedAt?: { x: number; y: number } | null;
  path?: Array<{ x: number; y: number }>;
};

export type ResultsRecordRequest = {
  date: string;
  mode?: 'classic' | 'trail';
  completed: boolean;
  timeMs?: number;
  activeTimeMs?: number;
  moveCount?: number;
  par?: number;
  optimalMoves?: number;
  cleanPar?: boolean;
  puzzleNumber?: number;
  seed?: string;
  attemptsUsed?: number;
  attemptScores?: number[];
  attempts?: ResultsAttempt[];
  isRecent?: boolean;
  isArchive?: boolean;
};

export type FirstScoreSnapshot = {
  completed: boolean;
  timeMs: number | null;
  attemptsUsed?: number | null;
  moveCount?: number | null;
  par?: number | null;
  cleanPar?: boolean | null;
};

export type ResultsRecordResponse = {
  ok: true;
  created: boolean;
  result: {
    date: string;
    mode?: 'classic' | 'trail';
    completed: boolean;
    timeMs: number | null;
    moveCount?: number | null;
    par?: number | null;
    cleanPar?: boolean | null;
    attemptsUsed: number | null;
    attemptScores: number[] | null;
    attempts: ResultsAttempt[] | null;
    isRecent?: boolean;
    firstResult?: FirstScoreSnapshot | null;
  };
};

export type AnalyticsStartRequest = {
  date: string;
  mode?: 'classic' | 'trail';
};

export type AnalyticsStartResponse = {
  ok: true;
  stored: boolean;
};

export type AnalyticsShareRequest = {
  date: string;
  kind: 'copy' | 'native';
  mode?: 'classic' | 'trail';
};

export type AnalyticsShareResponse = {
  ok: true;
  stored: boolean;
};

export type AnalyticsViewRequest = {
  date: string;
  mode?: 'classic' | 'trail';
};

export type AnalyticsViewResponse = {
  ok: true;
  stored: boolean;
};

export type ResultsDayResponse = {
  ok: true;
  result: {
    date: string;
    mode?: 'classic' | 'trail';
    completed: boolean;
    timeMs: number | null;
    moveCount?: number | null;
    par?: number | null;
    cleanPar?: boolean | null;
    attemptsUsed: number | null;
    attemptScores: number[] | null;
    attempts: ResultsAttempt[] | null;
    isRecent?: boolean;
    firstResult?: FirstScoreSnapshot | null;
  } | null;
};

export type ResultsHistoryRow = {
  date: string;
  mode?: 'classic' | 'trail';
  completed: boolean;
  timeMs: number | null;
  moveCount?: number | null;
  par?: number | null;
  cleanPar?: boolean | null;
  attemptsUsed: number | null;
  attemptScores: number[] | null;
  isRecent: boolean;
  firstResult?: FirstScoreSnapshot | null;
};

export type ResultsHistoryResponse = {
  ok: true;
  history: ResultsHistoryRow[];
};

export type ResultsImportRow = {
  date: string;
  mode?: 'classic' | 'trail';
  completed: boolean;
  timeMs?: number | null;
  activeTimeMs?: number | null;
  moveCount?: number | null;
  par?: number | null;
  optimalMoves?: number | null;
  cleanPar?: boolean | null;
  attemptsUsed?: number | null;
  attemptScores?: number[] | null;
  attempts?: ResultsAttempt[] | null;
  isRecent?: boolean | null;
};

export type ResultsImportRequest = {
  history: ResultsImportRow[];
};

export type ResultsImportResponse = {
  ok: true;
  imported: number;
  skipped: number;
};

export type HallOfFamePodiumResponse = {
  date: string;
  mode?: 'classic' | 'trail';
  podium: LeaderboardPodiumEntry[];
};

export type SettingsUpdateRequest = Partial<{
  theme: ThemePreference;
  leaderboardAutoSubmit: boolean;
  archiveViewMode: ArchiveViewMode;
}>;

export type SettingsUpdateResponse = {
  ok: true;
  settings: UserSettings;
};

export type ProfileUpdateRequest = Partial<{
  characterId: string;
  skinId: string;
}>;

export type ProfileUpdateResponse = {
  ok: true;
  profile: UserProfile;
};

export type ArchiveDay = {
  available: boolean;
  date: string;
  locked: boolean;
};

export type ArchiveDaysResponse = {
  entitled: boolean;
  days: ArchiveDay[];
};

export type ArchivePuzzleResponse = {
  date: string;
  puzzleNumber: number;
  seed: string;
  puzzle: import('@/game/types').PuzzleData;
};
