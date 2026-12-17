"""
Runs every dependency check at once, each with its own timeout, and reports each one. Ready only when all are up.
Liveness (/health) does not use this: a slow dependency must not get a healthy process restarted.
"""

import asyncio
import time
from typing import Any

from ..interfaces.i_readiness_service import Probe, ReadinessFailure


class ReadinessService:
    def __init__(self, probes: dict[str, Probe], timeout_ms: int):
        self._probes = probes
        self._timeout_ms = timeout_ms

    async def check(self) -> dict[str, Any]:
        results = await asyncio.gather(*[self._run(p) for p in self._probes.values()])
        checks = dict(zip(self._probes, results))
        return {"ready": all(c["status"] == "up" for c in results), "checks": checks}

    async def _run(self, probe: Probe) -> dict[str, Any]:
        started = time.monotonic()

        def report(status: str, detail: str | None) -> dict[str, Any]:
            return {"status": status, "latencyMs": int((time.monotonic() - started) * 1000), **({"detail": detail} if detail else {})}

        try:
            return report("up", await asyncio.wait_for(probe(self._timeout_ms), self._timeout_ms / 1000))
        except TimeoutError:
            return report("down", "timed out")
        except ReadinessFailure as e:
            return report("down", str(e))
        except Exception:
            return report("down", "unreachable")
