"""The conversation as the web app sees it: when the latest station list stops being usable."""

from datetime import UTC, datetime, timedelta

from bson import ObjectId

from src.modules.conversation.dtos.conversation_dto import to_conversation_dto


def dto(**state):
    at = datetime(2026, 12, 10, 5, tzinfo=UTC)
    doc = {"_id": ObjectId(), "title": "t", "status": "active", "messageCount": 2, "createdAt": at, "lastMessageAt": at, "state": {"lastResults": [], **state}}
    return to_conversation_dto(doc)["state"]


def ref(n):
    return {"position": n, "stationId": ObjectId(), "name": f"Hub {n}"}


def test_expires_half_an_hour_after_the_results_were_made():
    state = dto(lastResults=[ref(1), ref(2)], lastResultsAt=datetime(2026, 12, 10, 5, 7, 30, tzinfo=UTC))
    assert (state["resultsAt"], state["resultsExpiresAt"]) == ("2026-12-10T05:07:30.000Z", "2026-12-10T05:37:30.000Z")


def test_moves_with_the_results():
    older, newer = (dto(lastResults=[ref(1)], lastResultsAt=datetime(2026, 12, 10, h, tzinfo=UTC)) for h in (5, 6))
    assert datetime.fromisoformat(newer["resultsExpiresAt"]) - datetime.fromisoformat(older["resultsExpiresAt"]) == timedelta(hours=1)


def test_is_null_without_a_list_or_a_time():
    assert dto() == {"resultsCount": 0, "resultsExpiresAt": None}
    assert dto(lastResults=[ref(1)])["resultsExpiresAt"] is None
    assert dto(lastResults=[], lastResultsAt=datetime.now(UTC))["resultsExpiresAt"] is None


def test_an_expired_list_still_reports_its_past_expiry():
    state = dto(lastResults=[ref(1)], lastResultsAt=datetime(2020, 1, 1, tzinfo=UTC))
    assert datetime.fromisoformat(state["resultsExpiresAt"]) < datetime.now(UTC)
