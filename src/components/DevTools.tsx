'use client';

import { useState, useCallback, useEffect, useRef } from 'react';
import { GenerationProgress, GeneratorBackend, isRustBackendConfigured, getRustBackendUrl } from '@/game';
import { PuzzleData } from '@/game';
import type { GameMode, HintMode } from '@/game/types';
import { IS_DEV_PLAY_MODE_ENV } from '@/lib/playMode';
import DevPlayModeControl from './DevPlayModeControl';
import styles from './DevTools.module.css';

interface CachedSeed {
  seed: string;
  generationTimeMs: number;
  ageSecs: number;
}

interface SeedsStatus {
  generating: string[];
  cached: CachedSeed[];
  generatingCount: number;
  cachedCount: number;
}

interface DevToolsProps {
  puzzle: PuzzleData;
  puzzleNumber: number;
  puzzleLabel: string | null;
  activeSeed: string;
  seedInput: string;
  onSeedInputChange: (value: string) => void;
  startBatchInput: string;
  onStartBatchInputChange: (value: string) => void;
  selectedBackend: GeneratorBackend;
  onBackendChange: (backend: GeneratorBackend) => void;
  lastUsedBackend: 'rust-backend' | 'wasm' | null;
  hintsEnabled: boolean;
  onHintsToggle: (enabled: boolean) => void;
  hintMode: HintMode;
  onHintModeChange: (mode: HintMode) => void;
  maxLives: number;
  onMaxLivesChange: (count: number) => void;
  isGenerating: boolean;
  generationProgress: GenerationProgress | null;
  onGenerate: (seed?: string) => void;
  onLoadDaily: () => void;
  onStopGeneration: () => void;
  onClose: () => void;
  canStopGeneration: boolean;
  closenessThreshold: number;
  onClosenessThresholdChange: (value: number) => void;
  /** Active internal play mode (hidden devboard switch). Defaults to production trail. */
  playMode?: GameMode;
  onPlayModeChange?: (mode: GameMode) => void;
  playModeSwitchDisabled?: boolean;
  playModeDisabledReason?: string;
}

type DevTab = 'gameplay' | 'seed' | 'metrics' | 'generator';

const TABS: { id: DevTab; label: string }[] = [
  { id: 'gameplay', label: 'Gameplay' },
  { id: 'seed', label: 'Seed' },
  { id: 'metrics', label: 'Metrics' },
  { id: 'generator', label: 'Generator' },
];

const formatCount = (value: number | null | undefined): string =>
  value == null ? '—' : value.toLocaleString('en-US');

const ENGINE_LABEL: Record<GeneratorBackend, string> = {
  auto: 'Auto',
  rust: 'Rust',
  wasm: 'WASM',
};

export default function DevTools({
  puzzle,
  puzzleNumber,
  puzzleLabel,
  activeSeed,
  seedInput,
  onSeedInputChange,
  startBatchInput,
  onStartBatchInputChange,
  selectedBackend,
  onBackendChange,
  lastUsedBackend,
  hintsEnabled,
  onHintsToggle,
  hintMode,
  onHintModeChange,
  maxLives,
  onMaxLivesChange,
  isGenerating,
  generationProgress,
  onGenerate,
  onLoadDaily,
  onStopGeneration,
  onClose,
  canStopGeneration,
  closenessThreshold,
  onClosenessThresholdChange,
  playMode = 'trail',
  onPlayModeChange,
  playModeSwitchDisabled = false,
  playModeDisabledReason,
}: DevToolsProps) {
  const activePlayMode: GameMode = playMode === 'classic' ? 'classic' : 'trail';
  const isClassicMode = activePlayMode === 'classic';
  const isDevPlayModeBuild = IS_DEV_PLAY_MODE_ENV;
  const livesDisabled = isGenerating || !isClassicMode;

  const [seedsStatus, setSeedsStatus] = useState<SeedsStatus | null>(null);
  const [isLoadingSeeds, setIsLoadingSeeds] = useState(false);
  const [seedsError, setSeedsError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<DevTab>('gameplay');
  const [seedCopied, setSeedCopied] = useState(false);
  const [seedLinkCopied, setSeedLinkCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);
  const linkCopyTimerRef = useRef<number | null>(null);
  const pointerDownTypeRef = useRef<'touch' | 'mouse' | null>(null);
  const ignoreBackdropCloseUntilRef = useRef(Date.now() + 600);

  const fetchSeedsStatus = useCallback(async () => {
    const backendUrl = getRustBackendUrl();
    if (!backendUrl) {
      setSeedsError('Backend not configured');
      return;
    }

    setIsLoadingSeeds(true);
    setSeedsError(null);

    try {
      const response = await fetch(`${backendUrl}/api/cache/seeds`, {
        signal: AbortSignal.timeout(5000),
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      const data: SeedsStatus = await response.json();
      setSeedsStatus(data);
    } catch (err) {
      setSeedsError(err instanceof Error ? err.message : 'Failed to fetch');
    } finally {
      setIsLoadingSeeds(false);
    }
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) {
        window.clearTimeout(copyTimerRef.current);
      }
      if (linkCopyTimerRef.current) {
        window.clearTimeout(linkCopyTimerRef.current);
      }
    };
  }, []);

  const handleCopySeed = useCallback(async () => {
    const text = activeSeed || 'daily';
    let copied = false;

    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        copied = true;
      }
    } catch {
      copied = false;
    }

    if (!copied) {
      try {
        const area = document.createElement('textarea');
        area.value = text;
        area.setAttribute('readonly', '');
        area.style.position = 'fixed';
        area.style.opacity = '0';
        document.body.appendChild(area);
        area.select();
        copied = document.execCommand('copy');
        document.body.removeChild(area);
      } catch {
        copied = false;
      }
    }

    if (copied) {
      setSeedCopied(true);
      if (copyTimerRef.current) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => setSeedCopied(false), 1600);
    }
  }, [activeSeed]);

  const handleCopySeedLink = useCallback(async () => {
    const seed = activeSeed.trim();
    if (!seed) return;
    const link = `${window.location.origin}/?seed=${encodeURIComponent(seed)}`;
    let copied = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(link);
        copied = true;
      }
    } catch {
      copied = false;
    }
    if (!copied) {
      try {
        const area = document.createElement('textarea');
        area.value = link;
        area.setAttribute('readonly', '');
        area.style.position = 'fixed';
        area.style.opacity = '0';
        document.body.appendChild(area);
        area.select();
        copied = document.execCommand('copy');
        document.body.removeChild(area);
      } catch {
        copied = false;
      }
    }
    if (copied) {
      setSeedLinkCopied(true);
      if (linkCopyTimerRef.current) {
        window.clearTimeout(linkCopyTimerRef.current);
      }
      linkCopyTimerRef.current = window.setTimeout(() => setSeedLinkCopied(false), 1600);
    }
  }, [activeSeed]);

  const formatAge = (secs: number): string => {
    if (secs < 60) return `${secs}s`;
    if (secs < 3600) return `${Math.floor(secs / 60)}m`;
    return `${Math.floor(secs / 3600)}h`;
  };

  const rustConfigured = isRustBackendConfigured();

  const progressPercent = generationProgress
    ? Math.round((generationProgress.workersComplete / generationProgress.totalWorkers) * 100)
    : 0;

  const progressPhaseLabel = generationProgress
    ? generationProgress.phase === 'rust-backend'
      ? 'Rust backend'
      : generationProgress.phase === 'kv'
        ? 'Preparing'
        : 'Browser WASM'
    : '';

  const displaySeed = activeSeed || 'daily';
  const activeSeedIsLinkable = !!activeSeed.trim();
  const dailyLabel = puzzleLabel ?? `Daily #${puzzleNumber}`;
  const engineLabel = ENGINE_LABEL[selectedBackend];
  const sortedCachedSeeds = seedsStatus
    ? [...seedsStatus.cached].sort((a, b) => a.ageSecs - b.ageSecs)
    : [];
  const isActiveSeed = (seed: string) => seed === activeSeed || seed === displaySeed;

  return (
    <div
      className={styles.overlay}
      role="dialog"
      aria-modal="true"
      aria-labelledby="devtools-title"
      onPointerDown={(e) => {
        pointerDownTypeRef.current = e.pointerType === 'touch' ? 'touch' : 'mouse';
      }}
      onClick={(e) => {
        if (e.target !== e.currentTarget) return;
        if (pointerDownTypeRef.current === 'touch') return;
        if (Date.now() < ignoreBackdropCloseUntilRef.current) return;
        onClose();
      }}
    >
      <div className={styles.panel} onClick={(e) => e.stopPropagation()}>
        <div className={styles.grabber} aria-hidden="true" />

        <header className={styles.header}>
          <div className={styles.headerTop}>
            <div className={styles.brand}>
              <span className={styles.brandIcon} aria-hidden="true">
                <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="m4 17 6-5-6-5" />
                  <path d="M12 19h8" />
                </svg>
              </span>
              <div className={styles.titleBlock}>
                <span className={styles.kicker}>Mazle Lab</span>
                <h2 className={styles.title} id="devtools-title">Dev Tools</h2>
              </div>
            </div>
            <button
              type="button"
              className={styles.closeButton}
              onClick={onClose}
              aria-label="Close dev tools"
              title="Close"
            >
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <path d="M18 6 6 18M6 6l12 12" />
              </svg>
            </button>
          </div>

          <div className={styles.headerMeta}>
            <span className={styles.puzzleBadge}>{dailyLabel}</span>
            <span className={styles.seedChip} title={`Active seed: ${displaySeed}`}>
              <span className={styles.seedChipLabel}>Seed</span>
              <code className={styles.seedChipValue}>{displaySeed}</code>
            </span>
            <button
              type="button"
              className={`${styles.copyButton} ${seedCopied ? styles.copyButtonCopied : ''}`}
              onClick={handleCopySeed}
              aria-label={seedCopied ? 'Seed copied' : 'Copy active seed'}
              title={seedCopied ? 'Copied' : 'Copy active seed'}
            >
              {seedCopied ? (
                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M20 6 9 17l-5-5" />
                </svg>
              ) : (
                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <rect x="9" y="9" width="13" height="13" rx="2" />
                  <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                </svg>
              )}
            </button>
            <button
              type="button"
              className={`${styles.copyButton} ${seedLinkCopied ? styles.copyButtonCopied : ''}`}
              onClick={handleCopySeedLink}
              disabled={!activeSeedIsLinkable}
              aria-label={seedLinkCopied ? 'Seed link copied' : 'Copy seed link'}
              title={seedLinkCopied ? 'Link copied' : 'Copy seed link'}
            >
              {seedLinkCopied ? (
                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M20 6 9 17l-5-5" />
                </svg>
              ) : (
                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M10 13a5 5 0 0 0 7.07 0l2.83-2.83a5 5 0 0 0-7.07-7.07L11 4.93" />
                  <path d="M14 11a5 5 0 0 0-7.07 0L4.1 13.83a5 5 0 0 0 7.07 7.07L13 19.07" />
                </svg>
              )}
            </button>
            <span className={styles.srOnly} aria-live="polite">
              {seedCopied ? 'Seed copied to clipboard' : seedLinkCopied ? 'Seed link copied to clipboard' : ''}
            </span>
          </div>
        </header>

        <div className={styles.summaryGrid}>
          <div className={styles.summaryItem}>
            <span className={styles.summaryLabel}>Size</span>
            <span className={styles.summaryValue}>{puzzle.width}×{puzzle.height}</span>
          </div>
          <div className={styles.summaryItem}>
            <span className={styles.summaryLabel}>Moves</span>
            <span className={styles.summaryValue}>{puzzle.optimalMoves}</span>
          </div>
          <div className={styles.summaryItem}>
            <span className={styles.summaryLabel}>Score</span>
            <span className={styles.summaryValue}>{formatCount(puzzle.difficultyScore)}</span>
          </div>
          <div className={styles.summaryItem}>
            <span className={styles.summaryLabel}>Engine</span>
            <span
              className={styles.summaryValue}
              title={lastUsedBackend ? `Last used: ${lastUsedBackend === 'rust-backend' ? 'Rust' : 'WASM'}` : 'No engine used yet'}
            >
              {lastUsedBackend && <span className={styles.engineDot} aria-hidden="true" />}
              {engineLabel}
            </span>
          </div>
        </div>

        <div className={styles.tabs} role="tablist" aria-label="Dev tool sections">
          {TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              id={`devtools-tab-${tab.id}`}
              aria-selected={activeTab === tab.id}
              aria-controls={`devtools-panel-${tab.id}`}
              className={`${styles.tab} ${activeTab === tab.id ? styles.tabActive : ''}`}
              onClick={() => setActiveTab(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className={styles.body}>
          {activeTab === 'gameplay' && (
            <div
              className={styles.stack}
              role="tabpanel"
              id="devtools-panel-gameplay"
              aria-labelledby="devtools-tab-gameplay"
            >
              {isDevPlayModeBuild ? (
                <>
                  {onPlayModeChange && (
                    <section className={`${styles.card} ${styles.playModeCard}`}>
                      <DevPlayModeControl
                        mode={activePlayMode}
                        onChange={onPlayModeChange}
                        disabled={playModeSwitchDisabled}
                        disabledReason={
                          playModeDisabledReason ?? 'Finish or reset the current run to switch modes.'
                        }
                        testIdPrefix="devtools"
                      />
                      <p className={styles.helper}>
                        Switches rules, HUD, storage scope, and leaderboard surface for the current game.
                      </p>
                    </section>
                  )}

                  <section className={styles.card}>
                    <div className={`${styles.row} ${!isClassicMode ? styles.rowDisabled : ''}`}>
                      <div className={styles.rowText}>
                        <label className={styles.rowTitle} htmlFor="devtools-hints-toggle">
                          Hints
                        </label>
                        <p className={styles.rowHint}>
                          {isClassicMode
                            ? 'Available in Classic; Open Trail has no hints.'
                            : 'Hints are Classic-only. Open Trail has no hints.'}
                        </p>
                      </div>
                      <label
                        className={`${styles.switchLabel} ${
                          !isClassicMode ? styles.switchLabelDisabled : ''
                        }`}
                      >
                        <input
                          id="devtools-hints-toggle"
                          className={styles.switchInput}
                          type="checkbox"
                          checked={hintsEnabled}
                          onChange={(e) => {
                            if (!isClassicMode) return;
                            onHintsToggle(e.target.checked);
                          }}
                          disabled={!isClassicMode}
                          aria-label="Toggle hints"
                        />
                        <span className={styles.switchTrack} aria-hidden="true">
                          <span className={styles.switchThumb} />
                        </span>
                      </label>
                    </div>

                    {isClassicMode && hintsEnabled && (
                      <fieldset className={`${styles.fieldset} ${styles.hintModeGroup}`}>
                        <legend className={styles.groupLabel}>Hint mode</legend>
                        <div className={styles.optionList}>
                          <label
                            className={`${styles.option} ${hintMode === 'discovery' ? styles.optionActive : ''}`}
                          >
                            <input
                              type="radio"
                              name="devtools-hint-mode"
                              value="discovery"
                              className={styles.radioInput}
                              checked={hintMode === 'discovery'}
                              onChange={() => onHintModeChange('discovery')}
                              disabled={!hintsEnabled}
                            />
                            <span className={styles.radioMark} aria-hidden="true" />
                            <span className={styles.optionText}>
                              <span className={styles.optionTitle}>Discovery</span>
                              <span className={styles.optionHint}>Correctly visited solution tiles stay visible.</span>
                            </span>
                          </label>
                          <label
                            className={`${styles.option} ${hintMode === 'sequential' ? styles.optionActive : ''}`}
                          >
                            <input
                              type="radio"
                              name="devtools-hint-mode"
                              value="sequential"
                              className={styles.radioInput}
                              checked={hintMode === 'sequential'}
                              onChange={() => onHintModeChange('sequential')}
                              disabled={!hintsEnabled}
                            />
                            <span className={styles.radioMark} aria-hidden="true" />
                            <span className={styles.optionText}>
                              <span className={styles.optionTitle}>Sequential</span>
                              <span className={styles.optionHint}>Each lost life reveals one more solution step.</span>
                            </span>
                          </label>
                        </div>
                      </fieldset>
                    )}
                  </section>

                  <section className={styles.card}>
                    <div className={styles.settingHead}>
                      <span className={styles.sliderLabel} id="devtools-lives-label">
                        Starting lives · Classic only
                      </span>
                    </div>
                    <div
                      className={styles.segmented}
                      role="radiogroup"
                      aria-labelledby="devtools-lives-label"
                      aria-disabled={!isClassicMode || undefined}
                    >
                      {[3, 4, 5].map((count) => (
                        <label
                          key={count}
                          className={`${styles.segment} ${maxLives === count ? styles.segmentActive : ''} ${livesDisabled ? styles.segmentDisabled : ''}`}
                        >
                          <input
                            type="radio"
                            name="devtools-lives"
                            value={count}
                            className={styles.radioInput}
                            checked={maxLives === count}
                            onChange={() => {
                              if (!isClassicMode) return;
                              onMaxLivesChange(count);
                            }}
                            disabled={livesDisabled}
                          />
                          <span className={styles.segmentValue}>{count}</span>
                        </label>
                      ))}
                    </div>
                    <p className={styles.helper}>
                      {isClassicMode
                        ? 'Lives only apply to Classic. Open Trail has no lives or penalties.'
                        : 'Open Trail has no lives or penalties. Lives apply only in Classic.'}
                    </p>
                  </section>
                </>
              ) : (
                <section className={styles.card}>
                  <div className={styles.rowText}>
                    <span className={styles.rowTitle}>Production build</span>
                    <p className={styles.rowHint}>Gameplay controls are limited to the default rules in production.</p>
                  </div>
                </section>
              )}
            </div>
          )}

          {activeTab === 'seed' && (
            <div
              className={styles.stack}
              role="tabpanel"
              id="devtools-panel-seed"
              aria-labelledby="devtools-tab-seed"
            >
              <section className={styles.card}>
                <div className={styles.sectionHead}>
                  <h3 className={styles.sectionTitle}>Load puzzle</h3>
                  <span className={styles.sectionMeta}>Seed or date</span>
                </div>
                <label className={styles.field} htmlFor="devtools-seed-input">
                  <span className={styles.fieldLabel}>Seed</span>
                  <input
                    id="devtools-seed-input"
                    value={seedInput}
                    onChange={(e) => onSeedInputChange(e.target.value)}
                    placeholder="Custom seed or YYYY-MM-DD"
                    className={styles.input}
                    disabled={isGenerating}
                    autoComplete="off"
                    autoCapitalize="none"
                    spellCheck={false}
                  />
                </label>
                <div className={styles.actionGrid}>
                  <button
                    type="button"
                    className={`${styles.button} ${styles.buttonPrimary}`}
                    onClick={() => onGenerate(seedInput)}
                    disabled={isGenerating}
                  >
                    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M5 12h14M13 6l6 6-6 6" />
                    </svg>
                    Load
                  </button>
                  <button
                    type="button"
                    className={styles.button}
                    onClick={() => onGenerate()}
                    disabled={isGenerating}
                  >
                    {isGenerating ? (
                      <span className={styles.spinner} aria-hidden="true" />
                    ) : (
                      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M16 3h5v5" />
                        <path d="M4 20 21 3" />
                        <path d="M21 16v5h-5" />
                        <path d="m15 15 6 6" />
                        <path d="M4 4l5 5" />
                      </svg>
                    )}
                    Random
                  </button>
                  <button
                    type="button"
                    className={styles.button}
                    onClick={onLoadDaily}
                    disabled={isGenerating}
                  >
                    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <rect x="3" y="4" width="18" height="18" rx="2" />
                      <path d="M16 2v4M8 2v4M3 10h18" />
                    </svg>
                    Daily
                  </button>
                </div>
                <p className={styles.helper}>Load uses the seed above. Random picks a fresh seed. Daily restores today&apos;s puzzle.</p>
              </section>

              <section className={styles.card}>
                <div className={styles.sectionHead}>
                  <h3 className={styles.sectionTitle}>Batch start</h3>
                  <span className={styles.optionalTag}>Optional</span>
                </div>
                <label className={styles.field} htmlFor="devtools-batch-input">
                  <span className={styles.fieldLabel}>Start batch #</span>
                  <input
                    id="devtools-batch-input"
                    value={startBatchInput}
                    onChange={(e) => onStartBatchInputChange(e.target.value.replace(/\D/g, ''))}
                    placeholder="Start batch #"
                    className={styles.input}
                    disabled={isGenerating}
                    inputMode="numeric"
                    pattern="[0-9]*"
                    title="Start generation at a specific batch number (deterministic)"
                  />
                </label>
                <p className={styles.helper}>Used by the next Load or Random run. Leave blank for default.</p>
              </section>
            </div>
          )}

          {activeTab === 'metrics' && (
            <div
              className={styles.stack}
              role="tabpanel"
              id="devtools-panel-metrics"
              aria-labelledby="devtools-tab-metrics"
            >
              <section className={styles.card}>
                <div className={styles.sectionHead}>
                  <h3 className={styles.sectionTitle}>Puzzle stats</h3>
                </div>
                <div className={styles.statGrid}>
                  <div className={styles.statItem}>
                    <span className={styles.statValue}>{puzzle.width}×{puzzle.height}</span>
                    <span className={styles.statLabel}>Size</span>
                  </div>
                  <div className={styles.statItem}>
                    <span className={styles.statValue}>{puzzle.optimalMoves}</span>
                    <span className={styles.statLabel}>Moves</span>
                  </div>
                  <div className={styles.statItem}>
                    <span className={styles.statValue}>{formatCount(puzzle.difficultyScore)}</span>
                    <span className={styles.statLabel}>Score</span>
                  </div>
                  <div className={styles.statItem}>
                    <span className={styles.statValue}>{formatCount(puzzle.selectedBatch)}</span>
                    <span className={styles.statLabel}>Batch</span>
                  </div>
                  <div className={`${styles.statItem} ${styles.statItemWide}`}>
                    <span className={styles.statValue}>{formatCount(puzzle.nearOptimalPaths)}</span>
                    <span className={styles.statLabel}>Paths</span>
                  </div>
                </div>
              </section>

              <section className={styles.card}>
                <div className={styles.sectionHead}>
                  <h3 className={styles.sectionTitle}>Key metrics</h3>
                  <span className={styles.sectionMeta}>Core difficulty</span>
                </div>
                <div className={styles.metricGrid2}>
                  <div className={styles.metricItemPrimary}>
                    <span className={styles.metricValue}>
                      {puzzle.pathOverlap != null ? puzzle.pathOverlap.toFixed(2) : '—'}
                    </span>
                    <span className={styles.metricLabel}>Overlap Min</span>
                  </div>
                  <div className={styles.metricItemPrimary}>
                    <span className={styles.metricValue}>
                      {puzzle.pathOverlapAvg != null ? puzzle.pathOverlapAvg.toFixed(2) : '—'}
                    </span>
                    <span className={styles.metricLabel}>Overlap Avg</span>
                  </div>
                  <div className={styles.metricItemPrimary}>
                    <span className={styles.metricValue}>
                      {puzzle.earlyDivergence != null ? puzzle.earlyDivergence.toFixed(2) : '—'}
                    </span>
                    <span className={styles.metricLabel}>Early Div</span>
                  </div>
                  <div className={styles.metricItemPrimary}>
                    <span className={styles.metricValue}>
                      {puzzle.pathLocality != null ? puzzle.pathLocality.toFixed(2) : '—'}
                    </span>
                    <span className={styles.metricLabel}>Locality</span>
                  </div>
                </div>
              </section>

              <section className={styles.card}>
                <div className={styles.sectionHead}>
                  <h3 className={styles.sectionTitle}>Per-move</h3>
                </div>
                <div className={styles.metricGrid2}>
                  <div className={styles.metricItemSecondary}>
                    <span className={styles.metricValue}>{puzzle.directionChanges ?? '—'}</span>
                    <span className={styles.metricLabel}>Dir Changes</span>
                  </div>
                  <div className={styles.metricItemSecondary}>
                    <span className={styles.metricValue}>
                      {puzzle.decisionAmbiguity != null ? puzzle.decisionAmbiguity.toFixed(1) : '—'}
                    </span>
                    <span className={styles.metricLabel}>Ambiguity</span>
                  </div>
                </div>
              </section>

              <details className={styles.details}>
                <summary className={styles.detailsSummary}>
                  <span>Legacy metrics</span>
                  <svg className={styles.chevron} viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="m6 9 6 6 6-6" />
                  </svg>
                </summary>
                <div className={styles.detailsBody}>
                  <div className={styles.metricGrid3}>
                    <div className={styles.metricItemTertiary}>
                      <span className={styles.metricValue}>{puzzle.counterIntuitiveMoves ?? '—'}</span>
                      <span className={styles.metricLabel}>CI</span>
                    </div>
                    <div className={styles.metricItemTertiary}>
                      <span className={styles.metricValue}>{puzzle.attractiveDecoys ?? '—'}</span>
                      <span className={styles.metricLabel}>Decoys</span>
                    </div>
                    <div className={styles.metricItemTertiary}>
                      <span className={styles.metricValue}>{puzzle.commitmentGates ?? '—'}</span>
                      <span className={styles.metricLabel}>Gates</span>
                    </div>
                    <div className={styles.metricItemTertiary}>
                      <span className={styles.metricValue}>{puzzle.falseProgressPaths ?? '—'}</span>
                      <span className={styles.metricLabel}>False Prog</span>
                    </div>
                    <div className={styles.metricItemTertiary}>
                      <span className={styles.metricValue}>{puzzle.backtrackDepth ?? '—'}</span>
                      <span className={styles.metricLabel}>Backtrack</span>
                    </div>
                  </div>
                </div>
              </details>
            </div>
          )}

          {activeTab === 'generator' && (
            <div
              className={styles.stack}
              role="tabpanel"
              id="devtools-panel-generator"
              aria-labelledby="devtools-tab-generator"
            >
              <section className={styles.card}>
                <div className={styles.sectionHead}>
                  <h3 className={styles.sectionTitle}>Maze engine</h3>
                  {lastUsedBackend && (
                    <span className={styles.lastUsedBadge}>
                      Last used: {lastUsedBackend === 'rust-backend' ? 'Rust' : 'WASM'}
                    </span>
                  )}
                </div>
                <div className={styles.engineGrid} role="radiogroup" aria-label="Maze engine">
                  <label
                    className={`${styles.engineOption} ${selectedBackend === 'auto' ? styles.engineOptionActive : ''} ${isGenerating ? styles.engineOptionDisabled : ''}`}
                  >
                    <input
                      type="radio"
                      name="engine"
                      value="auto"
                      className={styles.radioInput}
                      checked={selectedBackend === 'auto'}
                      onChange={() => onBackendChange('auto')}
                      disabled={isGenerating}
                    />
                    <span className={styles.engineLabel}>Auto</span>
                  </label>
                  <label
                    className={`${styles.engineOption} ${selectedBackend === 'rust' ? styles.engineOptionActive : ''} ${(isGenerating || !rustConfigured) ? styles.engineOptionDisabled : ''}`}
                    title={rustConfigured ? 'Rust server (fastest, parallel)' : 'Not configured (set NEXT_PUBLIC_GENERATOR_URL)'}
                  >
                    <input
                      type="radio"
                      name="engine"
                      value="rust"
                      className={styles.radioInput}
                      checked={selectedBackend === 'rust'}
                      onChange={() => onBackendChange('rust')}
                      disabled={isGenerating || !rustConfigured}
                    />
                    <span className={styles.engineLabel}>Rust</span>
                  </label>
                  <label
                    className={`${styles.engineOption} ${selectedBackend === 'wasm' ? styles.engineOptionActive : ''} ${isGenerating ? styles.engineOptionDisabled : ''}`}
                    title="Browser WASM (parallel via Web Workers)"
                  >
                    <input
                      type="radio"
                      name="engine"
                      value="wasm"
                      className={styles.radioInput}
                      checked={selectedBackend === 'wasm'}
                      onChange={() => onBackendChange('wasm')}
                      disabled={isGenerating}
                    />
                    <span className={styles.engineLabel}>WASM</span>
                  </label>
                </div>
                <p className={styles.helper}>Auto uses the Rust server when available and falls back to browser WASM.</p>
              </section>

              {rustConfigured && (
                <section className={styles.card}>
                  <div className={styles.sectionHead}>
                    <h3 className={styles.sectionTitle}>Backend seeds</h3>
                    <button
                      type="button"
                      className={styles.refreshButton}
                      onClick={fetchSeedsStatus}
                      disabled={isLoadingSeeds}
                    >
                      {isLoadingSeeds ? (
                        <span className={styles.spinner} aria-hidden="true" />
                      ) : (
                        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <path d="M21 12a9 9 0 1 1-2.64-6.36" />
                          <path d="M21 3v6h-6" />
                        </svg>
                      )}
                      {isLoadingSeeds ? 'Loading…' : 'Refresh'}
                    </button>
                  </div>
                  <div className={styles.seedsContent}>
                    {seedsError ? (
                      <div className={styles.seedsEmpty}>{seedsError}</div>
                    ) : !seedsStatus ? (
                      <div className={styles.seedsEmpty}>Refresh to load backend seeds</div>
                    ) : (
                      <>
                        {seedsStatus.generatingCount > 0 && (
                          <div className={styles.seedsGroup}>
                            <div className={styles.seedsGroupLabel}>
                              Generating
                              <span className={styles.seedsCount}>{seedsStatus.generatingCount}</span>
                            </div>
                            <div className={styles.seedsList}>
                              {seedsStatus.generating.map((seed) => {
                                const isActive = isActiveSeed(seed);
                                return (
                                  <div
                                    key={seed}
                                    className={`${styles.seedItem} ${styles.seedItemGenerating} ${isActive ? styles.seedItemActive : ''}`}
                                  >
                                    <span className={styles.seedNameWrap}>
                                      <span className={styles.seedName}>{seed}</span>
                                      {isActive && <span className={styles.activeTag}>Active</span>}
                                    </span>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        )}
                        {seedsStatus.cachedCount > 0 && (
                          <div className={styles.seedsGroup}>
                            <div className={styles.seedsGroupLabel}>
                              Cached
                              <span className={styles.seedsCount}>{seedsStatus.cachedCount}</span>
                              <span className={styles.seedsSort}>Newest first</span>
                            </div>
                            <div className={styles.seedsList}>
                              {sortedCachedSeeds.map((item) => {
                                const isActive = isActiveSeed(item.seed);
                                return (
                                  <div
                                    key={item.seed}
                                    className={`${styles.seedItem} ${styles.seedItemCached} ${isActive ? styles.seedItemActive : ''}`}
                                  >
                                    <span className={styles.seedNameWrap}>
                                      <span className={styles.seedName}>{item.seed}</span>
                                      {isActive && <span className={styles.activeTag}>Active</span>}
                                    </span>
                                    <span className={styles.seedMeta}>
                                      <span>{(item.generationTimeMs / 1000).toFixed(1)}s</span>
                                      <span>{formatAge(item.ageSecs)} ago</span>
                                    </span>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        )}
                        {seedsStatus.generatingCount === 0 && seedsStatus.cachedCount === 0 && (
                          <div className={styles.seedsEmpty}>No seeds in backend</div>
                        )}
                      </>
                    )}
                  </div>
                </section>
              )}

              <details className={styles.details}>
                <summary className={styles.detailsSummary}>
                  <span>Advanced / legacy</span>
                  <svg className={styles.chevron} viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="m6 9 6 6 6-6" />
                  </svg>
                </summary>
                <div className={styles.detailsBody}>
                  <div className={styles.sliderHead}>
                    <label className={styles.sliderLabel} htmlFor="devtools-threshold">
                      Legacy threshold (ignored by new 10-move generator)
                    </label>
                    <span className={styles.valueBadge}>{closenessThreshold.toFixed(3)}</span>
                  </div>
                  <input
                    id="devtools-threshold"
                    type="range"
                    min="0.900"
                    max="1.000"
                    step="0.001"
                    value={closenessThreshold}
                    onChange={(e) => onClosenessThresholdChange(parseFloat(e.target.value))}
                    className={styles.range}
                    disabled={isGenerating}
                  />
                  <p className={styles.helper}>Legacy generator setting. New 10-move puzzles ignore this value.</p>
                </div>
              </details>
            </div>
          )}
        </div>

        {isGenerating && generationProgress && (
          <div className={styles.progress} role="status" aria-live="polite">
            <div className={styles.progressHead}>
              <span className={styles.progressLabel}>
                <span className={styles.spinner} aria-hidden="true" />
                <span>Generating… {progressPercent}%</span>
                <span className={styles.progressPhase}>{progressPhaseLabel}</span>
              </span>
              <button
                type="button"
                className={`${styles.button} ${styles.buttonDanger} ${styles.stopButton}`}
                onClick={onStopGeneration}
                disabled={!canStopGeneration}
              >
                <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true">
                  <rect x="6" y="6" width="12" height="12" rx="2" />
                </svg>
                Stop
              </button>
            </div>
            <div className={styles.progressTrack}>
              <div
                className={styles.progressFill}
                style={{ width: `${progressPercent}%` }}
              />
            </div>
          </div>
        )}

        <footer className={styles.footer}>
          <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="4" y="11" width="16" height="10" rx="2" />
            <path d="M8 11V7a4 4 0 0 1 8 0v4" />
          </svg>
          Dev runs are not saved to stats
        </footer>
      </div>
    </div>
  );
}
