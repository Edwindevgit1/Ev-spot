"""Same response shape as the EV Spot server, so the web app reads both alike."""

from typing import Any

from starlette.responses import JSONResponse


class ResponseHelper:
    @staticmethod
    def success(status_code: int, message: str, data: Any = None) -> JSONResponse:
        body: dict[str, Any] = {"success": True, "message": message}
        if data is not None:
            body["data"] = data
        return JSONResponse(body, status_code=status_code, media_type="application/json; charset=utf-8")

    @staticmethod
    def error(status_code: int, message: str, code: str | None = None, errors: dict[str, str] | None = None, data: Any = None) -> JSONResponse:
        body: dict[str, Any] = {"success": False, "message": message}
        if code:
            body["code"] = code
        if errors:
            body["errors"] = errors
        if data is not None:
            body["data"] = data
        return JSONResponse(body, status_code=status_code, media_type="application/json; charset=utf-8")
