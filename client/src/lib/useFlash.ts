import { useCallback, useEffect, useState } from "react";

/** A short message that clears itself after `ms`. Showing it again starts the time over. */
export function useFlash<T>(ms = 3000): [T | null, (value: T | null) => void] {
  const [flash, setFlash] = useState<{ value: T } | null>(null);
  useEffect(() => {
    if (!flash) return;
    const timer = setTimeout(() => setFlash(null), ms);
    return () => clearTimeout(timer);
  }, [flash, ms]);
  const show = useCallback((value: T | null) => setFlash(value === null ? null : { value }), []);
  return [flash?.value ?? null, show];
}
