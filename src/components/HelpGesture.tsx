import type { CSSProperties } from 'react';
import { getDelta } from '@/game/movement';
import { TILE_FACE_LIFT } from '@/game/rendering/shallowBoard';
import { TILE_SIZE, type Direction } from '@/game/types';
import { arrow, arrowExits, lessonPoint, lessonPuzzle, start } from './helpContent';
import styles from './HelpGesture.module.css';

const pitch = 40;
const arrowPath = 'M-10 0H10M2 -8L10 0L2 8';

/** Show every legal exit without covering the player or adding tap targets. */
function ExitArrows({ suggested }: { suggested: Direction }) {
  return arrowExits.map(direction => {
    const { x, y } = getDelta(direction);
    const angle = Math.atan2(y, x) * 180 / Math.PI;
    return (
      <g key={direction} data-exit={direction} transform={`rotate(${angle}) translate(${pitch} 0)`}>
        <path d={arrowPath} stroke="white" strokeWidth="9" />
        <path d={arrowPath} stroke={direction === suggested ? '#18764f' : '#344959'} strokeWidth="5" />
      </g>
    );
  });
}

/** Demonstrate a short drag beside the corridor, with the fingertip at the moving end. */
export default function HelpGesture({ position, direction }: { position: number; direction: Direction }) {
  const { x, y } = lessonPoint(position);
  const delta = getDelta(direction);
  const travel = pitch * (position === start ? 1.4 : 1.8);
  const dx = delta.x * travel;
  const dy = delta.y * travel;
  const offsetX = delta.x ? delta.x * 0.2 : -1.1;
  const offsetY = delta.y ? delta.y * 0.18 : 0.78;
  const originX = (x + 0.5) * pitch;
  const originY = (y + 0.5 - TILE_FACE_LIFT / TILE_SIZE) * pitch;

  return (
    <svg
      className={styles.guide}
      viewBox={`0 0 ${lessonPuzzle.width * pitch} ${lessonPuzzle.height * pitch}`}
      aria-hidden="true" focusable="false" data-swipe={direction}
      fill="none" strokeLinecap="round" strokeLinejoin="round"
    >
      <g transform={`translate(${originX} ${originY})`}>
        {position === arrow && <ExitArrows suggested={direction} />}
        <g
          transform={`translate(${offsetX * pitch} ${offsetY * pitch})`}
          className={styles.gesture}
          style={{ '--dx': `${dx}px`, '--dy': `${dy}px` } as CSSProperties}
        >
          <line x2={dx} y2={dy} className={styles.trail} pathLength="1" />
          <circle r="12" className={styles.ripple} />
          <g className={styles.drag}>
            <g className={styles.hand}>
              <circle r="6" fill="white" stroke="#243a34" strokeWidth="2.2" />
              <g transform={`rotate(${delta.y ? 14 : -14}) translate(0 2)`} stroke="#243a34" strokeWidth="2.4">
                <path fill="#fffef9" d="M-4 20V1a4 4 0 0 1 8 0v10a3.8 3.8 0 0 1 7.5 1.1v1.4a3.7 3.7 0 0 1 7.3 1.3v1.6a3.5 3.5 0 0 1 7 1V24c0 6-3 9-5 12H2l-14-15c-3.6-4.1.9-8.3 4.7-5.2Z" />
                <path d="M4 10v5.4m7.5-2.7v4.8m7.3-2.4v4.5" strokeWidth="1.8" />
                <rect x="0" y="34" width="23" height="8" rx="3" fill="#82d4ae" />
              </g>
            </g>
          </g>
        </g>
      </g>
    </svg>
  );
}
