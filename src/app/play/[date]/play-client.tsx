'use client';

import MazleHome from '@/components/MazleHome';

export default function ArchivePlayClient({ date }: { date: string }) {
  return <MazleHome initialArchiveDate={date} />;
}
