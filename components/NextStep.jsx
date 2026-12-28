'use client';

import Link from 'next/link';
import { useJourney } from './useJourney';

/** One line on the home page that tells a signed-in player what to do next, if anything. */
export default function NextStep() {
  const { result } = useJourney();
  if (!result?.ok) return null;
  const { next, notice } = result.journey;
  const waiting = result.journey.steps.find((s) => s.status === 'waiting');
  if (!next && !notice && !waiting) return null;
  return (
    <div className="note next-step" role="status">
      <span>{notice ?? (next ? `Next step: ${next.label.toLowerCase()}.` : `${waiting.label} in progress.`)}</span>{' '}
      <Link href="/account">See your steps</Link>
    </div>
  );
}
