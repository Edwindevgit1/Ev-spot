"""
The one way any kind of proposal is made, under the conversation's turn lock, as the verified driver:
 - the conversation is the driver's and still takes messages;
 - one proposal at a time (the turn lock), and never while an action is being approved or its outcome is unknown;
 - the kind's check runs first, so a proposal that can't be made leaves the conversation's current one untouched;
 - then the current proposal (of either kind) is superseded and the new one stored with its deadline;
 - a conversation deleted meanwhile cancels the new proposal before anyone could learn its id.
"""

from collections.abc import Awaitable, Callable
from datetime import datetime, timedelta
from typing import Any

from src.modules.conversation.models.retention import expiry_from
from src.shared.constants.error_codes import ERROR_CODES
from src.shared.constants.messages import ACTION_MESSAGES, CONVERSATION_MESSAGES
from src.shared.constants.status_code import StatusCode
from src.shared.errors.app_error import AppError
from src.shared.utils.js import from_ms
from src.shared.utils.logger import ILogger

from ..action_constants import ACTION_CLAIM_LEASE_MS, action_expiry

# The proposal runs under the conversation's turn lock, held this long at most. Covers the EV Spot reads with margin.
_PROPOSAL_LOCK_MS = 60_000


def not_found() -> AppError:
    return AppError(CONVERSATION_MESSAGES.NOT_FOUND, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND)


def _busy() -> AppError:
    return AppError(CONVERSATION_MESSAGES.BUSY, StatusCode.CONFLICT, ERROR_CODES.CONVERSATION_BUSY)


def in_progress() -> AppError:
    return AppError(ACTION_MESSAGES.IN_PROGRESS, StatusCode.CONFLICT, ERROR_CODES.ACTION_IN_PROGRESS)


async def run_proposal(
    *,
    actions: Any,
    conversations: Any,
    ttl_seconds: int,
    retention_days: int,
    logger: ILogger,
    clock: Callable[[], float],
    driver: Any,
    conversation_id: str,
    request_id: str,
    label: str,
    check: Callable[[datetime], Awaitable[dict[str, Any]]],
    create: Callable[[dict[str, Any], dict[str, Any], datetime], Awaitable[dict[str, Any]]],
) -> dict[str, Any]:
    """`check` reads EV Spot and returns what the driver will be shown; `create` stores the proposal."""
    now = from_ms(clock())
    conv = await conversations.find_owned(driver.user_id, conversation_id, now)
    if not conv:
        raise not_found()
    if conv["status"] != "active":
        raise AppError(CONVERSATION_MESSAGES.CLOSED, StatusCode.CONFLICT, ERROR_CODES.CONVERSATION_CLOSED)
    # Serialised with the conversation's turns and other proposals: one at a time.
    locked = await conversations.acquire_turn_lock(driver.user_id, conversation_id, request_id, now + timedelta(milliseconds=_PROPOSAL_LOCK_MS), now)
    if not locked:
        if await conversations.find_owned(driver.user_id, conversation_id):
            raise _busy()
        raise not_found()
    try:
        return await propose_locked(
            actions=actions,
            conversations=conversations,
            ttl_seconds=ttl_seconds,
            retention_days=retention_days,
            logger=logger,
            driver=driver,
            conversation_id=conversation_id,
            request_id=request_id,
            label=label,
            check=check,
            create=create,
            now=now,
        )
    finally:
        try:
            await conversations.release_turn_lock(driver.user_id, conversation_id, request_id)
        except Exception:
            pass


async def propose_locked(
    *,
    actions: Any,
    conversations: Any,
    ttl_seconds: int,
    retention_days: int,
    logger: ILogger,
    driver: Any,
    conversation_id: str,
    request_id: str,
    label: str,
    check: Callable[[datetime], Awaitable[dict[str, Any]]],
    create: Callable[[dict[str, Any], dict[str, Any], datetime], Awaitable[dict[str, Any]]],
    now: datetime,
) -> dict[str, Any]:
    """The same, for a caller that already holds the conversation's turn lock."""
    await actions.expire_due(driver.user_id, conversation_id, now)
    await actions.recover_lost_claims(driver.user_id, conversation_id, now)
    live = await actions.find_live(driver.user_id, conversation_id)
    if live and live["status"] != "proposed":
        raise in_progress()

    display = await check(now)

    await actions.supersede_proposed(driver.user_id, conversation_id, now)
    when = {"expiresAt": action_expiry(now, ttl_seconds), "retainUntil": expiry_from(now, retention_days), "requestId": request_id}
    created = await create(display, when, now)
    # live_exists: an approval took the old proposal between the check and the supersede. It is not replaced.
    if created["kind"] != "created":
        raise in_progress()
    # The conversation may have been deleted meanwhile (deletion does not wait for this lock). Then this proposal must
    # not stay claimable: it is cancelled before anyone could learn its id.
    if not await conversations.find_owned(driver.user_id, conversation_id):
        await actions.cancel_for_conversation(driver.user_id, conversation_id)
        raise not_found()
    logger.info(label, {"requestId": request_id, "actionId": str(created["action"]["_id"]), "leaseMs": ACTION_CLAIM_LEASE_MS})
    return created["action"]
