# NBA PreGame

**Live site: [ctravasos.github.io/NBA-PreGame](https://ctravasos.github.io/NBA-PreGame/)**

NBA and WNBA (switch in the nav; WNBA pages live under `/wnba/`). A static site with a few pregame shooting stats
per player and team: 2s and 3s attempted and made, FG% / 2P% / 3P%, dunks, FG team share, the starting five's share of shots,
and opening-tip results. Rebuilt once a day at 6 AM ET from ESPN play-by-play.

## Tabs

- **Today's Games**: today and tomorrow. Each game opens a matchup page with tip-off cards (team tip
  win %, likely jumper, his record, last 5 and the head-to-head between the two jumpers), both teams' player tables,
  and injuries. Only matchup pages have the **vs Opponent** filter (this season's games against that team).
- **Teams**: every team's totals over the filtered games (no firsts), A to Z; click through for the team's players and jumpers.
- **Players**: every player in the league, sorted by minutes per game, with search, team and minimum-games filters, plus the tip-off board.
- **Playoffs**: elimination games only: NBA Cup knockout rounds and final, play-in and playoffs. It has a game log plus the same
  team, player and tip-off tables. The other tabs are regular season. The Cup quarterfinals and semifinals also count there,
  as they do officially; the Cup final doesn't.

## Matchup and team pages

- **Starting 5**: tick up to 5 players. The 5 who started the team's previous game come pre-ticked. **Starting 5 Share** rescales the ticked players' FG team share so the five add up to 100%,
  keeping them in proportion to each other. A share shown in **orange with "x/y GS"** means the player started only
  some of his games. In the games he came off the bench he wasn't on the floor for the early possessions (or played
  fewer minutes), so the share reads low from playing time, not from low usage. FG Team Share flags only players who
  split starting and bench roles.
- **Tip-off jumper**: defaults to whoever jumped for the team in its previous game; change it with the dropdown.
- Matchups: injured players stay in MPG order, faded and badged. **Back-to-back** marks a team that played the day
  before; **DNP last game** marks a player who wasn't in the team's previous box score.

## Trades

Current rosters come from ESPN's team roster pages, fetched on every build (daily, 6 AM ET), so a trade shows up
the same day, before the player has played for his new team.
- Matchup pages list each team's current roster. New arrivals get a **From XXX** tag. A player's stats on a team
  count only his games for that team (his role and the team's shots changed with the trade).
- Team pages: current roster on top; players traded away are faded at the bottom with **Now XXX**.
- Players tab: the team label and team filter use the current team. Each row covers all of his games, for every team.
- Likely jumper and the pre-ticked starting five only use current players.
- If ESPN's roster call fails for a team, its roster falls back to who played its most recent games.

## Filters (every page, remembered between pages)

| Filter | Options |
|---|---|
| Games | Season · Last 10 · Last 5 · Last 1 (· vs Opponent on matchups) |
| Possessions | All · First 10 · First 5 · First 1 (the team's first N possessions of the game) |
| Show | Per Game · Totals (counts over the filtered games instead of per game; firsts as a count of games) |

**PPG** is full-game points from the box score (not affected by the possessions filter). "Team share" is the player's share of the team's attempts or makes
in the filter.

## How it works

- **Possessions** are counted from the play-by-play: a new one starts whenever the team with the ball changes
  (shots, free throws, turnovers and rebounds say who has it) and at each period start. Jump balls are skipped:
  their team field isn't reliable, and the next play shows who won it. Compared with ESPN's own `possession_number`,
  they match on 100% of shots within the first 10 possessions in both leagues (98.7% of all NBA shots, 99.9% of
  all WNBA shots; the rest are late-game plays ESPN logs out of order).
  Run `python run.py validate` to recheck.
- **Opening tip**: the first jump ball of each game. The jumper on the team that gains possession gets the win.
- **2 vs 3**: ESPN's `points_attempted` (same method as nba-shot-mix).
- **Δ vs season** (after FG%, 2P%, 3P%): the selected window's % minus the full season's, in percentage points,
  with the same possessions filter. Always 0.0 on Season.
- **2s / 3s Mix**: share of a player's attempts (FGA) and makes (FGM) that were 2s vs 3s, e.g. `.60/.40`.
- **Dunks**: any shot whose play type contains "Dunk" (running, cutting, alley-oop, putback, tip, reverse...). DNK = dunks made.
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
