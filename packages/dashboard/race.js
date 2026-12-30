// The Race panel: the live Iron Man runs as a speedrun timer. One clock, 22 splits, each against the best finished run.
// Pure functions from the state to HTML, so bun tests them. operations.js owns the panel and its clicks; client-shell.js takes
// the overlay lines. The owner's state holds `splits` (tools/race-read.ts). A visitor's state holds `race`,
// the public part of it (publish-relay.ts publicRace).
(function (global) {
    const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
    const num = v => Math.round(v).toLocaleString('en-US');
    const signed = v => v == null ? '' : v === 0 ? '±0' : (v > 0 ? '+' : '−') + num(Math.abs(v));
    // Ahead is green and behind is red, as speedrun timers colour a split.
    const pace = v => v == null ? '' : v <= 0 ? 'ahead' : 'behind';
    const percent = (a, b) => b > 0 ? Math.max(0, Math.min(100, a / b * 100)) : 0;
    const ICON = { overall: 'skill-overall.png', questpoints: 'tab-quests.png' };
    const icon = id => '/client-assets/' + (ICON[id] || 'skill-' + String(id).replace(/[^a-z]/g, '') + '.png');
    const STATE = { playing: 'in the world', offline: 'offline', held: 'held', waiting: 'waiting', done: 'finished' };
    // The clock runs on after the last sign that the account is in the world (a read of the race, or a roster), and stops this
    // long after it. The local server reads the race files every 15 s. The hosted page (its state has `hosted`) lives on a file
    // of about 10 minutes.
    const RUN_ON_MS = 60_000, RUN_ON_HOSTED_MS = 900_000;
    const runOn = state => state?.hosted ? RUN_ON_HOSTED_MS : RUN_ON_MS;
    // Older numbers show their age.
    const STALE_MS = 90_000;
    const BOARDS = 22;

    /** The ticks of `base` (a count at `at`, the time of the read) by now. `run.seen` has what follow() counted since the read. */
    const running = (base, run, at, now, tickMs, most = RUN_ON_MS) => {
        const seen = run.seen ?? { ticks: 0, at };
        return base + seen.ticks + (run.state === 'playing' && tickMs > 0 && seen.at != null ? Math.max(0, Math.min(most, now - seen.at)) / tickMs : 0);
    };

    // ---- The clock follows the world ----
    // A read can be 10 minutes old, and an account can log out and in again before the next one. The feed of the 3D view sends
    // the players of the world every 4 s. What the page saw last stays true until it sees something else: the clock counts from
    // a read that says "playing", stands from the first roster without the account, and counts again from the next one with it.
    // The next read corrects what no roster showed.

    /** A relog adds this to each open board (packages/core/src/relog-cost.ts). */
    const RELOG_TICKS = 6;
    /** The spells of an account that the page keeps: more than an account makes between two reads. */
    const SPELLS_KEPT = 120;
    const nameKey = name => String(name ?? '').toLowerCase().replace(/[ \u00a0]/g, '_');
    /** What this page saw: for each account of the race its spells [here, from, to], with the first and the last roster of each. */
    const saw = { accounts: new Map() };

    /** The spells of one account after one more roster at `at`. Two rosters with it make one spell when at most `most` is between them. */
    function sight(spells, here, at, most) {
        const last = spells.at(-1);
        if (last && at <= last[2]) return spells;
        if (last && last[0] === here && (!here || at - last[2] <= most)) return [...spells.slice(0, -1), [here, last[1], at]];
        return [...spells, [here, at, at]].slice(-SPELLS_KEPT);
    }

    /** A run of the read at `read`, as the world stands `now`. `away` is the word for a run that has left since the read. */
    function followRun(run, spells, read, now, tickMs, most, away) {
        if (run.state === 'done') return run;
        // `at` is the newest time at which the account was in the world, and null while it is out.
        let ticks = 0, at = run.state === 'playing' ? read : null;
        for (const [here, from, to] of spells) {
            if (to <= read) continue;
            if (at != null) ticks += Math.max(0, Math.min(most, from - at)) / tickMs;
            // The read has not counted this login.
            else if (here && from > read && run.clock > 0) ticks += RELOG_TICKS;
            if (here) ticks += (to - Math.max(from, read)) / tickMs;
            at = here ? to : null;
        }
        const late = at != null && now - at > most;
        if (late) { ticks += most / tickMs; at = null; }
        const last = spells.at(-1);
        return { ...run, state: at != null ? 'playing' : run.state === 'playing' && !late ? away : run.state, seen: { ticks, at, live: !!last && last[2] > read && now - last[2] <= RUN_ON_MS } };
    }

    const raceKey = state => state?.splits ? 'splits' : 'race';
    /** Keeps one roster, {at, players: [[name, …]]}, for each account of the race. The same roster again changes nothing. */
    function look(state, roster, memory = saw) {
        const accounts = state?.[raceKey(state)]?.runs;
        if (!Array.isArray(accounts) || !Array.isArray(roster?.players)) return;
        const names = new Set(roster.players.map(p => nameKey(p[0])));
        for (const { account } of accounts) { const key = nameKey(account); memory.accounts.set(key, sight(memory.accounts.get(key) ?? [], names.has(key), roster.at, runOn(state))); }
    }
    /** The state with each run of its race as this page sees the world. `roster.at` and `now` are in the time of this browser. */
    function follow(state, roster, now, memory = saw) {
        const key = raceKey(state), race = state?.[key];
        if (!Array.isArray(race?.runs) || !Number.isFinite(race.at)) return state;
        look(state, roster, memory);
        const offset = Number.isFinite(state.clockOffset) ? state.clockOffset : 0;
        const runs = race.runs.map(r => {
            const run = followRun(r, memory.accounts.get(nameKey(r.account)) ?? [], race.at - offset, now, state.world?.tickMs || 400, runOn(state), key === 'splits' ? 'offline' : 'waiting');
            // tick() counts in the time of the server.
            return run.seen?.at == null ? run : { ...run, seen: { ...run.seen, at: run.seen.at + offset } };
        });
        return { ...state, [key]: { ...race, runs } };
    }

    /** The age of the race numbers. A late file of the hosted page keeps its own `now`, and `hostedAge` tells how late it is. */
    const ageOf = (state, race) => (Number.isFinite(state.hosted?.at) && Number.isFinite(state.hostedAge) ? state.hosted.at + state.hostedAge : state.now ?? race.at) - race.at;
    const old = age => age < 7_200_000 ? Math.round(age / 60_000) + ' min' : Math.round(age / 3_600_000) + ' h';

    const label = id => id === 'questpoints' ? 'Quest Points' : id.charAt(0).toUpperCase() + id.slice(1);
    const visitors = new WeakMap();
    /** The race of a state. A visitor's race gets the shape of the owner's, and `visitor` says what to leave out: no stage, no forecast of a board other than Overall, not all runs. */
    function raceOf(state) {
        if (state?.splits) return state.splits;
        const seen = state?.race;
        if (!Array.isArray(seen?.runs)) return null;
        if (!visitors.has(seen)) visitors.set(seen, visitorRace(seen));
        return visitors.get(seen);
    }
    const sum = times => Object.values(times).reduce((all, t) => all + t, 0);
    /** A run from its board times: a run that a visitor sees, or a finished run. */
    function runOf({ account, state, clock, times, forecast, seen }, race, best) {
        const splits = Object.entries(times).map(([id, ticks]) => ({ id, label: label(id), state: ticks == null ? 'open' : 'done', ticks, delta: ticks == null || best?.times[id] == null ? null : ticks - best.times[id], rank: null, leader: null }))
            .sort((a, b) => (a.ticks ?? Infinity) - (b.ticks ?? Infinity) || a.label.localeCompare(b.label));
        const open = splits.filter(s => s.state === 'open').length, score = open ? null : sum(times), finish = times.overall ?? forecast?.ticks;
        const rival = rivalOf(race, account, times.overall)?.ticks;
        return { account, state, clock, seen, splits, open, done: splits.length - open, score, note: null, stage: null, next: [], delta: score == null || !best ? null : score - best.score, toBeat: finish == null || rival == null ? null : finish - rival, forecast: forecast?.ticks, miss: forecast?.miss };
    }
    function visitorRace(sent) {
        const best = sent.best && { ...sent.best, score: sum(sent.best.times) };
        const place = ticks => ticks == null ? null : { name: '', ticks }, first = { target: place(sent.target), second: place(sent.second) };
        return { visitor: true, at: sent.at, ...first, best, finished: best ? [best] : [], faults: [], runs: sent.runs.map(r => runOf(r, first, best)) };
    }
    /** The race while no run is in play: our best finished run stands in the panel, against the second best. A visitor gets one finished run, so there it stands alone. */
    function resting(race) {
        const [top, ...finished] = race.finished, best = finished[0] ?? null;
        if (race.runs.length || !top) return null;
        return { ...race, best, finished, runs: [{ ...runOf({ account: top.account, state: 'done', clock: Math.max(...Object.values(top.times)), times: top.times }, race, best), lost: top.lost }] };
    }
    const runs = state => raceOf(state)?.runs || [];
    const find = (state, name) => runs(state).find(r => r.account.toLowerCase() === String(name ?? '').toLowerCase()) || null;
    /** An account of the race, also after its run has ended. */
    const isRunner = (state, name) => !!find(state, name) || (raceOf(state)?.finished || []).some(f => nameKey(f.account) === nameKey(name));
    /** The run to show: the chosen account's run, else the first run (the runs in play come first). */
    const shown = (state, name) => find(state, name) || runs(state)[0] || null;

    // A live number carries its base, so tick() moves it with no new HTML.
    const live = (base, cls) => `<span class="${cls}" data-race-ticks="${Math.round(base)}">${num(base)}</span>`;

    /** The Overall finish against rank 1, in words: "4,356 ahead". */
    const margin = v => v == null ? '' : v === 0 ? 'level' : `${num(Math.abs(v))} ${v < 0 ? 'ahead' : 'behind'}`;
    /** The same against a name: "4,356 ahead of" and the name. */
    const versus = (v, who) => v == null || !who ? '' : v === 0 ? `level with ${who}` : `${num(Math.abs(v))} ${v < 0 ? 'ahead of' : 'behind'} ${who}`;
    const overall = r => r.splits.find(s => s.id === 'overall');
    /** The lead is smaller than the usual miss of the forecast. */
    const tooClose = r => r.miss != null && r.toBeat != null && overall(r)?.state !== 'done' && Math.abs(r.toBeat) < r.miss;

    /** The right end of the lanes: a little after the last time that the run, the best run or rank 1 has. */
    const laneEnd = (race, r) => 1.01 * Math.max(1, r.clock, r.forecast ?? 0, race.target?.ticks ?? 0, ...r.splits.map(s => s.ticks ?? 0), ...Object.values(race.best?.times ?? {}));
    const share = (v, end) => percent(v, end).toFixed(2) + '%';
    const boards = n => `${n} board${n === 1 ? '' : 's'}`;
    /**
     * The Overall time that a run is set against: rank 1, or rank 2 when the run holds rank 1 itself. It has no ticks when no
     * other account has finished. A visitor's race names no account, so there the finish of the run tells.
     */
    function rivalOf({ target, second }, name, finish) {
        if (!target) return null;
        const first = target.name ? nameKey(target.name) === nameKey(name) : target.ticks === finish;
        return first ? { ...second, rank: 2 } : { ...target, rank: 1 };
    }
    /** The rival in words: its rank, its name and its ticks. */
    const rankAt = rival => `rank ${rival.rank} ${rival.name || 'at'} ${num(rival.ticks)}`;

    /** The words of the head card that move with the clock. tick() and the first markup take them from here. */
    function clockWords(race, clock, tickMs) {
        const target = race.target, played = `ticks played, ${span(clock, tickMs)}`;
        if (!target) return { played };
        const left = num(Math.abs(target.ticks - clock)), take = `${clock > target.ticks ? 'too late' : 'left'} to take rank 1`;
        return { played, left, take, goal: `${left} ${take}${target.name ? ', ' + target.name : ' at'} ${num(target.ticks)}` };
    }

    /**
     * The race in two numbers. Left: the clock, and what one more tick costs: one tick on each open board.
     * Right: does this run take Overall from rank 1, and how sure is the forecast? With no forecast: how long can it still take?
     */
    function headCard(state, race, r) {
        const o = overall(r), finish = o?.ticks ?? r.forecast, final = o?.state === 'done', rival = rivalOf(race, r.account, final ? finish : null), goal = rival?.ticks != null && r.toBeat != null && finish != null;
        const cost = r.state === 'playing' ? `+${r.open} a tick, ${boards(r.open)} open` : r.state === 'done' ? `all ${boards(r.splits.length)} done` : `clock stands, ${r.open} open`;
        const words = clockWords(race, r.clock, state.world?.tickMs), say = (key, tag = 'span', more = '') => `<${tag}${more} data-race-say="${key}">${esc(words[key])}</${tag}>`;
        const sure = final ? goal && rankAt(rival) : tooClose(r) ? 'too close to call' : r.miss == null ? '' : `give or take ${num(r.miss)}`;
        const about = goal ? `${final ? 'Overall finished' : 'Overall forecast'} at ${num(finish)} ticks, ${margin(r.toBeat)}, ${rankAt(rival)}.${r.source ? ` The forecast takes the ticks of ${r.source}.` : ''}` : '';
        const right = rival?.rank === 2 ? `<strong class="ahead">Rank 1</strong><span>${goal ? versus(r.toBeat, 'rank 2') : 'on Overall'}</span>${goal ? `<span>${esc(sure)}</span>` : ''}`
            : goal ? `<strong class="${tooClose(r) || !r.toBeat ? '' : pace(r.toBeat)}">${num(Math.abs(r.toBeat))}</strong><span>${!r.toBeat ? 'level with' : r.toBeat < 0 ? 'ahead of' : 'behind'} rank 1${final ? '' : ', forecast'}</span>${sure && `<span>${esc(sure)}</span>`}`
            : rival ? `${say('left', 'strong')}${say('take')}<span>${esc(rankAt(rival))}</span>`
            : finish != null ? `<strong>${num(finish)}</strong><span>Overall ${final ? 'finish' : 'forecast'}</span>` : '';
        const age = r.state !== 'done' && ageOf(state, race) > STALE_MS ? `<span>data ${old(ageOf(state, race))} old</span>` : '';
        return `<div class="rc-head ${r.state}"><div>${live(r.clock, 'rc-time')}${say('played')}<span class="rc-cost">${cost}</span><span>${STATE[r.state] || esc(r.state)}</span></div><div title="${esc(about)}">${right}${age}</div>${goal && !final ? say('goal', 'p', ' class="rc-goal"') : ''}</div>`;
    }

    function runCard(r, on) {
        const goal = r.toBeat != null;
        return `<button class="rc-run${on ? ' on' : ''}" data-op="race-run" data-value="${esc(r.account)}" aria-pressed="${on}" title="Show and watch ${esc(r.account)}">
<span class="rc-name"><i class="rc-dot ${r.state}"></i>${esc(r.account)}</span><b>${r.done}<small>/${r.splits.length}</small></b>${goal || r.delta != null ? `<em class="${tooClose(r) ? '' : pace(goal ? r.toBeat : r.delta)}">${goal ? margin(r.toBeat) : signed(r.delta)}</em>` : `<em data-race-clock="${esc(r.account)}">${num(r.clock)} ticks</em>`}</button>`;
    }

    /** The place of a run among all our finished runs, by score: "place 2 of 11 runs". */
    const placeOf = (race, r) => { if (race.visitor) return ''; const others = race.finished.filter(f => f.account !== r.account); return `place ${1 + others.filter(f => f.score < r.score).length} of ${others.length + 1} runs`; };

    /** Playing time in words. A forecast misses by an hour or more, so from two hours on it names whole hours only. */
    const about = (ticks, tickMs) => { const min = Math.max(1, Math.round(ticks * (tickMs || 400) / 60_000)); return min < 120 ? `${min} min` : `${Math.round(min / 60)} h`; };
    /** The playing time to the forecast finish of the next board, of Overall and of the last board. */
    function dueLine(r, tickMs) {
        const due = r.splits.filter(s => s.state !== 'done' && s.ticks > r.clock).sort((a, b) => a.ticks - b.ticks);
        const named = due.filter((s, i) => !i || s.id === 'overall' || i === due.length - 1);
        return named.length ? `<div class="rc-then" title="Playing time from now to the forecast finish"><span>To go</span>${named.map((s, i) => `<b>${i > 1 ? 'the end' : esc(s.label)} ${about(s.ticks - r.clock, tickMs)}</b>`).join('')}</div>` : '';
    }

    /** The failed tries of the stage: "6 failed tries, 5,011 ticks lost" and the last reason. */
    const triesLine = t => t ? `<p class="rc-wait" title="The ticks after the last step or task that each failed try finished">${t.tries} failed tr${t.tries === 1 ? 'y' : 'ies'}, ${num(t.ticks)} ticks lost${t.reason ? `, last: ${esc(t.reason)}` : ''}</p>` : '';
    /** What the account does at this moment: its Slayer task, the players near it and its food. Orange is slower than the usual. */
    function nowLine(now) {
        if (!now) return '';
        const t = now.task, slow = t?.usual != null && t.ticks > t.usual;
        const task = t ? `<b title="The kills come from the Slayer XP">${esc(t.name)} ${t.left == null ? `${t.of} kills` : `${t.left}/${t.of} left`}</b><b${slow ? ' class="behind"' : ''} title="The ticks of this task, with the way to the master and to the camp">${live(t.ticks, '')}${t.usual == null ? '' : ' of ' + num(t.usual)} ticks</b>` : '';
        return `<div class="rc-then rc-right-now"><span>Now</span>${task}<b>${now.others ? `${now.others} other${now.others === 1 ? '' : 's'} near` : 'alone'}</b><b>${now.food ? `${now.food} food` : 'no food'}</b></div>`;
    }

    const stageStatus = (ticks, planned, tickMs, forecast = planned) => `${planned != null ? ' of ' + num(planned) : ''} ticks${planned != null && ticks > planned ? `, <b class="behind">${num(ticks - planned)} over the usual</b>` : planned != null && forecast > ticks ? `, ${about(forecast - ticks, tickMs)} left` : ''}`;
    function stageCard(race, r, tickMs) {
        const s = r.stage, waits = (r.waiting || []).map(w => `<p class="rc-wait">${esc(w)}</p>`).join('');
        if (r.state === 'done') return `<div class="rc-stage"><div class="rc-stage-top"><strong>All ${boards(r.splits.length)} done</strong>${r.score == null ? '' : `<span>${race.visitor ? esc(versus(r.delta, race.best?.account)) : placeOf(race, r)}</span>`}</div></div>`;
        if (race.visitor) return '';
        if (!s) return `<div class="rc-stage"><div class="rc-stage-top"><strong>Between two stages</strong></div>${thenLine(r)}${dueLine(r, tickMs)}${waits}</div>`;
        const over = s.planned != null && s.ticks > s.planned;
        const part = percent(s.ticks, s.planned || 0);
        return `<div class="rc-stage" data-race-stage title="${esc(s.detail)}"><div class="rc-stage-top"><strong>${esc(s.title)}</strong><span>stage ${s.place}/${s.of}</span></div>
<div class="rc-bar${over ? ' over' : ''}" role="img" aria-label="${Math.round(part)}% of the usual ticks"><i style="width:${part.toFixed(1)}%"></i></div>
<div class="rc-stage-foot"><span>${live(s.ticks, '')}<span class="rc-status">${stageStatus(s.ticks, s.planned, tickMs, s.forecast ?? undefined)}</span></span>${s.idlePct == null ? '' : `<span title="The share of the stage's ticks in which the account stood still. The cooldown of a weapon does not count.">idle ${s.idlePct}%</span>`}</div>${nowLine(s.now)}${triesLine(s.tries)}${thenLine(r)}${dueLine(r, tickMs)}${waits}</div>`;
    }
    const thenLine = r => r.next.length ? `<div class="rc-then"><span>Next</span>${r.next.map(n => `<b>${esc(n)}</b>`).join('')}</div>` : '';

    /** The ticks of an open board to the finish of our best run: "155,557 to <account>". */
    const leftWords = (left, who) => `${num(Math.abs(left))} ${left < 0 ? 'behind' : 'to'} ${who}`, leftClass = left => 'rc-left' + (left < 0 ? ' behind' : '');

    /**
     * One board: its row is its lane. The burnt part grows with the clock until the board is done. The strip at the foot of
     * the row runs from the finish of this run to the finish of our best run: what the run saves or loses.
     */
    function splitRow(s, race, r, end) {
        const best = race.best?.account, was = race.best?.times?.[s.id], t = s.ticks, value = t == null ? 'open' : num(t);
        // With no forecast, an open board counts down to the finish of our best run.
        const left = t == null && was != null ? was - r.clock : null;
        const about = [
            s.state === 'done' ? `${s.label} is complete at ${value} ticks` : t == null ? `${s.label} is open` : `${s.label}: forecast finish at ${value} ticks`,
            left != null ? `${best} finished it at ${num(was)}` : '',
            t == null && s.id === 'overall' && r.forecast != null ? `forecast finish at ${num(r.forecast)} ticks` : '',
            best && s.delta != null ? `${signed(s.delta)} ticks against ${best}` : '',
            s.rank ? `rank ${s.rank} on the Iron Man board` : '',
            s.leader && s.rank !== 1 ? `board leader ${s.leader.name}${s.leader.done ? ` at ${num(s.leader.ticks)}` : ', not complete'}` : '',
        ].filter(Boolean).join('\n');
        const mark = (cls, v) => v == null ? '' : `<i class="${cls}" style="left:${share(v, end)}"></i>`;
        const gap = was != null && t != null && was !== t ? `<i class="rc-gap ${pace(t - was)}" style="left:${share(Math.min(was, t), end)};right:${(100 - percent(Math.max(was, t), end)).toFixed(2)}%"></i>` : '';
        const numbers = left == null ? `<em class="${pace(s.delta)}">${signed(s.delta)}</em><b>${value}</b>` : `<em class="${leftClass(left)}" data-race-to="${was}">${esc(leftWords(left, best))}</em>`;
        return `<li class="rc-split ${s.state}${justClosed(r.account, s.id) ? ' fresh' : ''}" title="${esc(about)}" ${s.state !== 'done' && t != null ? 'data-forecast ' : ''}style="--t:${share(s.state === 'done' ? t : r.clock, end)}"><span class="rc-lane" aria-hidden="true"><i class="rc-burn"></i>${gap || mark('rc-ghost', was)}${s.id === 'overall' ? mark('rc-flag', race.target?.ticks) : ''}</span><img src="${icon(s.id)}" alt=""><span>${esc(s.label)}</span>${numbers}</li>`;
    }

    /** The table is the chart: 22 rows, one clock line down through all of them, and their sum. */
    function splitTable(race, r, openOnly) {
        const end = laneEnd(race, r), best = race.best?.account;
        const filter = r.open > 0 && r.done > 0;
        const visible = filter && openOnly ? r.splits.filter(s => s.state !== 'done') : r.splits;
        return `<div class="rc-label"><span>${r.done} of ${r.splits.length} done${best ? `, against ${esc(best)}` : ''}</span>${filter ? `<button class="rc-open" data-op="race-filter" aria-pressed="${openOnly}">Open only</button>` : ''}</div>
<div class="rc-progress" aria-hidden="true">${r.splits.map(s => `<i class="${s.state === 'done' ? 'closed' : 'open'}"></i>`).join('')}</div>
<div class="rc-columns"><span>Board${r.splits.some(s => s.state !== 'done' && s.ticks != null) ? ' · ~ estimate' : ''}</span><span>${best ? 'Gap' : ''}</span><span>Ticks</span></div>
<div class="rc-splits ${r.state}" data-race-end="${end.toFixed(1)}" style="--now:${share(r.clock, end)}"><ol>${visible.map(s => splitRow(s, race, r, end)).join('')}</ol><u class="rc-now" aria-hidden="true"></u></div>
${r.score == null ? '' : `<div class="rc-split rc-sum" title="The sum of the ${r.splits.length} board times${best && r.delta != null ? `, ${signed(r.delta)} against ${esc(best)}` : ''}"><i></i><span>Score</span><em class="${pace(r.delta)}">${signed(r.delta)}</em><b>${num(r.score)}</b></div>`}`;
    }

    /** The plan rows that cost the run the most: the ticks over our best clean pass, times the boards that were open. */
    const LOST_SHOWN = 5;
    function lostList(race, r) {
        const rows = (r.lost || []).slice(0, LOST_SHOWN);
        if (!rows.length) return '';
        // The best pass of every row, all together: what our own play already allows. The rest needs a better method.
        const end = Math.max(...r.splits.map(s => s.ticks ?? 0)), gold = race.gold?.ticks;
        return `<div class="rc-label"><span>Where the ticks went</span><span>cost to the score</span></div><ol class="rc-finished rc-lost">${rows.map(l =>
            `<li><span title="${num(l.ticks)} ticks, our best clean pass is ${num(l.best)} by ${esc(l.bestBy)}">${esc(l.title)}<small>${num(l.ticks - l.best)} ticks over ${esc(l.bestBy)}, ${boards(l.open)} open</small></span><b>+${num(l.cost)}</b><i style="width:${(l.cost / rows[0].cost * 100).toFixed(1)}%"></i></li>`).join('')}</ol>${
            gold && end ? `<p class="rc-gold">Our best pass of each row, all together: ${num(gold)} ticks. This run ${r.state === 'done' ? 'took' : 'heads for'} ${num(end)}.</p>` : ''}`;
    }

    function finishedList(race, r) {
        const rows = race.finished.map(f => ({ name: f.account, score: f.score, self: false }));
        if (r?.score != null && !race.visitor) rows.push({ name: r.account, score: r.score, self: true, open: r.state !== 'done' });
        if (!rows.length) return '';
        rows.sort((a, b) => a.score - b.score);
        // A run that ends with a lower score is itself our best run, and the list of a visitor holds the one before it.
        const title = !race.visitor ? 'All runs, best score first' : r?.score != null && r.score < rows[0].score ? 'Our best run before this one' : 'Our best run';
        return `<div class="rc-label"><span>${title}</span><span>sum of 22 boards</span></div><ol class="rc-finished">${rows.map((f, i) =>
            `<li class="${f.self ? 'self' : ''}"><i>${race.visitor ? '' : i + 1}</i><span>${esc(f.name)}${f.open ? ' <small>forecast</small>' : ''}</span><b>${num(f.score)}</b></li>`).join('')}</ol>`;
    }

    /** What the reader must know before the numbers: a file that cannot be read, and the age of old numbers. */
    function notes(state) {
        const race = raceOf(state), age = ageOf(state, race);
        const late = age > (state.hosted ? RUN_ON_HOSTED_MS : STALE_MS) ? [`These numbers are ${old(age)} old.${race.visitor ? '' : ' The server has read no newer ones.'}`] : [];
        return [...late, ...(race.faults || [])].map(n => `<p class="rc-note" role="status">${esc(n)}</p>`).join('');
    }

    /** Why the run stands. The words of a stop file come without its path; the title keeps the path. */
    const holdNote = r => r.note ? `<p class="rc-note" title="${esc(r.note)}">${esc(/^stop file \S+: "(.+)"$/.exec(r.note)?.[1] ?? r.note)}</p>` : '';

    function html(state, name, openOnly = false) {
        const sent = raceOf(state);
        if (!sent) return '<div class="rc-empty"><strong>No race data yet</strong><p>The server sends it with the next state.</p></div>';
        const rest = resting(sent), race = rest ?? sent, r = rest ? rest.runs[0] : shown(state, name);
        if (!r) return `${notes(state)}<div class="rc-empty"><strong>No run is in play</strong><p>The next run shows here when it starts.</p></div>`;
        return `${notes(state)}${race.runs.length > 1 ? `<div class="rc-runs">${race.runs.map(x => runCard(x, x === r)).join('')}</div>` : ''}
<div class="rc-label rc-one"><div><i class="rc-dot ${r.state}"></i><b>${esc(r.account)}</b></div>${trackButton(state, r)}</div>
${headCard(state, race, r)}
${rest ? '<p class="rc-note">No run is in play. Our best run stays here until the next one starts.</p>' : holdNote(r)}${stageCard(race, r, state.world?.tickMs)}
${splitTable(race, r, openOnly)}${lostList(race, r)}${finishedList(race, r)}`;
    }

    /** `base`, a count of this run at the last read, by `now`. With no `now` it stands. */
    const ticksAt = (state, r, now, base = r.clock) => Math.floor(now == null ? base : running(base, r, raceOf(state).at, now, state.world?.tickMs, runOn(state)));

    /** Moves the clocks, the stage ticks and the clock line on the page. `root` holds them, `now` is the server's time. */
    function tick(root, state, name, now) {
        const r = shown(state, name), race = raceOf(state);
        if (!r) return;
        const all = q => root?.querySelectorAll?.(q) || [], put = (el, text) => { if (el.textContent !== text) el.textContent = text; };
        const at = base => ticksAt(state, r, now, base), clock = at(r.clock), words = clockWords(race, clock, state.world?.tickMs);
        for (const el of all('[data-race-ticks]')) put(el, num(at(Number(el.dataset.raceTicks))) + (el.dataset.raceOf ?? ''));
        for (const el of all('[data-race-say]')) put(el, words[el.dataset.raceSay] ?? '');
        if (r.stage?.planned != null) for (const el of all('[data-race-stage]')) {
            const ticks = at(r.stage.ticks), plan = r.stage.planned, bar = el.querySelector('.rc-bar');
            if (bar.dataset.ticks === String(ticks)) continue;
            bar.dataset.ticks = String(ticks);
            const part = percent(ticks, plan);
            bar.className = ticks > plan ? 'rc-bar over' : 'rc-bar';
            bar.firstElementChild.style.width = part.toFixed(1) + '%';
            bar.setAttribute('aria-label', Math.round(part) + '% of the usual ticks');
            const status = el.querySelector('.rc-status'), text = stageStatus(ticks, plan, state.world?.tickMs, r.stage.forecast ?? undefined);
            if (status.innerHTML !== text) status.innerHTML = text;
        }
        for (const el of all('[data-race-to]')) { const left = Number(el.dataset.raceTo) - clock; put(el, leftWords(left, race.best?.account)); if (el.className !== leftClass(left)) el.className = leftClass(left); }
        for (const el of all('[data-race-end]')) el.style.setProperty('--now', share(clock, Number(el.dataset.raceEnd)));
        for (const el of all('[data-race-clock]')) { const run = find(state, el.dataset.raceClock); if (run) put(el, num(ticksAt(state, run, now)) + ' ticks'); }
        for (const el of all('[data-race-row]')) { const text = rowText(state, el.dataset.raceRow, now); if (text) put(el, text); }
    }

    /** The game overlay's lines for a run account: [label, value], and for a number that runs [label, value, its base, the text after it]. */
    function lines(state, name) {
        const r = find(state, name);
        if (!r) return [];
        const s = r.stage, of = s?.planned != null ? ' / ' + num(s.planned) : '';
        return [
            ...(s ? [['Stage', s.title], ['Stage ticks', num(s.ticks) + of, s.ticks, of]] : []),
            ...(r.toBeat != null ? [['Overall', tooClose(r) ? 'too close to call' : margin(r.toBeat)]] : []),
            ['Board clock', num(r.clock), r.clock, ''], ['Boards', r.done + ' / ' + r.splits.length],
        ];
    }

    /** What a run account does, for its row in the list of accounts: "Racing: 15 of 22 boards · 99,876 ticks". */
    function rowText(state, name, now) {
        const r = find(state, name);
        return r ? `${r.state === 'done' ? 'Race done' : 'Racing'}: ${r.done} of ${r.splits.length} boards · ${num(ticksAt(state, r, now))} ticks` : '';
    }

    // ---- The news of the race: a board that closes, and a run that ends ----

    const list = words => words.length < 2 ? words.join('') : words.slice(0, -1).join(', ') + ' and ' + words.at(-1);
    // The boards that this page saw close, for the flash of their lanes.
    const closed = new Map(), FLASH_MS = 20_000;
    const justClosed = (account, id) => Date.now() - (closed.get(account + '|' + id) ?? -Infinity) < FLASH_MS;

    /**
     * What closed since `known`, the boards of each account that the reader knows: {account: [board id]}. The first sight of
     * an account is no news. `known` only grows, so a board that a late hiscore row opens again gives its news once.
     */
    function news(state, known) {
        const race = raceOf(state), next = { ...known }, items = [];
        if (!race) return { known: next, items };
        const best = race.best?.account;
        const look = (account, ids, item) => {
            const before = Array.isArray(known[account]) ? known[account] : null, fresh = before ? ids.filter(id => !before.includes(id)) : [];
            next[account] = [...new Set([...(before || []), ...ids])];
            if (fresh.length) items.push({ account, ...item(fresh) });
        };
        for (const r of race.runs) look(r.account, r.splits.filter(s => s.state === 'done').map(s => s.id), fresh => ({
            boards: r.splits.filter(s => fresh.includes(s.id)).map(s => {
                const rival = s.id === 'overall' ? rivalOf(race, r.account, s.ticks) : null;
                return { id: s.id, label: s.label, ticks: s.ticks, delta: rival ? r.toBeat : s.delta, against: rival ? versus(r.toBeat, `rank ${rival.rank}`) : versus(s.delta, best) };
            }), open: r.open, score: r.score, over: r.state === 'done', place: placeOf(race, r),
        }));
        // A run leaves the live list when its job ends: its last boards stand in the list of the finished runs.
        for (const f of race.finished) if (!race.runs.some(r => r.account === f.account)) look(f.account, Object.keys(f.times), fresh => ({
            boards: fresh.map(id => ({ id, label: label(id), ticks: f.times[id], delta: null, against: '' })), open: 0, score: f.score, over: true, place: placeOf(race, f),
        }));
        return { known: next, items };
    }

    /** The words of one news item. `away` is true for what closed while the page was not open. */
    function newsText(item, away) {
        const total = BOARDS;
        if (item.over) return `All ${boards(total)} are done.${item.score == null ? '' : ` The score is ${num(item.score)}${item.place ? ', ' + item.place : ''}.`}`;
        const left = item.open ? ` ${boards(item.open)} still run${item.open === 1 ? 's' : ''}.` : '';
        if (away || item.boards.length > 2) return `${away ? 'Since your last visit ' : ''}${list(item.boards.map(b => b.label))} ${item.boards.length === 1 ? 'is' : 'are'} done.${left}`;
        return item.boards.map(b => `${b.label} is done at ${num(b.ticks)}${b.against ? ', ' + b.against : ''}.`).join(' ') + left;
    }

    /** Marks the boards of an item, so their lanes flash. */
    const flash = item => { for (const b of item.boards) closed.set(item.account + '|' + b.id, Date.now()); };

    // ---- The race track: one lane for each board, and one clock line across all of them ----
    // Each logged-in tick moves every open lane by one tick. The score is the length of all lanes together.

    const span = (ticks, tickMs) => { const min = Math.round(ticks * (tickMs || 400) / 60_000); return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`; };

    // Speedrunners call this the sum of best: the best time of each board, taken from any run.
    const BEST = 'Best of all runs';
    /** Every run that the race track can show, the live ones first: a time for each board (a finish or a forecast) and the boards that are done. */
    function entrants(race) {
        const live = race.runs.map(r => ({
            name: r.account, live: r, clock: r.clock, done: new Set(r.splits.filter(s => s.state === 'done').map(s => s.id)),
            // A board that is open now cannot end before the clock.
            times: Object.fromEntries(r.splits.map(s => [s, s.ticks ?? (s.id === 'overall' ? r.forecast : null) ?? null]).map(([s, t]) => [s.id, t == null || s.state === 'done' ? t : Math.max(t, r.clock)])),
        }));
        const past = race.finished.filter(f => !live.some(r => r.name === f.account) && Object.keys(f.times).length)
            .map(f => ({ name: f.account, live: null, clock: Math.max(...Object.values(f.times)), done: new Set(Object.keys(f.times)), times: f.times }));
        const all = [...live, ...past];
        if (all.length < 3 || race.visitor) return all;
        const best = {}, by = {};
        for (const r of all) for (const id of r.done) if (!(best[id] <= r.times[id])) { best[id] = r.times[id]; by[id] = r.name; }
        return [...all, { name: BEST, live: null, clock: Math.max(...Object.values(best)), done: new Set(Object.keys(best)), times: best, by }];
    }

    /** The score at a clock: a board costs its finish, or the clock while it is open. */
    const scoreAt = (run, clock, actual = false) => Object.entries(run.times).reduce((sum, [id, t]) =>
        sum + (t == null || actual && !run.done.has(id) ? clock : Math.min(t, clock)), 0);
    /** The boards that a run has done at a clock. After the live clock a forecast counts as done. */
    const isDone = (run, id, clock, actual) => run.times[id] != null && run.times[id] <= clock && (run.done.has(id) || !actual);

    /** The score gap to the rival, as [clock, gap] corners. Between two corners the gap is a straight line. */
    function gapCurve(run, rival, end) {
        const corners = [0, run.clock, end, ...Object.values(run.times), ...Object.values(rival.times)].filter(t => t != null && t <= end);
        return [...new Set(corners)].sort((a, b) => a - b).map(t => [t, scoreAt(run, t) - scoreAt(rival, t)]);
    }

    /** A round step for about six grid lines. */
    function gridStep(end) {
        const raw = end / 6, unit = 10 ** Math.floor(Math.log10(raw));
        return [1, 2, 2.5, 5, 10].map(m => m * unit).find(s => s >= raw);
    }

    /** What the race track draws for one choice of run and rival: the two runs, the axis and the gap line. */
    function trackModel(state, name, against) {
        const race = raceOf(state), all = race ? entrants(race) : [];
        const named = n => all.find(r => r.name.toLowerCase() === String(n ?? '').toLowerCase());
        const run = named(name) || all[0];
        if (!run) return null;
        // The gap to a rival counts all 22 of its finishes, so a run with an unknown finish is no rival.
        const known = r => Object.values(r.times).every(t => t != null), rivals = all.filter(r => r !== run && known(r));
        const byScore = race.finished.map(f => f.account).filter(n => n !== run.name);
        const rival = [named(against), named(byScore[0]), rivals[0]].find(r => rivals.includes(r)) || null;
        const last = Math.max(1, run.clock, ...[run, rival].filter(Boolean).flatMap(r => Object.values(r.times)).filter(t => t != null));
        const step = Math.max(1, gridStep(last)), end = Math.ceil(last / (step / 2)) * (step / 2);
        const leaders = Object.fromEntries((race.runs[0]?.splits || []).map(s => [s.id, s.leader]));
        const ids = Object.keys(run.times).sort((a, b) => (run.times[a] ?? Infinity) - (run.times[b] ?? Infinity) || label(a).localeCompare(label(b)));
        // The race compares a run with the best one before it. When the run ends with a lower score, it is itself our best run.
        const best = all.filter(r => r.name !== BEST && r.done.size === Object.keys(r.times).length && known(r)).sort((a, b) => sum(a.times) - sum(b.times))[0]?.name;
        // With an unknown finish the run has no numbers after its own clock.
        const stops = [...new Set(ids.filter(id => run.done.has(id)).map(id => run.times[id]))];
        return { all, run, rival, rivals, end, step, ids, stops, leaders, known: known(run), best, target: race.target, first: rivalOf(race, run.name, run.done.has('overall') ? run.times.overall : null), tickMs: state.world?.tickMs || 400,
            ranks: Object.fromEntries((run.live?.splits || []).map(s => [s.id, s.rank])), curve: rival ? gapCurve(run, rival, known(run) ? end : run.clock) : [] };
    }

    const at = (m, v) => (Math.max(0, Math.min(1, v / m.end)) * 100).toFixed(3) + '%';

    /** One lane in words, for the reader line and for a screen reader. */
    function laneWords(m, id) {
        const t = m.run.times[id], g = m.rival?.times[id], lead = m.leaders[id];
        return [
            t == null ? `${label(id)} is open` : `${label(id)}: ${m.run.done.has(id) ? 'done' : 'forecast'} at ${num(t)}, ${span(t, m.tickMs)}`,
            g == null ? '' : t == null ? `${m.rival.by?.[id] ?? m.rival.name} finished it at ${num(g)}` : `${versus(t - g, m.rival.by?.[id] ?? m.rival.name)} (${num(g)})`,
            m.ranks[id] ? `rank ${m.ranks[id]}` : '', lead?.done && m.ranks[id] !== 1 ? `rank 1 is ${lead.name} at ${num(lead.ticks)}` : '',
        ].filter(Boolean).join(' · ');
    }

    /**
     * One lane: a fuse that burns while its board is open. The flame stands at the clock, the rope runs on to the forecast,
     * and the block between the white mark (the rival's finish) and our end is what the run saves or loses.
     * Rank 1 stands on Overall only: on most other boards it is an account that trained that one skill.
     */
    function lane(m, id) {
        const t = m.run.times[id], g = m.rival?.times[id], delta = t == null || g == null ? null : t - g;
        const mark = (cls, v) => v == null || v > m.end ? '' : `<i class="${cls}" style="left:${at(m, v)}"></i>`;
        return `<li class="rt-lane${justClosed(m.run.name, id) ? ' fresh' : ''}" data-lane="${esc(id)}" tabindex="${id === m.ids[0] ? 0 : -1}" aria-label="${esc(laneWords(m, id))}" style="--t:${t == null ? '100%' : at(m, t)}">
<span class="rt-name"><img src="${icon(id)}" alt="">${esc(label(id))}</span><span class="rt-track">${t == null ? '' : '<i class="rt-rope"></i>'}<i class="rt-burn"></i>${delta ? `<i class="rt-gap ${pace(delta)}" style="left:${at(m, Math.min(t, g))};right:${(100 - parseFloat(at(m, Math.max(t, g)))).toFixed(3)}%"></i>` : ''}${mark('rt-rival', g)}${id === 'overall' ? mark('rt-flag', m.target?.ticks) : ''}<i class="rt-flame"></i></span>
<b>${t == null ? 'open' : num(t)}</b><em class="${pace(delta)}">${signed(delta)}</em></li>`;
    }

    /** The sum of each column: the score of the run and its gap to the rival, with the forecasts in it. */
    function total(m) {
        const sum = scoreAt(m.run, Infinity), gap = m.rival ? sum - scoreAt(m.rival, Infinity) : null;
        return m.known ? `<b>${num(sum)}</b><em class="${pace(gap)}">${signed(gap)}</em>` : '<b></b><em></em>';
    }

    /** The gap line under the lanes: above the rule the run is ahead of the rival, below it is behind. */
    function gapGraph(m) {
        if (!m.rival) return `<div class="rt-graph"><span class="rt-name">Score</span><span class="rt-track"></span>${total(m)}</div>`;
        const top = Math.max(1, ...m.curve.map(([, v]) => -v)), low = Math.max(1, ...m.curve.map(([, v]) => v)), all = top + low;
        const x = t => (t / m.end * 1000).toFixed(1), y = v => ((top + v) / all * 100).toFixed(2), zero = y(0);
        const line = m.curve.map(([t, v]) => `${x(t)},${y(v)}`).join(' ');
        const area = `M0,${zero} L${line.replaceAll(' ', ' L')} L${x(m.curve.at(-1)[0])},${zero} Z`;
        return `<div class="rt-graph"><span class="rt-name">Score<small>the gap</small></span><span class="rt-track"><svg viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">
<clipPath id="rt-up"><rect width="1000" height="${zero}"/></clipPath><clipPath id="rt-low"><rect y="${zero}" width="1000" height="${(100 - zero).toFixed(2)}"/></clipPath>
<path class="ahead" d="${area}" clip-path="url(#rt-up)"/><path class="behind" d="${area}" clip-path="url(#rt-low)"/><line x1="0" x2="1000" y1="${zero}" y2="${zero}"/><polyline points="${line}"/></svg><i class="rt-dot"></i></span>
${total(m)}</div>`;
    }

    /** The two choices of the reader: the run, and the run that it races against. */
    function pickHtml(m) {
        const select = (what, runs, chosen) => `<select data-rt-do="${what}">${runs.map(r => `<option value="${esc(r.name)}"${r === chosen ? ' selected' : ''}>${esc(r.name)}</option>`).join('')}</select>`;
        return `<label>Run ${select('run', m.all, m.run)}</label>${m.rival ? `<label>against ${select('against', m.rivals, m.rival)}</label>` : ''}`;
    }

    function trackHtml(m) {
        const grid = [];
        for (let v = 0; v <= m.end; v += m.step) grid.push(v);
        return `<div class="rt-facts"><div><small data-rt="when"></small><strong data-rt="clock"></strong><small data-rt="time"></small></div><div><small>Score</small><strong data-rt="score"></strong><small data-rt="open"></small></div><div>${m.rival ? `<small>Against ${esc(m.rival.name)}</small><strong data-rt="gap"></strong><small data-rt="gap-end"></small>` : ''}</div><div>${overallFact(m)}</div></div>
<div class="rt-chart"><div class="rt-over" aria-hidden="true">${grid.map(v => `<i style="left:${at(m, v)}"></i>`).join('')}<u></u></div>
<div class="rt-axis"><span class="rt-name">Board</span><span class="rt-track" data-end="${num(m.end)}">${grid.map(v => `<i style="left:${at(m, v)}">${v ? num(v) : '0'}<small>${v ? (v * m.tickMs / 3_600_000).toFixed(1) + ' h' : 'ticks'}</small></i>`).join('')}<output data-rt="flag"></output><input type="range" min="0" max="${m.end}" step="${Math.max(1, Math.round(m.end / 1000))}" aria-label="Clock"></span><b>Finish</b><em>${m.rival ? 'Gap' : ''}</em></div>
<ol class="rt-lanes">${m.ids.map(id => lane(m, id)).join('')}</ol>${gapGraph(m)}</div>
<div class="rt-foot"><p class="rt-key">${legend(m)}</p><p class="rt-line" aria-live="polite" hidden></p></div>`;
    }

    /** The panel's button for the race track: the same 22 lanes in a window, with a replay and any rival. */
    const trackButton = (state, r) => trackModel(state, r?.account)?.rival ? `<button class="rc-open" data-op="race-track" aria-label="Open the race track${r ? ` of ${esc(r.account)}` : ''}">Race track</button>` : '';

    function overallFact(m) {
        const t = m.run.times.overall, rival = m.first;
        if (!rival) return t == null ? '' : `<small>Overall ${m.run.done.has('overall') ? 'finish' : 'forecast'}</small><strong>${num(t)}</strong>`;
        if (t == null) return `<small>Overall, ${esc(rankAt(rival))}</small><strong data-rt="left"></strong><small data-rt="left-say"></small>`;
        const final = m.run.done.has('overall'), miss = m.run.live?.miss, gap = rival.ticks == null ? null : t - rival.ticks, close = !final && miss != null && Math.abs(gap) < miss;
        const left = final ? `finished at ${num(t)}` : `forecast ${num(t)}${miss == null ? '' : `, give or take ${num(miss)}`}`;
        if (gap == null) return `<small>Overall</small><strong class="ahead">Rank 1</strong><small>${left}</small>`;
        return `<small>Overall against rank ${rival.rank}${rival.name ? ', ' + esc(rival.name) : ''}</small><strong class="${close ? '' : pace(gap)}">${margin(gap)}</strong><small title="${esc(rankAt(rival))}">${close ? 'too close to call: ' : ''}${left}${rival.rank === 2 ? ', rank 1' : ''}</small>`;
    }

    /** Puts the clock line at `clock` and moves every number, lane and mark that follows it. */
    function trackFrame(root, m, clock, live, age = 0, observed = m.run.clock) {
        clock = Math.floor(clock);
        const actual = live || clock <= observed;
        const score = scoreAt(m.run, clock, actual);
        const open = m.ids.filter(id => !isDone(m.run, id, clock, actual)), put = (key, text, cls) => {
            const el = root.querySelector(`[data-rt="${key}"]`);
            if (el && el.textContent !== text) el.textContent = text;
            if (el && cls != null && el.className !== cls) el.className = cls;
        };
        root.style.setProperty('--c', at(m, clock));
        for (const el of root.querySelectorAll('.rt-lane')) {
            const id = el.dataset.lane, state = !isDone(m.run, id, clock, actual) ? 'open' : m.run.done.has(id) ? 'done' : 'will';
            if (el.dataset.state !== state) el.dataset.state = state;
        }
        put('when', !live ? actual ? 'Clock, back then' : 'Clock, forecast' : !m.run.live ? 'Clock, finished run' : `Clock, ${m.run.live.state !== 'done' && !m.run.live.seen?.live && age > STALE_MS ? `data ${old(age)} old` : STATE[m.run.live.state] || 'now'}`);
        put('flag', num(Math.floor(clock)));
        put('clock', num(Math.floor(clock))); put('time', span(clock, m.tickMs) + ' in the world');
        put('score', num(score));
        if (m.target) { const words = clockWords(m, clock, m.tickMs); put('left', words.left); put('left-say', words.take); }
        put('open', open.length ? `+${open.length} a tick: ${boards(open.length)} burn${open.length === 1 ? 's' : ''}` : 'all boards done');
        if (!m.rival) return;
        const gap = Math.round(score - scoreAt(m.rival, clock)), last = m.curve.at(-1)[1];
        put('gap', margin(gap), pace(gap));
        put('gap-end', 'at this clock' + (m.known ? `, ${margin(Math.round(last))} at the end` : ''));
        const top = Math.max(1, ...m.curve.map(([, v]) => -v)), low = Math.max(1, ...m.curve.map(([, v]) => v)), dot = root.querySelector('.rt-dot');
        if (dot) dot.style.top = percent(top + gap, top + low).toFixed(2) + '%';
    }

    const legend = m => [
        ['open', 'open board'], ['done', 'done'], ...(m.ids.some(id => !m.run.done.has(id) && m.run.times[id] != null) ? [['rope', 'forecast']] : []), ...(m.rival ? [['rival', esc(m.rival.name) + (m.rival.name === m.best ? ', our best run' : '')], ['ahead', 'saved'], ['behind', 'lost']] : []), ...(m.target ? [['flag', 'rank 1 on Overall']] : []),
    ].map(([cls, text]) => `<span><i class="k-${cls}"></i>${text}</span>`).join('') + '<span class="rt-hint">Drag the clock line to go back in time.</span>';

    /**
     * Opens the race track over the page. `getState` and `getName` give the current state and account, `now` the server's time.
     * The clock line follows the live clock until the reader drags it.
     */
    function openTrack(getState, getName, now, options = {}) {
        const doc = global.document, view = doc.createElement('dialog'), $ = q => view.querySelector(q);
        let name = getName(), against = options.against || null, held = null, motion = 0, model = null, seen = null, names = '';
        let replaying = false;
        doc.querySelector('dialog.rt')?.close();
        view.className = 'rt';
        view.setAttribute('aria-label', 'Race track');
        view.innerHTML = `<header><h2>One clock, 22 boards</h2><button class="rt-close" data-rt-do="close" aria-label="Close the race track">×</button></header>
<div class="rt-pick"><span class="rt-choice"></span><div class="rt-controls">
<button data-rt-do="previous" title="Previous completed board">Previous</button>
<button data-rt-do="replay">Replay</button>
<button data-rt-do="next" title="Next completed board">Next</button>
<button data-rt-do="now">Back to now</button></div></div><div class="rt-body"></div>`;
        const back = $('[data-rt-do=now]'), play = $('[data-rt-do=replay]');
        const previous = $('[data-rt-do=previous]'), next = $('[data-rt-do=next]');
        const liveClock = () => model.run.live ? running(model.run.clock, model.run.live, seen, now(), model.tickMs, runOn(getState())) : model.run.clock;
        const draw = () => {
            // The state of the run changes between two reads: the page follows the world.
            if (model.run.live) model.run.live = find(getState(), model.run.name) ?? model.run.live;
            const observed = liveClock(), clock = held ?? observed, slider = $('input[type=range]');
            trackFrame(view, model, clock, held == null, now() - seen, observed);
            back.disabled = held == null;
            previous.disabled = !(model.stops[0] < clock);
            next.disabled = !(model.stops.at(-1) > clock);
            const action = replaying ? 'Pause' : held != null && held < observed ? 'Resume' : 'Replay';
            if (play.textContent !== action) play.textContent = action;
            view.dataset.run = held == null && model.run.live && model.run.live.state !== 'playing' ? 'stands' : 'runs';
            slider.value = String(Math.round(clock));
        };
        // The foot shows the key, or the words of the lane under the pointer.
        const say = id => { const line = $('.rt-line'); line.textContent = id ? laneWords(model, id) : ''; line.hidden = !id; $('.rt-key').hidden = !!id; };
        const build = () => {
            const next = trackModel(getState(), name, against), focus = doc.activeElement, lane = view.contains(focus) ? focus.dataset.lane : null, slider = focus?.type === 'range' && view.contains(focus);
            if (!next) return false;
            model = next; seen = raceOf(getState()).at;
            // A run that stopped has a smaller clock than the one that ran on: the line goes to the true clock at once.
            if (held != null && !model.known && held > liveClock()) held = null;
            const list = model.all.map(r => r.name).join() + '|' + model.run.name + '|' + model.rivals.map(r => r.name).join() + '|' + model.rival?.name;
            if (list !== names) { names = list; $('.rt-choice').innerHTML = pickHtml(model); }
            $('.rt-body').innerHTML = trackHtml(model); draw();
            // New numbers keep the reader's place.
            if (lane) $(`[data-lane="${CSS.escape(lane)}"]`)?.focus({ preventScroll: true }); else if (slider) $('input[type=range]').focus({ preventScroll: true });
            return true;
        };
        /** Resume at the same pace as a full replay. A manual seek cancels the pending frame. */
        const sweep = () => {
            const start = held != null && held < liveClock() ? held : 0;
            const ms = Math.max(1, 9_000 * (1 - start / Math.max(1, liveClock())));
            replaying = true;
            const from = global.performance.now(), mine = ++motion, step = t => {
                if (mine !== motion || !view.isConnected) return;
                const part = Math.max(0, Math.min(1, (t - from) / ms));
                replaying = part < 1;
                held = replaying ? start + (liveClock() - start) * part : null; draw();
                if (part < 1) global.requestAnimationFrame(step);
            };
            held = start; draw(); global.requestAnimationFrame(step);
        };
        // With an unknown finish there is nothing to show after the live clock.
        const hold = clock => { motion++; replaying = false; held = !model.known && clock > liveClock() ? null : clock; draw(); };
        const place = e => {
            const box = $('.rt-over').getBoundingClientRect(), clock = Math.max(0, Math.min(1, (e.clientX - box.left) / box.width)) * model.end;
            // Near the live clock the line snaps back to it.
            hold(Math.abs(clock - liveClock()) < model.end / 120 ? null : clock);
        };
        view.addEventListener('pointerdown', e => {
            if (e.target === view) { view.close(); return; }
            if (e.button || !e.target.closest('.rt-track')) return;
            view.setPointerCapture(e.pointerId); place(e);
        });
        view.addEventListener('pointermove', e => { if (view.hasPointerCapture(e.pointerId)) place(e); });
        view.addEventListener('pointerover', e => say(e.target.closest?.('.rt-lane')?.dataset.lane));
        view.addEventListener('focusin', e => say(e.target.closest?.('.rt-lane')?.dataset.lane));
        view.addEventListener('keydown', e => {
            const step = { ArrowDown: 'nextElementSibling', ArrowUp: 'previousElementSibling' }[e.key], to = step && e.target.closest?.('.rt-lane')?.[step];
            if (to) { e.preventDefault(); to.focus(); }
        });
        view.addEventListener('input', e => { if (e.target.type === 'range') hold(Number(e.target.value)); });
        view.addEventListener('change', e => {
            const what = e.target.dataset.rtDo;
            if (what === 'run') { name = e.target.value; held = null; replaying = false; motion++; } else if (what === 'against') against = e.target.value; else return;
            build(); $(`[data-rt-do=${what}]`)?.focus();
        });
        view.addEventListener('click', e => {
            const what = e.target.closest('button')?.dataset.rtDo;
            if (what === 'close') view.close();
            if (what === 'replay') { if (replaying) hold(held); else sweep(); }
            if (what === 'now') { hold(null); play.focus(); }
            if (what === 'previous' || what === 'next') {
                const clock = held ?? liveClock();
                const stop = what === 'previous' ? model.stops.findLast(t => t < clock) : model.stops.find(t => t > clock);
                if (stop != null) {
                    hold(stop);
                    const names = model.ids.filter(id => model.run.done.has(id) && model.run.times[id] === stop).map(label);
                    $('.rt-key').hidden = true;
                    $('.rt-line').hidden = false;
                    $('.rt-line').textContent = `${list(names)} finished at ${num(stop)} ticks.`;
                }
            }
        });
        const timer = global.setInterval(() => {
            if (doc.hidden) return;
            const at = raceOf(getState())?.at;
            if (at != null && at !== seen) build(); else if (held == null) draw();
        }, 200);
        view.addEventListener('close', () => { global.clearInterval(timer); motion++; view.remove(); options.closed?.(); });
        if (!trackModel(getState(), name, against)) { global.clearInterval(timer); return null; }
        doc.body.append(view); build(); view.showModal();
        return view;
    }

    const has = state => { const race = raceOf(state); return !!race && (race.runs.length > 0 || race.finished.length > 0 || race.faults?.length > 0); };

    global.atlasRace = { race: raceOf, html, tick, open: openTrack, trackModel, trackHtml, trackFrame, lines, rowText, news, newsText, flash, icon, find, isRunner, shown, running, look, follow, has, playing: state => runs(state).find(r => r.state === 'playing')?.account ?? null };
})(globalThis);
