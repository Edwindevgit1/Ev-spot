"""The model's own wording may carry no facts. Deliberately strict: the fixed wording covers the facts."""

import pytest

from src.modules.agent.orchestration.grounding_guard import guard_model_sentence

NAMES = ["Marine Drive Hub", "Kaloor Budget"]


@pytest.mark.parametrize("text", ["Here's what I found for your car.", "Hello! How can I help?", "Let me know if you'd like anything else.", "Happy to help."])
def test_accepts_fact_free_wording(text):
    assert guard_model_sentence(text, NAMES) == {"ok": True, "text": text}


@pytest.mark.parametrize(
    ("text", "reason"),
    [
        ("It costs ₹12 per unit there.", "number"),
        ("The hub is only a short drive away.", "claim:drive"),
        ("There is a free charger right now.", "claim:free"),
        ("Your booking is confirmed!", "claim:booking"),
        ("I have paid for it from your wallet.", "claim:paid"),
        ("The cheapest option is great.", "claim:cheapest"),
        ("Come in the evening.", "claim:evening"),
        ("Kaloor Budget looks good to me.", "station_name"),
        ("I found 3 places.", "number"),
        ("- Marine Drive Hub", "formatting"),
        ("**Here** they are", "formatting"),
        ("See http://evil.test", "link"),
        ("x" * 300, "too_long"),
        ("How can I help you today?", "claim:today"),
    ],
)
def test_rejects(text, reason):
    assert guard_model_sentence(text, NAMES) == {"ok": False, "reason": reason}


def test_tidies_quotes_and_whitespace():
    assert guard_model_sentence('  "Here you go."\n', NAMES) == {"ok": True, "text": "Here you go."}


@pytest.mark.parametrize(
    "text",
    [
        "Your Nexon is compatible with our charging stations.",
        "Your car is compatible with our charging stations.",
        "This vehicle works with all EV Spot chargers.",
        "Your vehicle is supported by our network.",
        "Your car will work with any station.",
        "Every EV Spot charger supports your car.",
        "That one fits your car.",
        "These stations are incompatible.",
        "Compatibility is not a problem here.",
    ],
)
def test_the_model_may_not_claim_compatibility(text):
    g = guard_model_sentence(text, NAMES)
    assert not g["ok"] and g["reason"].startswith("claim:")


@pytest.mark.parametrize(
    "text",
    [
        "Would you like to know more about any of these stations?",
        "Which one would you like to see?",
        "Would you like to see the details of these stations, or compare them?",
        "Which station would you like to see more details about?",
        "You're welcome, have a great trip!",
    ],
)
def test_still_accepts_sentences_the_real_model_used(text):
    assert guard_model_sentence(text, NAMES) == {"ok": True, "text": text}


def test_tolerates_a_missing_or_non_string_name():
    names = [None, 7, "", "  ", "Kaloor Budget"]
    assert guard_model_sentence("Here's the comparison.", names) == {"ok": True, "text": "Here's the comparison."}
    assert guard_model_sentence("Kaloor Budget looks good.", names) == {"ok": False, "reason": "station_name"}
