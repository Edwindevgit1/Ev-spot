import type { IWalkIn } from "./walk-in";

export type QueuedWalkIn = Pick<IWalkIn, "_id" | "stationId" | "carConnectorType" | "requestedAt">;

/**
 * Where each waiting request stands, by walk-in id: 1 is served next. There is one line per station and connector type,
 * because only cars with the same connector compete for a charger. First come, first served; the id settles a tie.
 */
export const queuePositions = (waiting: QueuedWalkIn[]): Map<string, number> => {
  const lengths = new Map<string, number>();
  const positions = new Map<string, number>();
  const inOrder = [...waiting].sort((a, b) => a.requestedAt.getTime() - b.requestedAt.getTime() || a._id.toString().localeCompare(b._id.toString()));
  for (const w of inOrder) {
    const line = `${w.stationId.toString()}|${w.carConnectorType}`;
    const position = (lengths.get(line) ?? 0) + 1;
    lengths.set(line, position);
    positions.set(w._id.toString(), position);
  }
  return positions;
};
