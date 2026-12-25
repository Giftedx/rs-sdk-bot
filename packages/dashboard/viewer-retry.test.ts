import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

const html = readFileSync(import.meta.dir + '/index.html', 'utf8');
const code = html.slice(html.indexOf('const VIEWER_RETRY_MS='), html.indexOf('async function request3D(){'));
const status = html.slice(html.indexOf('function viewerMessage('), html.indexOf('function setMode('));
const message = html.slice(html.indexOf("window.addEventListener('message',e=>{"), html.indexOf('function syncWorld(){'));
const request = html.slice(html.indexOf('async function request3D(){')).split('\n}')[0]!.replace('request3D', 'ask3D') + '\n}';
/** The page of the owner or of a visitor. `shell` says that client-shell.js has run, `file` is the world file that the hosted page counts, and `gl` the WebGL2 context. */
function page(bots: any[] = [], { visitor = false, shell = true, file = null as { loaded: number; total: number } | null, gl = {} as object | null } = {}) {
    const timers: { fn: () => void; ms: number }[] = [], listeners: (() => void)[] = [], hears: ((e: any) => void)[] = [];
    const document: any = { hidden: false, addEventListener: (_: string, fn: () => void) => listeners.push(fn), createElement: (tag: string) => tag === 'canvas' ? { getContext: () => gl && { getExtension: () => null } } : { textContent: '', setAttribute() {} } };
    const nodes: Record<string, any> = {};
    // A node as the page uses it: new text drops the children.
    const $ = (id: string) => nodes[id] ??= {
        contentWindow: {}, hidden: true, text: '', spoken: 0, child: null, bar: '', classes: new Set<string>(), removeAttribute() {}, append(el: any) { this.child = el; }, querySelector() { return this.child; },
        get textContent() { return this.text + (this.child?.textContent ?? ''); }, set textContent(text: string) { this.text = text; this.child = null; this.spoken++; },
        style: { setProperty(_: string, value: string) { nodes[id].bar = value; } }, classList: { toggle(name: string, on: boolean) { nodes[id].classes[on ? 'add' : 'delete'](name); } },
    };
    const api = new Function('document', 'setTimeout', 'clearTimeout', '$', 'S', 'sel', 'window', 'globalThis', `let VIEWER={state:'loading',detail:''},VIEWER_TIMER,VIEWER_REQUEST=1,rswFor=null,mode='3d',requests=0;
        const setMode=m=>{mode=m;showViewerStatus()},request3D=()=>{requests++;VIEWER={...VIEWER,state:'loading',detail:''};mode='3d';showViewerStatus()};${status}${code}${request}${message};
        return {ask:ask3D,show3D:showViewerStatus,unavailable:viewerUnavailable,arm:armViewerTimer,state:()=>VIEWER,requests:()=>requests,readyFor:ms=>{VIEWER_READY_AT=Date.now()-ms;}};`)(document, (fn: () => void, ms: number) => { timers.push({ fn, ms }); return timers.length; }, () => {}, $, { bots }, 'Bob', { ...(shell ? { atlasOperator: () => !visitor } : {}), ...(visitor ? { FleetShim: {} } : {}), addEventListener: (_: string, fn: (e: any) => void) => hears.push(fn) }, { __atlasCachePrefetch: file && { progress: file } });
    // What stands over the view: the line on the map, the loading bar, or nothing.
    const over = () => { const n = nodes['#viewer-status']; return !n || n.hidden ? '' : (n.classes.has('down') ? 'map: ' : 'bar: ') + n.textContent; };
    const card = () => { const n = nodes['.visitor-world']; return !n || n.hidden ? '' : n.textContent; };
    return { ...api, timers, document, over, card, line: () => nodes['#viewer-status'], say: (viewerState: object) => { for (const fn of hears) fn({ source: $('#rsw').contentWindow, data: { viewerState } }); }, show() { document.hidden = false; for (const fn of listeners) fn(); } };
}

test('a hidden page keeps waiting for the scene instead of giving up on 3D', () => {
    const p = page();
    p.arm(1);
    p.document.hidden = true;
    p.timers.at(-1)!.fn();
    expect(p.state().state).toBe('loading');
    expect(p.timers).toHaveLength(2);
    p.document.hidden = false;
    p.timers.at(-1)!.fn();
    expect(p.state().detail).toContain('scene readiness timed out');
});
test('a failed 3D view tries three times, and a hidden page waits to come back first', () => {
    const p = page();
    p.unavailable('lost');
    expect(p.state().detail).toBe('lost · trying again');
    p.document.hidden = true;
    p.timers.at(-1)!.fn();
    expect(p.requests()).toBe(0);
    p.show();
    expect(p.requests()).toBe(1);
    for (const ms of [30000, 120000]) {
        p.unavailable('lost');
        expect(p.timers.at(-1)!.ms).toBe(ms);
        p.timers.at(-1)!.fn();
    }
    expect(p.requests()).toBe(3);
    p.unavailable('lost');
    expect(p.state().detail).toBe('lost');
});
test('a view that fails soon after each ready uses up its tries; one that stayed ready two minutes gets them all again', () => {
    const p = page();
    for (const ms of [5000, 30000, 120000]) {
        p.readyFor(10_000);
        p.unavailable('lost');
        expect(p.timers.at(-1)!.ms).toBe(ms);
        p.timers.at(-1)!.fn();
    }
    p.readyFor(10_000);
    p.unavailable('lost');
    expect(p.state().detail).toBe('lost');
    p.readyFor(120_000);
    p.unavailable('lost');
    expect(p.state().detail).toBe('lost · trying again');
    expect(p.timers.at(-1)!.ms).toBe(5000);
});
test('a practice account does not retry the live-only 3D view, and its map needs no line', () => {
    const p = page([{ name: 'Bob', practice: true }]);
    p.unavailable('Practice observations use the 2D map.');
    expect(p.timers).toHaveLength(0);
    expect(p.over()).toBe('');
});
test('the map says in one line that the 3D view is down, and whether it tries again', () => {
    const p = page();
    for (let tries = 0; tries < 3; tries++) {
        p.unavailable('The 3D view stopped after an error.');
        expect(p.over()).toBe('map: 3D view is down. Showing the map, trying again soon.');
        p.timers.at(-1)!.fn();
        expect(p.over()).toBe('bar: Loading 3D scene… 2D remains available.');
    }
    p.unavailable('The 3D view stopped after an error.');
    expect(p.over()).toBe('map: 3D view is down. Showing the map. Reload the page to try again.');
});
test('a browser with no WebGL2 gets the map and the reason at once, with no new try and no word of a fault that ends', async () => {
    const p = page([], { visitor: true, gl: null });
    await p.ask();
    expect(p.over()).toBe('map: This browser has no WebGL2, so it cannot draw the 3D view. The map shows the same world.');
    expect(p.timers).toHaveLength(0);
    // The welcome card lies over the map, so it gives the reason too.
    expect(p.card()).toBe('This browser has no WebGL2, so it cannot draw the 3D view. The map shows the same world.');
    // The 3D button gives the same answer.
    await p.ask();
    expect(p.over()).toContain('no WebGL2');
    // The practice words come first: that account has no 3D view on any browser.
    const practice = page([{ name: 'Bob', practice: true }], { gl: null });
    await practice.ask();
    expect(practice.over()).toBe('');
});
test('a view that alone gets no WebGL2 gives the same reason and no new try; another fault of the view tries again', () => {
    const none = page([], { visitor: true });
    none.say({ state: 'error', detail: 'WebGL2 is unavailable; use the 2D map.', reason: 'webgl2' });
    expect(none.over()).toBe('map: This browser has no WebGL2, so it cannot draw the 3D view. The map shows the same world.');
    expect(none.timers).toHaveLength(0);
    const load = page([], { visitor: true });
    load.say({ state: 'error', detail: 'No caches found', reason: 'load' });
    expect(load.over()).toBe('map: 3D view is down. Showing the map, trying again soon.');
    expect(load.timers.at(-1)!.ms).toBe(5000);
});

test('a visitor sees how much of the world file is there, and the view is not down while the file grows', () => {
    const file = { loaded: 0, total: 7_911_480 }, p = page([], { visitor: true, file });
    p.show3D();
    expect(p.over()).toBe('bar: Loading the world, 0.0 of 7.9 MB');
    p.arm(1);
    const spoken = p.line().spoken;
    // Each 45 s the file has grown: the slow line gets its time.
    for (const [loaded, text, bar] of [[3_120_000, '3.1', '39.4%'], [7_000_000, '7.0', '88.5%']] as const) {
        file.loaded = loaded;
        p.show3D();
        expect(p.over()).toBe(`bar: Loading the world, ${text} of 7.9 MB`);
        expect(p.card()).toBe(`Loading the world, ${text} of 7.9 MB`);
        expect(p.line().bar).toBe(bar);
        expect(p.line().classes.has('counted')).toBe(true);
        p.timers.at(-1)!.fn();
        expect(p.state().state).toBe('loading');
    }
    // A screen reader hears the line once, not each number.
    expect(p.line().spoken).toBe(spoken);
    // The file is there, and the view unpacks it: a bar with no number.
    file.loaded = file.total;
    p.show3D();
    expect(p.over()).toBe('bar: Loading the world…');
    expect(p.line().classes.has('counted')).toBe(false);
    p.timers.at(-1)!.fn();
    expect(p.state().state).toBe('loading');
    // Nothing more came for 45 s: that is a fault.
    p.timers.at(-1)!.fn();
    expect(p.over()).toBe('map: 3D view is down. Showing the map, trying again soon.');
});
test('the view starts before the shell of the page is there, and its first words are for a visitor too', () => {
    const visitor = page([], { visitor: true, shell: false }), owner = page([], { shell: false });
    visitor.show3D();
    owner.show3D();
    expect([visitor.over(), owner.over()]).toEqual(['bar: Loading the world…', 'bar: Loading 3D scene… 2D remains available.']);
});
test('with no count of the world file a visitor reads that the world loads, and the owner reads the state of the view', () => {
    const p = page([], { visitor: true });
    p.show3D();
    expect(p.over()).toBe('bar: Loading the world…');
    const owner = page([], { file: { loaded: 1, total: 9 } });
    owner.show3D();
    expect(owner.over()).toBe('bar: Loading 3D scene… 2D remains available.');
    // The view is there: no line, and none in the card.
    Object.assign(p.state(), { state: 'ready' });
    p.show3D();
    expect([p.over(), p.card()]).toEqual(['', '']);
});
