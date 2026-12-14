from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw"
PROCESSED = ROOT / "data" / "processed"
SITE = ROOT / "site"

# ESPN labels seasons by the year they end: 2027 = the 2026-27 season.
# The tabs show the current season; older seasons are only used for the "vs opponent" sample on matchups.
N_SEASONS = 3

# Possession buckets: a shot on a team's 1st possession, 2nd-5th, 6th-10th, or 11th and later.
# The site's "First 1 / 5 / 10 / All" filter adds buckets up: First 5 = buckets 0+1, etc.
BUCKETS = [(1, 1), (2, 5), (6, 10), (11, 10_000)]


def latest_possible_season(today: date | None = None) -> int:
    """From October on, next year's season could be under way; before that, this year's."""
    today = today or date.today()
    return today.year + 1 if today.month >= 10 else today.year


def season_label(season: int) -> str:
    return f"{season - 1}-{str(season)[-2:]}"
