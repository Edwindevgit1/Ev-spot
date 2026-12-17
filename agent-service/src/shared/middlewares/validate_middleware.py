"""Validates { body, query, params } against a strict Pydantic model, and reports problems by field."""

from datetime import datetime
from typing import Annotated, Any, TypeVar

from pydantic import AfterValidator, BaseModel, BeforeValidator, ConfigDict, ValidationError, WithJsonSchema

from src.shared.constants.error_codes import ERROR_CODES
from src.shared.constants.status_code import StatusCode
from src.shared.errors.app_error import AppError
from src.shared.utils.js import rx

M = TypeVar("M", bound=BaseModel)


class Strict(BaseModel):
    """No unknown fields and no type coercion: "5" is not a number."""

    model_config = ConfigDict(strict=True, extra="forbid", allow_inf_nan=False)


class Lenient(BaseModel):
    """For outside systems' answers: no coercion, unknown fields dropped."""

    model_config = ConfigDict(strict=True, extra="ignore", allow_inf_nan=False)


def _integral(v: Any) -> Any:
    return int(v) if isinstance(v, float) and v.is_integer() else v


# JSON has one number type: 5.0 is the integer 5.
Int = Annotated[int, BeforeValidator(_integral)]

_OBJECT_ID = rx(r"^[a-f0-9]{24}$")
_SHA256 = rx(r"^[a-f0-9]{64}$", "")
_DATE = rx(r"^\d{4}-\d{2}-\d{2}$", "")
_ISO_DATETIME = rx(r"^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$", "")


def _object_id(v: str) -> str:
    if not _OBJECT_ID.search(v):
        raise ValueError("Must be an EV Spot id.")
    return v.lower()


def _iso_datetime(v: str) -> str:
    if not _ISO_DATETIME.search(v):
        raise ValueError("Invalid ISO datetime")
    datetime.fromisoformat(v)  # refuses 30 February and the like
    return v


def _calendar_date(v: str) -> str:
    if not _DATE.search(v):
        raise ValueError("Must be YYYY-MM-DD.")
    return v


def _params_hash(v: str) -> str:
    if not _SHA256.search(v):
        raise ValueError("Must be the proposal's params hash.")
    return v


# An EV Spot id (MongoDB ObjectId, hex), lower-cased.
ObjectIdStr = Annotated[str, AfterValidator(_object_id), WithJsonSchema({"type": "string", "pattern": "^[a-fA-F0-9]{24}$"})]
IsoDateTime = Annotated[str, AfterValidator(_iso_datetime)]
CalendarDate = Annotated[str, AfterValidator(_calendar_date)]
ParamsHash = Annotated[str, AfterValidator(_params_hash)]


def validate(model: type[M], value: Any) -> M:
    try:
        return model.model_validate(value)
    except ValidationError as error:
        fields: dict[str, str] = {}
        for issue in error.errors():
            path = [str(p) for p in issue["loc"]]
            key = ".".join(path[1:]) or (path[0] if path else "request")
            message = issue["msg"].removeprefix("Value error, ")
            if issue["type"] == "extra_forbidden":  # reported on the object that has the field
                key, message = ".".join(path[1:-1]) or path[0], f'Unrecognized key: "{path[-1]}"'
            fields.setdefault(key, message)
        raise AppError("Please check the request.", StatusCode.BAD_REQUEST, ERROR_CODES.VALIDATION, fields) from None


class Request(BaseModel):
    """The { body, query, params } envelope of a request. Its parts that must be exact are Strict models."""

    model_config = ConfigDict(extra="ignore")
