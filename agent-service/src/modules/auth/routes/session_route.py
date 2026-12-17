"""GET /session. Mounted by app.py behind the driver guards, like every driver route."""

from src.shared.middlewares.pipeline import Route, Router

from ..controllers.session_controller import SessionController


def create_session_router() -> Router:
    return [Route("GET", "/", SessionController().get)]
