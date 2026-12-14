/* NBA Pregame Stats: every number on the site is computed here, in the browser, from
   data/season-YYYY.json (see pregame/export.py for the layout). That keeps every filter
   combination available without the build writing a page for each one.

   Filters (shared by all pages, remembered in localStorage):
     games: season | 10 | 5 | 1 | opp   (team pages: the team's last N games; Players tab: the player's
                                         last N games played; opp: games vs today's opponent, game page only)
     half:  full | 1 | 2
     poss:  1 | 5 | 10 | all            (the team's first N possessions of the half; with "Full game" that
                                         means the first N of the game)
     mode:  att | made                  (shot counts and "firsts" use attempts or makes)
*/
(function () {
  "use strict";

  // ---------------------------------------------------------------- data loading / indexing
  const SHOT_W = 9, APP_W = 4, FIRST_W = 7, GFIRST_W = 6, TIP_W = 6;
  const cache = {};     // season -> promise of indexed data
  const loaded = {};    // season -> indexed data, once fetched

  function load(season) {
    cache[season] ||= fetch(`${PG.base}/data/season-${season}.json`).then(r => r.json()).then(index)
      .then(D => (loaded[season] = D));
    return cache[season];
  }

  function index(D) {
    const nG = D.games.length;
    D.home = new Int32Array(nG); D.away = new Int32Array(nG);
    D.games.forEach((g, i) => { D.home[i] = g[2]; D.away[i] = g[3]; });
    D.espn = D.players.map(p => p[0]);
    D.byEspn = new Map(D.espn.map((e, i) => [e, i]));
    D.teamGames = {};                 // team id -> game indexes, oldest first
    for (let g = 0; g < nG; g++) for (const t of [D.home[g], D.away[g]]) (D.teamGames[t] ||= []).push(g);
    D.playerGames = new Map();        // player index -> game indexes played, oldest first
    D.roster = {};                    // team id -> Set of player indexes who played for it
    const A = D.apps;
    for (let i = 0; i < A.length; i += APP_W) {
      const g = A[i], p = A[i + 1], t = A[i + 2];
      if (!D.playerGames.has(p)) D.playerGames.set(p, []);
      D.playerGames.get(p).push(g);
      (D.roster[t] ||= new Set()).add(p);
    }
    for (const v of D.playerGames.values()) v.sort((a, b) => a - b);
    return D;
  }

  const oppOf = (D, g, t) => (D.home[g] === t ? D.away[g] : D.home[g]);
  const lastN = (arr, n) => (n === "season" ? arr : arr.slice(-n));

  // ---------------------------------------------------------------- filters
  const DEFAULTS = { games: "season", oppSeasons: "1", half: "full", poss: "all", mode: "att" };
  const F = Object.assign({}, DEFAULTS, JSON.parse(localStorage.getItem("pg-filters") || "{}"));
  const num = v => (v === "season" || v === "all" || v === "opp" || v === "full" ? v : +v);

  function shotFilter() {
    const halves = F.half === "full" ? (F.poss === "all" ? [1, 2] : [1]) : [+F.half];
    const maxBucket = { 1: 0, 5: 1, 10: 2, all: 3 }[F.poss];
    return { h1: halves.includes(1), h2: halves.includes(2), maxBucket, scope: F.half === "2" ? 2 : 1 };
  }

  function describe() {
    const g = { season: "the whole season", 10: "the last 10 games", 5: "the last 5 games", 1: "the last game",
                opp: `games vs the opponent (${F.oppSeasons === "1" ? "this season" : "last " + F.oppSeasons + " seasons"})` }[F.games];
    let part;
    if (F.poss === "all") part = { full: "the full game", 1: "the 1st half", 2: "the 2nd half" }[F.half];
    else {
      const n = F.poss === "1" ? "first possession" : `first ${F.poss} possessions`;
      part = `each team's ${n} of the ${F.half === "2" ? "2nd half" : "game"}`;
    }
    const first = F.mode === "att" ? "first shot / first 3 attempted" : "first basket / first 3 made";
    return `Shots in ${part}, over ${g}. ${cap(first)}: who had the team's ${F.half === "2" ? "first of the 2nd half" : "first of the game"} (% of games played).`;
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
      const os = bar.querySelector(".opp-seasons");
      if (os) os.hidden = F.games !== "opp";
      const note = document.getElementById("filter-note");
      if (note) note.textContent = describe();
    };
    bar.addEventListener("click", e => {
      const b = e.target.closest("button");
      if (!b) return;
      F[b.closest(".seg").dataset.filter] = b.dataset.v;
      localStorage.setItem("pg-filters", JSON.stringify(F));
      paint();
      onChange();
    });
    paint();
  }

  // ---------------------------------------------------------------- aggregation
  /* Player stats in one season. keep(g, t, p) decides which player-games count.
     Returns Map espn id -> stats (merge seasons with addInto). */
  function playerStats(D, keep, out = new Map()) {
    const sf = shotFilter();
    const S = D.shots, teamTot = new Map();
    const get = e => {
      if (!out.has(e)) out.set(e, { gp: 0, gs: 0, a2: 0, m2: 0, a3: 0, m3: 0, ta: 0, tm: 0,
                                    fa: 0, fm: 0, f3a: 0, f3m: 0 });
      return out.get(e);
    };
    for (let i = 0; i < S.length; i += SHOT_W) {
      const h = S[i + 3];
      if (S[i + 4] > sf.maxBucket || (h === 1 ? !sf.h1 : !sf.h2)) continue;
      const g = S[i], p = S[i + 1], t = S[i + 2];
      const k = g * 100000 + t;
      let tt = teamTot.get(k);
      if (!tt) teamTot.set(k, tt = [0, 0]);
      tt[0] += S[i + 5] + S[i + 7]; tt[1] += S[i + 6] + S[i + 8];
      if (!keep(g, t, p)) continue;
      const r = get(D.espn[p]);
      r.a2 += S[i + 5]; r.m2 += S[i + 6]; r.a3 += S[i + 7]; r.m3 += S[i + 8];
    }
    const A = D.apps;
    for (let i = 0; i < A.length; i += APP_W) {
      const g = A[i], p = A[i + 1], t = A[i + 2];
      if (!keep(g, t, p)) continue;
      const r = get(D.espn[p]);
      r.gp++; r.gs += A[i + 3];
      const tt = teamTot.get(g * 100000 + t);
      if (tt) { r.ta += tt[0]; r.tm += tt[1]; }
    }
    const Fs = D.firsts;
    for (let i = 0; i < Fs.length; i += FIRST_W) {
      if (Fs[i + 2] !== sf.scope) continue;
      const g = Fs[i], t = Fs[i + 1];
      ["fa", "fm", "f3a", "f3m"].forEach((key, j) => {
        const p = Fs[i + 3 + j];
        if (p >= 0 && keep(g, t, p)) get(D.espn[p])[key]++;
      });
    }
    return out;
  }

  /* Team totals over a set of (game, team) pairs: shots, how often the team had the game's first
     shot / make / 3, and the opening tip. */
  function teamStats(D, team, games, out) {
    const sf = shotFilter();
    out ||= { gp: 0, a2: 0, m2: 0, a3: 0, m3: 0, fa: 0, fm: 0, f3a: 0, f3m: 0, firstGames: 0, tips: 0, tipWins: 0 };
    const set = new Set(games);
    out.gp += set.size;
    const S = D.shots;
    for (let i = 0; i < S.length; i += SHOT_W) {
      if (S[i + 2] !== team || !set.has(S[i])) continue;
      const h = S[i + 3];
      if (S[i + 4] > sf.maxBucket || (h === 1 ? !sf.h1 : !sf.h2)) continue;
      out.a2 += S[i + 5]; out.m2 += S[i + 6]; out.a3 += S[i + 7]; out.m3 += S[i + 8];
    }
    const G = D.gfirst;
    for (let i = 0; i < G.length; i += GFIRST_W) {
      if (G[i + 1] !== sf.scope || !set.has(G[i])) continue;
      out.firstGames++;
      if (G[i + 2] === team) out.fa++;
      if (G[i + 3] === team) out.fm++;
      if (G[i + 4] === team) out.f3a++;
      if (G[i + 5] === team) out.f3m++;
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
      if (!won) continue;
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

  // Columns: [label, sub-label, value fn, sort key fn, title fn]
  function columns() {
    const att = F.mode === "att";
    const A = r => r.a2 + r.a3, M = r => r.m2 + r.m3;
    const vol = att ? A : M;
    const v2 = att ? (r => r.a2) : (r => r.m2), v3 = att ? (r => r.a3) : (r => r.m3);
    const fShot = att ? "fa" : "fm", f3 = att ? "f3a" : "f3m";
    const firstDen = r => r.firstGames ?? r.gp;
    return [
      ["GP", "", r => r.gp, r => r.gp],
      ["GS", "", r => r.gs ?? "", r => r.gs ?? 0],
      [att ? "FGA" : "FGM", "per game", r => per(vol(r), r.gp), r => (r.gp ? vol(r) / r.gp : -1)],
      ["2s", att ? "of FGA" : "of FGM", r => pct(v2(r), vol(r)), r => (vol(r) ? v2(r) / vol(r) : -1), r => `${v2(r)} of ${vol(r)}`],
      ["3s", att ? "of FGA" : "of FGM", r => pct(v3(r), vol(r)), r => (vol(r) ? v3(r) / vol(r) : -1), r => `${v3(r)} of ${vol(r)}`],
      ["FG%", "", r => pct(M(r), A(r)), r => (A(r) ? M(r) / A(r) : -1), r => `${M(r)}/${A(r)}`],
      ["2P%", "", r => pct(r.m2, r.a2), r => (r.a2 ? r.m2 / r.a2 : -1), r => `${r.m2}/${r.a2}`],
      ["3P%", "", r => pct(r.m3, r.a3), r => (r.a3 ? r.m3 / r.a3 : -1), r => `${r.m3}/${r.a3}`],
      ["Team share", att ? "of team FGA" : "of team FGM", r => (r.ta === undefined ? "" : pct(vol(r), att ? r.ta : r.tm)),
        r => { const d = att ? r.ta : r.tm; return d ? vol(r) / d : -1; }, r => (r.ta === undefined ? "" : `${vol(r)} of ${att ? r.ta : r.tm}`)],
      [att ? "First shot" : "First basket", "team's first", r => pct(r[fShot], firstDen(r)), r => (firstDen(r) ? r[fShot] / firstDen(r) : -1),
        r => `${r[fShot]} of ${firstDen(r)} games`, "first"],
      [att ? "First 3 att" : "First 3 made", "team's first", r => pct(r[f3], firstDen(r)), r => (firstDen(r) ? r[f3] / firstDen(r) : -1),
        r => `${r[f3]} of ${firstDen(r)} games`, "first"],
    ];
  }

  /* Render a sortable stats table. rows: [{key, name (html), stats, cls, pin}]; pinned rows stay on top. */
  function table(el, rows, opts = {}) {
    const cols = (opts.cols || columns());
    const state = el._sort || (el._sort = { col: opts.sortCol ?? 8, dir: -1 });
    const sorted = rows.filter(r => !r.pin).sort((a, b) => {
      const d = (cols[state.col][3](a.stats) - cols[state.col][3](b.stats)) * state.dir;
      return d || (b.stats.gp - a.stats.gp);
    });
    const all = rows.filter(r => r.pin).concat(sorted, opts.tail || []);
    const head = `<thead><tr><th class="name-col">${opts.nameLabel || "Player"}</th>${cols.map((c, i) =>
      `<th data-col="${i}" class="${c[5] || ""} ${state.col === i ? "sorted" : ""}">${c[0]}${c[1] ? `<span class="sub">${c[1]}</span>` : ""}</th>`).join("")}</tr></thead>`;
    const body = all.map(r => `<tr class="${r.cls || ""}"><td class="name-col">${r.name}</td>${cols.map(c =>
      `<td class="${c[5] || ""}" ${c[4] ? `title="${esc(c[4](r.stats))}"` : ""}>${c[2](r.stats)}</td>`).join("")}</tr>`).join("");
    el.innerHTML = head + `<tbody>${body || `<tr><td class="muted" colspan="${cols.length + 1}">No games in this filter.</td></tr>`}</tbody>`;
    el.querySelectorAll("th[data-col]").forEach(th => th.onclick = () => {
      const c = +th.dataset.col;
      state.dir = state.col === c ? -state.dir : -1;
      state.col = c;
      table(el, rows, opts);
    });
  }

  function nameCell(espn, extra = "") {
    const p = playerInfo(espn);
    const img = p[3] ? `<img class="hs" src="${esc(p[3])}" alt="" loading="lazy">` : `<span class="hs"></span>`;
    return `${img}<span class="pn">${esc(p[1])}</span> <span class="pos">${esc(p[2])}</span>${extra}`;
  }

  function teamCell(D, t, href = true) {
    const tm = D.teams[t] || { abbr: "?", name: "Unknown", logo: "" };
    const inner = `<img class="logo" src="${esc(tm.logo)}" alt="" loading="lazy"><span class="pn">${esc(tm.name)}</span>`;
    return href ? `<a href="${PG.base}/teams/${tm.abbr}/">${inner}</a>` : inner;
  }

  const injuryBadge = inj => (inj ? ` <span class="badge ${esc(inj.status.toLowerCase())}" title="${esc(inj.detail)}">${esc(inj.status)}</span>` : "");

  // ---------------------------------------------------------------- pages
  async function pageGame() {
    const body = document.body;
    const away = +body.dataset.away, home = +body.dataset.home;
    const inj = JSON.parse(body.dataset.injuries || "{}");
    const D = await load(PG.season);

    const render = async () => {
      let seasons = [PG.season];
      if (F.games === "opp") {
        seasons = PG.seasons.slice(-(+F.oppSeasons));
        await Promise.all(seasons.map(load));
      }
      const ctx = seasons.map(s => loaded[s]);

      // Tip-off: each team's record in the window, its likely jumper (most jumps in its last 10 games,
      // skipping anyone listed Out), and the head-to-head between the two likely jumpers.
      const likelyJumper = team => {
        const recent = new Set(lastN(D.teamGames[team] || [], 10));
        const counts = jumperStats(D, (g, t) => t === team && recent.has(g));
        const ok = [...counts.values()].filter(r => !(inj[r.espn] && /out/i.test(inj[r.espn].status)));
        ok.sort((a, b) => b.jumps - a.jumps);
        return ok[0] && ok[0].espn;
      };
      const ja = likelyJumper(away), jh = likelyJumper(home);
      const cards = [];
      for (const [team, opp, je, label] of [[away, home, ja, "away"], [home, away, jh, "home"]]) {
        let tot = { tips: 0, tipWins: 0, gp: 0, a2: 0, m2: 0, a3: 0, m3: 0, fa: 0, fm: 0, f3a: 0, f3m: 0, firstGames: 0 };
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
          ${je ? `<div class="tc-row"><span>Likely jumper</span><b>${esc(playerInfo(je)[1])}</b>${injuryBadge(inj[je])}</div>
          <div class="tc-row"><span>His record</span><span>${jr ? `${jr.wins}/${jr.jumps} · ${pct(jr.wins, jr.jumps)}` : "no jumps in filter"}</span></div>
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
            if (!T[i + 5] || !((a === ja && b === jh) || (a === jh && b === ja))) continue;
            n++;
            const jaTeam = a === ja ? T[i + 2] : T[i + 4];
            if (T[i + 5] === jaTeam) w++;
          }
        }
        h2h = `<div class="tip-card h2h"><div class="tc-head">Head to head</div>
          <div class="tc-big">${n ? `${w}–${n - w}` : "–"}</div>
          <div class="muted">${esc(playerInfo(ja)[1])} vs ${esc(playerInfo(jh)[1])}${n ? "" : ": never jumped against each other"}</div>
          <div class="muted small">Seasons loaded: ${Object.keys(loaded).map(s => (s - 1) + "-" + String(s).slice(2)).join(", ")}${F.games === "opp" ? "" : " (pick vs Opponent to add older seasons)"}</div></div>`;
      }
      document.getElementById("tip-cards").innerHTML = cards[0] + h2h + cards[1];

      // Players: everyone who has played for the team this season
      for (const [side, team, opp] of [["away", away, home], ["home", home, away]]) {
        const roster = new Set([...(D.roster[team] || [])].map(p => D.espn[p]));
        const stats = new Map();
        const teamTot = { tips: 0, tipWins: 0, gp: 0, a2: 0, m2: 0, a3: 0, m3: 0, fa: 0, fm: 0, f3a: 0, f3m: 0, firstGames: 0 };
        for (const d of ctx) {
          if (F.games === "opp") {
            // vs Opponent: the player's games against that team, whoever he played for
            playerStats(d, (g, t, p) => roster.has(d.espn[p]) && oppOf(d, g, t) === opp, stats);
            teamStats(d, team, (d.teamGames[team] || []).filter(g => oppOf(d, g, team) === opp), teamTot);
          } else {
            const set = new Set(lastN(d.teamGames[team] || [], num(F.games)));
            playerStats(d, (g, t) => t === team && set.has(g), stats);
            teamStats(d, team, [...set], teamTot);
          }
        }
        const rows = [...roster].map(e => {
          const s = stats.get(e) || { gp: 0, gs: 0, a2: 0, m2: 0, a3: 0, m3: 0, ta: 0, tm: 0, fa: 0, fm: 0, f3a: 0, f3m: 0 };
          const out = inj[e] && /out/i.test(inj[e].status);
          return { name: nameCell(e, injuryBadge(inj[e])), stats: s, cls: out ? "out" : "", out };
        }).filter(r => r.stats.gp > 0 || r.out);
        const live = rows.filter(r => !r.out), outs = rows.filter(r => r.out);
        const tm = D.teams[team];
        live.unshift({ pin: true, cls: "team-row", name: `<img class="logo" src="${esc(tm.logo)}" alt=""><span class="pn">${esc(tm.abbr)} team</span>
          <span class="pos">first = beat ${esc(D.teams[opp]?.abbr)}'s side to it</span>`, stats: { ...teamTot, gs: "" } });
        table(document.getElementById(`players-${side}`), live, { tail: outs.sort((a, b) => b.stats.gp - a.stats.gp) });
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
        return { name: teamCell(D, t), stats: { ...s, gs: "" } };
      });
      const cols = columns().filter(c => c[0] !== "GS" && c[0] !== "Team share");
      cols.push(["Tip-offs", "won", r => pct(r.tipWins, r.tips), r => (r.tips ? r.tipWins / r.tips : -1), r => `${r.tipWins} of ${r.tips}`]);
      table(document.getElementById("teams-table"), rows, { cols, nameLabel: "Team", sortCol: 8 });
    };
    initFilters(render);
    render();
  }

  async function pageTeam() {
    const team = +document.body.dataset.team;
    const D = await load(PG.season);
    const render = () => {
      const games = lastN(D.teamGames[team] || [], num(F.games));
      const set = new Set(games);
      const stats = playerStats(D, (g, t) => t === team && set.has(g));
      const teamTot = teamStats(D, team, games);
      const rows = [...stats.entries()].filter(([, s]) => s.gp > 0).map(([e, s]) => ({ name: nameCell(e), stats: s }));
      const tm = D.teams[team];
      rows.unshift({ pin: true, cls: "team-row", name: `<img class="logo" src="${esc(tm.logo)}" alt=""><span class="pn">${esc(tm.abbr)} team</span>
        <span class="pos">first = beat the opponent to it</span>`, stats: { ...teamTot, gs: "" } });
      table(document.getElementById("players-team"), rows);

      const jumpers = jumperStats(D, (g, t) => t === team && set.has(g));
      document.getElementById("tip-cards").innerHTML = `<div class="tip-card"><div class="tc-head">${esc(tm.abbr)} tip-offs</div>
        <div class="tc-big">${pct(teamTot.tipWins, teamTot.tips)}</div><div class="muted">won · ${teamTot.tipWins} of ${teamTot.tips}</div></div>`;
      jumperTable(D, document.getElementById("jumpers-table"), [...jumpers.values()]);
    };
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
    table(el, data, { cols, sortCol: 0 });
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
      const q = search.value.trim().toLowerCase(), team = +sel.value;
      const need = Math.min(+minGp.value || 1, n === "season" ? Infinity : n);
      const rows = [...stats.entries()].filter(([e, s]) => {
        const p = D.players[D.byEspn.get(e)];
        return s.gp >= need && (!q || p[1].toLowerCase().includes(q)) && (!team || p[4] === team);
      }).map(([e, s]) => ({ name: nameCell(e, ` <span class="pos">${esc(D.teams[D.players[D.byEspn.get(e)][4]]?.abbr || "")}</span>`), stats: s }));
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
    document.querySelectorAll(".day").forEach(s => s.classList.toggle("is-today", s.dataset.date === iso));
  }

  document.addEventListener("DOMContentLoaded", () => {
    localTimes();
    const page = document.body.dataset.page;
    ({ game: pageGame, teams: pageTeams, team: pageTeam, players: pagePlayers }[page] || (() => {}))();
  });
})();
