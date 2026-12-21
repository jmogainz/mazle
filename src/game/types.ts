// Feature flags
export const HINTS_ENABLED = true;

/**
 * Hint reveal modes.
 * - 'discovery': legacy behavior — solution tiles/edges the player correctly
 *   visits stay revealed across lives.
 * - 'sequential': on each life lost, reveal the next step of the solution
 *   path (one more segment each time).
 */
export type HintMode = 'discovery' | 'sequential';

/** Default hint mode: discovery — solution tiles/edges the player correctly visits stay revealed. */
export const DEFAULT_HINT_MODE: HintMode = 'discovery';

// Tile types for the puzzle
export enum TileType {
  GROUND = 0,  // Renamed from FLOOR - normal walkable tile
  WALL = 1,
  START = 2,
  GOAL = 3,
  ICE = 4,
  LEDGE_UP = 5,    // Can only enter from above, exits down
  LEDGE_DOWN = 6,  // Can only enter from below, exits up
  LEDGE_LEFT = 7,  // Can only enter from right, exits left
  LEDGE_RIGHT = 8, // Can only enter from left, exits right
  BOULDER = 9,     // Pushable boulder - blocks movement but can be pushed
}

export enum MapType {
  ICE = 'ice',
  GROUND = 'ground',
}

export enum Direction {
  UP = 'up',
  DOWN = 'down',
  LEFT = 'left',
  RIGHT = 'right',
}

export interface Position {
  x: number;
  y: number;
}

export interface PuzzleData {
  width: number;
  height: number;
  tiles: TileType[][];
  start: Position;
  goal: Position;
  optimalMoves: number;
  solutionPath?: Position[];
  mapType?: MapType;
  variant?: 'daily' | 'archive';

  // Psychology-based difficulty metrics (for dev mode display)
  difficultyScore?: number;           // Overall psychology score
  selectedBatch?: number;             // Batch number where puzzle was selected

  // TIER 1: Core difficulty metrics (what actually makes puzzles hard)
  nearOptimalPaths?: number;          // Count of paths within optimal+2 moves
  pathOverlap?: number;               // 0-1, min overlap (best alternative's overlap with optimal)
  pathOverlapAvg?: number;            // 0-1, avg overlap across all alternatives
  earlyDivergence?: number;           // 0-1, when alternatives diverge (higher = earlier = harder)

  // TIER 2: Per-move confusion
  directionChanges?: number;          // How many times optimal path changes direction
  decisionAmbiguity?: number;         // Avg valid moves at each position on optimal path

  // TIER 3: Legacy metrics (less relevant for binary lives game mechanic)
  counterIntuitiveMoves?: number;     // Moves that go away from goal
  attractiveDecoys?: number;          // Wrong moves that look better than optimal
  commitmentGates?: number;           // Points where wrong choice is very costly
  falseProgressPaths?: number;        // Paths that look good but waste moves
  pathLocality?: number;              // How spread out the optimal path is
  backtrackDepth?: number;            // Max distance traveled in wrong direction
}

export interface GameState {
  playerPos: Position;
  moveCount: number;
  currentAttemptMoves: number;
  currentAttemptCorrectMoves: number;
  currentAttemptVisitedSolutionTiles: Set<string>;
  lives: number;
  penaltyTimeMs: number;
  isPaused: boolean;
  attempts: {
    moveCount: number;
    correctMoves: number;
    path: Position[];
    failedAt?: Position;
    deviationIndex?: number;
  }[];
  startTime: number;
  endTime: number | null;
  isComplete: boolean;
  isSliding: boolean;
  moveHistory: Position[];
}

/**
 * Internal game modes.
 * - 'classic': legacy rules — 5 lives, exact-route cutoff, 30s penalties, time scored.
 *   Internal/devboard only; not exposed to production players.
 * - 'trail': production rules — no lives/timer, unlimited moves with backtracking,
 *   every accepted move counts, any goal path wins, Par/+k result.
 */
export type GameMode = 'trail' | 'classic';

export type TrailLeaderboardRanks = {
  fastest: number | null;
  strokes: number | null;
};

export interface TrailResult {
  date: string;
  completed: true;
  /** Active solve time in ms (excludes pause/menu time and has no failure penalties). */
  activeTimeMs: number;
  moveCount: number;
  par: number;
  puzzleNumber: number;
  cleanPar: boolean;
  /** Daily puzzle seed for future leaderboard submission hooks. */
  seed?: string;
  leaderboardRanks?: TrailLeaderboardRanks;
}

export interface FirstScoreSnapshot {
  completed: boolean;
  timeMs: number | null;
  attemptsUsed?: number | null;
  moveCount?: number | null;
  par?: number | null;
  cleanPar?: boolean | null;
}

export interface DailyStats {
  date: string;
  mode?: GameMode;  // Missing on legacy entries => 'classic'
  completed: boolean;
  isRecent?: boolean;
  moveCount: number;
  timeMs: number;
  puzzleNumber: number;
  optimalMoves?: number;  // Optimal path length for this puzzle
  par?: number;  // Production/trail alias for optimalMoves
  cleanPar?: boolean;  // Production/trail derived (moveCount === par)
  seed?: string;
  failed?: boolean;  // Track if player ran out of lives
  attemptsUsed?: number;  // 1-5, how many attempts used (including final)
  firstResult?: FirstScoreSnapshot;
  leaderboardRank?: number; // 1 = best (only present if submitted)
  leaderboardRanks?: TrailLeaderboardRanks;
  attempts?: {
    moveCount: number;
    correctMoves?: number;
    path: Position[];
    failedAt?: Position;
    deviationIndex?: number;
  }[];
}

export interface PlayerStats {
  currentStreak: number;
  maxStreak: number;
  totalGamesPlayed: number;
  totalGamesWon: number;
  lastPlayedDate: string | null;
  history: DailyStats[];
}

// Colors for the Waffle/Wordle aesthetic
export const COLORS = {
  // Page Background
  BACKGROUND: 0xffffff,
  TEXT: 0x1a1a1a,

  // Tile Styles (Face + Edge for 3D effect)
  // Ground (Empty Tile - Light Brown/Beige)
  GROUND_FACE: 0xbfa46b,
  GROUND_EDGE: 0x9f8451,
  GROUND_ALT: 0xb59a61,

  // Wall (Blocker)
  WALL_FACE: 0x202124,
  WALL_EDGE: 0x403d52,

  // Start (Yellow - "Wrong Pos")
  START_FACE: 0xd7b74a,
  START_EDGE: 0xbd9e3c,

  // Goal (Green - "Correct Pos")
  GOAL_FACE: 0x6aaa64,
  GOAL_EDGE: 0x538d4e,
  GOAL_GLOW: 0x86c080,

  // Ice (Pale Blue)
  ICE_FACE: 0xa6d8ff,
  ICE_EDGE: 0x7eb5ed,

  // Ledge (Gray)
  LEDGE_FACE: 0xe8e8e8,
  LEDGE_EDGE: 0xc0c0c0,
  LEDGE_ARROW: 0x3a3d41, // Lighter than wall to keep contrast while matching theme

  // Legacy flat colors (compatibility with tileset maps)
  GROUND: 0xbfa46b,          // Alias to GROUND_FACE
  WALL: 0x202124,            // Alias to WALL_FACE
  START: 0xd7b74a,           // Alias to START_FACE
  GOAL: 0x6aaa64,            // Alias to GOAL_FACE
  ICE: 0xa6d8ff,             // Alias to ICE_FACE
  LEDGE: 0xe8e8e8,           // Alias to LEDGE_FACE
  WALL_HIGHLIGHT: 0x2d2f33,  // Subtle lighter tone for wall shine
  ICE_SHINE: 0xb8e0f0,       // Light reflection for ice tiles

  // Player (Red "Active" Tile)
  PLAYER_FACE: 0xff4d4d,
  PLAYER_EDGE: 0xcc0000,
  PLAYER_OUTLINE: 0x000000,

  // UI
  UI_PRIMARY: 0x000000,
  UI_SECONDARY: 0x787c7e,

  // Boulders
  BOULDER: 0x787c7e,
  BOULDER_SHADOW: 0x5e6163,
  BOULDER_HIGHLIGHT: 0x9aa0a3,
  BOULDER_FACE: 0x787c7e,
  BOULDER_EDGE: 0x5e6163,

  // Hints - stopping points match goal green + glow, intermediate tiles lighter version
  HINT_GLOW: 0x6aaa64,        // Match goal green for glow
  HINT_TILE_FACE: 0x6aaa64,   // Match GOAL_FACE - stopping points
  HINT_TILE_EDGE: 0x538d4e,   // Match GOAL_EDGE - stopping points
  HINT_PATH_FACE: 0xa8d8a8,   // Lighter tint of goal green - intermediate path
  HINT_PATH_EDGE: 0x8fc98a,   // Light green edge - intermediate path

  // Attempt Review (Red - similar to Hints but for failures)
  ATTEMPT_GLOW: 0xff4d4d,
  ATTEMPT_TILE_FACE: 0xff4d4d,
  ATTEMPT_TILE_EDGE: 0xcc0000,
  ATTEMPT_PATH_FACE: 0xffb3b3, // Lighter red
  ATTEMPT_PATH_EDGE: 0xff8080,
};

export const TILE_SIZE = 64;
