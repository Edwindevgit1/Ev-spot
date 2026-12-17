"""
The EV Spot server's session conventions, mirrored from server/src/shared/constants/cookies.ts. Each signed-in driver or
owner has their own pair of httpOnly cookies named after their account id. The web app names the account a tab uses in
X-Session-Role.
"""

from src.shared.utils.js import rx

SESSION_ROLE_HEADER = "x-session-role"
ADMIN_SESSION_KEY = "admin"
ACCOUNT_KEY = rx(r"^[a-f0-9]{24}$", "")
# Matches a driver or owner access cookie and captures the account id. Refresh cookies never match.
ACCESS_COOKIE = rx(r"^ev_([a-f0-9]{24})_access$", "")
# A compact JWT. Checked before the value goes into a Cookie header, so a crafted value cannot smuggle extra cookies.
JWT_SHAPE = rx(r"^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$", "")
MAX_TOKEN_LENGTH = 4096
DRIVER_ROLE = "user"


def access_cookie_name(key: str) -> str:
    return f"ev_{key}_access"
