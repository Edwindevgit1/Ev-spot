"""Request schemas. Strict: no price, user id, booking id or approval can be sent; every other fact is re-read."""

from pydantic import Field, ValidationInfo, field_validator

from src.shared.middlewares.validate_middleware import CalendarDate, Int, IsoDateTime, ObjectIdStr, ParamsHash, Request, Strict


class _IdParams(Request):
    id: ObjectIdStr


class _ActionParams(Request):
    id: ObjectIdStr
    actionId: ObjectIdStr


class _ProposalBody(Strict):
    stationId: ObjectIdStr
    chargerIndex: Int = Field(ge=0, le=20)
    startsAt: IsoDateTime
    slotDate: CalendarDate  # the date string of the slots response the slot came from
    socCurrent: float = Field(ge=0, le=99)
    socTarget: float = Field(ge=0, le=100)
    selectedCarId: ObjectIdStr

    @field_validator("socTarget")
    @classmethod
    def _above(cls, v: float, info: ValidationInfo) -> float:
        if "socCurrent" in info.data and v <= info.data["socCurrent"]:
            raise ValueError("The target battery level must be above the current one.")
        return v


class _WalkInBody(Strict):
    stationId: ObjectIdStr
    selectedCarId: ObjectIdStr


class _ApproveBody(Strict):
    paramsHash: ParamsHash  # the driver approves exactly what they were shown. Nothing else is accepted


class _Empty(Strict):
    pass


class CreateProposalRequest(Request):
    params: _IdParams
    body: _ProposalBody


class CreateWalkInProposalRequest(Request):
    params: _IdParams
    body: _WalkInBody


class ApproveActionRequest(Request):
    params: _ActionParams
    body: _ApproveBody


class RejectActionRequest(Request):
    params: _ActionParams
    body: _Empty | None = None
