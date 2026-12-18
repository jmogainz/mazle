const SHARED_HELP_SECTIONS = {
  controls: {
    title: 'Controls',
    labels: {
      swipe: 'Swipe',
      arrows: 'Arrow Keys',
      wasd: 'WASD',
    },
  },
  tiles: {
    title: 'Tiles',
    labels: {
      ice: 'Ice slides',
      ground: 'Ground stops',
      wall: 'Wall blocks',
      ledge: 'One-way in, any out',
    },
  },
  cta: 'Got it!',
} as const;

// Default production game rules copy — no mode name, par value hidden until finish.
const HELP_CONTENT = {
  title: 'How to Play',
  goal: {
    primary: 'Reach the star — any route wins.',
    secondary: [
      'No lives, no timer. Move freely and backtrack.',
      'Every accepted slide counts as 1 move; wall bumps are free.',
      'Finish at or under par for a clean run. Par is revealed when you finish.',
    ],
  },
  ...SHARED_HELP_SECTIONS,
  hints: {
    title: 'Hints',
    intro: '',
    caption: '',
  },
} as const;

// Internal Classic mode rules copy (devboard only; never shown in production UI).
const HELP_CONTENT_CLASSIC = {
  title: 'How to Play',
  goal: {
    primary: 'Reach the star in 10 moves.',
    secondary: [
      '3 Lives. Losing a life adds a time penalty!',
      'Solve as fast as you can!',
    ],
  },
  ...SHARED_HELP_SECTIONS,
  hints: {
    title: 'Hints',
    intro: 'After you lose a life:',
    caption: 'Correct moves from previous attempts turn green',
  },
} as const;

const HELP_CONTENT_TRAIL = HELP_CONTENT;

function hashString(value: string): string {
  let hash = 0;
  for (let i = 0; i < value.length; i++) {
    const char = value.charCodeAt(i);
    hash = ((hash << 5) - hash) + char;
    hash = hash & hash; // Convert to 32bit integer
  }
  return (hash >>> 0).toString(36);
}

const HELP_CONTENT_HASH = hashString(JSON.stringify({ default: HELP_CONTENT, classic: HELP_CONTENT_CLASSIC }));

export { HELP_CONTENT, HELP_CONTENT_CLASSIC, HELP_CONTENT_TRAIL, HELP_CONTENT_HASH };
