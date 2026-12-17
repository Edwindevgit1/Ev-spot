import asyncio
import time

from src.modules.health.interfaces.i_readiness_service import ReadinessFailure
from src.modules.health.services.probes import llm_probe
from src.modules.health.services.readiness_service import ReadinessService
from src.modules.llm.interfaces.llm_provider import LlmHealth


async def nothing(_):
    return None


def raising(error):
    async def probe(_):
        raise error

    return probe


async def test_ready_only_when_every_dependency_is_up():
    async def detail(_):
        return "detail"

    ok = await ReadinessService({"a": nothing, "b": detail}, 200).check()
    assert ok["ready"] is True and ok["checks"]["b"]["detail"] == "detail"
    one = await ReadinessService({"a": nothing, "b": raising(ReadinessFailure("not connected"))}, 200).check()
    assert one["ready"] is False
    assert (one["checks"]["b"]["status"], one["checks"]["b"]["detail"]) == ("down", "not connected")


async def test_times_out_a_hanging_dependency():
    async def slow(_):
        await asyncio.sleep(60)

    started = time.monotonic()
    report = await ReadinessService({"slow": slow}, 100).check()
    assert (report["checks"]["slow"]["status"], report["checks"]["slow"]["detail"]) == ("down", "timed out")
    assert time.monotonic() - started < 1


async def test_never_reports_raw_error_text():
    report = await ReadinessService({"x": raising(ConnectionError("connect ECONNREFUSED 10.0.0.5:27017"))}, 200).check()
    assert report["checks"]["x"]["detail"] == "unreachable"


async def test_a_missing_model_is_not_an_unreachable_ollama():
    class Llm:
        provider = "ollama"

        def __init__(self, reachable, available):
            self.result = LlmHealth(reachable, available, "llama3.2:latest")

        async def health(self, _):
            return self.result

    probes = {"down": llm_probe(Llm(False, False)), "missing": llm_probe(Llm(True, False)), "up": llm_probe(Llm(True, True))}
    checks = (await ReadinessService(probes, 200).check())["checks"]
    assert checks["down"]["detail"] == "ollama unreachable"
    assert checks["missing"]["detail"] == "model llama3.2:latest is not installed"
    assert (checks["up"]["status"], checks["up"]["detail"]) == ("up", "ollama llama3.2:latest")
