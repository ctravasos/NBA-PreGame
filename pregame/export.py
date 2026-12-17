"""Turn a season's processed tables into one compact JSON file the browser filters on.

Everything the filters need is kept per game, so the page can add up any combination of
games window (season / last 10 / last 5 / last 1 / vs an opponent), possessions and
attempts-vs-makes without the build making a page for each.

  players: [[espn_id, name, pos, headshot, team_id], ...]      rows below refer to these by index
  games:   [[espn_game_id, date, home_team_id, away_team_id, kind], ...]  (kind: see data.REG ... data.PLAYOFF)
  apps:    flat [game, player, team, starter, points, minutes] per player-game played
  shots:   flat [game, player, team, bucket, fga2, fgm2, fga3, fgm3, dunk att, dunk made] per player / game / bucket
           (bucket = the shooting team's possession of the game: 0 = 1st, 1 = 2nd-5th, 2 = 6th-10th, 3 = 11th+)
  firsts:  flat [game, team, first FGA, first FGM, first 3PA, first 3PM] (player index, -1 if none)
  gfirst:  flat [game, team with the game's first FGA, first FGM, first 3PA, first 3PM] (0 if none)
  tips:    flat [game, jumper_a, team_a, jumper_b, team_b, team that got the ball (0 = none)]
  rosters: {team_id: [player index, ...]}  current rosters from ESPN (players[i][4] = current team)
"""
import json

import numpy as np
import pandas as pd

from .config import BUCKETS
from .leagues import NBA, League


def bucket(poss: pd.Series) -> np.ndarray:
    out = np.full(len(poss), len(BUCKETS) - 1)
    for i, (lo, hi) in reversed(list(enumerate(BUCKETS))):
        out[(poss >= lo).to_numpy() & (poss <= hi).to_numpy()] = i
    return out


def firsts(shots: pd.DataFrame) -> pd.DataFrame:
    """Each team's first shot / make / 3 attempted / 3 made of the game (player ids)."""
    s = shots.sort_values("seq")
    g = ["game_id", "team_id"]

    def first(df):
        return df.groupby(g).player_id.first()

    return pd.DataFrame({"fa": first(s), "fm": first(s[s.made]), "f3a": first(s[s.value == 3]),
                         "f3m": first(s[(s.value == 3) & s.made])}).reset_index()


def season_json(season: int, league: League = NBA, rosters: dict | None = None) -> dict:
    PROCESSED = league.processed
    shots = pd.read_parquet(PROCESSED / f"shots_{season}.parquet")
    apps = pd.read_parquet(PROCESSED / f"apps_{season}.parquet")
    tips = pd.read_parquet(PROCESSED / f"tips_{season}.parquet")
    players = pd.read_parquet(PROCESSED / f"players_{season}.parquet").reset_index(drop=True)
    for c in ("name", "short", "pos", "headshot"):
        players[c] = players[c].fillna("")
    teams = pd.read_parquet(PROCESSED / f"teams_{season}.parquet")

    games = (shots.groupby("game_id").agg(date=("date", "first")).reset_index())
    ha = pd.concat([tips[["game_id", "home_id", "away_id"]]])
    # Home / away for every game from the box score (tips can be missing for a game)
    box = apps.merge(apps[["game_id"]].drop_duplicates(), on="game_id")
    teams_in = box.groupby("game_id").team_id.unique()
    games = games.merge(ha, on="game_id", how="left")
    for i, r in games[games.home_id.isna()].iterrows():
        t = list(teams_in.get(r.game_id, [0, 0]))
        games.loc[i, ["home_id", "away_id"]] = (t + [0, 0])[:2]
    kinds = pd.read_parquet(PROCESSED / f"games_{season}.parquet").set_index("game_id").kind
    games["kind"] = games.game_id.map(kinds).fillna(0).astype(int)
    games = games.sort_values(["date", "game_id"]).reset_index(drop=True)
    gi = {g: i for i, g in enumerate(games.game_id)}

    rosters = rosters or {}
    # Roster players with no game yet this season (new signings): add them so they can be named
    rp = pd.DataFrame([{"player_id": a["id"], "name": a["name"], "short": "", "pos": a["pos"], "headshot": a["headshot"],
                        "team_id": t} for t, r in rosters.items() for a in r])
    if len(rp):
        players = pd.concat([players, rp[~rp.player_id.isin(players.player_id)]], ignore_index=True)
        # current team = roster team (overrides "team of his latest game", which lags a trade)
        cur = dict(zip(rp.player_id, rp.team_id))
        players["team_id"] = [cur.get(p, t) for p, t in zip(players.player_id, players.team_id)]
    pidx = {p: i for i, p in enumerate(players.player_id)}
    missing = (set(shots.player_id) | set(apps.player_id) | set(tips.jumper_a) | set(tips.jumper_b)) - set(pidx)
    if missing:  # shot by someone with no box-score row: keep them, unnamed
        extra = pd.DataFrame({"player_id": sorted(missing), "name": "Unknown", "short": "", "pos": "",
                              "headshot": "", "team_id": 0})
        players = pd.concat([players, extra], ignore_index=True)
        pidx = {p: i for i, p in enumerate(players.player_id)}

    s = shots[shots.game_id.isin(gi)].copy()
    s["bucket"] = bucket(s.poss_game)
    s["fga2"], s["fga3"] = (s.value == 2).astype(int), (s.value == 3).astype(int)
    s["fgm2"], s["fgm3"] = s.fga2 * s.made, s.fga3 * s.made
    s["dka"] = s.dunk.astype(int)
    s["dkm"] = s.dka * s.made
    agg = s.groupby(["game_id", "player_id", "team_id", "bucket"])[["fga2", "fgm2", "fga3", "fgm3", "dka", "dkm"]].sum().reset_index()
    shot_rows = np.column_stack([agg.game_id.map(gi), agg.player_id.map(pidx), agg.team_id, agg.bucket,
                                 agg.fga2, agg.fgm2, agg.fga3, agg.fgm3, agg.dka, agg.dkm]).astype(int).ravel().tolist()

    f = firsts(s)
    pid = lambda col: f[col].map(pidx).fillna(-1).astype(int)
    first_rows = np.column_stack([f.game_id.map(gi), f.team_id, pid("fa"), pid("fm"), pid("f3a"),
                                  pid("f3m")]).astype(int).ravel().tolist()

    x = s.sort_values("seq")
    gf = pd.DataFrame({"fa": x.groupby("game_id").team_id.first(),
                       "fm": x[x.made].groupby("game_id").team_id.first(),
                       "f3a": x[x.value == 3].groupby("game_id").team_id.first(),
                       "f3m": x[(x.value == 3) & x.made].groupby("game_id").team_id.first()}).fillna(0).reset_index()
    gfirst_rows = np.column_stack([gf.game_id.map(gi), gf.fa, gf.fm, gf.f3a, gf.f3m]).astype(int).ravel().tolist()

    a = apps[apps.game_id.isin(gi)]
    app_rows = np.column_stack([a.game_id.map(gi), a.player_id.map(pidx), a.team_id, a.starter.astype(int), a.pts, a["min"]]
                               ).astype(int).ravel().tolist()

    t = tips[tips.game_id.isin(gi)]
    tip_rows = np.column_stack([t.game_id.map(gi), t.jumper_a.map(pidx), t.team_a.fillna(0), t.jumper_b.map(pidx),
                                t.team_b.fillna(0), t.won_team.fillna(0)]).astype(int).ravel().tolist()

    return {
        "season": season, "league": league.key,
        "teams": {int(r.team_id): {"abbr": r.abbr, "name": r.name, "color": r.color, "logo": r.logo}
                  for r in teams.itertuples()},
        "players": [[int(r.player_id), r.name, r.pos, r.headshot, int(r.team_id)]
                    for r in players.itertuples()],
        "games": [[int(r.game_id), r.date, int(r.home_id), int(r.away_id), int(r.kind)] for r in games.itertuples()],
        "rosters": {int(t): [pidx[a["id"]] for a in r if a["id"] in pidx] for t, r in rosters.items()},
        "apps": app_rows, "shots": shot_rows, "firsts": first_rows, "gfirst": gfirst_rows, "tips": tip_rows,
    }


def write(season: int, dest, league: League = NBA, rosters: dict | None = None) -> int:
    dest.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(season_json(season, league, rosters), separators=(",", ":"), allow_nan=False)
    dest.write_text(text, encoding="utf-8")
    return len(text)
