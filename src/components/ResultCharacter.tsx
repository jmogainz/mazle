'use client';

import { useCallback } from 'react';
import { COLORS } from '@/game/types';
import { createOriginalCharacterCanvas } from '@/game/rendering/originalCharacter';

/** The default game cube, with the victory crown kept separate from its texture. */
export default function ResultCharacter({ completed }: { completed: boolean }) {
  const paint = useCallback((canvas: HTMLCanvasElement | null) => {
    if (!canvas) return;
    const sprite = createOriginalCharacterCanvas(COLORS.PLAYER_FACE, COLORS.PLAYER_EDGE, !completed);
    canvas.width = sprite.width;
    canvas.height = sprite.height;
    canvas.getContext('2d')?.drawImage(sprite, 0, 0);
  }, [completed]);

  return (
    <svg aria-hidden="true" width="100%" height="100%" viewBox="0 0 64 72">
      <ellipse cx="32" cy="58" rx="22" ry="6" fill="black" opacity=".16" />
      <foreignObject x="13.1" y={completed ? 19 : 15} width="37.8" height="42">
        <canvas ref={paint} style={{ display: 'block', width: '100%', height: '100%' }} />
      </foreignObject>
      {completed && (
        <path d="M16 17V5l8 7 8-8 8 8 8-7v12Z" fill="#ffda60" stroke="#dca324" strokeWidth="1.6" strokeLinejoin="round" />
      )}
    </svg>
  );
}
