"""ESPN scoreboard (today / tomorrow) and each game's injury report."""
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

import requests

from .leagues import NBA, League

EASTERN = ZoneInfo("America/New_York")


def _get(url: str) -> dict:
    try:
        resp = requests.get(url, timeout=20)
        resp.raise_for_status()
        return resp.json()
    except (requests.RequestException, ValueError):
        return {}


def games_on(day, league: League = NBA) -> list[dict]:
    games = []
    for e in _get(league.scoreboard.format(date=day.strftime("%Y%m%d"))).get("events", []):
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


def injuries(game_id: str, league: League = NBA) -> dict[int, dict]:
    """ESPN player id -> {status, detail} from the game summary."""
    out = {}
    for t in _get(league.summary.format(id=game_id)).get("injuries", []):
        for i in t.get("injuries", []):
            out[int(i["athlete"]["id"])] = {
                "name": i["athlete"]["displayName"], "team": int(t["team"]["id"]),
                "status": (i.get("status") or "").strip(),
                "detail": (i.get("details") or {}).get("type") or (i.get("type") or {}).get("description") or "",
            }
    return out


def slate(league: League = NBA) -> list[dict]:
    today = datetime.now(EASTERN).date()
    days = []
    for offset in (0, 1):
        day = today + timedelta(days=offset)
        days.append({"date": day.isoformat(), "label": f"{day:%A, %B} {day.day}", "games": games_on(day, league)})
    return days


def rosters(team_ids, league: League = NBA) -> dict[int, list[dict]]:
    """team id -> current roster from ESPN ([{id, name, pos, headshot}]). Reflects trades and signings the day
    they happen, before the player has played for his new team. Teams whose call fails are left out."""
    url = league.summary.rsplit("/summary", 1)[0] + "/teams/{id}/roster"
    out = {}
    for t in team_ids:
        athletes = _get(url.format(id=t)).get("athletes", [])
        if athletes:
            out[int(t)] = [{"id": int(a["id"]), "name": a.get("displayName", ""),
                            "pos": (a.get("position") or {}).get("abbreviation", ""),
                            "headshot": (a.get("headshot") or {}).get("href", "")} for a in athletes]
    return out
