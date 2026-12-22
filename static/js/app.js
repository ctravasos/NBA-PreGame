/* NBA Pregame Stats: every number on the site is computed here, in the browser, from
   data/season-YYYY.json (see pregame/export.py for the layout). That keeps every filter
   combination available without the build writing a page for each one.

   Filters (shared by all pages, remembered in localStorage):
     games: season | 10 | 5 | 1 | opp   (team pages: the team's last N games; Players tab: the player's
                                         last N games played; opp: games vs today's opponent, game page only)
     poss:  all | 10 | 5 | 1            (the team's first N possessions of the game)
     view:  rate | total                (per game and % of games, or totals over the filtered games)
*/
(function () {
  "use strict";

  // ---------------------------------------------------------------- data loading / indexing
  const SHOT_W = 10, APP_W = 6, FIRST_W = 6, GFIRST_W = 5, TIP_W = 6;
  const cache = {};     // season -> promise of indexed data
  const loaded = {};    // season -> indexed data, once fetched

  function load(season) {
    cache[season] ||= fetch(`${PG.base}/data/${PG.league}-season-${season}.json`).then(r => r.json()).then(index)
      .then(D => (loaded[season] = D));
    return cache[season];
  }

  // Game sets: the regular tabs vs the Playoffs tab (body data-scope="playoffs").
  // Kinds (pregame/data.py): 0 regular, 1 Cup quarter/semifinal, 2 Cup final, 3 play-in, 4 playoffs.
  const KIND_LABEL = PG.league === "wnba"
    ? ["Regular season", "Commissioner's Cup", "Commissioner's Cup final", "Play-in", "Playoffs"]
    : ["Regular season", "NBA Cup", "NBA Cup final", "Play-in", "Playoffs"];
  const SCOPE = document.body?.dataset.scope === "playoffs" ? "playoffs" : "regular";
  const inScope = kind => (SCOPE === "playoffs" ? kind >= 1 : kind <= 1);

  function index(D) {
    const nG = D.games.length;
    D.home = new Int32Array(nG); D.away = new Int32Array(nG); D.kind = new Int8Array(nG);
    D.on = new Uint8Array(nG);        // 1 if the game is in this page's set
    D.games.forEach((g, i) => { D.home[i] = g[2]; D.away[i] = g[3]; D.kind[i] = g[4] || 0; D.on[i] = inScope(D.kind[i]) ? 1 : 0; });
    D.espn = D.players.map(p => p[0]);
    D.byEspn = new Map(D.espn.map((e, i) => [e, i]));
    D.teamGames = {};                 // team id -> game indexes, oldest first
    for (let g = 0; g < nG; g++) if (D.on[g]) for (const t of [D.home[g], D.away[g]]) (D.teamGames[t] ||= []).push(g);
    D.playerGames = new Map();        // player index -> game indexes played, oldest first
    D.roster = {};                    // team id -> Set of player indexes who played for it
    const A = D.apps;
    for (let i = 0; i < A.length; i += APP_W) {
      const g = A[i], p = A[i + 1], t = A[i + 2];
      if (!D.on[g]) continue;
      if (!D.playerGames.has(p)) D.playerGames.set(p, []);
      D.playerGames.get(p).push(g);
      (D.roster[t] ||= new Set()).add(p);
    }
    for (const v of D.playerGames.values()) v.sort((a, b) => a - b);
    // Teams each player has played for this season, in date order (games are sorted by date; all game types)
    const firstGame = new Map();  // espn -> Map team -> first game index
    for (let i = 0; i < A.length; i += APP_W) {
      const e = D.espn[A[i + 1]], t = A[i + 2], g = A[i];
      if (!firstGame.has(e)) firstGame.set(e, new Map());
      const m = firstGame.get(e);
      if (!m.has(t) || g < m.get(t)) m.set(t, g);
    }
    D.teamsOf = new Map([...firstGame].map(([e, m]) => [e, [...m].sort((a, b) => a[1] - b[1]).map(x => x[0])]));
    // Current rosters (ESPN, refreshed every build). Fallback for a team ESPN didn't return: players whose
    // latest game was for that team.
    D.current = {};
    for (const [t, idx] of Object.entries(D.rosters || {})) D.current[t] = new Set(idx.map(i => D.espn[i]));
    D.players.forEach(p => { if (!D.rosters?.[p[4]]) (D.current[p[4]] ||= new Set()).add(p[0]); });
    D.teamNow = e => D.players[D.byEspn.get(e)]?.[4];
    return D;
  }

  const oppOf = (D, g, t) => (D.home[g] === t ? D.away[g] : D.home[g]);
  const lastN = (arr, n) => (n === "season" ? arr : arr.slice(-n));

  // ---------------------------------------------------------------- filters
  const FKEY = "pg-filters";  // shared by both leagues, so switching keeps the same filters
  const DEFAULTS = { games: "season", poss: "all", view: "rate" };
  const F = Object.assign({}, DEFAULTS, JSON.parse(localStorage.getItem(FKEY) || "{}"));
  delete F.half; delete F.mode; delete F.oppSeasons;  // removed filters
  const num = v => (v === "season" || v === "all" || v === "opp" ? v : +v);
  const maxBucket = () => ({ 1: 0, 5: 1, 10: 2, all: 3 }[F.poss]);

  function describe() {
    const g = { season: "the whole season", 10: "the last 10 games", 5: "the last 5 games", 1: "the last game",
                opp: "this season's games vs the opponent" }[F.games];
    const part = F.poss === "all" ? "the full game"
      : `each team's ${F.poss === "1" ? "first possession" : `first ${F.poss} possessions`} of the game`;
    const how = F.view === "total" ? "Totals" : "Per game";
    return `Shots in ${part}, over ${g}. ${how}. Points and minutes are the full game.`;
  }
  const cap = s => s[0].toUpperCase() + s.slice(1);

  function initFilters(onChange) {
    const bar = document.getElementById("filters");
    if (!bar) return;
    if (F.games === "opp" && !bar.querySelector('[data-v="opp"]')) F.games = "season";
    const paint = () => {
      bar.querySelectorAll(".seg").forEach(seg => {
        const key = seg.dataset.filter;
        seg.querySelectorAll("button").forEach(b => b.classList.toggle("on", b.dataset.v === String(F[key])));
      });
      const note = document.getElementById("filter-note");
      if (note) note.textContent = describe();
    };
    bar.addEventListener("click", e => {
      const b = e.target.closest("button");
      if (!b) return;
      F[b.closest(".seg").dataset.filter] = b.dataset.v;
      localStorage.setItem(FKEY, JSON.stringify(F));
      paint();
      onChange();
    });
    paint();
  }

  // ---------------------------------------------------------------- aggregation
  /* Player stats in one season. keep(g, t, p) decides which player-games count.
     Returns Map espn id -> stats (merge seasons with addInto). */
  function playerStats(D, keep, out = new Map()) {
    const mb = maxBucket();
    const S = D.shots, teamTot = new Map();
    const get = e => {
      if (!out.has(e)) out.set(e, emptyStats());
      return out.get(e);
    };
    for (let i = 0; i < S.length; i += SHOT_W) {
      if (S[i + 3] > mb || !D.on[S[i]]) continue;
      const g = S[i], p = S[i + 1], t = S[i + 2];
      const k = g * 100000 + t;
      let tt = teamTot.get(k);
      if (!tt) teamTot.set(k, tt = [0, 0]);
      tt[0] += S[i + 4] + S[i + 6]; tt[1] += S[i + 5] + S[i + 7];
      if (!keep(g, t, p)) continue;
      const r = get(D.espn[p]);
      r.a2 += S[i + 4]; r.m2 += S[i + 5]; r.a3 += S[i + 6]; r.m3 += S[i + 7]; r.da += S[i + 8]; r.dm += S[i + 9];
    }
    const A = D.apps;
    for (let i = 0; i < A.length; i += APP_W) {
      const g = A[i], p = A[i + 1], t = A[i + 2];
      if (!D.on[g] || !keep(g, t, p)) continue;
      const r = get(D.espn[p]);
      r.gp++; r.gs += A[i + 3]; r.pts += A[i + 4]; r.min += A[i + 5];
      const tt = teamTot.get(g * 100000 + t);
      if (tt) { r.ta += tt[0]; r.tm += tt[1]; }
    }
    const Fs = D.firsts;
    for (let i = 0; i < Fs.length; i += FIRST_W) {
      const g = Fs[i], t = Fs[i + 1];
      if (!D.on[g]) continue;
      ["fa", "fm", "f3a", "f3m"].forEach((key, j) => {
        const p = Fs[i + 2 + j];
        if (p >= 0 && keep(g, t, p)) get(D.espn[p])[key]++;
      });
    }
    return out;
  }

  const emptyStats = () => ({ gp: 0, gs: 0, pts: 0, min: 0, a2: 0, m2: 0, a3: 0, m3: 0, da: 0, dm: 0, ta: 0, tm: 0, fa: 0, fm: 0, f3a: 0, f3m: 0 });
  const emptyTeam = () => ({ gp: 0, pts: 0, a2: 0, m2: 0, a3: 0, m3: 0, da: 0, dm: 0, fa: 0, fm: 0, f3a: 0, f3m: 0, firstGames: 0, tips: 0, tipWins: 0 });

  /* Team totals over a set of (game, team) pairs: shots, how often the team had the game's first
     shot / make / 3, and the opening tip. */
  function teamStats(D, team, games, out) {
    const mb = maxBucket();
    out ||= emptyTeam();
    const set = new Set(games);
    out.gp += set.size;
    const S = D.shots;
    for (let i = 0; i < S.length; i += SHOT_W) {
      if (S[i + 2] !== team || !set.has(S[i]) || S[i + 3] > mb) continue;
      out.a2 += S[i + 4]; out.m2 += S[i + 5]; out.a3 += S[i + 6]; out.m3 += S[i + 7]; out.da += S[i + 8]; out.dm += S[i + 9];
    }
    const A = D.apps;
    for (let i = 0; i < A.length; i += APP_W) if (A[i + 2] === team && set.has(A[i])) out.pts += A[i + 4];
    const G = D.gfirst;
    for (let i = 0; i < G.length; i += GFIRST_W) {
      if (!set.has(G[i])) continue;
      out.firstGames++;
      if (G[i + 1] === team) out.fa++;
      if (G[i + 2] === team) out.fm++;
      if (G[i + 3] === team) out.f3a++;
      if (G[i + 4] === team) out.f3m++;
    }
    const T = D.tips;
    for (let i = 0; i < T.length; i += TIP_W) {
      if (!set.has(T[i]) || !T[i + 5]) continue;
      if (T[i + 2] !== team && T[i + 4] !== team) continue;
      out.tips++;
      if (T[i + 5] === team) out.tipWins++;
    }
    return out;
  }

  /* Opening-tip records per jumper over the games keep(g, team) allows. Map espn -> row. */
  function jumperStats(D, keepTip, out = new Map()) {
    const T = D.tips;
    for (let i = 0; i < T.length; i += TIP_W) {
      const g = T[i], won = T[i + 5];
      if (!won || !D.on[g]) continue;
      for (const [p, t] of [[T[i + 1], T[i + 2]], [T[i + 3], T[i + 4]]]) {
        if (!keepTip(g, t, p)) continue;
        const e = D.espn[p];
        if (!out.has(e)) out.set(e, { espn: e, team: t, jumps: 0, wins: 0, home: [0, 0], away: [0, 0], log: [] });
        const r = out.get(e), w = won === t ? 1 : 0, side = D.home[g] === t ? r.home : r.away;
        r.jumps++; r.wins += w; side[0] += w; side[1]++;
        r.log.push({ g, w, date: D.games[g][1], opp: oppOf(D, g, t), vs: D.espn[p === T[i + 1] ? T[i + 3] : T[i + 1]] });
      }
    }
    return out;
  }

  // ---------------------------------------------------------------- formatting
  const pct = (n, d) => (d ? (100 * n / d).toFixed(1) + "%" : "–");
  const per = (n, d) => (d ? (n / d).toFixed(1) : "–");
  const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

  function playerInfo(espn) {
    for (const s of PG.seasons.slice().reverse()) {
      const D = loaded[s];
      if (D && D.byEspn.has(espn)) return D.players[D.byEspn.get(espn)];
    }
    return [espn, "Unknown", "", "", 0];
  }

  /* Columns: [label, sub-label, value fn, sort key fn, title fn, cell class, group].
     Order (user spec): Team share (FGA, FGM) | FG (FGA, FGM, FG%) | 2PT (2PA, 2PM, 2P%) |
     3PT (3PA, 3PM, 3P%) | Games (GP, GS, PPG) | First (first shot / first 3). Counts are per game. */
  function columns({ share = true, gs = true, firsts = false, starters = false } = {}) {
    const tot = F.view === "total";
    const A = r => r.a2 + r.a3, M = r => r.m2 + r.m3;
    const firstDen = r => r.firstGames ?? r.gp;
    // Counts: per game, or totals over the filtered games ("Totals" view)
    const cnt = (lab, f) => tot
      ? [lab, "total", r => f(r), r => f(r), null, "cnt"]
      : [lab, "per game", r => per(f(r), r.gp), r => (r.gp ? f(r) / r.gp : -1), r => `${f(r)} total`, "cnt"];
    const rate = (lab, m, a) => [lab, "", r => pct(m(r), a(r)), r => (a(r) ? m(r) / a(r) : -1), r => `${m(r)}/${a(r)}`, "pct"];
    // Team share: % of the team's FGA/FGM in his games, or in Totals view the counts "his/team's"
    // Diluted-share flag: he came off the bench in some of his games, so his share includes possessions he
    // wasn't on the floor for (early possessions: games he didn't start; full game: fewer minutes). Reads low,
    // but isn't the same as low usage.
    // mixedOnly: FG Team Share flags only split roles (some starts, some bench); pure bench players are left alone
    const dil = (r, v, mixedOnly = false) => {
      if (r.isTeam || !r.gp || r.gs === undefined || r.gs >= r.gp || v === "" || (mixedOnly && !r.gs)) return v;
      const why = F.poss === "all"
        ? `Started ${r.gs} of ${r.gp} games: in the ${r.gp - r.gs} he came off the bench he played fewer minutes, so this share reads low. Not the same as low usage.`
        : `Started ${r.gs} of ${r.gp} games: in the ${r.gp - r.gs} he came off the bench he usually wasn't on the floor for these possessions, so this share reads low. Not the same as low usage.`;
      return `<span class="diluted" title="${esc(why)}">${v}<sup>${r.gs}/${r.gp} GS</sup></span>`;
    };
    const shareOf = (lab, f, t) => tot
      ? [lab, "his / team", r => (r.ta === undefined ? "" : `${f(r)}/${r[t]}`), r => (r.ta === undefined ? -1 : f(r)),
         r => (r.ta === undefined ? "" : pct(f(r), r[t])), "cnt"]
      : [lab, "of team", r => (r.ta === undefined ? "" : dil(r, pct(f(r), r[t]), true)),
         r => (r[t] ? f(r) / r[t] : -1), r => (r.ta === undefined ? "" : `${f(r)} of ${r[t]}`), "pct"];
    // Team's first: % of games played, or the number of games ("Totals" view). Blank on team rows.
    const first = (lab, sub, k) => [lab, sub,
      r => (r.isTeam ? "" : tot ? r[k] : pct(r[k], firstDen(r))),
      r => (r.isTeam ? -1 : tot ? r[k] : firstDen(r) ? r[k] / firstDen(r) : -1),
      r => (r.isTeam ? "" : `${r[k]} of ${firstDen(r)} games`), "first"];
    // Δ vs season: this window's % minus the full season's %, in points (blank without a baseline / attempts)
    const delta = (m, a) => {
      const v = r => (r.base && a(r) && a(r.base) ? 100 * (m(r) / a(r) - m(r.base) / a(r.base)) : null);
      return ["Δ", "vs season", r => { const x = v(r); if (x === null) return ""; const t = x.toFixed(1);
        return t === "0.0" || t === "-0.0" ? `<span class="d0">0.0</span>` : `<span class="${x > 0 ? "up" : "down"}">${x > 0 ? "+" : "−"}${Math.abs(x).toFixed(1)}</span>`; },
        r => v(r) ?? -999, r => (r.base && a(r.base) ? `Season ${pct(m(r.base), a(r.base))}` : "")];
    };
    const mix = (lab, two, all) => {
      const f = r => { const n = all(r); if (!n) return "–"; const x = Math.round(100 * two(r) / n); return `.${String(x).padStart(2, "0")}/.${String(100 - x).padStart(2, "0")}`.replace(".100/", "1.00/").replace("/.100", "/1.00"); };
      return [lab, "2s / 3s", f, r => (all(r) ? two(r) / all(r) : -1), r => `${two(r)} 2s, ${all(r) - two(r)} 3s of ${all(r)}`];
    };
    const g = (group, cols) => cols.map(c => { c[5] = c[5] || ""; c[6] = group; return c; });
    // Starting 5 Share: the ticked players' FG team share rescaled to add up to 100% (r.s5a / r.s5m, set by applyS5)
    const s5 = (lab, k, raw) => [lab, "of the 5", r => (r[k] === undefined ? "" : dil(r, (100 * r[k]).toFixed(1) + "%")),
      r => r[k] ?? -1, r => (r[k] === undefined || r.isTeam ? "" : `FG team share ${pct(raw(r), raw === A ? r.ta : r.tm)}`), "pct"];
    return [
      ...g("Games", [["GP", "", r => r.gp, r => r.gp],
        ...(gs ? [["GS", "", r => r.gs ?? "", r => r.gs ?? 0],
                  // Total minutes, but ranked by minutes per game so Totals keeps the Per Game order
                  tot ? ["MIN", "total", r => (r.isTeam ? "" : r.min), r => (r.gp && !r.isTeam ? r.min / r.gp : -1)]
                      : ["MPG", "", r => (r.isTeam ? "" : per(r.min, r.gp)), r => (r.gp && !r.isTeam ? r.min / r.gp : -1)]] : []),
        tot ? ["PTS", "total", r => r.pts, r => r.pts] : ["PPG", "", r => per(r.pts, r.gp), r => (r.gp ? r.pts / r.gp : -1)]]),
      ...(starters ? g("Starting 5 Share", [s5("FGA", "s5a", A), s5("FGM", "s5m", M)]) : []),
      ...(share ? g("FG Team Share", [shareOf("FGA", A, "ta"), shareOf("FGM", M, "tm")]) : []),
      ...g("Field goals", [cnt("FGA", A), cnt("FGM", M), rate("FG%", M, A), delta(M, A)]),
      ...g("2-pointers", [cnt("2PA", r => r.a2), cnt("2PM", r => r.m2), rate("2P%", r => r.m2, r => r.a2), delta(r => r.m2, r => r.a2)]),
      ...g("3-pointers", [cnt("3PA", r => r.a3), cnt("3PM", r => r.m3), rate("3P%", r => r.m3, r => r.a3), delta(r => r.m3, r => r.a3)]),
      // 2s / 3s mix: share of attempts (and of makes) that were 2s vs 3s, e.g. ".60/.40" (the two always add to 1)
      ...g("2s / 3s Mix", [mix("FGA", r => r.a2, A), mix("FGM", r => r.m2, M)]),
      ...g("Dunks", [cnt("DNK", r => r.dm)]),  // made dunks only
      ...(!firsts ? [] : g("Team's first", [first("Shot", "attempted", "fa"), first("Basket", "made", "fm"),
                                            first("3", "attempted", "f3a"), first("3", "made", "f3m")])),
    ];
  }

  /* Render a sortable stats table. rows: [{name (html), stats, cls, pin, sortName}]; pinned rows stay on top.
     Columns sharing a group get a header band and a divider on the left of the block. */
  function table(el, rows, opts = {}) {
    const cols = (opts.cols || columns());
    // Sort by a column key "group|label" (survives the Attempted/Made label swap) or "name"
    const key = c => `${c[6] || ""}|${c[0]}`;
    const state = el._sort || (el._sort = { col: opts.sortBy ?? "Games|MPG", dir: opts.sortBy === "name" ? 1 : -1 });
    const alias = { "Games|MPG": "Games|MIN", "Games|MIN": "Games|MPG", "Games|PPG": "Games|PTS", "Games|PTS": "Games|PPG" };
    if (!cols.some(c => key(c) === state.col) && alias[state.col]) state.col = alias[state.col];
    const ci = cols.findIndex(c => key(c) === state.col);
    const sorted = rows.filter(r => !r.pin).sort((a, b) => {
      if (ci < 0) return (a.sortName || "").localeCompare(b.sortName || "") * (state.col === "name" ? state.dir : 1);
      const d = (cols[ci][3](a.stats) - cols[ci][3](b.stats)) * state.dir;
      return d || (b.stats.gp - a.stats.gp);
    });
    const all = rows.filter(r => r.pin).concat(sorted, opts.tail || []);
    const starts = cols.map((c, i) => i === 0 || c[6] !== cols[i - 1][6]);
    const cls = (c, i) => `${c[5] || ""} ${starts[i] ? "gstart" : ""}`;
    let bands = "";
    if (cols.some(c => c[6])) {
      bands = `<tr class="bands"><th class="name-col"></th>`;
      cols.forEach((c, i) => {
        if (!starts[i]) return;
        let n = 1;
        while (i + n < cols.length && !starts[i + n]) n++;
        bands += `<th colspan="${n}" class="gstart ${c[5] || ""}">${esc(c[6] || "")}</th>`;
      });
      bands += "</tr>";
    }
    const head = `<thead>${bands}<tr><th class="name-col ${state.col === "name" ? "sorted" : ""}" data-col="name">${opts.nameLabel || "Player"}</th>${cols.map((c, i) =>
      `<th data-col="${esc(key(c))}" class="${cls(c, i)} ${state.col === key(c) ? "sorted" : ""}">${c[0]}${c[1] ? `<span class="sub">${c[1]}</span>` : ""}</th>`).join("")}</tr></thead>`;
    const box = r => (r.pick === undefined || !opts.picks ? ""
      : `<input type="checkbox" class="pick" data-e="${r.pick}" ${opts.picks.has(r.pick) ? "checked" : ""} title="Starting 5">`);
    const body = all.map(r => `<tr class="${r.cls || ""} ${opts.picks?.has(r.pick) ? "picked" : ""}"><td class="name-col">${box(r)}${r.name}</td>${cols.map((c, i) =>
      `<td class="${cls(c, i)}" ${c[4] ? `title="${esc(c[4](r.stats))}"` : ""}>${c[2](r.stats)}</td>`).join("")}</tr>`).join("");
    el.innerHTML = head + `<tbody>${body || `<tr><td class="muted" colspan="${cols.length + 1}">No games in this filter.</td></tr>`}</tbody>`;
    el.querySelectorAll("input.pick").forEach(cb => cb.onchange = () => opts.onPick(+cb.dataset.e, cb.checked));
    el.querySelectorAll("th[data-col]").forEach(th => th.onclick = () => {
      const c = th.dataset.col;
      state.dir = state.col === c ? -state.dir : (c === "name" ? 1 : -1);
      state.col = c;
      table(el, rows, opts);
    });
  }

  /* Starting 5: pre-ticked with the five who started the team's previous game in this page's set. */
  function defaultStarters(D, team) {
    const last = (D.teamGames[team] || []).at(-1);
    const out = new Set();
    const A = D.apps;
    for (let i = 0; i < A.length; i += APP_W) if (A[i] === last && A[i + 2] === team && A[i + 3]) out.add(D.espn[A[i + 1]]);
    for (const e of out) if (!D.current[team]?.has(e)) out.delete(e);  // traded away since
    return out;
  }

  /* Rescale the picked players' FG team share (FGA / team FGA in his games, same for FGM) to sum to 100%. */
  function applyS5(rows, picks, teamRow) {
    const picked = rows.filter(r => picks.has(r.pick));
    const sa = r => (r.stats.ta ? (r.stats.a2 + r.stats.a3) / r.stats.ta : 0);
    const sm = r => (r.stats.tm ? (r.stats.m2 + r.stats.m3) / r.stats.tm : 0);
    const ta = picked.reduce((x, r) => x + sa(r), 0), tm = picked.reduce((x, r) => x + sm(r), 0);
    for (const r of rows) {
      r.stats = { ...r.stats };
      if (picks.has(r.pick)) { r.stats.s5a = ta ? sa(r) / ta : 0; r.stats.s5m = tm ? sm(r) / tm : 0; }
      else { delete r.stats.s5a; delete r.stats.s5m; }
    }
    if (teamRow) teamRow.stats = { ...teamRow.stats, s5a: picked.length ? 1 : undefined, s5m: picked.length ? 1 : undefined };
  }

  /* The team's last game before `date` (YYYY-MM-DD) in the data: index, or -1. Uses every game in the file
     (regular + playoffs), since rest doesn't care about the game type. */
  function lastGameBefore(D, team, date) {
    let best = -1;
    for (let g = 0; g < D.games.length; g++) {
      if ((D.home[g] === team || D.away[g] === team) && D.games[g][1] < date && (best < 0 || D.games[g][1] >= D.games[best][1])) best = g;
    }
    return best;
  }

  function dayBefore(date) {
    const d = new Date(date + "T12:00:00Z");
    d.setUTCDate(d.getUTCDate() - 1);
    return d.toISOString().slice(0, 10);
  }

  /* "From XXX" for a player on `team`'s current roster who also played for another team this season
     (trade / signing). XXX = the team he played for most recently before. */
  function arrivedTag(D, e, team) {
    if (!D.current[team]?.has(e)) return "";
    const prior = (D.teamsOf.get(e) || []).filter(t => t !== team);
    if (!prior.length) return "";
    return ` <span class="tag new" title="Played for ${prior.map(t => esc(D.teams[t]?.abbr || "")).join(", ")} earlier this season">From ${esc(D.teams[prior.at(-1)]?.abbr || "")}</span>`;
  }

  function togglePick(picks, e, on) {
    if (on && picks.size >= 5) return false;  // max 5: the box is reset by the re-render
    on ? picks.add(e) : picks.delete(e);
    return true;
  }

  function nameCell(espn, extra = "") {
    const p = playerInfo(espn);
    const img = p[3] ? `<img class="hs" src="${esc(p[3])}" alt="" loading="lazy">` : `<span class="hs"></span>`;
    return `${img}<span class="pn">${esc(p[1])}</span> <span class="pos">${esc(p[2])}</span>${extra}`;
  }

  function teamCell(D, t, href = true) {
    const tm = D.teams[t] || { abbr: "?", name: "Unknown", logo: "" };
    const inner = `<img class="logo" src="${esc(tm.logo)}" alt="" loading="lazy"><span class="pn">${esc(tm.name)}</span>`;
    return href ? `<a href="${PG.home}teams/${tm.abbr}/">${inner}</a>` : inner;
  }

  const injuryBadge = inj => (inj ? ` <span class="badge ${esc(inj.status.toLowerCase())}" title="${esc(inj.detail)}">${esc(inj.status)}</span>` : "");

  // ---------------------------------------------------------------- pages
  async function pageGame() {
    const body = document.body;
    const away = +body.dataset.away, home = +body.dataset.home;
    const inj = JSON.parse(body.dataset.injuries || "{}");
    const D = await load(PG.season);
    const isOut = e => inj[e] && /out/i.test(inj[e].status);
    // Back-to-back and "missed last game": from each team's previous game before this one
    const gameDate = body.dataset.date;
    const prev = {}, playedPrev = {};
    for (const [side, team] of [["away", away], ["home", home]]) {
      prev[side] = lastGameBefore(D, team, gameDate);
      playedPrev[side] = new Set();
      const A = D.apps;
      for (let i = 0; i < A.length; i += APP_W) if (A[i] === prev[side] && A[i + 2] === team) playedPrev[side].add(D.espn[A[i + 1]]);
      const el = document.getElementById(`b2b-${side}`);
      if (el && prev[side] >= 0 && D.games[prev[side]][1] === dayBefore(gameDate)) {
        const o = oppOf(D, prev[side], team);
        el.innerHTML = `<span class="tag b2b" title="Played ${esc(D.teams[o]?.abbr || "")} on ${D.games[prev[side]][1]}">Back-to-back</span>`;
      }
    }
    const picks = { away: defaultStarters(D, away), home: defaultStarters(D, home) };
    const jumperPick = { away: null, home: null };  // dropdown choice; null = likely jumper

    const render = async () => {
      const ctx = [D];  // this season only

      // Tip-off: each team's record in the window, its likely jumper (most jumps in its last 10 games,
      // skipping anyone listed Out), and the head-to-head between the two likely jumpers.
      // Default jumper = whoever jumped for the team in its previous game (like the pre-ticked starting five).
      // If that game has no recorded tip, the latest game that does; if he's left the team, most tips in the last 10.
      const likelyJumper = team => {
        const games = D.teamGames[team] || [];
        const T = D.tips;
        for (let k = games.length - 1; k >= 0; k--) {
          for (let i = 0; i < T.length; i += TIP_W) {
            if (T[i] !== games[k]) continue;
            const p = T[i + 2] === team ? T[i + 1] : T[i + 4] === team ? T[i + 3] : -1;
            if (p >= 0 && D.current[team]?.has(D.espn[p])) return D.espn[p];
          }
        }
        const recent = new Set(lastN(games, 10));
        const counts = [...jumperStats(D, (g, t, p) => t === team && recent.has(g) && D.current[team]?.has(D.espn[p])).values()];
        counts.sort((a, b) => b.jumps - a.jumps || (b.log.at(-1)?.g ?? -1) - (a.log.at(-1)?.g ?? -1));
        return counts[0] && counts[0].espn;
      };
      const likely = { away: likelyJumper(away), home: likelyJumper(home) };
      const ja = jumperPick.away ?? likely.away, jh = jumperPick.home ?? likely.home;
      // Season opening-tip record per player (any team), for the dropdown labels
      const seasonTips = jumperStats(D, () => true);
      const jumperSelect = (side, team, je) => {
        const roster = [...(D.current[team] || [])];
        const rec = e => seasonTips.get(e);
        roster.sort((a, b) => (rec(b)?.jumps || 0) - (rec(a)?.jumps || 0) || playerInfo(a)[1].localeCompare(playerInfo(b)[1]));
        const opt = e => {
          const r = rec(e), out = inj[e] && /out/i.test(inj[e].status);
          const lab = `${playerInfo(e)[1]}${r ? ` (${r.wins}/${r.jumps})` : ""}${e === likely[side] ? " · last game" : ""}${out ? " · OUT" : ""}`;
          return `<option value="${e}" ${e === je ? "selected" : ""}>${esc(lab)}</option>`;
        };
        return `<select class="jumper-select" data-side="${side}">${je ? "" : `<option value="">Pick a jumper</option>`}${roster.map(opt).join("")}</select>`;
      };
      const cards = [];
      for (const [team, opp, je, side] of [[away, home, ja, "away"], [home, away, jh, "home"]]) {
        let tot = emptyTeam();
        let jr = null;
        for (const d of ctx) {
          const games = F.games === "opp" ? (d.teamGames[team] || []).filter(g => oppOf(d, g, team) === opp)
                                          : lastN(d.teamGames[team] || [], num(F.games));
          teamStats(d, team, games, tot);
          if (je) {
            const set = new Set(games);
            const m = jumperStats(d, (g, t, p) => set.has(g) && d.espn[p] === je);
            const r = m.get(je);
            if (r) jr = jr ? { ...jr, jumps: jr.jumps + r.jumps, wins: jr.wins + r.wins, log: jr.log.concat(r.log) } : r;
          }
        }
        const tm = D.teams[team];
        cards.push(`<div class="tip-card"><div class="tc-head"><img class="logo" src="${esc(tm.logo)}" alt="">${esc(tm.abbr)}</div>
          <div class="tc-big">${pct(tot.tipWins, tot.tips)}</div><div class="muted">team tips won · ${tot.tipWins} of ${tot.tips}</div>
          <div class="tc-row"><span>${je && je !== likely[side] ? "Jumper (picked)" : "Jumper (last game)"}</span>${jumperSelect(side, team, je)}</div>
          ${je ? `${inj[je] ? `<div class="tc-row"><span>Status</span>${injuryBadge(inj[je])}</div>` : ""}
          <div class="tc-row"><span>His record</span><span>${jr ? `${jr.wins}/${jr.jumps} · ${pct(jr.wins, jr.jumps)}` : (seasonTips.get(je) ? "no jumps in filter" : "no opening tips this season")}</span></div>
          ${jr ? `<div class="tc-row"><span>Last 5</span><span class="streak">${jr.log.slice(-5).map(x =>
            `<i class="${x.w ? "w" : "l"}" title="${x.date} vs ${esc(playerInfo(x.vs)[1])}">${x.w ? "W" : "L"}</i>`).join("")}</span></div>` : ""}` : ""}
          <div class="tc-row"><span>Scored first</span><span>${pct(tot.fm, tot.firstGames)} <span class="muted">(${tot.fm}/${tot.firstGames})</span></span></div>
          <div class="tc-row"><span>Hit first 3</span><span>${pct(tot.f3m, tot.firstGames)} <span class="muted">(${tot.f3m}/${tot.firstGames})</span></span></div>
        </div>`);
      }
      // Head-to-head between the two likely jumpers, every season loaded
      let h2h = "";
      if (ja && jh) {
        let w = 0, n = 0;
        for (const d of Object.values(loaded)) {
          const T = d.tips;
          for (let i = 0; i < T.length; i += TIP_W) {
            const a = d.espn[T[i + 1]], b = d.espn[T[i + 3]];
            if (!T[i + 5] || !d.on[T[i]] || !((a === ja && b === jh) || (a === jh && b === ja))) continue;
            n++;
            const jaTeam = a === ja ? T[i + 2] : T[i + 4];
            if (T[i + 5] === jaTeam) w++;
          }
        }
        h2h = `<div class="tip-card h2h"><div class="tc-head">Head to head</div>
          <div class="tc-big">${n ? `${w}–${n - w}` : "–"}</div>
          <div class="muted">${esc(playerInfo(ja)[1])} vs ${esc(playerInfo(jh)[1])}${n ? "" : ": never jumped against each other"}</div>
          <div class="muted small">This season</div></div>`;
      }
      const tipEl = document.getElementById("tip-cards");
      tipEl.innerHTML = cards[0] + h2h + cards[1];
      tipEl.querySelectorAll(".jumper-select").forEach(sel => sel.onchange = () => {
        const v = +sel.value || null;
        jumperPick[sel.dataset.side] = v === likely[sel.dataset.side] ? null : v;
        render();
      });

      // Players: the current roster (ESPN). Stats count only games for this team.
      for (const [side, team, opp] of [["away", away, home], ["home", home, away]]) {
        const roster = new Set(D.current[team] || []);
        const stats = new Map();
        const teamTot = emptyTeam();
        for (const d of ctx) {
          if (F.games === "opp") {
            // vs Opponent: the player's games against that team this season, whoever he played for
            playerStats(d, (g, t, p) => roster.has(d.espn[p]) && oppOf(d, g, t) === opp, stats);
            teamStats(d, team, (d.teamGames[team] || []).filter(g => oppOf(d, g, team) === opp), teamTot);
          } else {
            const set = new Set(lastN(d.teamGames[team] || [], num(F.games)));
            playerStats(d, (g, t) => t === team && set.has(g), stats);
            teamStats(d, team, [...set], teamTot);
          }
        }
        const base = playerStats(D, (g, t) => t === team), teamBase = teamStats(D, team, D.teamGames[team] || []);
        const rows = [...roster].map(e => {
          const s = { ...(stats.get(e) || emptyStats()), base: base.get(e) };
          const out = inj[e] && /out/i.test(inj[e].status);
          // "Missed last game": on the roster this season but not in the team's previous game's box score
          const dnp = prev[side] >= 0 && !playedPrev[side].has(e)
            ? ` <span class="tag dnp" title="Did not play ${D.games[prev[side]][1]}">DNP last game</span>` : "";
          const from = arrivedTag(D, e, team);
          return { name: nameCell(e, injuryBadge(inj[e]) + from + (from ? "" : dnp)), stats: s, cls: out ? "out" : "", out, pick: e, from };
        }).filter(r => r.stats.gp > 0 || r.out || r.from);
        const live = rows;  // Out players stay in MPG order, faded and badged
        const tm = D.teams[team];
        const teamRow = { pin: true, cls: "team-row", name: `<img class="logo" src="${esc(tm.logo)}" alt=""><span class="pn">${esc(tm.abbr)} team</span>`, stats: { ...teamTot, gs: "", isTeam: true, base: teamBase } };
        applyS5(rows, picks[side], teamRow);
        live.unshift(teamRow);
        table(document.getElementById(`players-${side}`), live, {
          cols: columns({ starters: true }),
          picks: picks[side], onPick: (e, on) => { togglePick(picks[side], e, on); render(); } });
      }
    };
    initFilters(render);
    render();
  }

  async function pageTeams() {
    const D = await load(PG.season);
    const render = () => {
      const rows = Object.keys(D.teams).map(Number).filter(t => D.teamGames[t]).map(t => {
        const s = teamStats(D, t, lastN(D.teamGames[t], num(F.games)));
        return { name: teamCell(D, t), sortName: D.teams[t].name, stats: { ...s, gs: "", base: teamStats(D, t, D.teamGames[t]) } };
      });
      const cols = columns({ share: false, gs: false, firsts: false });
      cols.push(F.view === "total"
        ? ["Won", "of tips", r => `${r.tipWins}/${r.tips}`, r => r.tipWins, null, "", "Tip-offs"]
        : ["Won", "", r => pct(r.tipWins, r.tips), r => (r.tips ? r.tipWins / r.tips : -1), r => `${r.tipWins} of ${r.tips}`, "", "Tip-offs"]);
      table(document.getElementById("teams-table"), rows, { cols, nameLabel: "Team", sortBy: "name" });
    };
    initFilters(render);
    render();
  }

  async function pageTeam() {
    const team = +document.body.dataset.team;
    const D = await load(PG.season);
    const picks = defaultStarters(D, team);
    const render = () => {
      const games = lastN(D.teamGames[team] || [], num(F.games));
      const set = new Set(games);
      const stats = playerStats(D, (g, t) => t === team && set.has(g));
      const teamTot = teamStats(D, team, games);
      const base = playerStats(D, (g, t) => t === team), teamBase = teamStats(D, team, D.teamGames[team] || []);
      const cur = D.current[team] || new Set();
      const rows = [...cur].map(e => [e, stats.get(e) || emptyStats()]).filter(([e, s]) => s.gp > 0 || arrivedTag(D, e, team))
        .map(([e, s]) => ({ name: nameCell(e, arrivedTag(D, e, team)), stats: { ...s, base: base.get(e) }, pick: e }));
      const former = [...stats.entries()].filter(([e, s]) => s.gp > 0 && !cur.has(e)).map(([e, s]) => ({
        name: nameCell(e, ` <span class="tag dnp">Now ${esc(D.teams[D.teamNow(e)]?.abbr || "elsewhere")}</span>`), stats: { ...s, base: base.get(e) }, cls: "out former" }));
      const tm = D.teams[team];
      const teamRow = { pin: true, cls: "team-row", name: `<img class="logo" src="${esc(tm.logo)}" alt=""><span class="pn">${esc(tm.abbr)} team</span>`, stats: { ...teamTot, gs: "", isTeam: true, base: teamBase } };
      applyS5(rows, picks, teamRow);
      rows.unshift(teamRow);
      table(document.getElementById("players-team"), rows, {
        cols: columns({ starters: true }), tail: former, picks, onPick: (e, on) => { togglePick(picks, e, on); render(); } });

      const jumpers = jumperStats(D, (g, t) => t === team && set.has(g));
      document.getElementById("tip-cards").innerHTML = `<div class="tip-card"><div class="tc-head">${esc(tm.abbr)} tip-offs</div>
        <div class="tc-big">${pct(teamTot.tipWins, teamTot.tips)}</div><div class="muted">won · ${teamTot.tipWins} of ${teamTot.tips}</div></div>`;
      jumperTable(D, document.getElementById("jumpers-table"), [...jumpers.values()]);
    };
    initFilters(render);
    render();
  }

  async function pagePlayoffs() {
    const D = await load(PG.season);
    const log = document.getElementById("playoff-games");
    const games = D.games.map((g, i) => i).filter(i => D.on[i]);
    log.innerHTML = games.length
      ? games.slice().reverse().map(i => {
          const [, date, home, away] = D.games[i];
          const t = id => D.teams[id] || { abbr: "?", logo: "" };
          return `<div class="po-game"><span class="po-kind k${D.kind[i]}">${KIND_LABEL[D.kind[i]]}</span>
            <span class="muted">${date}</span>
            <span><img class="logo" src="${esc(t(away).logo)}" alt="">${esc(t(away).abbr)} @ <img class="logo" src="${esc(t(home).logo)}" alt="">${esc(t(home).abbr)}</span></div>`;
        }).join("")
      : `<p class="muted">No playoff games yet this season.</p>`;
    const sel = document.getElementById("team-select");
    Object.keys(D.teamGames).map(Number).sort((a, b) => D.teams[a].name.localeCompare(D.teams[b].name))
      .forEach(id => sel.insertAdjacentHTML("beforeend", `<option value="${id}">${esc(D.teams[id].name)}</option>`));
    const render = () => {
      // Teams that played in the set
      const trows = Object.keys(D.teamGames).map(Number).map(t => ({
        name: teamCell(D, t), sortName: D.teams[t].name, stats: { ...teamStats(D, t, lastN(D.teamGames[t], num(F.games))), gs: "", base: teamStats(D, t, D.teamGames[t]) } }));
      const cols = columns({ share: false, gs: false, firsts: false });
      table(document.getElementById("teams-table"), trows, { cols, nameLabel: "Team", sortBy: "name" });
      // Players: each player's last N games in the set
      const n = num(F.games), team = +sel.value;
      const recent = new Map();
      for (const [p, gs] of D.playerGames) recent.set(p, new Set(lastN(gs, n)));
      const stats = playerStats(D, (g, t, p) => recent.get(p)?.has(g) && (!team || t === team));
      const base = playerStats(D, (g, t) => !team || t === team);
      const prow = [...stats.entries()].filter(([, s]) => s.gp > 0).map(([e, s]) => ({
        name: nameCell(e, ` <span class="pos">${esc(D.teams[D.players[D.byEspn.get(e)][4]]?.abbr || "")}</span>`), stats: { ...s, base: base.get(e) } }));
      table(document.getElementById("players-all"), prow);
      jumperTable(D, document.getElementById("jumpers-table"),
        [...jumperStats(D, (g, t) => !team || t === team).values()]);
    };
    sel.addEventListener("input", render);
    initFilters(render);
    render();
  }

  function jumperTable(D, el, rows) {
    const cols = [
      ["Jumps", "", r => r.jumps, r => r.jumps],
      ["Won", "", r => r.wins, r => r.wins],
      ["Win %", "", r => pct(r.wins, r.jumps), r => (r.jumps ? r.wins / r.jumps : -1)],
      ["Home", "", r => `${r.home[0]}/${r.home[1]}`, r => (r.home[1] ? r.home[0] / r.home[1] : -1)],
      ["Away", "", r => `${r.away[0]}/${r.away[1]}`, r => (r.away[1] ? r.away[0] / r.away[1] : -1)],
      ["Last 5", "", r => `<span class="streak">${r.log.slice(-5).map(x =>
        `<i class="${x.w ? "w" : "l"}" title="${x.date} vs ${esc(D.teams[x.opp]?.abbr || "")} (${esc(playerInfo(x.vs)[1])})">${x.w ? "W" : "L"}</i>`).join("")}</span>`, r => r.log.slice(-5).reduce((a, x) => a + x.w, 0)],
      ["Last tip", "", r => r.log.at(-1)?.date || "", r => r.log.at(-1)?.g ?? -1],
    ];
    const data = rows.map(r => ({ name: nameCell(r.espn, ` <span class="pos">${esc(D.teams[r.team]?.abbr || "")}</span>`),
                                  stats: { ...r, gp: r.jumps } }));
    table(el, data, { cols, sortBy: "|Jumps" });
  }

  async function pagePlayers() {
    const D = await load(PG.season);
    const sel = document.getElementById("team-select");
    Object.entries(D.teams).sort((a, b) => a[1].name.localeCompare(b[1].name))
      .forEach(([id, t]) => sel.insertAdjacentHTML("beforeend", `<option value="${id}">${esc(t.name)}</option>`));
    const search = document.getElementById("search"), minGp = document.getElementById("min-gp");
    const render = () => {
      const n = num(F.games);
      const recent = new Map();  // player index -> Set of his last N games
      for (const [p, gs] of D.playerGames) recent.set(p, new Set(lastN(gs, n)));
      const stats = playerStats(D, (g, t, p) => recent.get(p)?.has(g));
      const base = playerStats(D, () => true);
      const q = search.value.trim().toLowerCase(), team = +sel.value;
      const need = Math.min(+minGp.value || 1, n === "season" ? Infinity : n);
      const rows = [...stats.entries()].filter(([e, s]) => {
        const p = D.players[D.byEspn.get(e)];
        return s.gp >= need && (!q || p[1].toLowerCase().includes(q)) && (!team || p[4] === team);
      }).map(([e, s]) => ({ name: nameCell(e, ` <span class="pos">${esc(D.teams[D.players[D.byEspn.get(e)][4]]?.abbr || "")}</span>`), stats: { ...s, base: base.get(e) } }));
      table(document.getElementById("players-all"), rows);

      // Tip-offs: each jumper's last N jumps
      const all = jumperStats(D, () => true);
      const jr = [...all.values()].map(r => {
        if (n === "season") return r;
        const log = r.log.slice(-n), keep = new Set(log.map(x => x.g));
        return jumperStats(D, (g, t, p) => D.espn[p] === r.espn && keep.has(g)).get(r.espn);
      }).filter(r => r && (!team || r.team === team) && (!q || playerInfo(r.espn)[1].toLowerCase().includes(q)));
      jumperTable(D, document.getElementById("jumpers-table"), jr);
    };
    [search, sel, minGp].forEach(el => el.addEventListener("input", render));
    initFilters(render);
    render();
  }

  function localTimes() {
    document.querySelectorAll("[data-utc]").forEach(el => {
      const d = new Date(el.dataset.utc);
      if (!isNaN(d) && /\d{1,2}:\d{2}/.test(el.textContent))
        el.textContent = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    });
    // Today page: mark the visitor's actual date (the build may run hours earlier)
    const t = new Date(), iso = new Date(t.getTime() - t.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    // Hide days already over for the visitor (if the last build ran yesterday, its "today" is now yesterday)
    document.querySelectorAll(".day").forEach(s => { s.classList.toggle("is-today", s.dataset.date === iso); s.hidden = s.dataset.date < iso; });
  }

  document.addEventListener("DOMContentLoaded", () => {
    localTimes();
    const page = document.body.dataset.page;
    ({ game: pageGame, teams: pageTeams, team: pageTeam, players: pagePlayers, playoffs: pagePlayoffs }[page] || (() => {}))();
  });
})();
