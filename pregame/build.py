"""Render the static site into site/. Pages are thin shells: the stats are computed in the browser
(static/js/app.js) from data/<league>-season-YYYY.json, so every filter combination works.

The NBA keeps the root URLs (/, /teams/, ...); the WNBA has the same tabs under /wnba/."""
import json
import os
import shutil
from datetime import datetime
from zoneinfo import ZoneInfo

import pandas as pd
from jinja2 import Environment, FileSystemLoader, select_autoescape

from . import export, today
from .config import ROOT, SITE
from .leagues import LEAGUES, League

EASTERN = ZoneInfo("America/New_York")
env = Environment(loader=FileSystemLoader(ROOT / "templates"), autoescape=select_autoescape(),
                  trim_blocks=True, lstrip_blocks=True)
env.filters["tojson_attr"] = lambda x: json.dumps(x, separators=(",", ":"))


def current_season(league: League) -> int | None:
    seasons = sorted(int(f.stem.rsplit("_", 1)[1]) for f in league.processed.glob("shots_*.parquet"))
    return seasons[-1] if seasons else None


def write(path: str, template: str, **ctx) -> None:
    out = SITE / path / "index.html"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(env.get_template(template).render(**ctx), encoding="utf-8")


def build() -> None:
    if SITE.exists():
        shutil.rmtree(SITE)
    shutil.copytree(ROOT / "static", SITE / "static")
    now = datetime.now(EASTERN)
    base = os.environ.get("SITE_BASE", "").rstrip("/")
    seasons = {k: current_season(lg) for k, lg in LEAGUES.items()}
    common = {"base": base, "updated": now.strftime("%b %d, %I:%M %p ET"), "build_id": now.strftime("%Y%m%d%H%M"),
              "leagues": [lg for k, lg in LEAGUES.items() if seasons[k]]}
    for key, league in LEAGUES.items():
        if seasons[key]:
            build_league(league, seasons[key], common)
    print(f"  -> {SITE}")


def build_league(league: League, season: int, common: dict) -> None:
    pre = league.url_prefix
    team_ids = pd.read_parquet(league.processed / f"teams_{season}.parquet").team_id.tolist()
    rosters = today.rosters(team_ids, league)  # current rosters (trades), fetched every build
    kb = export.write(season, SITE / "data" / f"{league.key}-season-{season}.json", league, rosters) // 1024
    ctx = {**common, "lg": league, "home": f"{common['base']}/{pre}", "season": season,
           "season_label": league.season_label(season)}

    teams = pd.read_parquet(league.processed / f"teams_{season}.parquet").sort_values("name")
    days = today.slate(league)
    n = 0
    for d in days:
        for g in d["games"]:
            g["injuries"] = today.injuries(g["id"], league)
            write(f"{pre}games/{g['id']}", "game.html", active="today", g=g, day=d, **ctx)
            n += 1
    write(pre, "today.html", active="today", days=days, **ctx)
    write(f"{pre}teams", "teams.html", active="teams", **ctx)
    for t in teams.itertuples():
        write(f"{pre}teams/{t.abbr}", "team.html", active="teams",
              team={"id": int(t.team_id), "abbr": t.abbr, "name": t.name, "logo": t.logo}, **ctx)
    write(f"{pre}players", "players.html", active="players", **ctx)
    write(f"{pre}playoffs", "playoffs.html", active="playoffs", **ctx)
    print(f"  {league.name} {league.season_label(season)}: data {kb} KB, {n} games over 2 days, {len(teams)} team pages, {len(rosters)} rosters")
