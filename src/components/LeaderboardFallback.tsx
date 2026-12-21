'use client';

import React from 'react';
import { getNewYorkDateString, getPuzzleNumberFromNyDateString } from '@/game/puzzleGenerator';
import type { GameMode } from '@/game/types';
import { readDevPlayMode } from '@/lib/playMode';
import { getLeaderboardFooterKind, getLeaderboardPromptHint } from '@/lib/leaderboardFooter';
import { getTodaysResultForMode } from '@/utils/storage';
import styles from './LeaderboardView.module.css';

export default function LeaderboardFallback() {
  const todayDate = getNewYorkDateString();
  const puzzleNumber = getPuzzleNumberFromNyDateString(todayDate);
  // Same source MazleHome uses for playMode (`readDevPlayMode()` → production 'classic', dev trail session optional).
  const surface: GameMode = readDevPlayMode() === 'trail' ? 'trail' : 'classic';
  const todayResult = getTodaysResultForMode(surface);
  const footerKind = getLeaderboardFooterKind(todayResult, todayDate, surface, 'fastest');
  const promptHintText = getLeaderboardPromptHint(todayResult, todayDate);

  return (
    <div className={styles.grid}>
      <div className={styles.dayTitle}>
        <div className={styles.dayTitleMain}>Mazle #{puzzleNumber}</div>
        <div className={styles.dayTitleSub}>Today</div>
      </div>

      {surface === 'trail' && (
        <div className={styles.boardHeader}>
          <div className={styles.boardTabs} role="tablist" aria-label="Ranking board">
            <button
              type="button"
              role="tab"
              aria-selected={true}
              className={`${styles.boardTab} ${styles.boardTabActive}`.trim()}
              disabled
            >
              Fastest Solve
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={false}
              className={styles.boardTab}
              disabled
            >
              Fewest Moves
            </button>
          </div>
          <div className={styles.boardRule}>Ranked by time; ties go to fewer moves</div>
        </div>
      )}

      <div className={`${styles.podium} ${styles.podiumLoading}`}>
        <div className={styles.podiumColumn}>
          <div className={styles.podiumAvatar}>
            <div className={styles.skeletonAvatar} style={{ width: 40, height: 40 }} />
          </div>
          <div className={styles.podiumNameSkeleton} />
          <div className={styles.skeletonBar} style={{ width: '100%', height: 45 }} />
        </div>
        <div className={styles.podiumColumn}>
          <div className={styles.podiumAvatar}>
            <div className={styles.skeletonAvatar} style={{ width: 48, height: 48 }} />
          </div>
          <div className={styles.podiumNameSkeleton} />
          <div className={styles.skeletonBar} style={{ width: '100%', height: 60 }} />
        </div>
        <div className={styles.podiumColumn}>
          <div className={styles.podiumAvatar}>
            <div className={styles.skeletonAvatar} style={{ width: 40, height: 40 }} />
          </div>
          <div className={styles.podiumNameSkeleton} />
          <div className={styles.skeletonBar} style={{ width: '100%', height: 35 }} />
        </div>
      </div>

      <div className={styles.scrollArea}>
        <div className={`${styles.list} ${styles.listWithStickyRow}`.trim()}>
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className={styles.row}>
              <div className={styles.rowRank}>#{i + 4}</div>
              <div className={styles.skeletonText} style={{ width: '60%' }} />
              <div className={styles.skeletonText} style={{ width: 50 }} />
              <div className={styles.skeletonText} style={{ width: 28 }} />
            </div>
          ))}
        </div>
      </div>

      {footerKind !== 'none' && (
        <div className={styles.footerSlot}>
          <div className={styles.footerSizer} aria-hidden="true">
            {footerKind === 'hint' ? (
              <div className={styles.hintText} style={{ textAlign: 'center', padding: '0.5rem' }}>
                {promptHintText}
              </div>
            ) : (
              <div className={styles.submitPrompt}>
                <button type="button" className={styles.submitButtonSmall} disabled tabIndex={-1}>
                  {surface === 'trail' ? 'Submit Run' : 'Submit Time'}
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
