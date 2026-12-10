import { useCallback, useEffect, useState } from "react";
import { notify } from "../../../lib/notify";
import { addFavoriteStation, listFavorites, removeFavoriteStation } from "../services/favorites.service";

/**
 * The driver's favorite stations. Loads them once when `enabled` (drivers only), and toggles one at a time:
 * the change shows at once and is undone if the server refuses it.
 */
export function useFavorites(enabled: boolean) {
  const [favoriteIds, setFavoriteIds] = useState<ReadonlySet<string>>(() => new Set());
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    listFavorites()
      .then((list) => !cancelled && setFavoriteIds(new Set(list.stationIds)))
      .catch(() => {
        // Without the list the stars start empty. Toggling still works and the server is the judge.
      });
    return () => {
      cancelled = true;
    };
  }, [enabled]);

  const toggleFavorite = useCallback(
    async (stationId: string) => {
      const wasFavorite = favoriteIds.has(stationId);
      const apply = (on: boolean) =>
        setFavoriteIds((cur) => {
          const next = new Set(cur);
          if (on) next.add(stationId);
          else next.delete(stationId);
          return next;
        });

      apply(!wasFavorite);
      setSaving(true);
      try {
        if (wasFavorite) await removeFavoriteStation(stationId);
        else await addFavoriteStation(stationId);
      } catch {
        apply(wasFavorite);
        notify.error("Could not update your favorites. Try again.");
      } finally {
        setSaving(false);
      }
    },
    [favoriteIds],
  );

  return { isFavorite: (stationId: string) => favoriteIds.has(stationId), toggleFavorite, saving };
}
