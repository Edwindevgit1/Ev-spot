import type { NextResponse } from "next/server";
import { ERROR_CODES } from "@/constants/errorCodes";
import { COMMON_MESSAGES, STATION_MESSAGES } from "@/constants/messages";
import { StatusCode } from "@/constants/statusCode";
import type { IAdminStationResponseDTO, ICreateStationRequestDTO, IOwnerDetailResponseDTO, IReviewStationRequestDTO, IStationResponseDTO, IUpdateStationRequestDTO } from "@/dtos/station.dto";
import { AppError } from "@/errors/AppError";
import type { IHttpRequest } from "@/interfaces/common/IHttpRequest";
import type { IStationService, IStationWithOwner } from "@/interfaces/service/station/IStationService";
import { toAdminStationDTO, toStationDTO } from "@/mappers/station.mapper";
import { ResponseHelper } from "@/utils/ResponseHelper";
import { reviewStatusFilter } from "@/validations/station.validations";

/** HTTP only. Owner routes need a signed-in account; the admin routes need the admin role. */
export class StationController {
  constructor(private _stations: IStationService) {}

  listMine = async (req: IHttpRequest): Promise<NextResponse> => {
    const stations = await this._stations.listMine(req.user!.userId);
    return ResponseHelper.success<{ stations: IStationResponseDTO[] }>(StatusCode.OK, STATION_MESSAGES.FETCHED, { stations: stations.map(toStationDTO) });
  };

  create = async (req: IHttpRequest): Promise<NextResponse> => {
    const station = await this._stations.addStation(req.user!.userId, req.body as ICreateStationRequestDTO);
    return this.own(StatusCode.CREATED, STATION_MESSAGES.CREATED, toStationDTO(station));
  };

  update = async (req: IHttpRequest): Promise<NextResponse> => {
    const station = await this._stations.updateStation(req.user!.userId, req.params.id!, req.body as IUpdateStationRequestDTO);
    return this.own(StatusCode.OK, STATION_MESSAGES.UPDATED, toStationDTO(station));
  };

  resubmit = async (req: IHttpRequest): Promise<NextResponse> => {
    const station = await this._stations.resubmitStation(req.user!.userId, req.params.id!);
    return this.own(StatusCode.OK, STATION_MESSAGES.RESUBMITTED, toStationDTO(station));
  };

  remove = async (req: IHttpRequest): Promise<NextResponse> => {
    const id = await this._stations.deleteStation(req.user!.userId, req.params.id!);
    return ResponseHelper.success<{ id: string }>(StatusCode.OK, STATION_MESSAGES.DELETED, { id });
  };

  listForReview = async (req: IHttpRequest): Promise<NextResponse> => {
    const status = reviewStatusFilter.safeParse(req.query.get("status") ?? undefined);
    if (!status.success) throw new AppError(COMMON_MESSAGES.VALIDATION_FAILED, StatusCode.BAD_REQUEST, ERROR_CODES.VALIDATION, { status: STATION_MESSAGES.REVIEW_QUEUE_FILTER_INVALID });
    const rows = await this._stations.listForReview(status.data);
    return ResponseHelper.success<{ stations: IAdminStationResponseDTO[] }>(StatusCode.OK, STATION_MESSAGES.FETCHED, { stations: rows.map((r) => toAdminStationDTO(r.station, r.owner)) });
  };

  getForReview = async (req: IHttpRequest): Promise<NextResponse> => this.admin(STATION_MESSAGES.FETCHED, await this._stations.getForReview(req.params.id!));

  getOwnerDetail = async (req: IHttpRequest): Promise<NextResponse> => {
    const { owner, stations } = await this._stations.getOwnerDetail(req.params.id!);
    return ResponseHelper.success<IOwnerDetailResponseDTO>(StatusCode.OK, STATION_MESSAGES.FETCHED, {
      owner: {
        id: owner.id,
        name: owner.name,
        email: owner.email,
        ...(owner.phone ? { phone: owner.phone } : {}),
        ownerStatus: owner.ownerStatus ?? "pending",
        blocked: !!owner.blocked,
        createdAt: owner.createdAt,
      },
      stations: stations.map(toStationDTO),
    });
  };

  block = async (req: IHttpRequest): Promise<NextResponse> => this.admin(STATION_MESSAGES.BLOCKED, await this._stations.setBlocked(req.params.id!, true, (req.body as { reason: string }).reason));

  unblock = async (req: IHttpRequest): Promise<NextResponse> => this.admin(STATION_MESSAGES.UNBLOCKED, await this._stations.setBlocked(req.params.id!, false));

  /** The admin's review page shows the answer as it is, so it gets the whole admin view: owner and history included. */
  review = async (req: IHttpRequest): Promise<NextResponse> => this.admin(STATION_MESSAGES.REVIEWED, await this._stations.reviewStation(req.params.id!, req.body as IReviewStationRequestDTO));

  private own(statusCode: number, message: string, station: IStationResponseDTO): NextResponse {
    return ResponseHelper.success<{ station: IStationResponseDTO }>(statusCode, message, { station });
  }

  private admin(message: string, row: IStationWithOwner): NextResponse {
    return ResponseHelper.success<{ station: IAdminStationResponseDTO }>(StatusCode.OK, message, { station: toAdminStationDTO(row.station, row.owner) });
  }
}
