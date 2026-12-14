# NBA PreGame

**Live site: [ctravasos.github.io/NBA-PreGame](https://ctravasos.github.io/NBA-PreGame/)**

A static site with a few pregame shooting stats per player and team: shot mix (2s vs 3s), FG% / 2P% / 3P%,
who takes and makes the team's first shot and first 3, and opening-tip results. Rebuilt every morning
from ESPN play-by-play.

## Tabs

- **Today's Games**: yesterday / today / tomorrow. Each game opens a matchup page with tip-off cards (team tip
  win %, likely jumper, his record, last 5 and the head-to-head between the two jumpers), both teams' player tables,
  and injuries. Only matchup pages have the **vs Opponent** filter (this season, or the last 2 or 3 seasons).
- **Teams**: every team's totals over the filtered games (no firsts), A to Z; click through for the team's players and jumpers.
- **Players**: every player in the league, sorted by minutes per game, with search, team and minimum-games filters, plus the tip-off board.

## Filters (every page, remembered between pages)

| Filter | Options |
|---|---|
| Games | Season · Last 10 · Last 5 · Last 1 (· vs Opponent on matchups) |
| Possessions | All · First 10 · First 5 · First 1 (the team's first N possessions of the game) |
| Shots | Attempted · Made |

**First shot / first basket / first 3** use the team's first one of the game, as a % of games the player played.
**PPG** is full-game points from the box score (not affected by the possessions filter). "Team share" is the player's share of the team's attempts or makes
in the filter.

## How it works

- **Possessions** are counted from the play-by-play: a new one starts whenever the team with the ball changes
  (shots, free throws, turnovers, rebounds and jump balls say who has it) and at each period start. They match
  ESPN's own `possession_number` (2026-27 on) for 99.7% of shots, and 100% within the first 10 possessions.
  Run `python run.py validate` to recheck.
- **Opening tip**: the first jump ball of each game. The jumper on the team that gains possession gets the win.
- **2 vs 3**: same method as nba-shot-mix (ESPN's `points_attempted`, with an inferred value for older seasons).
- The build writes one compact JSON file per season (`site/data/season-YYYY.json`) and every number is computed
  in the browser ([static/js/app.js](static/js/app.js)), so every filter combination is available. Older seasons
  only load when you pick vs Opponent.
- Regular season only. The current season plus 2 back are kept.

## Running locally

```bash
pip install -r requirements.txt
python run.py update --all   # first run: 3 seasons of play-by-play
python run.py build
python run.py serve          # http://localhost:8000
```
