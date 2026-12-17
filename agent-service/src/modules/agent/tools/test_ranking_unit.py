from src.modules.agent.tools.ranking import is_likely_available, rank_stations


def station(sid, km, tariff, power, free=1, status="available"):
    c = {
        "stationId": sid,
        "name": f"Station {sid}",
        "address": "Kochi",
        "latitude": 9.9,
        "longitude": 76.2,
        "straightLineKm": km,
        "tariffPaisePerKwh": tariff,
        "compatibleChargers": 2,
        "recordedFreeCompatibleChargers": free,
        "ownerReportedStatus": status,
    }
    return c if power is None else {**c, "maxCompatiblePowerKw": power}


A = station("a", 1.2, 1800, 30)
B = station("b", 3.5, 1100, 60, 0)  # nothing recorded free
C = station("c", 2.0, 1400, None, 2, "busy")
D = station("d", 6.0, 1100, 150)
ALL = [D, C, B, A]


def rank(candidates, sort="nearest", limit=5, only=False, scope=None, **prefs):
    return rank_stations(candidates, {"sortBy": sort, "onlyLikelyAvailable": only, "limit": limit, **prefs}, scope)


def ids(stations):
    return [s["stationId"] for s in stations]


def test_orders_by_each_criterion():
    assert ids(rank(ALL)["stations"]) == ["a", "c", "b", "d"]
    assert ids(rank(ALL, "cheapest")["stations"]) == ["b", "d", "c", "a"]
    assert ids(rank(ALL, "fastest")["stations"]) == ["d", "b", "a", "c"]  # no stated power last


def test_is_deterministic():
    x, y = station("x", 2, 1000, 50), station("y", 2, 1000, 50)
    assert ids(rank([y, x])["stations"]) == ["x", "y"]
    assert ids(rank(ALL[::-1], "cheapest")["stations"]) == ids(rank(ALL, "cheapest")["stations"])


def test_numbers_and_cuts():
    r = rank(ALL, limit=2)
    assert [(s["stationId"], s["rank"]) for s in r["stations"]] == [("a", 1), ("c", 2)]
    assert (r["considered"], r["matched"]) == (4, 4)


def test_likely_available_needs_both():
    assert [is_likely_available(c) for c in (A, B, C, D)] == [True, False, False, True]
    r = rank(ALL, only=True)
    assert ids(r["stations"]) == ["a", "d"] and all(s["likelyAvailable"] for s in r["stations"])
    assert ids(rank(ALL, "cheapest", only=True)["stations"])[0] == "d"


def test_filters_by_distance_and_power():
    assert ids(rank(ALL, maxDistanceKm=3)["stations"]) == ["a", "c"]
    assert ids(rank(ALL, minPowerKw=60)["stations"]) == ["b", "d"]


def test_an_unmet_preference_says_why_and_offers_alternatives():
    r = rank(ALL, limit=2, maxDistanceKm=1)
    assert r["stations"] == []
    assert r["unmet"]["reasons"] == ["No compatible station is within 1 km. The nearest is 1.2 km away in a straight line."]
    assert ids(r["unmet"]["alternatives"]) == ["a", "c"]


def test_explains_each_preference_nobody_meets():
    r = rank([B, C], "fastest", only=True, minPowerKw=100)
    assert r["unmet"]["reasons"] == [
        "There is no compatible charger of 100 kW or more. The fastest stated is 60 kW.",
        'No compatible station is likely available right now: none has both the owner\'s status "available" and a fitting charger with no session or booking recorded in EV Spot.',
    ]
    assert ids(r["unmet"]["alternatives"]) == ["b", "c"]


def test_preferences_met_separately_but_never_together():
    assert rank(ALL, maxDistanceKm=2, minPowerKw=100)["unmet"]["reasons"] == ["Some compatible stations meet each of these preferences, but none meets all of them together."]


def test_no_stated_power_anywhere():
    assert rank([C], minPowerKw=50)["unmet"]["reasons"][0] == "No compatible station states its charger power, so none can be shown as 50 kW or more."


def test_a_cut_short_search_says_so():
    scope = {"truncated": True, "searched": 20, "radiusKm": 6}
    assert rank([B, C], "fastest", only=True, scope=scope, minPowerKw=100)["unmet"]["reasons"] == [
        "Among the 20 nearest compatible stations searched (all within about 6 km), there is no compatible charger of 100 kW or more. The fastest stated is 60 kW.",
        "Among the 20 nearest compatible stations searched (all within about 6 km), no compatible station is likely available right now: none has both the owner's status "
        '"available" and a fitting charger with no session or booking recorded in EV Spot.',
    ]
    # The distance reason holds for the whole network either way.
    assert rank(ALL, scope=scope, maxDistanceKm=1)["unmet"]["reasons"] == ["No compatible station is within 1 km. The nearest is 1.2 km away in a straight line."]


def test_no_candidates_is_an_empty_answer():
    assert rank([]) == {"sortBy": "nearest", "considered": 0, "matched": 0, "stations": [], "unmet": None}
