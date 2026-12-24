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
${r.note ? `<p class="rc-note">${esc(r.note)}</p>` : ''}${stageCard(r)}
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

    global.atlasRace = { html, tick, lines, find, shown, running, playing: state => runs(state).some(r => r.state === 'playing'), has: state => !!state?.splits && (runs(state).length > 0 || state.splits.finished.length > 0 || state.splits.faults?.length > 0) };
})(globalThis);
