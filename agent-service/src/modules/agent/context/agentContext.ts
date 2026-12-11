import { z } from "zod";

/** An EV Spot id (MongoDB ObjectId, hex). Ids from the browser or the model are checked against this, then by the server. */
export const objectId = z
  .string()
  .regex(/^[a-f0-9]{24}$/i, "Must be an EV Spot id.")
  .transform((s) => s.toLowerCase());

/**
 * What the web app sends with each agent request, besides the text. Hints only, never authority:
 * - selectedCarId: the car the map shows as selected (client/src/modules/car/selectedCar.ts; it lives in the browser's
 *   localStorage, not on the server). The tools use it only if GET /cars, called with the driver's own session, lists it.
 * - location: the browser's current position, used as the origin for distances. The EV Spot server computes them.
 * Who the driver is never comes from here: that is the verified session (req.driver).
 */
export const agentContextSchema = z
  .object({
    selectedCarId: objectId.optional(),
    /**
     * The station selected on the map. Three meanings, all from the web app and never from the model:
     * an id selects that station (checked with EV Spot first); null says nothing is selected, which clears the
     * conversation's selected station; leaving it out changes nothing.
     */
    selectedStationId: objectId.nullable().optional(),
    location: z
      .object({
        lat: z.number().min(-90).max(90),
        lng: z.number().min(-180).max(180),
        accuracyM: z.number().min(0).max(100_000).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

export type AgentContext = z.infer<typeof agentContextSchema>;
