import json

import httpx
import pytest

from src.modules.llm.interfaces.llm_provider import LlmError, LlmMessage, LlmToolCall
from src.modules.llm.providers.ollama_provider import OllamaProvider

HI = [LlmMessage("user", "hi")]


def provider_with(answer, model="llama3.2:latest", base="http://ollama.test", **options):
    sent: list[httpx.Request] = []

    def handle(request: httpx.Request) -> httpx.Response:
        sent.append(request)
        if isinstance(answer, Exception):
            raise answer
        return answer(request) if callable(answer) else answer

    return OllamaProvider(base, model, 1000, http=httpx.AsyncClient(transport=httpx.MockTransport(handle)), **options), sent


def reply(**extra):
    return httpx.Response(200, json={"model": "llama3.2:latest", "message": {"role": "assistant", "content": "Hello"}, "done_reason": "stop", **extra})


async def test_ready_when_the_configured_model_is_installed():
    provider, _ = provider_with(httpx.Response(200, json={"models": [{"name": "nomic-embed-text:latest"}, {"name": "llama3.2:latest", "model": "llama3.2:latest"}]}))
    h = await provider.health(500)
    assert (h.reachable, h.model_available, h.model) == (True, True, "llama3.2:latest")


async def test_a_name_without_a_tag_is_latest():
    provider, _ = provider_with(httpx.Response(200, json={"models": [{"name": "llama3.2:latest"}]}), model="llama3.2")
    assert (await provider.health(500)).model_available


async def test_reachable_without_the_model():
    provider, _ = provider_with(httpx.Response(200, json={"models": [{"name": "llama3.1:8b"}]}))
    h = await provider.health(500)
    assert (h.reachable, h.model_available) == (True, False)


async def test_health_never_raises():
    provider, _ = provider_with(httpx.ConnectError("refused"))
    h = await provider.health(500)
    assert (h.reachable, h.model_available) == (False, False)


async def test_sends_a_non_streaming_tool_request_and_returns_calls_as_requests():
    calls = [{"function": {"name": "find_stations", "arguments": {"sortBy": "nearest"}}}, {"function": {"name": "x", "arguments": '{"a":1}'}}]
    provider, sent = provider_with(httpx.Response(200, json={"model": "llama3.2:latest", "message": {"role": "assistant", "content": "", "tool_calls": calls}, "done_reason": "stop"}))
    tool = {"name": "find_stations", "description": "Find stations", "parameters": {"type": "object", "properties": {}}}
    res = await provider.chat([LlmMessage("system", "You help drivers."), LlmMessage("user", "nearest charger")], tools=[tool])
    assert res.tool_calls == [LlmToolCall("find_stations", {"sortBy": "nearest"}), LlmToolCall("x", {"a": 1})]
    assert str(sent[0].url) == "http://ollama.test/api/chat"
    body = json.loads(sent[0].content)
    assert (body["model"], body["stream"], body["options"]["temperature"]) == ("llama3.2:latest", False, 0.1)
    assert body["tools"][0] == {"type": "function", "function": tool}


@pytest.mark.parametrize(
    ("answer", "kind"),
    [
        (httpx.ConnectError("refused"), "unavailable"),
        (httpx.ReadTimeout("timed out"), "timeout"),
        (httpx.Response(404, json={"error": "model not found"}), "unavailable"),
        (httpx.Response(500, json={"error": "out of memory"}), "bad_response"),
        (httpx.Response(200, json={"nope": True}), "bad_response"),
        (httpx.Response(200, content=b"<html>"), "bad_response"),
    ],
)
async def test_failures_are_llm_errors(answer, kind):
    provider, _ = provider_with(answer)
    with pytest.raises(LlmError) as error:
        await provider.chat(HI)
    assert error.value.kind == kind


async def test_configured_context_length_keep_alive_and_temperature():
    provider, sent = provider_with(lambda _: reply(), base="http://ollama.test/", num_ctx=8192, max_reply_tokens=300, keep_alive="10m", temperature=0.2)
    await provider.chat(HI)
    body = json.loads(sent[0].content)
    assert str(sent[0].url) == "http://ollama.test/api/chat"
    assert body["keep_alive"] == "10m" and body["options"] == {"temperature": 0.2, "num_ctx": 8192, "num_predict": 300}


async def test_a_requests_own_temperature_wins():
    provider, sent = provider_with(lambda _: reply(), temperature=0.2)
    await provider.chat(HI, temperature=0)
    assert json.loads(sent[0].content)["options"]["temperature"] == 0


async def test_reports_token_counts_and_time():
    provider, _ = provider_with(reply(prompt_eval_count=812, eval_count=41, total_duration=3_456_000_000))
    r = await provider.chat(HI)
    assert (r.prompt_tokens, r.reply_tokens, r.total_ms) == (812, 41, 3456)


async def test_a_reply_cut_off_at_the_limit_is_truncated():
    cut, _ = provider_with(reply(done_reason="length"))
    r = await cut.chat(HI)
    assert (r.truncated, r.done_reason) == (True, "length")
    ok, _ = provider_with(reply())
    assert (await ok.chat(HI)).truncated is False


async def test_earlier_tool_calls_and_results_go_back_in_ollamas_shape():
    provider, sent = provider_with(lambda _: reply())
    await provider.chat(
        [
            LlmMessage("user", "nearest?"),
            LlmMessage("assistant", "", tool_calls=[LlmToolCall("find_compatible_stations", {"sortBy": "nearest"})]),
            LlmMessage("tool", "1. Hub A", tool_name="find_compatible_stations"),
        ]
    )
    assert json.loads(sent[0].content)["messages"][1:] == [
        {"role": "assistant", "content": "", "tool_calls": [{"function": {"name": "find_compatible_stations", "arguments": {"sortBy": "nearest"}}}]},
        {"role": "tool", "content": "1. Hub A", "tool_name": "find_compatible_stations"},
    ]
