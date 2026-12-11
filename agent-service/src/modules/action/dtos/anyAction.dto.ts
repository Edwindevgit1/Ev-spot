import type { IPendingAction } from "../models/pendingAction.model.js";
import { type ActionDTO, toActionDTO } from "./action.dto.js";
import { toWalkInActionDTO, type WalkInActionDTO } from "./walkInAction.dto.js";

/** An action as the web app sees it, whatever its kind: `kind` says which shape it has. */
export type AnyActionDTO = ActionDTO | WalkInActionDTO;

/**
 * Maps an action to its own kind's DTO, and nothing else about it leaves the service: no claim, history, driver or
 * conversation id, retention or request ids. (`paramsHash` is in both on purpose: the driver's approval sends it back.)
 */
export function toAnyActionDTO(a: IPendingAction): AnyActionDTO {
  return a.kind === "walk_in" ? toWalkInActionDTO(a) : toActionDTO(a);
}
