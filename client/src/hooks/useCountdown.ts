import { useCallback, useEffect, useState } from "react";

/** Counts down whole seconds from `initial` to 0. `restart()` starts it again. */
export function useCountdown(initial: number) {
  const [seconds, setSeconds] = useState(initial);

  useEffect(() => {
    if (seconds <= 0) return;
    const id = window.setTimeout(() => setSeconds((s) => s - 1), 1000);
    return () => window.clearTimeout(id);
  }, [seconds]);

  const restart = useCallback(() => setSeconds(initial), [initial]);
  return { seconds, restart };
}
