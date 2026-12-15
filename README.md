# NBA PreGame

**Live site: [ctravasos.github.io/NBA-PreGame](https://ctravasos.github.io/NBA-PreGame/)**

A static site with a few pregame shooting stats per player and team: shot mix (2s vs 3s), FG% / 2P% / 3P%,
who takes and makes the team's first shot and first 3, and opening-tip results. Rebuilt every morning
from ESPN play-by-play.

## Tabs

- **Today's Games**: yesterday / today / tomorrow. Each game opens a matchup page with tip-off cards (team tip
  win %, likely jumper, his record, last 5 and the head-to-head between the two jumpers), both teams' player tables,
  and injuries. Only matchup pages have the **vs Opponent** filter (this season's games against that team).
- **Teams**: every team's totals over the filtered games (no firsts), A to Z; click through for the team's players and jumpers.
- **Players**: every player in the league, sorted by minutes per game, with search, team and minimum-games filters, plus the tip-off board.
- **Playoffs**: elimination games only: NBA Cup knockout rounds and final, play-in and playoffs. It has a game log plus the same
  team, player and tip-off tables. The other tabs are regular season. The Cup quarterfinals and semifinals also count there,
  as they do officially; the Cup final doesn't.

## Filters (every page, remembered between pages)

| Filter | Options |
|---|---|
| Games | Season · Last 10 · Last 5 · Last 1 (· vs Opponent on matchups) |
| Possessions | All · First 10 · First 5 · First 1 (the team's first N possessions of the game) |
| Show | Per game & % · Totals (counts over the filtered games instead of per game; firsts as a count of games) |

**First shot / first basket / first 3** use the team's first one of the game, as a % of games the player played.
**PPG** is full-game points from the box score (not affected by the possessions filter). "Team share" is the player's share of the team's attempts or makes
in the filter.

## How it works

- **Possessions** are counted from the play-by-play: a new one starts whenever the team with the ball changes
  (shots, free throws, turnovers, rebounds and jump balls say who has it) and at each period start. They match
  ESPN's own `possession_number` (2026-27 on) for 99.7% of shots, and 100% within the first 10 possessions.
  Run `python run.py validate` to recheck.
- **Opening tip**: the first jump ball of each game. The jumper on the team that gains possession gets the win.
- **2 vs 3**: ESPN's `points_attempted` (same method as nba-shot-mix).
- **Team share** = the player's FGA (or FGM) ÷ his team's FGA (or FGM) in the games he played, within the possessions filter.
- **Game kinds**: play-in and playoff games are labelled in ESPN's data. NBA Cup knockout games are filed as regular season,
  so they're identified from the scoreboard's game notes (saved in `data/processed/cup_YYYY.json` once the final is played).
- The build writes one compact JSON file (`site/data/season-YYYY.json`) and every number is computed in the browser
  ([static/js/app.js](static/js/app.js)), so every filter combination is available.
- This season only: older seasons' files are deleted on update.

## Running locally

```bash
pip install -r requirements.txt
python run.py update         # this season's play-by-play and box scores
python run.py build
python run.py serve          # http://localhost:8000
```
