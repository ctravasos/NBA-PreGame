"""Render the static site into site/. Pages are thin shells: the stats are computed in the browser
(static/js/app.js) from data/season-YYYY.json, so every filter combination works."""
import json
import os
import shutil
from datetime import datetime
from zoneinfo import ZoneInfo

import pandas as pd
from jinja2 import Environment, FileSystemLoader, select_autoescape

from . import export, today
from .config import PROCESSED, ROOT, SITE, season_label

EASTERN = ZoneInfo("America/New_York")
env = Environment(loader=FileSystemLoader(ROOT / "templates"), autoescape=select_autoescape(),
                  trim_blocks=True, lstrip_blocks=True)
env.filters["tojson_attr"] = lambda x: json.dumps(x, separators=(",", ":"))


def seasons() -> list[int]:
    return sorted(int(f.stem.rsplit("_", 1)[1]) for f in PROCESSED.glob("shots_*.parquet"))


def write(path: str, template: str, **ctx) -> None:
    out = SITE / path / "index.html"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(env.get_template(template).render(**ctx), encoding="utf-8")


def build() -> None:
    if SITE.exists():
        shutil.rmtree(SITE)
    shutil.copytree(ROOT / "static", SITE / "static")
    current = seasons()[-1]  # this season only
    kb = export.write(current, SITE / "data" / f"season-{current}.json") // 1024
    print(f"  data {season_label(current)}: {kb} KB")

    now = datetime.now(EASTERN)
    base = os.environ.get("SITE_BASE", "").rstrip("/")
    common = {"base": base, "updated": now.strftime("%b %d, %I:%M %p ET"), "build_id": now.strftime("%Y%m%d%H%M"),
              "season": current, "season_label": season_label(current), "seasons": [current]}

    teams = pd.read_parquet(PROCESSED / f"teams_{current}.parquet").sort_values("name")
    days = today.slate()
    n = 0
    for d in days:
        for g in d["games"]:
            g["injuries"] = today.injuries(g["id"])
            write(f"games/{g['id']}", "game.html", active="today", g=g, day=d, **common)
            n += 1
    write("", "today.html", active="today", days=days, **common)
    write("teams", "teams.html", active="teams", **common)
    for t in teams.itertuples():
        write(f"teams/{t.abbr}", "team.html", active="teams", team={"id": int(t.team_id), "abbr": t.abbr,
                                                                    "name": t.name, "logo": t.logo}, **common)
    write("players", "players.html", active="players", **common)
    write("playoffs", "playoffs.html", active="playoffs", **common)
    print(f"  {n} games over 3 days, {len(teams)} team pages -> {SITE}")
