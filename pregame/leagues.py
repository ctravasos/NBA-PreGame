"""What differs between the NBA and the WNBA. Everything else (possessions, firsts, tips, the site) is shared."""
from dataclasses import dataclass
from datetime import date

from .config import ROOT

RELEASES = "https://github.com/sportsdataverse/sportsdataverse-data/releases/download"
ESPN = "https://site.api.espn.com/apis/site/v2/sports/basketball/{slug}"


@dataclass(frozen=True)
class League:
    key: str                  # "nba" / "wnba"
    name: str                 # "NBA" / "WNBA"
    url_prefix: str           # "" for the NBA (keeps the original URLs), "wnba/" for the WNBA
    season_starts_month: int  # first month a new season can start (Oct NBA, May WNBA)
    spans_years: bool         # NBA "2026-27"; WNBA "2026"
    cup_name: str             # how the in-season cup is named in ESPN's game notes
    cup_months: tuple         # (first, last) month of the cup's knockout games, in the season's end year
                              # (NBA: December of the year before, given as 0 = "December before"; WNBA: June-July)

    @property
    def raw(self):
        return ROOT / "data" / "raw" / self.key

    @property
    def processed(self):
        return ROOT / "data" / "processed" / self.key

    def source(self, kind: str, season: int) -> str:
        folder = {"play_by_play": f"espn_{self.key}_pbp", "player_box": f"espn_{self.key}_player_boxscores"}[kind]
        return f"{RELEASES}/{folder}/{kind}_{season}.parquet"

    @property
    def scoreboard(self) -> str:
        return ESPN.format(slug=self.key) + "/scoreboard?dates={date}"

    @property
    def summary(self) -> str:
        return ESPN.format(slug=self.key) + "/summary?event={id}"

    def season_label(self, season: int) -> str:
        return f"{season - 1}-{str(season)[-2:]}" if self.spans_years else str(season)

    def latest_possible_season(self, today: date | None = None) -> int:
        today = today or date.today()
        if self.spans_years:
            return today.year + 1 if today.month >= self.season_starts_month else today.year
        return today.year if today.month >= self.season_starts_month else today.year - 1

    def cup_window(self, season: int) -> tuple[date, date]:
        """Dates to scan the scoreboard for cup knockout games."""
        if self.spans_years:  # NBA Cup knockouts: early-to-mid December of the season's first year
            return date(season - 1, 12, 1), date(season - 1, 12, 23)
        return date(season, 6, 1), date(season, 7, 15)  # WNBA Commissioner's Cup final: late June / early July


NBA = League("nba", "NBA", "", 10, True, "NBA Cup", (12, 12))
WNBA = League("wnba", "WNBA", "wnba/", 5, False, "Commissioner's Cup", (6, 7))
LEAGUES = {"nba": NBA, "wnba": WNBA}
