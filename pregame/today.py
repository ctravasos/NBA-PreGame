"""ESPN scoreboard (yesterday / today / tomorrow) and each game's injury report."""
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

import requests

SCOREBOARD = "https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?dates={date}"
SUMMARY = "https://site.api.espn.com/apis/site/v2/sports/basketball/nba/summary?event={id}"
EASTERN = ZoneInfo("America/New_York")


def _get(url: str) -> dict:
    try:
        resp = requests.get(url, timeout=20)
        resp.raise_for_status()
        return resp.json()
    except (requests.RequestException, ValueError):
        return {}


def games_on(day) -> list[dict]:
    games = []
    for e in _get(SCOREBOARD.format(date=day.strftime("%Y%m%d"))).get("events", []):
        comp = e["competitions"][0]
        sides = {c["homeAway"]: c for c in comp["competitors"]}
        if set(sides) != {"home", "away"}:
            continue
        games.append({
            "id": e["id"], "date": e.get("date"),
            "status": e["status"]["type"]["shortDetail"],
            **{side: {"id": int(c["team"]["id"]), "abbr": c["team"]["abbreviation"], "name": c["team"]["displayName"],
                      "logo": c["team"].get("logo"), "score": c.get("score"),
                      "record": (c.get("records") or [{}])[0].get("summary")}
               for side, c in sides.items()},
        })
    return games


def injuries(game_id: str) -> dict[int, dict]:
    """ESPN player id -> {status, detail} from the game summary."""
    out = {}
    for t in _get(SUMMARY.format(id=game_id)).get("injuries", []):
        for i in t.get("injuries", []):
            out[int(i["athlete"]["id"])] = {
                "name": i["athlete"]["displayName"], "team": int(t["team"]["id"]),
                "status": (i.get("status") or "").strip(),
                "detail": (i.get("details") or {}).get("type") or (i.get("type") or {}).get("description") or "",
            }
    return out


def slate() -> list[dict]:
    today = datetime.now(EASTERN).date()
    days = []
    for offset in (-1, 0, 1):
        day = today + timedelta(days=offset)
        days.append({"date": day.isoformat(), "label": f"{day:%A, %B} {day.day}", "games": games_on(day)})
    return days
