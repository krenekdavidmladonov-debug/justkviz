import { useEffect, useState } from 'react';

export function useEventClock(parentNow?: number) {
  const [now, setNow] = useState(Date.now);
  const shared = parentNow !== undefined;
  useEffect(() => {
    if (shared) return;
    const timer = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, [shared]);
  return [parentNow ?? now, setNow] as const;
}
