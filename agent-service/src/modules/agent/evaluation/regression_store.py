"""
The regression store (regressions.json). A case that ever failed stays in it for good, with every failure and every
distinct reason recorded. An entry never disappears: not when the reason changes, not when the case later passes (that is
recorded as lastPassedAt). Each entry carries its explicit expectations, so later runs judge it the same way.
"""

from typing import Any

# The most failure records kept per case (the counts and reasonsSeen keep the whole history).
MAX_FAILURE_RECORDS = 20


def migrate(raw: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Older entries (evaluator v1) kept one `lastObserved`; they are carried over, not dropped."""
    out = []
    for e in raw:
        if isinstance(e.get("failures"), list):
            out.append(e)
            continue
        seen = e.get("lastObserved")
        failures = []
        if seen:
            failures = [{"at": seen["at"], "model": seen["model"], "evaluatorVersion": seen.get("evaluatorVersion", 1), "round": 0, "why": seen["why"], "text": seen["text"]}]
        out.append(
            {
                **{k: v for k, v in e.items() if k != "lastObserved"},
                "regression": e.get("regression") or {"firstSeen": failures[0]["at"] if failures else "unknown", "note": ""},
                "failures": failures,
                "reasonsSeen": list(dict.fromkeys(w for f in failures for w in f["why"])),
                "timesFailed": e.get("timesFailed", len(failures)),
            }
        )
    return out


def update_regressions(previous: list[dict[str, Any]], cases: list[dict[str, Any]], results: list[dict[str, Any]], meta: dict[str, Any]) -> list[dict[str, Any]]:
    """`results` are {id, round, why, text}; `meta` is {at, model, evaluatorVersion}."""
    by_id = {e["id"]: dict(e) for e in previous}
    for r in results:
        case = next((c for c in cases if c["id"] == r["id"]), None)
        if not r["why"] or not case:
            continue
        prev = by_id.get(r["id"], {})
        failure = {**meta, "round": r["round"], "why": r["why"], "text": r["text"]}
        by_id[r["id"]] = {
            # The current definition (prompt, state, explicit expectations) wins, so the case is judged by today's rules.
            **prev,
            **case,
            "regression": prev.get("regression") or {"firstSeen": meta["at"], "note": "; ".join(r["why"])},
            "failures": [*prev.get("failures", []), failure][-MAX_FAILURE_RECORDS:],
            "reasonsSeen": list(dict.fromkeys([*prev.get("reasonsSeen", []), *r["why"]])),
            "timesFailed": prev.get("timesFailed", 0) + 1,
        }
    # A known regression that passed every round this time is kept, with when it passed.
    for case_id, entry in by_id.items():
        mine = [r for r in results if r["id"] == case_id]
        if mine and all(not r["why"] for r in mine):
            by_id[case_id] = {**entry, "lastPassedAt": meta["at"]}
    return list(by_id.values())
