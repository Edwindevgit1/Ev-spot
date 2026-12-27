import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { type AccountStanding, ACCOUNT_STANDINGS } from "../../clients/user/user.client";
import { PROVIDER_TYPES, type ProviderType, REVIEW_DECISIONS, REVIEW_STATUSES, type ReviewDecision, type ReviewStatus, STATION_STATUSES, type StationStatus } from "../domain/station";
import { ConnectorDto } from "./create-station.dto";

/** What a driver's map, favorites and nearby chargers show of a station. */
export class PublicStationDto {
  @ApiProperty()
  id: string;

  @ApiPropertyOptional({ example: "EVS-000001" })
  code?: string;

  @ApiProperty()
  name: string;

  @ApiProperty()
  address: string;

  @ApiProperty()
  latitude: number;

  @ApiProperty()
  longitude: number;

  @ApiProperty({ type: [ConnectorDto] })
  connectors: ConnectorDto[];

  @ApiProperty({ description: "What the station charges per kWh, in paise" })
  tariffPaisePerKwh: number;

  @ApiProperty({ enum: STATION_STATUSES })
  status: StationStatus;
}

/** An edit waiting for an admin. Only the fields that differ are there. */
export class PendingChangeDto {
  @ApiPropertyOptional()
  name?: string;

  @ApiPropertyOptional()
  address?: string;

  @ApiPropertyOptional()
  latitude?: number;

  @ApiPropertyOptional()
  longitude?: number;

  @ApiPropertyOptional({ type: [ConnectorDto] })
  connectors?: ConnectorDto[];

  @ApiPropertyOptional({ enum: PROVIDER_TYPES })
  providerType?: ProviderType;

  @ApiProperty()
  submittedAt: string;
}

/** The owner's view. */
export class StationDto extends PublicStationDto {
  @ApiProperty({ enum: PROVIDER_TYPES })
  providerType: ProviderType;

  @ApiProperty({ enum: REVIEW_STATUSES })
  reviewStatus: ReviewStatus;

  @ApiPropertyOptional()
  reviewNote?: string;

  @ApiPropertyOptional({ type: PendingChangeDto })
  pendingChange?: PendingChangeDto;

  @ApiPropertyOptional({ description: "Why the last edit was rejected" })
  changeRejectionNote?: string;

  @ApiProperty()
  blocked: boolean;

  @ApiPropertyOptional({ description: "Why an admin blocked the station. Present only while it is blocked" })
  blockReason?: string;

  @ApiProperty()
  createdAt: string;

  @ApiProperty()
  updatedAt: string;

  @ApiPropertyOptional()
  reviewedAt?: string;
}

/** One past decision and the note the owner was sent. */
export class ReviewEntryDto {
  @ApiProperty({ enum: REVIEW_DECISIONS })
  decision: ReviewDecision;

  @ApiPropertyOptional()
  note?: string;

  @ApiProperty()
  reviewedAt: string;

  @ApiPropertyOptional({ description: "The decision was about a change to an approved station" })
  change?: boolean;
}

/** Who listed a station. */
export class StationOwnerDto {
  @ApiProperty()
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty()
  email: string;

  @ApiPropertyOptional()
  phone?: string;

  @ApiProperty()
  blocked: boolean;
}

/** The admin's view: the station plus who listed it. */
export class AdminStationDto extends StationDto {
  @ApiProperty({ type: StationOwnerDto })
  owner: StationOwnerDto;

  @ApiProperty({ type: [ReviewEntryDto], description: "Every decision so far, newest first" })
  reviewHistory: ReviewEntryDto[];
}

export class OwnerDto extends StationOwnerDto {
  @ApiProperty({ enum: ACCOUNT_STANDINGS })
  ownerStatus: AccountStanding;

  @ApiProperty()
  createdAt: string;
}

/** An owner's details and every station they listed, for the admin owner page. */
export class OwnerDetailDto {
  @ApiProperty({ type: OwnerDto })
  owner: OwnerDto;

  @ApiProperty({ type: [StationDto] })
  stations: StationDto[];
}

export class OwnStationDto {
  @ApiProperty({ type: StationDto })
  station: StationDto;
}

export class OwnStationsDto {
  @ApiProperty({ type: [StationDto] })
  stations: StationDto[];
}

export class ReviewedStationDto {
  @ApiProperty({ type: AdminStationDto })
  station: AdminStationDto;
}

export class ReviewQueueDto {
  @ApiProperty({ type: [AdminStationDto] })
  stations: AdminStationDto[];
}

export class DeletedStationDto {
  @ApiProperty()
  id: string;
}
