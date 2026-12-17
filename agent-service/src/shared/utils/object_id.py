from bson import ObjectId

from src.shared.utils.js import rx

_HEX24 = rx(r"^[a-f0-9]{24}$")


def oid(value: str) -> ObjectId | None:
    """The ObjectId a 24-hex string names, or None."""
    return ObjectId(value) if isinstance(value, str) and _HEX24.search(value) else None
