import { useKeyboard } from '@opentui/react';
import { useEffect, useRef, useState } from 'react';

/**
 * Runs `task` now and then every `intervalMs` while `active`, until it returns true. The latest `task` is used,
 * and a run never overlaps the previous one.
 */
export function usePolling(
  task: () => Promise<boolean>,
  intervalMs: number,
  active: boolean,
): void {
  const latest = useRef(task);
  latest.current = task;
  useEffect(() => {
    if (!active) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    const tick = async () => {
      const done = await latest.current().catch(() => false);
      if (!done && !stopped) timer = setTimeout(tick, intervalMs);
    };
    void tick();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [active, intervalMs]);
}

/** Which of `count` fields has focus; Tab and Shift+Tab move between them. */
export function useFocusCycle(count: number, enabled = true) {
  const [focus, setFocus] = useState(0);
  useKeyboard((key) => {
    if (!enabled || key.name !== 'tab') return;
    setFocus((current) => (current + (key.shift ? count - 1 : 1)) % count);
  });
  return [focus, setFocus] as const;
}
