import type { Request, Response } from "express";
import { STATION_MESSAGES } from "../../../shared/constants/messages.js";
import { StatusCode } from "../../../shared/constants/statusCode.js";
import { catchAsync } from "../../../shared/utils/catchAsync.js";
import { ResponseHelper } from "../../../shared/utils/ResponseHelper.js";
import type {
  IAdminStationListResponseDTO,
  IAdminStationResponseWrapperDTO,
  ICreateStationRequestDTO,
  IReviewStationRequestDTO,
  IPublicStationDTO,
  IStationListResponseDTO,
  IStationResponseWrapperDTO,
  IUpdateStationRequestDTO,
} from "../dtos/station.dto.js";
import { toAdminStationDTO, toPublicStationDTO, toStationDTO } from "../mappers/station.mapper.js";
import type { IOwnerDetailResponseDTO } from "../dtos/station.dto.js";
import { parseBbox } from "../validations/station.validations.js";
import type { IStationService } from "../interfaces/service/IStationService.js";
import type { ReviewStatus } from "../models/station.model.js";

/** HTTP only. Owner routes sit behind authenticate; the review routes also sit behind authorize("admin"). */
export class StationController {
  constructor(private _stationService: IStationService) {}

  listMine = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const stations = await this._stationService.listMine(req.user!.userId);
    ResponseHelper.success<IStationListResponseDTO>(res, StatusCode.OK, STATION_MESSAGES.FETCHED, { stations: stations.map(toStationDTO) });
  });

  create = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const station = await this._stationService.addStation(req.user!.userId, req.body as ICreateStationRequestDTO);
    ResponseHelper.success<IStationResponseWrapperDTO>(res, StatusCode.CREATED, STATION_MESSAGES.CREATED, { station: toStationDTO(station) });
  });

  update = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const station = await this._stationService.updateStation(req.user!.userId, String(req.params.id), req.body as IUpdateStationRequestDTO);
    ResponseHelper.success<IStationResponseWrapperDTO>(res, StatusCode.OK, STATION_MESSAGES.UPDATED, { station: toStationDTO(station) });
  });

  resubmit = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const station = await this._stationService.resubmitStation(req.user!.userId, String(req.params.id));
    ResponseHelper.success<IStationResponseWrapperDTO>(res, StatusCode.OK, STATION_MESSAGES.RESUBMITTED, { station: toStationDTO(station) });
  });

  remove = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const id = await this._stationService.deleteStation(req.user!.userId, String(req.params.id));
    ResponseHelper.success<{ id: string }>(res, StatusCode.OK, STATION_MESSAGES.DELETED, { id });
  });

  /** Public map: approved stations in ?bbox. Signed-in only, like the rest of the map. */
  listApprovedInBox = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const stations = await this._stationService.listApprovedInBox(parseBbox(req.query));
    ResponseHelper.success<IPublicStationDTO[]>(res, StatusCode.OK, STATION_MESSAGES.FETCHED, stations.map(toPublicStationDTO));
  });

  listForReview = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const status = req.query.status as ReviewStatus | undefined;
    const stations = await this._stationService.listForReview(status);
    ResponseHelper.success<IAdminStationListResponseDTO>(res, StatusCode.OK, STATION_MESSAGES.FETCHED, { stations: stations.map(toAdminStationDTO) });
  });

  getForReview = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const station = await this._stationService.getForReview(String(req.params.id));
    ResponseHelper.success<IAdminStationResponseWrapperDTO>(res, StatusCode.OK, STATION_MESSAGES.FETCHED, { station: toAdminStationDTO(station) });
  });

  getOwnerDetail = catchAsync(async (req: Request, res: Response): Promise<void> => {
    const { owner, stations } = await this._stationService.getOwnerDetail(String(req.params.id));
    ResponseHelper.success<IOwnerDetailResponseDTO>(res, StatusCode.OK, STATION_MESSAGES.FETCHED, {
      owner: {
        id: owner._id.toString(),
        name: owner.name,
        email: owner.email,
        ...(owner.phone ? { phone: owner.phone } : {}),
        ownerStatus: owner.ownerStatus ?? "pending",
        blocked: !!owner.blocked,
        createdAt: owner.createdAt.toISOString(),
      },
      stations: stations.map(toStationDTO),
    });
  });

  block = catchAsync(async (req: Request, res: Response): Promise<void> => {
    await this._stationService.setBlocked(String(req.params.id), true, (req.body as { reason: string }).reason);
    const station = await this._stationService.getForReview(String(req.params.id));
    ResponseHelper.success<IAdminStationResponseWrapperDTO>(res, StatusCode.OK, STATION_MESSAGES.BLOCKED, { station: toAdminStationDTO(station) });
  });

  unblock = catchAsync(async (req: Request, res: Response): Promise<void> => {
    await this._stationService.setBlocked(String(req.params.id), false);
    const station = await this._stationService.getForReview(String(req.params.id));
    ResponseHelper.success<IAdminStationResponseWrapperDTO>(res, StatusCode.OK, STATION_MESSAGES.UNBLOCKED, { station: toAdminStationDTO(station) });
  });

  review = catchAsync(async (req: Request, res: Response): Promise<void> => {
    await this._stationService.reviewStation(String(req.params.id), req.body as IReviewStationRequestDTO);
    // The admin's review page shows the answer as it is, so it gets the same admin view as block and unblock: owner and history included.
    const station = await this._stationService.getForReview(String(req.params.id));
    ResponseHelper.success<IAdminStationResponseWrapperDTO>(res, StatusCode.OK, STATION_MESSAGES.REVIEWED, { station: toAdminStationDTO(station) });
  });
}
