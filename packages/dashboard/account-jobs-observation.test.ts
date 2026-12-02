import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { coordinationView } from './coordination';
import { controlView } from './publish-relay';
import { allocation, escapeHtml } from './client-vm';

const operationsSource = readFileSync(new URL('./operations.js', import.meta.url), 'utf8');

interface FakeNode {
    tagName: string;
    id: string;
    className: string;
    textContent: string;
    hidden: boolean;
    disabled: boolean;
    tabIndex: number;
    scrollTop: number;
    value: string;
    title: string;
    _h?: string;
    _innerHTML: string;
    innerHTML: string;
    attrs: Record<string, string>;
    dataset: Record<string, string>;
    style: Record<string, string> & { setProperty?: (k: string, v: string) => void };
    children: FakeNode[];
    parentElement: FakeNode | null;
    classList: {
        add: (...c: string[]) => void;
        remove: (...c: string[]) => void;
        toggle: (c: string, force?: boolean) => boolean;
        contains: (c: string) => boolean;
    };
    listeners: Record<string, ((e: any) => void)[]>;
    addEventListener: (type: string, fn: (e: any) => void) => void;
    dispatchEvent: (type: string, event: any) => void;
    setAttribute: (k: string, v: string) => void;
    getAttribute: (k: string) => string | null;
    hasAttribute: (k: string) => boolean;
    removeAttribute: (k: string) => void;
    append: (...nodes: any[]) => void;
    prepend: (...nodes: any[]) => void;
    after: (...nodes: any[]) => void;
    insertBefore: (node: any, ref: any) => any;
    remove: () => void;
    replaceWith: (node: any) => void;
    replaceChildren: (...nodes: any[]) => void;
    querySelector: (sel: string) => FakeNode | null;
    querySelectorAll: (sel: string) => FakeNode[];
    closest: (sel: string) => FakeNode | null;
    contains: (node: any) => boolean;
    focus: () => void;
    onclick?: ((e: any) => void) | null;
    readonly isConnected: boolean;
    readonly firstElementChild: FakeNode | null;
    readonly nextElementSibling: FakeNode | null;
}

function createOpsDom() {
    let active: FakeNode | null = null;
    let bodyNode: FakeNode;

    const parseAttrs = (raw: string) => {
        const attrs: Record<string, string> = {};
        for (const m of raw.matchAll(/([A-Za-z0-9_-]+)(?:="([^"]*)")?/g)) {
            if (m[1]) attrs[m[1]] = m[2] ?? '';
        }
        return attrs;
    };

    const parseHtml = (parent: FakeNode, markup: string) => {
        parent.children = [];
        const tokens = String(markup).match(/<\/?[a-zA-Z0-9-]+(?:\s+[^>]*)?>|[^<]+/g) || [];
        const stack: FakeNode[] = [parent];
        for (const tok of tokens) {
            if (tok.startsWith('</')) {
                if (stack.length > 1) stack.pop();
                continue;
            }
            if (tok.startsWith('<')) {
                const m = tok.match(/^<([a-zA-Z0-9-]+)\s*([^>]*?)(\/?)>$/);
                if (!m) continue;
                const tag = m[1]!.toUpperCase();
                const el = createEl(tag);
                for (const [k, v] of Object.entries(parseAttrs(m[2] || ''))) el.setAttribute(k, v);
                stack[stack.length - 1]!.append(el);
                if (m[3] !== '/' && !['IMG', 'INPUT', 'BR', 'HR', 'META', 'LINK'].includes(tag)) stack.push(el);
            } else {
                stack[stack.length - 1]!.textContent += tok;
            }
        }
    };

    const matches = (el: FakeNode, sel: string): boolean => {
        const p = sel.trim();
        if (!p) return false;
        const attrMatches = [...p.matchAll(/\[([^\]=]+)(?:="([^"]*)")?\]/g)];
        const bare = p.replace(/\[[^\]]+\]/g, '');
        const idMatch = bare.match(/#([A-Za-z0-9_-]+)/);
        if (idMatch && el.id !== idMatch[1]) return false;
        const classes = [...bare.matchAll(/\.([A-Za-z0-9_-]+)/g)].map(m => m[1]!);
        if (classes.some(c => !el.classList.contains(c))) return false;
        const tagMatch = bare.match(/^([A-Za-z0-9-]+)/);
        if (tagMatch && el.tagName !== tagMatch[1]!.toUpperCase()) return false;
        for (const am of attrMatches) {
            const k = am[1]!;
            let val = k in el.attrs ? el.attrs[k] : undefined;
            if (val === undefined && k.startsWith('data-')) {
                const camel = k.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
                if (camel in el.dataset) val = el.dataset[camel];
            }
            if (val === undefined) return false;
            if (am[2] !== undefined && val !== am[2]) return false;
        }
        return true;
    };

    const queryAll = (root: FakeNode, sel: string): FakeNode[] => {
        const alts = sel.split(',').map(s => s.trim()).filter(Boolean);
        const out: FakeNode[] = [];
        const walk = (node: FakeNode) => {
            for (const ch of node.children) {
                if (alts.some(a => matches(ch, a.split(/\s+/).at(-1)!))) out.push(ch);
                walk(ch);
            }
        };
        walk(root);
        return out;
    };

    function createEl(tag = 'DIV'): FakeNode {
        const classes = new Set<string>();
        const style: any = { setProperty(k: string, v: string) { style[k] = v; } };
        const el: FakeNode = {
            tagName: tag.toUpperCase(),
            id: '',
            textContent: '',
            hidden: false,
            disabled: false,
            tabIndex: 0,
            scrollTop: 0,
            value: '',
            title: '',
            _innerHTML: '',
            attrs: {},
            dataset: {},
            style,
            children: [],
            parentElement: null,
            listeners: {},
            classList: {
                add: (...c) => { for (const x of c) if (x) classes.add(x); el.attrs.class = [...classes].join(' '); },
                remove: (...c) => { for (const x of c) classes.delete(x); el.attrs.class = [...classes].join(' '); },
                toggle: (c, f) => {
                    const next = f === undefined ? !classes.has(c) : !!f;
                    if (next) classes.add(c); else classes.delete(c);
                    el.attrs.class = [...classes].join(' ');
                    return next;
                },
                contains: c => classes.has(c),
            },
            get className() { return [...classes].join(' '); },
            set className(v: string) {
                classes.clear();
                for (const c of String(v || '').split(/\s+/).filter(Boolean)) classes.add(c);
                el.attrs.class = [...classes].join(' ');
            },
            addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); },
            dispatchEvent(type, event) { for (const fn of this.listeners[type] ?? []) fn(event); },
            setAttribute(k, v) {
                this.attrs[k] = String(v);
                if (k === 'id') this.id = String(v);
                else if (k === 'title') this.title = String(v);
                else if (k === 'class') this.className = String(v);
                else if (k === 'hidden') this.hidden = true;
                else if (k === 'disabled') this.disabled = true;
                else if (k.startsWith('data-')) {
                    const camel = k.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
                    this.dataset[camel] = String(v);
                }
            },
            getAttribute(k) { return k in this.attrs ? this.attrs[k]! : null; },
            hasAttribute(k) { return k in this.attrs; },
            removeAttribute(k) { delete this.attrs[k]; },
            append(...nodes) {
                for (const n of nodes) {
                    if (!n || typeof n === 'string') continue;
                    n.remove?.();
                    n.parentElement = this;
                    this.children.push(n);
                }
            },
            prepend(...nodes) {
                for (let i = nodes.length - 1; i >= 0; i--) {
                    const n = nodes[i];
                    if (!n || typeof n === 'string') continue;
                    n.remove?.();
                    n.parentElement = this;
                    this.children.unshift(n);
                }
            },
            after(...nodes) {
                if (!this.parentElement) return;
                const idx = this.parentElement.children.indexOf(this);
                let offset = idx < 0 ? this.parentElement.children.length : idx + 1;
                for (const n of nodes) {
                    if (!n || typeof n === 'string') continue;
                    n.remove?.();
                    n.parentElement = this.parentElement;
                    this.parentElement.children.splice(offset++, 0, n);
                }
            },
            insertBefore(node, ref) {
                node.remove?.();
                node.parentElement = this;
                const idx = ref ? this.children.indexOf(ref) : -1;
                if (idx < 0) this.children.push(node); else this.children.splice(idx, 0, node);
                return node;
            },
            remove() {
                if (!this.parentElement) return;
                const i = this.parentElement.children.indexOf(this);
                if (i >= 0) this.parentElement.children.splice(i, 1);
                this.parentElement = null;
            },
            replaceWith(node) {
                if (!this.parentElement) return;
                const idx = this.parentElement.children.indexOf(this);
                node.remove?.();
                node.parentElement = this.parentElement;
                if (idx >= 0) this.parentElement.children.splice(idx, 1, node);
                this.parentElement = null;
            },
            replaceChildren(...nodes) {
                for (const ch of [...this.children]) ch.parentElement = null;
                this.children = [];
                this.append(...nodes);
            },
            querySelector(sel) { return queryAll(this, sel)[0] ?? null; },
            querySelectorAll(sel) { return queryAll(this, sel); },
            closest(sel) {
                let cur: FakeNode | null = this;
                while (cur) {
                    if (sel.split(',').some(s => matches(cur!, s))) return cur;
                    cur = cur.parentElement;
                }
                return null;
            },
            contains(node) {
                let cur = node;
                while (cur) { if (cur === this) return true; cur = cur.parentElement; }
                return false;
            },
            focus() { active = this; },
            get innerHTML() { return this._innerHTML; },
            set innerHTML(v: string) { this._innerHTML = String(v); parseHtml(this, this._innerHTML); },
            get isConnected() {
                let cur: FakeNode | null = this;
                while (cur) { if (cur === bodyNode) return true; cur = cur.parentElement; }
                return false;
            },
            get firstElementChild() { return this.children[0] ?? null; },
            get nextElementSibling() {
                if (!this.parentElement) return null;
                const i = this.parentElement.children.indexOf(this);
                return i >= 0 ? this.parentElement.children[i + 1] ?? null : null;
            },
        };
        return el;
    }

    bodyNode = createEl('BODY');
    const app = createEl('DIV'); app.className = 'app';
    const rail = createEl('NAV'); rail.className = 'client-rail';
    const railGap = createEl('SPAN'); railGap.className = 'rail-gap'; rail.append(railGap);
    const panel = createEl('ASIDE'); panel.className = 'client-plugin';
    const titleBar = createEl('DIV'); titleBar.className = 'client-plugin-title';
    const body = createEl('DIV'); body.className = 'client-plugin-body';
    panel.append(titleBar, body);
    app.append(rail, panel);
    bodyNode.append(app);

    const doc: any = {
        hidden: false,
        body: bodyNode,
        createElement: (tag: string) => createEl(tag),
        querySelector: (sel: string) => bodyNode.querySelector(sel),
        querySelectorAll: (sel: string) => bodyNode.querySelectorAll(sel),
        addEventListener: () => {},
        get activeElement() { return active || bodyNode; },
    };

    return { doc, app, body };
}

function mountOperations(initial: { state: any; owner?: boolean; selected?: string | null; plugin?: string }) {
    const { doc, app, body } = createOpsDom();
    let selectedPlugin = initial.plugin ?? 'fleet';
    const storage = new Map<string, string>();

    const ctx: any = {
        document: doc,
        localStorage: {
            getItem: (k: string) => storage.get(k) ?? null,
            setItem: (k: string, v: string) => { storage.set(k, String(v)); },
        },
        matchMedia: () => ({ matches: false, addEventListener: () => {} }),
        CSS: { escape: String },
        navigator: { clipboard: { writeText: async () => {} } },
        fetch: async () => ({ ok: false, status: 503, json: async () => ({}) }),
        crypto: { randomUUID: () => '00000000-0000-4000-8000-000000000000' },
        Option: function (text: string, value: string) {
            const opt = doc.createElement('OPTION');
            opt.textContent = text;
            opt.value = value;
            return opt;
        },
        setInterval: () => 0,
        clearInterval: () => {},
        setTimeout: () => 0,
        clearTimeout: () => {},
        S: initial.state,
        sel: initial.selected ?? null,
        detailPage: 0,
        E: escapeHtml,
        nf: (n: unknown) => String(n ?? 0),
        ago: () => '1s',
        age: () => '1s',
        dur: () => '1m',
        gp: (n: unknown) => String(n ?? 0),
        safeName: (n: unknown) => String(n ?? ''),
        pick: (name: string) => { ctx.sel = name; },
        st: (b: any) => [b.operation === 'observed' ? 'on' : 'off', b.operation || 'offline'],
        allocation,
        overallRank: () => null,
        compactRate: () => '',
        skillIcon: () => '',
        procGroups: () => [],
        moneyKey: (i: any) => String(i?.id ?? i?.name ?? ''),
        moneyPrice: () => null,
        idleOf: () => null,
        pluginNames: { fleet: 'Fleet', account: 'Account overview', jobs: 'Agents & jobs', operations: 'Command centre', dispatch: 'Operator desk', manager: 'Configuration' },
        defaultHidden: [],
        hiddenPlugins: () => [],
        icon: () => '',
        $: (s: string) => doc.querySelector(s),
        $$: (s: string) => doc.querySelectorAll(s),
        render: () => {},
    };

    const win: any = {
        atlasOperator: () => initial.owner ?? true,
        atlasPublicHidden: ['account', 'activity'],
        atlasPluginIdle: () => false,
        atlasClient: {
            selectedPlugin: () => selectedPlugin,
            openPlugin: (id: string) => { selectedPlugin = id; ctx.render(); },
            restoreLinkedPlugin: () => null,
            gameTab: () => {},
            openBank: () => {},
        },
        addEventListener: () => {},
    };
    ctx.window = win;
    ctx.globalThis = ctx;

    runInNewContext(operationsSource, ctx);
    if (initial.plugin) {
        selectedPlugin = initial.plugin;
        ctx.render();
    }

    return {
        body,
        openPlugin(id: string) {
            selectedPlugin = id;
            ctx.render();
        },
        setState(state: any, selected = ctx.sel) {
            ctx.S = state;
            ctx.sel = selected;
            ctx.render();
        },
        clickOp(op: string, value?: string) {
            const sel = value === undefined ? `[data-op="${op}"]` : `[data-op="${op}"][data-value="${value}"]`;
            const target = body.querySelector(sel);
            if (!target) throw new Error(`Missing [data-op] element: ${sel}`);
            app.dispatchEvent('click', { target });
        },
    };
}

const taskIds = (html: string) => [...html.matchAll(/data-op="task" data-value="([^"]*)"/g)].map(match => match[1]);

const emptyAcct = { side: 'local', role: 'helper', protectedClock: false, lifecycle: 'idle', skills: {}, quests: {}, pos: null, inventory: {}, equipment: {}, bank: { coins: 0, items: {}, observedAt: 0, trusted: false } };
function fleetStateFixture(over: Record<string, unknown> = {}) {
    return {
        schemaVersion: 1, emittedAt: 2000, side: 'local', server: 'localhost:8888', maxBots: 4,
        accounts: {
            Worker: { ...emptyAcct, name: 'Worker', lifecycle: 'running', activeJob: { activityId: 'skill_fishing_shrimp', demandId: 'g-run', startedAt: 1100 } },
            Queued: { ...emptyAcct, name: 'Queued' },
            Other: { ...emptyAcct, name: 'Other' },
        },
        activeChains: {
            Queued: { account: 'Queued', demandId: 'g-wait', scorePerHour: 80, steps: [{ stepKind: 'acquire', source: 'own_bank', itemId: 303, quantity: 1, estimatedTicks: 5, estimatedCoinCost: 0, coinFloatPreserved: 1000 }] },
            Worker: { account: 'Worker', demandId: 'g-run', scorePerHour: 150, steps: [{ stepKind: 'work', activityId: 'skill_fishing_shrimp', demandId: 'g-run', workerId: 'skiller', batchUnits: 10, estimatedTicks: 40, expectedValuePerHour: 150, config: {} }] },
            Other: { account: 'Other', demandId: 'g-other', scorePerHour: 90, steps: [{ stepKind: 'acquire', source: 'ge', itemId: 995, quantity: 1, estimatedTicks: 5, estimatedCoinCost: 0, coinFloatPreserved: 1000 }] },
        },
        idleReasons: {},
        goals: [
            { id: 'g-run', goalKind: 'specialist_prep', valueScore: 100, target: { kind: 'skill', account: 'Worker', skill: 'Fishing', targetLevel: 20 }, fulfilled: 0, remaining: 1, priorityWeight: 1, active: true },
            { id: 'g-wait', goalKind: 'coin_fund', valueScore: 50, target: { kind: 'coins', amount: 5000 }, fulfilled: 0, remaining: 1, priorityWeight: 1, active: true },
            { id: 'g-other', goalKind: 'coin_fund', valueScore: 40, target: { kind: 'coins', amount: 5000 }, fulfilled: 0, remaining: 1, priorityWeight: 1, active: true },
        ],
        campaigns: [], missions: [], pendingTransfers: [],
        quarantinedDefects: [
            { id: 'def-old', activityId: 'bank_deposit', faultSignature: 'bank closed', outcomeKind: 'worker_defect', account: 'Worker', observedAt: 100, quarantinedAt: 200, quarantined: true, logPath: 'a.log', detail: 'closed', count: 1 },
            { id: 'def-new', activityId: 'ge_buy', faultSignature: 'no offer', outcomeKind: 'worker_defect', account: 'Worker', observedAt: 800, quarantinedAt: 900, quarantined: true, logPath: 'b.log', detail: 'missing offer', count: 2 },
        ],
        ...over,
    };
}

function queue() {
    return { now: 2000, bots: [{ name: 'Worker' }], coordination: coordinationView(fleetStateFixture(), 2000, 2000) };
}

test('Account linked chains select the same open-first recent entries from native and hosted state order', () => {
    const native = queue(), original = native.coordination.tasks.map((task: { id: string }) => task.id), hosted = controlView(native, {});
    const expected = ['chain:Worker:g-run', 'def-new', 'def-old'];

    const ownerUi = mountOperations({ state: native, selected: 'Worker', owner: true, plugin: 'account' });
    expect(taskIds(ownerUi.body.innerHTML)).toEqual(expected);

    ownerUi.setState(hosted);
    expect(taskIds(ownerUi.body.innerHTML)).toEqual(expected);

    ownerUi.setState({ ...native, coordination: { ...native.coordination, tasks: [...native.coordination.tasks].reverse() } });
    expect(taskIds(ownerUi.body.innerHTML)).toEqual(expected);
    expect(native.coordination.tasks.map((task: { id: string }) => task.id)).toEqual(original);

    const publicUi = mountOperations({ state: hosted, selected: 'Worker', owner: false, plugin: 'account' });
    expect(publicUi.body.innerHTML).not.toContain('Linked chains');
    expect(taskIds(publicUi.body.innerHTML)).toEqual([]);
});

test('Jobs distinguish waiting and unavailable observations from an observed empty FleetState', () => {
    for (const state of [null, {}, { coordination: {} }]) {
        const ui = mountOperations({ state, plugin: 'jobs' });
        expect(ui.body.innerHTML).toContain('Waiting for shared queue data');
        expect(ui.body.innerHTML).not.toContain('No jobs in this view.');
        expect(ui.body.innerHTML).not.toContain('data-op="job-filter"');
    }

    const unavailable = mountOperations({ state: { coordination: coordinationView(null, 0, 2000) }, plugin: 'jobs' });
    expect(unavailable.body.innerHTML).toContain('Shared queue data is unavailable');
    expect(unavailable.body.innerHTML).not.toContain('No jobs in this view.');
    expect(unavailable.body.innerHTML).not.toContain('data-op="job-filter"');
    expect(unavailable.body.innerHTML).toContain('Operator desk');

    const empty = mountOperations({
        state: { coordination: coordinationView(fleetStateFixture({ accounts: {}, activeChains: {}, goals: [], quarantinedDefects: [] }), 2000, 2000) },
        plugin: 'jobs',
    });
    expect(empty.body.innerHTML).toContain('No jobs in this view.');
    expect(empty.body.innerHTML).toContain('All 0');
    expect(empty.body.innerHTML).not.toContain('Waiting for shared queue data');
    expect(empty.body.innerHTML).not.toContain('unavailable');
});

test('Stale available FleetState retains its filter, rows and selected details with a warning', () => {
    const state = queue();
    state.coordination.fresh = false;
    const ui = mountOperations({ state, plugin: 'jobs' });

    ui.clickOp('job-filter', 'pending');
    expect(ui.body.innerHTML).toContain('Shared queue data is out of date');
    expect(taskIds(ui.body.innerHTML)).toEqual(['chain:Queued:g-wait', 'chain:Other:g-other']);
    expect(ui.body.querySelector('[data-op="job-filter"][data-value="pending"]')?.classList.contains('active')).toBe(true);

    ui.setState(state);
    ui.clickOp('job-filter', 'running');
    ui.clickOp('task', 'chain:Worker:g-run');
    expect(ui.body.innerHTML).toContain('Shared queue data is out of date');
    expect(ui.body.innerHTML).toContain('skill_fishing_shrimp');
    expect(ui.body.innerHTML).toContain('data-op="task-back"');
    expect(ui.body.innerHTML).not.toContain('No jobs in this view.');
});

test('Account total level stays unknown without eligible skill observations and preserves reported sums', () => {
    for (const skills of [undefined, [], [{ name: 'Overall', level: 2000 }], [{ name: 'Stat0', level: 99 }, { name: 'Overall', level: 2000 }]]) {
        const ownerUi = mountOperations({ state: { bots: [{ name: 'Worker', at: 0, skills }] }, selected: 'Worker', owner: true, plugin: 'account' });
        expect(ownerUi.body.innerHTML).toContain('<b>—</b><span>reported total level</span>');
        const publicUi = mountOperations({ state: { bots: [{ name: 'Worker', at: 0, skills }] }, selected: 'Worker', owner: false, plugin: 'account' });
        expect(publicUi.body.innerHTML).toContain('<b>—</b><span>total level</span>');
    }

    const skills = [{ name: 'Attack', level: 40 }, { name: 'Runecraft', level: 1 }, { name: 'Overall', level: 2000 }, { name: 'Stat23', level: 99 }];
    const ownerUi = mountOperations({ state: { bots: [{ name: 'Worker', skills }] }, selected: 'Worker', owner: true, plugin: 'account' });
    expect(ownerUi.body.innerHTML).toContain('<b>41</b><span>reported total level</span>');
    const publicUi = mountOperations({ state: { bots: [{ name: 'Worker', skills }] }, selected: 'Worker', owner: false, plugin: 'account' });
    expect(publicUi.body.innerHTML).toContain('<b>41</b><span>total level</span>');
});
