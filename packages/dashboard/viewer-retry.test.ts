import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

const html = readFileSync(import.meta.dir + '/index.html', 'utf8');
const code = html.slice(html.indexOf('const VIEWER_RETRY_MS='), html.indexOf('async function request3D(){'));
const status = html.slice(html.indexOf('function viewerStatusText('), html.indexOf('function setMode('));
function page(bots: any[] = []) {
    const timers: { fn: () => void; ms: number }[] = [], listeners: (() => void)[] = [], document: any = { hidden: false, addEventListener: (_: string, fn: () => void) => listeners.push(fn) };
    const nodes: Record<string, any> = {};
    const $ = (id: string) => nodes[id] ??= { hidden: true, textContent: '', classes: new Set<string>(), removeAttribute() {}, classList: { toggle(name: string, on: boolean) { nodes[id].classes[on ? 'add' : 'delete'](name); } } };
    const api = new Function('document', 'setTimeout', 'clearTimeout', '$', 'S', 'sel', 'window', `let VIEWER={state:'loading',detail:''},VIEWER_TIMER,VIEWER_REQUEST=1,rswFor=null,mode='3d',requests=0;
        const setMode=m=>{mode=m;showViewerStatus()},request3D=()=>{requests++;VIEWER={...VIEWER,state:'loading',detail:''};mode='3d';showViewerStatus()};${status}${code};
        return {unavailable:viewerUnavailable,arm:armViewerTimer,state:()=>VIEWER,requests:()=>requests,readyFor:ms=>{VIEWER_READY_AT=Date.now()-ms;}};`)(document, (fn: () => void, ms: number) => { timers.push({ fn, ms }); return timers.length; }, () => {}, $, { bots }, 'Bob', {});
    // What stands over the view: the line on the map, the loading bar, or nothing.
    const over = () => { const n = nodes['#viewer-status']; return !n || n.hidden ? '' : (n.classes.has('down') ? 'map: ' : 'bar: ') + n.textContent; };
    return { ...api, timers, document, over, show() { document.hidden = false; for (const fn of listeners) fn(); } };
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
