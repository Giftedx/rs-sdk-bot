// The Race panel: the live Iron Man runs as a speedrun timer. One clock, 22 splits, each against the best finished run.
// Pure functions from the server's `splits` state (scripts/ironman-live-run/race-read.ts) to HTML, so bun tests them. operations.js
// owns the panel and its clicks; client-shell.js takes the overlay lines. Only the owner's state holds `splits`.
(function (global) {
    const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
    const num = v => Math.round(v).toLocaleString('en-US');
    const signed = v => v == null ? '' : v === 0 ? '±0' : (v > 0 ? '+' : '−') + num(Math.abs(v));
    // Ahead is green and behind is red, as speedrun timers colour a split.
    const pace = v => v == null ? '' : v <= 0 ? 'ahead' : 'behind';
    const percent = (a, b) => b > 0 ? Math.max(0, Math.min(100, a / b * 100)) : 0;
    const ICON = { overall: 'skill-overall.png', questpoints: 'tab-quests.png' };
    const icon = id => '/client-assets/' + (ICON[id] || 'skill-' + String(id).replace(/[^a-z]/g, '') + '.png');
    const STATE = { playing: 'in the world', offline: 'offline', held: 'held', done: 'finished' };
    // The clock runs on between two reads of the server. It stops after this time without a new read.
    const RUN_ON_MS = 60_000;
    // The server reads the race files every 15 s. Older numbers show their age.
    const STALE_MS = 90_000;

    /** The ticks of `base` (a count at `at`) by now, for a run in the world. */
    const running = (base, run, at, now, tickMs) =>
        run.state === 'playing' && tickMs > 0 ? base + Math.max(0, Math.min(RUN_ON_MS, now - at)) / tickMs : base;

    const runs = state => state?.splits?.runs || [];
    const find = (state, name) => runs(state).find(r => r.account.toLowerCase() === String(name ?? '').toLowerCase()) || null;
    /** The run to show: the chosen account's run, else the first run (the runs in play come first). */
    const shown = (state, name) => find(state, name) || runs(state)[0] || null;

    // A live number carries its base, so tick() moves it with no new HTML.
    const live = (base, cls) => `<span class="${cls}" data-race-ticks="${Math.round(base)}">${num(base)}</span>`;

    /** The Overall finish against rank 1, in words: "4,356 ahead". */
    const margin = v => v == null ? '' : v === 0 ? 'level' : `${num(Math.abs(v))} ${v < 0 ? 'ahead' : 'behind'}`;
    const overall = r => r.splits.find(s => s.id === 'overall');

    /**
     * The question of the race: does this run take Overall from rank 1? The track runs from the first login to the later
     * of the two finishes. The bar is the clock now, the white mark our finish, the gold mark the time to beat.
     */
    function goalCard(r, target) {
        const o = overall(r);
        if (!target || r.toBeat == null || o?.ticks == null) return '';
        const end = Math.max(o.ticks, target.ticks, r.clock), at = v => percent(v, end).toFixed(2) + '%';
        const done = o.state === 'done', say = `${done ? 'Overall finished' : 'Overall forecast'} at ${num(o.ticks)} ticks, ${margin(r.toBeat)}. Rank 1 is ${target.name} at ${num(target.ticks)}.`;
        return `<div class="rc-goal" title="${esc(say)}"><div class="rc-label">Overall against rank 1<span>${done ? 'finished' : 'forecast'}</span></div>
<strong class="${pace(r.toBeat)}">${margin(r.toBeat)}</strong>
<div class="rc-track" role="img" aria-label="${esc(say)}"><i style="width:${at(Math.min(r.clock, o.ticks))}"></i><u style="left:${at(o.ticks)}"></u><s style="left:${at(target.ticks)}"></s></div>
<div class="rc-goal-foot"><span>Us <b>${num(o.ticks)}</b></span><span>${esc(target.name)} <b>${num(target.ticks)}</b></span></div></div>`;
    }

    function runCard(r, on) {
        const goal = r.toBeat != null;
        return `<button class="rc-run${on ? ' on' : ''}" data-op="race-run" data-value="${esc(r.account)}" aria-pressed="${on}" title="Show and watch ${esc(r.account)}">
<span class="rc-name"><i class="rc-dot ${r.state}"></i>${esc(r.account)}</span><b>${r.done}<small>/${r.splits.length}</small></b><em class="${pace(goal ? r.toBeat : r.delta)}">${goal ? margin(r.toBeat) : signed(r.delta) || '—'}</em></button>`;
    }

    function stageCard(r) {
        const s = r.stage;
        if (!s) return `<div class="rc-stage"><div class="rc-stage-top"><strong>Between two stages</strong></div>${thenLine(r)}</div>`;
        const over = s.planned != null && s.ticks > s.planned;
        const share = percent(s.ticks, s.planned || 0);
        return `<div class="rc-stage" title="${esc(s.detail)}"><div class="rc-stage-top"><strong>${esc(s.title)}</strong><span>stage ${s.place}/${s.of}</span></div>
<div class="rc-bar${over ? ' over' : ''}" role="img" aria-label="${Math.round(share)}% of the usual ticks"><i style="width:${share.toFixed(1)}%"></i></div>
<div class="rc-stage-foot"><span>${live(s.ticks, '')}${s.planned != null ? ' of ' + num(s.planned) : ''} ticks${over ? ` · <b class="behind">${num(s.ticks - s.planned)} over the usual</b>` : ''}</span>${s.idlePct == null ? '' : `<span title="The share of recent stage ticks with no action">idle ${s.idlePct}%</span>`}</div>${thenLine(r)}</div>`;
    }
    const thenLine = r => r.next.length ? `<div class="rc-then"><span>Next</span>${r.next.map(n => `<b>${esc(n)}</b>`).join('')}</div>` : '';

    function splitRow(s, best) {
        const value = s.ticks == null ? '—' : num(s.ticks);
        const about = [
            s.state === 'done' ? `${s.label} is complete at ${value} ticks` : s.ticks == null ? `${s.label}: no finish is known` : `${s.label}: forecast finish at ${value} ticks`,
            best && s.delta != null ? `${signed(s.delta)} ticks against ${best}` : '',
            s.rank ? `rank ${s.rank} on the Iron Man board` : '',
            s.leader ? `board leader ${s.leader.name}${s.leader.done ? ` at ${num(s.leader.ticks)}` : ', not complete'}` : '',
        ].filter(Boolean).join('\n');
        return `<li class="rc-split ${s.state}" title="${esc(about)}"><img src="${icon(s.id)}" alt=""><span>${esc(s.label)}</span><em class="${pace(s.delta)}">${signed(s.delta)}</em><b>${value}</b></li>`;
    }

    function finishedList(race, r) {
        const rows = race.finished.map(f => ({ name: f.account, score: f.score, self: false }));
        if (r?.score != null) rows.push({ name: r.account, score: r.score, self: true });
        if (!rows.length) return '';
        rows.sort((a, b) => a.score - b.score);
        return `<div class="rc-label">All runs, best score first<span>sum of 22 boards</span></div><ol class="rc-finished">${rows.map((f, i) =>
            `<li class="${f.self ? 'self' : ''}"><i>${i + 1}</i><span>${esc(f.name)}${f.self ? ' <small>forecast</small>' : ''}</span><b>${num(f.score)}</b></li>`).join('')}</ol>`;
    }

    /** What the reader must know before the numbers: a file that cannot be read, and the age of old numbers. */
    function notes(state) {
        const race = state.splits, age = (state.now ?? race.at) - race.at;
        const old = age > STALE_MS ? [`These numbers are ${age < 7_200_000 ? Math.round(age / 60_000) + ' min' : Math.round(age / 3_600_000) + ' h'} old. The server has read no newer ones.`] : [];
        return [...old, ...(race.faults || [])].map(n => `<p class="rc-note" role="status">${esc(n)}</p>`).join('');
    }

    function html(state, name) {
        const race = state?.splits;
        if (!race) return '<div class="rc-empty"><strong>No race data yet</strong><p>The server sends it with the next state.</p></div>';
        const r = shown(state, name), best = race.best?.account;
        if (!r) return `${notes(state)}<div class="rc-empty"><strong>No run is in play</strong><p>Add a live run to swarm.json and it shows here.</p></div>${finishedList(race, null)}`;
        return `${notes(state)}<div class="rc-runs">${race.runs.map(x => runCard(x, x === r)).join('')}</div>
${goalCard(r, race.target)}
<div class="rc-clock ${r.state}"><div class="rc-label">Board clock<span>${STATE[r.state] || esc(r.state)}</span></div>${live(r.clock, 'rc-time')}<small>ticks${best && r.delta != null ? ` · <b class="${pace(r.delta)}">${signed(r.delta)}</b> on all 22 boards against ${esc(best)}` : ''}</small></div>
${r.note ? `<p class="rc-note">${esc(r.note)}</p>` : ''}${stageCard(r)}${trackButton(state, r)}
<div class="rc-label">Splits<span>${r.done} of ${r.splits.length} done</span></div><ol class="rc-splits">${r.splits.map(s => splitRow(s, best)).join('')}</ol>${finishedList(race, r)}`;
    }

    /** Moves the clock and the stage ticks on the page. `root` is the panel body, `now` the server's time. */
    function tick(root, state, name, now) {
        const r = shown(state, name);
        if (!r) return;
        for (const el of root?.querySelectorAll?.('[data-race-ticks]') || []) {
            const text = num(Math.floor(running(Number(el.dataset.raceTicks), r, state.splits.at, now, state.world?.tickMs)));
            if (el.textContent !== text) el.textContent = text;
        }
    }

    /** The game overlay's lines for a run account, [label, value] each; empty for any other account. */
    function lines(state, name) {
        const r = find(state, name);
        if (!r) return [];
        const s = r.stage;
        return [
            ...(s ? [['Stage', s.title], ['Stage ticks', num(s.ticks) + (s.planned != null ? ' / ' + num(s.planned) : '')]] : []),
            ...(r.toBeat != null ? [['Overall', margin(r.toBeat)]] : []),
            ['Board clock', num(r.clock)], ['Boards', r.done + ' / ' + r.splits.length],
        ];
    }

    // ---- The race track: one lane for each board, and one clock line across all of them ----
    // Each logged-in tick moves every open lane by one tick. The score is the length of all lanes together.

    const label = id => id === 'questpoints' ? 'Quest Points' : id.charAt(0).toUpperCase() + id.slice(1);
    const span = (ticks, tickMs) => { const min = Math.round(ticks * (tickMs || 400) / 60_000); return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`; };

    // Speedrunners call this the sum of best: the best time of each board, taken from any run.
    const BEST = 'Best of all runs';
    /** Every run that the race track can show, the live ones first: a time for each board (a finish or a forecast) and the boards that are done. */
    function entrants(race) {
        const live = race.runs.map(r => ({
            name: r.account, live: r, clock: r.clock, done: new Set(r.splits.filter(s => s.state === 'done').map(s => s.id)),
            // A board that is open now cannot end before the clock.
            times: Object.fromEntries(r.splits.map(s => [s.id, s.ticks == null || s.state === 'done' ? s.ticks : Math.max(s.ticks, r.clock)])),
        }));
        const past = race.finished.filter(f => !live.some(r => r.name === f.account) && Object.keys(f.times).length)
            .map(f => ({ name: f.account, live: null, clock: Math.max(...Object.values(f.times)), done: new Set(Object.keys(f.times)), times: f.times }));
        const all = [...live, ...past];
        if (all.length < 3) return all;
        const best = {}, by = {};
        for (const r of all) for (const id of r.done) if (!(best[id] <= r.times[id])) { best[id] = r.times[id]; by[id] = r.name; }
        return [...all, { name: BEST, live: null, clock: Math.max(...Object.values(best)), done: new Set(Object.keys(best)), times: best, by }];
    }

    /** The score at a clock: a board costs its finish, or the clock while it is open. */
    const scoreAt = (run, clock) => Object.values(run.times).reduce((sum, t) => sum + (t == null ? clock : Math.min(t, clock)), 0);
    /** The boards that a run has done at a clock. After the live clock a forecast counts as done. */
    const isDone = (run, id, clock) => run.times[id] != null && run.times[id] <= clock && (run.done.has(id) || clock > run.clock);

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
        const race = state?.splits, all = race ? entrants(race) : [];
        const named = n => all.find(r => r.name.toLowerCase() === String(n ?? '').toLowerCase());
        const run = named(name) || all[0];
        if (!run) return null;
        const byScore = race.finished.map(f => f.account).filter(n => n !== run.name);
        const rival = [named(against), named(byScore[0]), all.find(r => r !== run)].find(r => r && r !== run) || null;
        const last = Math.max(run.clock, ...[run, rival].filter(Boolean).flatMap(r => Object.values(r.times)).filter(t => t != null));
        const step = gridStep(last), end = Math.ceil(last / (step / 2)) * (step / 2);
        const leaders = Object.fromEntries((race.runs[0]?.splits || []).map(s => [s.id, s.leader]));
        const ids = Object.keys(run.times).sort((a, b) => (run.times[a] ?? Infinity) - (run.times[b] ?? Infinity) || label(a).localeCompare(label(b)));
        return { all, run, rival, end, step, ids, leaders, target: race.target, tickMs: state.world?.tickMs || 400,
            ranks: Object.fromEntries((run.live?.splits || []).map(s => [s.id, s.rank])),
            others: all.filter(r => !r.live && !r.by && r !== run && r !== rival), curve: rival ? gapCurve(run, rival, end) : [] };
    }

    const at = (m, v) => (Math.max(0, Math.min(1, v / m.end)) * 100).toFixed(3) + '%';

    /** One lane in words, for the reader line and for a screen reader. */
    function laneWords(m, id) {
        const t = m.run.times[id], g = m.rival?.times[id], lead = m.leaders[id];
        return [
            t == null ? `${label(id)}: no finish is known` : `${label(id)}: ${m.run.done.has(id) ? 'done' : 'forecast'} at ${num(t)}, ${span(t, m.tickMs)}`,
            t != null && g != null ? `${margin(t - g)}${t < g ? ' of' : t === g ? ' with' : ''} ${m.rival.by?.[id] ?? m.rival.name} (${num(g)})` : '',
            m.ranks[id] ? `rank ${m.ranks[id]}` : '', lead?.done ? `rank 1 is ${lead.name} at ${num(lead.ticks)}` : '',
        ].filter(Boolean).join(' · ');
    }

    function lane(m, id) {
        const t = m.run.times[id], g = m.rival?.times[id], delta = t == null || g == null ? null : t - g, lead = m.leaders[id];
        const mark = (cls, v) => v == null || v > m.end ? '' : `<i class="${cls}" style="left:${at(m, v)}"></i>`;
        return `<li class="rt-lane" data-lane="${esc(id)}" tabindex="${id === m.ids[0] ? 0 : -1}" aria-label="${esc(laneWords(m, id))}" style="--t:${t == null ? '100%' : at(m, t)}">
<span class="rt-name">${esc(label(id))}</span><span class="rt-track">${m.others.map(r => mark('rt-other', r.times[id])).join('')}<i class="rt-run"></i><i class="rt-rest"></i>${delta ? `<i class="rt-gap ${pace(delta)}" style="left:${at(m, Math.min(t, g))};right:${(100 - parseFloat(at(m, Math.max(t, g)))).toFixed(3)}%"></i>` : ''}${mark('rt-lead', lead?.done ? lead.ticks : null)}${mark('rt-rival', g)}<img class="rt-goal" src="${icon(id)}" alt=""><img class="rt-icon" src="${icon(id)}" alt=""></span>
<b>${t == null ? '—' : num(t)}</b><em class="${pace(delta)}">${signed(delta)}</em></li>`;
    }

    /** The sum of each column: the score of the run and its gap to the rival, with the forecasts in it. */
    function total(m) {
        const known = m.ids.every(id => m.run.times[id] != null), sum = scoreAt(m.run, Infinity), gap = m.rival ? sum - scoreAt(m.rival, Infinity) : null;
        return known ? `<b>${num(sum)}</b><em class="${pace(gap)}">${signed(gap)}</em>` : '<b>—</b><em></em>';
    }

    /** The gap line under the lanes: above the rule the run is ahead of the rival, below it is behind. */
    function gapGraph(m) {
        if (!m.rival) return `<div class="rt-graph"><span class="rt-name">Score</span><span class="rt-track"></span>${total(m)}</div>`;
        const top = Math.max(1, ...m.curve.map(([, v]) => -v)), low = Math.max(1, ...m.curve.map(([, v]) => v)), all = top + low;
        const x = t => (t / m.end * 1000).toFixed(1), y = v => ((top + v) / all * 100).toFixed(2), zero = y(0);
        const line = m.curve.map(([t, v]) => `${x(t)},${y(v)}`).join(' ');
        const area = `M0,${zero} L${line.replaceAll(' ', ' L')} L1000,${zero} Z`;
        return `<div class="rt-graph"><span class="rt-name">Score<small>the gap</small></span><span class="rt-track"><svg viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">
<clipPath id="rt-up"><rect width="1000" height="${zero}"/></clipPath><clipPath id="rt-low"><rect y="${zero}" width="1000" height="${(100 - zero).toFixed(2)}"/></clipPath>
<path class="ahead" d="${area}" clip-path="url(#rt-up)"/><path class="behind" d="${area}" clip-path="url(#rt-low)"/><line x1="0" x2="1000" y1="${zero}" y2="${zero}"/><polyline points="${line}"/></svg><i class="rt-dot"></i></span>
${total(m)}</div>`;
    }

    /** The two choices of the reader: the run, and the run that it races against. */
    function pickHtml(m) {
        const select = (what, runs, chosen) => `<select data-rt-do="${what}">${runs.map(r => `<option value="${esc(r.name)}"${r === chosen ? ' selected' : ''}>${esc(r.name)}</option>`).join('')}</select>`;
        return `<label>Run ${select('run', m.all, m.run)}</label>${m.rival ? `<label>against ${select('against', m.all.filter(r => r !== m.run), m.rival)}</label>` : ''}`;
    }

    function trackHtml(m) {
        const grid = [];
        for (let v = 0; v <= m.end; v += m.step) grid.push(v);
        return `<div class="rt-facts"><div><small data-rt="when"></small><strong data-rt="clock"></strong><small data-rt="time"></small></div><div><small>Score</small><strong data-rt="score"></strong><small data-rt="open"></small></div><div>${m.rival ? `<small>Against ${esc(m.rival.name)}</small><strong data-rt="gap"></strong><small data-rt="gap-end"></small>` : ''}</div><div>${overallFact(m)}</div></div>
<div class="rt-chart"><div class="rt-over" aria-hidden="true">${grid.map(v => `<i style="left:${at(m, v)}"></i>`).join('')}<u></u></div>
<div class="rt-axis"><span class="rt-name">Board</span><span class="rt-track">${grid.map(v => `<i style="left:${at(m, v)}">${v ? num(v) : '0'}<small>${v ? (v * m.tickMs / 3_600_000).toFixed(1) + ' h' : 'ticks'}</small></i>`).join('')}<output data-rt="flag"></output><input type="range" min="0" max="${m.end}" step="${Math.max(1, Math.round(m.end / 1000))}" aria-label="Clock"></span><b>Finish</b><em>${m.rival ? 'Gap' : ''}</em></div>
<ol class="rt-lanes">${m.ids.map(id => lane(m, id)).join('')}</ol>${gapGraph(m)}</div>
<div class="rt-foot"><p class="rt-key">${legend(m)}</p><p class="rt-line" aria-live="polite" hidden></p></div>`;
    }

    /** The race track as a small picture for the panel: the lanes, the gaps and the clock line. */
    function trackButton(state, r) {
        const m = trackModel(state, r.account);
        if (!m?.rival) return '';
        const line = { done: '', open: '', rest: '', ahead: '', behind: '' }, x = v => (v / m.end * 300).toFixed(1), clock = m.run.clock;
        m.ids.forEach((id, i) => {
            const t = m.run.times[id], g = m.rival.times[id], y = i * 4 + 2, done = isDone(m.run, id, clock), seg = (kind, a, b) => { line[kind] += `M${x(a)} ${y}H${x(b)}`; };
            seg(done ? 'done' : 'open', 0, done ? t : clock);
            if (!done && t != null) seg('rest', clock, t);
            if (t != null && g != null && t !== g) seg(pace(t - g), t, g);
        });
        return `<button class="rc-lanes" data-op="race-track" aria-label="Open the race track of ${esc(r.account)}"><svg viewBox="0 0 300 ${m.ids.length * 4}" preserveAspectRatio="none" aria-hidden="true">${Object.entries(line).map(([kind, d]) => d ? `<path class="m-${kind}" d="${d}"/>` : '').join('')}<path class="m-now" d="M${x(clock)} 0V${m.ids.length * 4}"/></svg><span><b>Race track</b><small>${m.ids.length} boards, one clock</small></span></button>`;
    }

    function overallFact(m) {
        const t = m.run.times.overall, target = m.target;
        if (t == null || !target) return '';
        const left = m.run.done.has('overall') ? `finished at ${num(t)}` : `forecast ${num(t)}, ${span(t - m.run.clock, m.tickMs)} to go`;
        return `<small>Overall against rank 1</small><strong class="${pace(t - target.ticks)}">${margin(t - target.ticks)}</strong><small title="Rank 1 is ${esc(target.name)} at ${num(target.ticks)}">${left}</small>`;
    }

    /** Puts the clock line at `clock` and moves every number, lane and mark that follows it. */
    function trackFrame(root, m, clock, live) {
        const open = m.ids.filter(id => !isDone(m.run, id, clock)), put = (key, text, cls) => {
            const el = root.querySelector(`[data-rt="${key}"]`);
            if (el && el.textContent !== text) el.textContent = text;
            if (el && cls != null && el.className !== cls) el.className = cls;
        };
        root.style.setProperty('--c', at(m, clock));
        for (const el of root.querySelectorAll('.rt-lane')) {
            const id = el.dataset.lane, state = !isDone(m.run, id, clock) ? 'open' : m.run.done.has(id) ? 'done' : 'will';
            if (el.dataset.state !== state) el.dataset.state = state;
        }
        put('when', !m.run.live ? 'Clock, finished run' : live ? `Clock, ${STATE[m.run.live.state] || 'now'}` : clock > m.run.clock ? 'Clock, forecast' : 'Clock, back then');
        put('flag', num(Math.floor(clock)));
        put('clock', num(Math.floor(clock))); put('time', span(clock, m.tickMs) + ' in the world');
        put('score', num(scoreAt(m.run, clock)));
        put('open', open.length ? `${open.length} open: each tick adds ${open.length}` : 'all boards done');
        if (!m.rival) return;
        const gap = Math.round(scoreAt(m.run, clock) - scoreAt(m.rival, clock)), last = m.curve.at(-1)[1];
        put('gap', margin(gap), pace(gap));
        put('gap-end', `at this clock, ${margin(Math.round(last))} at the end`);
        const top = Math.max(1, ...m.curve.map(([, v]) => -v)), low = Math.max(1, ...m.curve.map(([, v]) => v)), dot = root.querySelector('.rt-dot');
        if (dot) dot.style.top = ((top + gap) / (top + low) * 100).toFixed(2) + '%';
    }

    const legend = m => [
        ['run', esc(m.run.name)], ...(m.rival ? [['rival', esc(m.rival.name)]] : []), ['lead', 'rank 1'], ...(m.others.length ? [['other', 'other finished runs']] : []),
        ...(m.run.live ? [['rest', 'forecast']] : []), ...(m.rival ? [['ahead', 'ahead'], ['behind', 'behind']] : []),
    ].map(([cls, text]) => `<span><i class="k-${cls}"></i>${text}</span>`).join('') + '<span class="rt-hint">Drag the clock line to go back in time.</span>';

    /**
     * Opens the race track over the page. `getState` and `getName` give the current state and account, `now` the server's time.
     * The clock line follows the live clock until the reader drags it.
     */
    function openTrack(getState, getName, now, options = {}) {
        const doc = global.document, view = doc.createElement('dialog'), $ = q => view.querySelector(q);
        let name = getName(), against = options.against || null, held = null, motion = 0, model = null, seen = null, names = '';
        const still = options.still || global.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
        doc.querySelector('dialog.rt')?.close();
        view.className = 'rt';
        view.setAttribute('aria-label', 'Race track');
        view.innerHTML = `<header><h2>One clock, 22 boards</h2><button class="rt-close" data-rt-do="close" aria-label="Close the race track">×</button></header>
<div class="rt-pick"><span class="rt-choice"></span><button data-rt-do="now" hidden>Back to now</button><button data-rt-do="replay" title="Run the clock from the first login again">Replay</button></div><div class="rt-body"></div>`;
        const liveClock = () => model.run.live ? running(model.run.clock, model.run.live, seen, now(), model.tickMs) : model.run.clock;
        const draw = () => {
            const clock = held ?? liveClock(), slider = $('input[type=range]');
            trackFrame(view, model, clock, held == null);
            $('[data-rt-do=now]').hidden = held == null;
            if (doc.activeElement !== slider) slider.value = String(Math.round(clock));
        };
        // The foot shows the key, or the words of the lane under the pointer.
        const say = id => { const line = $('.rt-line'); line.textContent = id ? laneWords(model, id) : ''; line.hidden = !id; $('.rt-key').hidden = !!id; };
        const build = () => {
            const next = trackModel(getState(), name, against), focus = doc.activeElement, lane = view.contains(focus) ? focus.dataset.lane : null, slider = focus?.type === 'range' && view.contains(focus);
            if (!next) return false;
            model = next; seen = getState().splits.at;
            const list = model.all.map(r => r.name).join() + '|' + model.run.name + '|' + model.rival?.name;
            if (list !== names) { names = list; $('.rt-choice').innerHTML = pickHtml(model); }
            $('.rt-body').innerHTML = trackHtml(model); draw();
            // New numbers keep the reader's place.
            if (lane) $(`[data-lane="${lane}"]`)?.focus({ preventScroll: true }); else if (slider) $('input[type=range]').focus({ preventScroll: true });
            return true;
        };
        /** Moves the clock line from the first login to the live clock: the race again, in `ms`. */
        const sweep = ms => {
            const from = global.performance.now(), mine = ++motion, step = t => {
                if (mine !== motion || !view.isConnected) return;
                const part = Math.max(0, Math.min(1, (t - from) / ms));
                held = part < 1 ? liveClock() * part : null; draw();
                if (part < 1) global.requestAnimationFrame(step);
            };
            held = 0; draw(); global.requestAnimationFrame(step);
        };
        const place = e => {
            const box = $('.rt-over').getBoundingClientRect();
            motion++; held = Math.max(0, Math.min(1, (e.clientX - box.left) / box.width)) * model.end;
            // Near the live clock the line snaps back to it.
            if (Math.abs(held - liveClock()) < model.end / 120) held = null;
            draw();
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
        view.addEventListener('input', e => { if (e.target.type === 'range') { motion++; held = Number(e.target.value); draw(); } });
        view.addEventListener('change', e => {
            const what = e.target.dataset.rtDo;
            if (what === 'run') { name = e.target.value; held = null; motion++; } else if (what === 'against') against = e.target.value; else return;
            build(); $(`[data-rt-do=${what}]`)?.focus();
        });
        view.addEventListener('click', e => {
            const what = e.target.closest('button')?.dataset.rtDo;
            if (what === 'close') view.close();
            if (what === 'replay') sweep(9_000);
            if (what === 'now') { motion++; held = null; draw(); $('[data-rt-do=replay]').focus(); }
        });
        const timer = global.setInterval(() => {
            if (doc.hidden) return;
            const at = getState()?.splits?.at;
            if (at != null && at !== seen) build(); else if (held == null) draw();
        }, 200);
        view.addEventListener('close', () => { global.clearInterval(timer); motion++; view.remove(); options.closed?.(); });
        if (!trackModel(getState(), name, against)) { global.clearInterval(timer); return null; }
        doc.body.append(view); build(); view.showModal();
        if (!still) sweep(900);
        return view;
    }

    global.atlasRace = { html, tick, open: openTrack, trackModel, trackHtml, trackFrame, lines, find, shown, running, playing: state => runs(state).some(r => r.state === 'playing'), has: state => !!state?.splits && (runs(state).length > 0 || state.splits.finished.length > 0 || state.splits.faults?.length > 0) };
})(globalThis);
