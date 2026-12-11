import { z } from "zod";
import { objectId } from "../../agent/context/agentContext.js";

const idParams = z.object({ id: objectId });

/**
 * A booking proposal, from the web app's slot picker and battery form. Strict: no price, user id, booking id or approval
 * can be sent. Who the driver is comes from the verified session; every other fact is re-read from EV Spot.
 */
export const createProposalSchema = z.object({
  params: idParams,
  body: z
    .object({
      stationId: objectId,
      chargerIndex: z.number().int().min(0).max(20),
      startsAt: z.iso.datetime({ offset: true }),
      /** The date string of the slots response the slot came from. */
      slotDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Must be YYYY-MM-DD."),
      socCurrent: z.number().min(0).max(99),
      socTarget: z.number().min(0).max(100),
      selectedCarId: objectId,
    })
    .strict()
    .refine((b) => b.socTarget > b.socCurrent, { message: "The target battery level must be above the current one.", path: ["socTarget"] }),
});
/**
 * A walk-in proposal, from the web app's "Charge here now". Strict: the station and the selected car, nothing else. No driver
 * id, price, distance, connector, charger, slot, battery level or approval can be sent; who the driver is comes from the
 * verified session, and every fact shown is re-read from EV Spot.
 */
export const createWalkInProposalSchema = z.object({
  params: idParams,
  body: z.object({ stationId: objectId, selectedCarId: objectId }).strict(),
});
export type CreateWalkInProposalBody = z.infer<typeof createWalkInProposalSchema>["body"];

const actionParams = z.object({ id: objectId, actionId: objectId });

/** The driver approves exactly what they were shown: the proposal's params hash. Nothing else is accepted. */
export const approveActionSchema = z.object({
  params: actionParams,
  body: z.object({ paramsHash: z.string().regex(/^[a-f0-9]{64}$/, "Must be the proposal's params hash.") }).strict(),
});
export const rejectActionSchema = z.object({ params: actionParams, body: z.object({}).strict().optional() });

export type CreateProposalBody = z.infer<typeof createProposalSchema>["body"];
