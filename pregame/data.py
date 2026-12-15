"""Download ESPN play-by-play / box scores and boil each season down to three small tables:

  shots_{season}: every field-goal attempt: game, team, opponent, shooter, half, 2 or 3, made,
                  and which of the shooting team's possessions it came on (counted from the start
                  of the game and from the start of the half)
  apps_{season}:  every player-game played, with points and minutes (games played, last-N windows, PPG, MPG)
  tips_{season}:  the opening tip of every game: both jumpers and which team got the ball
  games_{season}: every game's kind (regular season, NBA Cup knockout, Cup final, play-in, playoffs)

Possessions are counted from the play-by-play, not taken from ESPN's possession_number (that column
only exists from 2026-27 on). Each event says which team has the ball: shots, free throws, turnovers
and offensive rebounds belong to the offense, and a defensive rebound hands the ball to that team (jump balls
are skipped: the next play shows who won it). A new possession starts whenever the team with the ball changes, and at every period start.
Fouls, timeouts, subs, technical free throws etc. don't say who has the ball and are skipped.
Checked against ESPN's possession_number on 2026-27 (see validate()).
"""
import json
from datetime import date, timedelta

import numpy as np
import pandas as pd
import pyarrow.parquet as pq
import requests

from .config import N_SEASONS
from .leagues import LEAGUES, NBA, League

REGULAR_SEASON, PLAYOFFS, PLAY_IN = 2, 3, 5
# Game kinds written to games_{season}. The site's regular tabs use REG + CUP_KO (NBA Cup quarter/semifinals
# count as regular-season games); the Playoffs tab uses CUP_KO, CUP_FINAL, PLAY_IN_GAME and PLAYOFF.
# (The WNBA Commissioner's Cup has only a final.)
REG, CUP_KO, CUP_FINAL, PLAY_IN_GAME, PLAYOFF = 0, 1, 2, 3, 4
PBP_COLS = ["game_id", "season_type", "game_play_number", "period_number", "type_text", "shooting_play",
            "points_attempted", "scoring_play", "score_value", "team_id", "athlete_id_1", "athlete_id_2",
            "athlete_id_3", "home_team_id", "away_team_id", "game_date", "text", "coordinate_x_raw",
            "coordinate_y_raw"]
JUMP_BALL = {"Jumpball", "Jump Ball"}


def download(season: int, force: bool = False, league: League = NBA) -> bool:
    """Fetch a season's files. False if ESPN hasn't published that season yet (404)."""
    league.raw.mkdir(parents=True, exist_ok=True)
    for kind in ("play_by_play", "player_box"):
        dest = league.raw / f"{kind}_{season}.parquet"
        if dest.exists() and not force:
            continue
        print(f"  downloading {league.key} {dest.name} ...")
        resp = requests.get(league.source(kind, season), timeout=300)
        if resp.status_code == 404:
            return False
        resp.raise_for_status()
        dest.write_bytes(resp.content)
    return True


def shot_value(shots: pd.DataFrame) -> pd.Series:
    """2 or 3 for each field-goal attempt (same method as nba-shot-mix).

    ESPN's points_attempted exists from 2024-25 on. Where it's blank, makes use score_value (exact) and
    misses are inferred from the text, then the stated distance, then court position (99.8% right on
    seasons where the answer is known)."""
    known = shots.points_attempted.where(shots.points_attempted.isin([2, 3]))
    txt = shots.text.fillna("")
    three = txt.str.contains("three point", case=False)
    two = txt.str.contains("two point", case=False)
    ft = txt.str.extract(r"(\d+)-foot")[0].astype(float)
    x, y = shots.coordinate_x_raw - 25, shots.coordinate_y_raw - 5.25
    on_half = shots.coordinate_y_raw.between(-5, 47)
    corner = (x.abs() >= 21) & (y <= 9) & on_half
    geo = ((np.hypot(x, y) >= 20.5) | corner) & on_half
    by_ft = (ft >= 23) | ((ft == 22) & corner)
    guess = np.where(three, 3, np.where(two, 2, np.where(ft.notna(), np.where(by_ft, 3, 2), np.where(geo, 3, 2))))
    guess = pd.Series(guess, index=shots.index)
    guess[txt.str.contains("heave", case=False) & ~two] = 3
    made = shots.scoring_play.fillna(False).astype(bool) & shots.score_value.isin([2, 3])
    guess[made] = shots.score_value[made]
    return known.fillna(guess).astype(int)


def has_regular_season(season: int, league: League = NBA) -> bool:
    path = league.raw / f"play_by_play_{season}.parquet"
    return path.exists() and bool(
        (pd.read_parquet(path, columns=["season_type"]).season_type == REGULAR_SEASON).any())


def current_season(league: League = NBA) -> int:
    """Newest season with regular-season games (before opening night that's still last season)."""
    season = league.latest_possible_season()
    if download(season, force=True, league=league) and has_regular_season(season, league):
        return season
    return season - 1


def load_pbp(season: int, league: League = NBA) -> pd.DataFrame:
    path = league.raw / f"play_by_play_{season}.parquet"
    have = set(pq.read_schema(path).names)
    pbp = pd.read_parquet(path, columns=[c for c in PBP_COLS if c in have])
    for c in PBP_COLS:
        if c not in pbp:
            pbp[c] = np.nan
    pbp = pbp[pbp.season_type.isin([REGULAR_SEASON, PLAYOFFS, PLAY_IN])]
    # All-Star / Rising Stars games are tagged regular season: keep games between real teams only
    reg = pbp[pbp.season_type == REGULAR_SEASON].drop_duplicates("game_id")
    counts = pd.concat([reg[c] for c in ("home_team_id", "away_team_id")]).value_counts()
    real = set(counts[counts >= 10].index) if counts.max() >= 10 else set(counts.index)
    pbp = pbp[pbp.home_team_id.isin(real) & pbp.away_team_id.isin(real)]
    return pbp.sort_values(["game_id", "game_play_number"]).reset_index(drop=True)  # sequence_number isn't chronological


def cup_knockouts(season: int, league: League = NBA) -> dict[int, int]:
    """ESPN game id -> CUP_KO / CUP_FINAL for the in-season cup's knockout games. They're filed as regular-season
    games in the play-by-play; only the scoreboard's game notes say which they are: "NBA Cup - Quarterfinals" /
    "Semifinals" / "NBA Cup Championship" (December), "WNBA Commissioner's Cup Championship" (late June /
    early July; the WNBA cup has only a final). Saved once the final is found, so later updates don't re-check."""
    cache = league.processed / f"cup_{season}.json"
    if cache.exists():
        return {int(k): v for k, v in json.loads(cache.read_text()).items()}
    found: dict[int, int] = {}
    day, last = league.cup_window(season)
    last = min(last, date.today())
    while day <= last:
        try:
            events = requests.get(league.scoreboard.format(date=day.strftime("%Y%m%d")), timeout=20).json().get("events", [])
        except (requests.RequestException, ValueError):
            events = []
        for e in events:
            notes = " ".join(n.get("headline") or "" for n in e["competitions"][0].get("notes", []))
            if league.cup_name in notes and ("final" in notes.lower() or "Championship" in notes):
                found[int(e["id"])] = CUP_FINAL if "Championship" in notes else CUP_KO
        day += timedelta(days=1)
    if CUP_FINAL in found.values():
        league.processed.mkdir(parents=True, exist_ok=True)
        cache.write_text(json.dumps(found))
    return found


def ball_team(pbp: pd.DataFrame, is_fga: pd.Series) -> pd.Series:
    """The team with the ball after each event, or NaN when the event doesn't say."""
    t = pbp.type_text.fillna("")
    offense = (is_fga
               | (t.str.startswith("Free Throw") & ~t.str.contains("Technical"))
               | t.str.contains("Turnover") | (t == "Traveling")
               | (t == "Offensive Rebound"))
    # Jump balls are left out: their team_id isn't reliable (WNBA violations carry the offending team; held balls
    # sometimes disagree with the next play), and the next shot / turnover / rebound shows who has the ball anyway.
    gains = t == "Defensive Rebound"
    return pbp.team_id.where(offense | gains)


def possessions(pbp: pd.DataFrame, is_fga: pd.Series) -> tuple[np.ndarray, np.ndarray]:
    """Each event's possession number for the team with the ball: from the start of the game and from
    the start of its half (1 = the team's first possession). 0 where the event has no ball team."""
    ball = ball_team(pbp, is_fga).to_numpy()
    gid, period = pbp.game_id.to_numpy(), pbp.period_number.to_numpy()
    n = len(pbp)
    poss_game, poss_half = np.zeros(n, int), np.zeros(n, int)
    cur = None
    count_game: dict = {}
    count_half: dict = {}
    for i in range(n):
        new_game = i == 0 or gid[i] != gid[i - 1]
        new_period = new_game or period[i] != period[i - 1]
        if new_game:
            count_game = {}
        if new_period:
            cur = None
            if period[i] in (1, 3):  # halves start with periods 1 and 3 (overtime counts as 2nd half)
                count_half = {}
        b = ball[i]
        if b != b:  # NaN
            continue
        if b != cur:
            count_game[b] = count_game.get(b, 0) + 1
            count_half[b] = count_half.get(b, 0) + 1
            cur = b
        poss_game[i], poss_half[i] = count_game[b], count_half[b]
    return poss_game, poss_half


def extract_season(season: int, league: League = NBA) -> None:
    PROCESSED, RAW = league.processed, league.raw
    pbp = load_pbp(season, league)
    is_fga = (pbp.shooting_play.fillna(False).astype(bool)
              & ~pbp.type_text.str.startswith("Free Throw", na=False))
    pbp["poss_game"], pbp["poss_half"] = possessions(pbp, is_fga)
    home, away = pbp.home_team_id.astype(int), pbp.away_team_id.astype(int)
    date = pbp.game_date.astype(str).str[:10]

    s = pbp[is_fga & pbp.team_id.notna() & pbp.athlete_id_1.notna()].copy()
    shots = pd.DataFrame({
        "game_id": s.game_id.astype(int), "date": date[s.index], "seq": s.game_play_number.astype(int),
        "team_id": s.team_id.astype(int), "player_id": s.athlete_id_1.astype(int),
        "half": np.where(s.period_number <= 2, 1, 2).astype(np.int8),
        "poss_game": s.poss_game.astype(np.int16), "poss_half": s.poss_half.astype(np.int16),
        "value": shot_value(s).astype(np.int8), "made": s.scoring_play.fillna(False).astype(bool),
        # Dunk = any shot type with "Dunk" in it (Running / Cutting / Alley Oop / Putback / Tip Dunk Shot, ...)
        "dunk": s.type_text.str.contains("Dunk", case=False, na=False),
    })
    shots["opp_id"] = np.where(shots.team_id == home[s.index], away[s.index], home[s.index])
    PROCESSED.mkdir(parents=True, exist_ok=True)
    shots.to_parquet(PROCESSED / f"shots_{season}.parquet", index=False)

    # Opening tip: the first jump ball of the 1st quarter. "A vs. B (C gains possession)": team_id is the
    # team that got the ball; the jumper on that team is credited with the win.
    j = pbp[pbp.type_text.isin(JUMP_BALL) & (pbp.period_number == 1)].groupby("game_id").head(1)
    j = j[j.athlete_id_1.notna() & j.athlete_id_2.notna()]
    tips = pd.DataFrame({"game_id": j.game_id.astype(int), "date": date[j.index],
                         "home_id": home[j.index], "away_id": away[j.index],
                         "jumper_a": j.athlete_id_1.astype(int), "jumper_b": j.athlete_id_2.astype(int),
                         "won_team": j.team_id})  # NaN when nobody is credited

    box = pd.read_parquet(RAW / f"player_box_{season}.parquet")
    box = box[box.game_id.isin(set(pbp.game_id)) & box.athlete_id.notna()].copy()
    box["athlete_id"] = box.athlete_id.astype(int)
    box["team_id"] = box.team_id.astype(int)
    team_of = dict(zip(zip(box.game_id, box.athlete_id), box.team_id))
    tips["team_a"] = [team_of.get((g, a)) for g, a in zip(tips.game_id, tips.jumper_a)]
    tips["team_b"] = [team_of.get((g, a)) for g, a in zip(tips.game_id, tips.jumper_b)]
    tips.to_parquet(PROCESSED / f"tips_{season}.parquet", index=False)

    games = pbp.drop_duplicates("game_id")[["game_id", "season_type"]].copy()
    cup = cup_knockouts(season, league)
    games["kind"] = np.select([games.season_type == PLAYOFFS, games.season_type == PLAY_IN],
                              [PLAYOFF, PLAY_IN_GAME], REG)
    games.loc[games.game_id.isin(cup), "kind"] = games.game_id.map(cup)
    games[["game_id", "kind"]].astype(int).to_parquet(PROCESSED / f"games_{season}.parquet", index=False)

    mins = pd.to_numeric(box.minutes, errors="coerce").fillna(0)
    played = box[(mins > 0) & ~box.did_not_play.fillna(False).astype(bool)]
    apps = pd.DataFrame({"game_id": played.game_id.astype(int), "date": played.game_date.astype(str).str[:10],
                         "team_id": played.team_id, "opp_id": played.opponent_team_id.astype(int),
                         "player_id": played.athlete_id, "starter": played.starter.fillna(False).astype(bool),
                         "pts": pd.to_numeric(played.points, errors="coerce").fillna(0).astype(int),
                         "min": mins[played.index].round().astype(int)})
    apps.to_parquet(PROCESSED / f"apps_{season}.parquet", index=False)

    box = box.sort_values("game_date")
    players = box.drop_duplicates("athlete_id", keep="last")[
        ["athlete_id", "athlete_display_name", "athlete_short_name", "athlete_position_abbreviation",
         "athlete_headshot_href", "team_id"]]
    players.columns = ["player_id", "name", "short", "pos", "headshot", "team_id"]
    players.to_parquet(PROCESSED / f"players_{season}.parquet", index=False)
    teams = box.drop_duplicates("team_id", keep="last")[
        ["team_id", "team_abbreviation", "team_display_name", "team_color", "team_logo"]]
    teams.columns = ["team_id", "abbr", "name", "color", "logo"]
    teams.to_parquet(PROCESSED / f"teams_{season}.parquet", index=False)
    k = games.kind.value_counts()
    print(f"  {league.name} {league.season_label(season)}: {shots.game_id.nunique()} games ({k.get(CUP_KO, 0)} Cup knockout, {k.get(CUP_FINAL, 0)} Cup final, "
          f"{k.get(PLAY_IN_GAME, 0)} play-in, {k.get(PLAYOFF, 0)} playoff), {len(shots)} FGA, {len(tips)} opening tips")


def validate(season: int, league: League = NBA) -> None:
    """Compare our possession counts with ESPN's possession_number (NBA 2026-27 / WNBA 2025 on): for each FGA,
    rank its ESPN possession among the shooting team's possessions in that game and compare."""
    RAW = league.raw
    pbp = load_pbp(season, league)
    if "possession_number" not in pq.read_schema(RAW / f"play_by_play_{season}.parquet").names:
        print("  no ESPN possession_number this season")
        return
    espn = pd.read_parquet(RAW / f"play_by_play_{season}.parquet",
                           columns=["game_id", "game_play_number", "possession_number", "offense_team_id"])
    pbp = pbp.merge(espn, on=["game_id", "game_play_number"], how="left")
    is_fga = (pbp.shooting_play.fillna(False).astype(bool) & ~pbp.type_text.str.startswith("Free Throw", na=False))
    pbp["poss_game"], _ = possessions(pbp, is_fga)
    p = pbp[pbp.possession_number.notna() & pbp.offense_team_id.notna()]
    first = p.drop_duplicates(["game_id", "possession_number"])
    first = first.assign(espn_n=first.groupby(["game_id", "offense_team_id"]).cumcount() + 1)
    shots = pbp[is_fga].merge(first[["game_id", "possession_number", "espn_n"]], on=["game_id", "possession_number"])
    agree = shots.poss_game == shots.espn_n
    early = shots.espn_n <= 10
    off1 = (shots.poss_game - shots.espn_n).abs() <= 1
    print(f"  {league.name} {league.season_label(season)}: possession number matches ESPN on {agree.mean():.1%} of FGA "
          f"({agree[early].mean():.1%} within the first 10 possessions; within one: {off1.mean():.1%})")


def update(force: bool = False) -> None:
    """Each league's current season (a new one takes over once its first regular-season games are in);
    files from older seasons are deleted."""
    for league in LEAGUES.values():
        current = current_season(league)
        keep = list(range(current - N_SEASONS + 1, current + 1))
        for folder in (league.raw, league.processed):
            for f in folder.glob("*_*.*") if folder.exists() else []:
                year = f.stem.rsplit("_", 1)[-1]
                if year.isdigit() and int(year) not in keep:
                    print(f"  removing {league.key}/{f.name}")
                    f.unlink()
        for season in keep:
            # current_season() just downloaded the newest files; older kept seasons only need fetching once
            if download(season, force=force, league=league):
                extract_season(season, league)
