'use client';

import { useId } from 'react';
import type { GameMode } from '@/game/types';
import { IS_DEV_PLAY_MODE_ENV } from '@/lib/playMode';
import styles from './DevPlayModeControl.module.css';

type DevPlayModeControlProps = {
  mode: GameMode;
  onChange: (mode: GameMode) => void;
  disabled?: boolean;
  disabledReason?: string;
  /** Optional prefix for generated element ids; test ids stay shared. */
  testIdPrefix?: string;
};

type ModeOption = {
  value: GameMode;
  label: string;
  hint: string;
};

const OPTIONS: ModeOption[] = [
  {
    value: 'classic',
    label: 'Classic',
    hint: 'Default internal mode',
  },
  {
    value: 'trail',
    label: 'Open Trail',
    hint: 'Internal test mode',
  },
];

/**
 * Shared hidden devboard control for the internal play mode. Renders only in
 * dev/dev-test builds; production builds render nothing at all.
 */
export default function DevPlayModeControl({
  mode,
  onChange,
  disabled = false,
  disabledReason,
  testIdPrefix,
}: DevPlayModeControlProps) {
  const uid = useId();
  const idPrefix = testIdPrefix ? `${testIdPrefix}-${uid}` : uid;
  const labelId = `${idPrefix}-label`;
  const name = `${idPrefix}-mode`;

  if (!IS_DEV_PLAY_MODE_ENV) return null;

  const activeMode: GameMode = mode === 'classic' ? 'classic' : 'trail';
  const activeLabel = activeMode === 'classic' ? 'Classic' : 'Open Trail';
  const activeDetail =
    activeMode === 'classic' ? 'Classic (default internal mode)' : 'Open Trail (internal test mode)';

  return (
    <div className={styles.control} data-testid="dev-play-mode-control" data-mode={activeMode}>
      <div className={styles.head}>
        <span className={styles.label} id={labelId}>
          Play mode
        </span>
        <span className={styles.badge}>Dev only</span>
      </div>

      <div
        className={styles.segmented}
        role="radiogroup"
        aria-labelledby={labelId}
        aria-disabled={disabled || undefined}
      >
        {OPTIONS.map((option) => {
          const checked = activeMode === option.value;
          return (
            <label
              key={option.value}
              data-testid={`dev-play-mode-option-${option.value}`}
              className={`${styles.segment} ${checked ? styles.segmentActive : ''} ${
                disabled ? styles.segmentDisabled : ''
              }`}
            >
              <input
                type="radio"
                name={name}
                value={option.value}
                className={styles.radioInput}
                checked={checked}
                onChange={() => {
                  if (disabled || checked) return;
                  onChange(option.value);
                }}
                disabled={disabled}
                aria-describedby={`${idPrefix}-active`}
              />
              <span className={styles.segmentText}>
                <span className={styles.segmentLabel}>{option.label}</span>
                <span className={styles.segmentHint}>{option.hint}</span>
              </span>
            </label>
          );
        })}
      </div>

      <p className={styles.active} data-testid="dev-play-mode-active" id={`${idPrefix}-active`}>
        Active: {activeDetail}
      </p>

      <p className={styles.note} data-testid="dev-play-mode-note">
        Internal only — players see one game. Production runs Classic; Open Trail is available only
        in dev/test.
      </p>

      {disabled && disabledReason && (
        <p className={styles.disabledReason} data-testid="dev-play-mode-disabled-reason">
          {disabledReason}
        </p>
      )}

      <span className={styles.srOnly} aria-live="polite">
        {`Play mode: ${activeLabel}`}
      </span>
    </div>
  );
}
