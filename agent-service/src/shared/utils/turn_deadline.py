"""
The running turn's deadline, carried to whatever the turn calls: the EV Spot client ends a request still open when it
passes. Set only around a chat turn's reads. An approval (a booking or walk-in write) is never inside one.
"""

import asyncio
import time
from collections.abc import Awaitable, Callable
from contextvars import ContextVar
from typing import TypeVar

T = TypeVar("T")

_deadline: ContextVar[float | None] = ContextVar("turn_deadline", default=None)


async def with_turn_deadline(ms: float, work: Callable[[], Awaitable[T]]) -> T:
    """Runs `work` with a deadline `ms` from now."""
    token = _deadline.set(time.monotonic() + max(0.0, ms) / 1000)
    try:
        return await work()
    finally:
        _deadline.reset(token)


def turn_remaining() -> float | None:
    """Seconds left in the running turn, or None outside one."""
    deadline = _deadline.get()
    return None if deadline is None else deadline - time.monotonic()


async def before_deadline(work: Callable[[], Awaitable[T]], late: Callable[[], T]) -> T:
    """`work`, unless the turn's deadline passes first (or already has): then `late`, and `work` is not waited for."""
    remaining = turn_remaining()
    if remaining is None:
        return await work()
    if remaining <= 0:
        return late()
    task = asyncio.ensure_future(work())
    done, _ = await asyncio.wait({task}, timeout=remaining)
    if done:
        return task.result()
    task.cancel()
    return late()
