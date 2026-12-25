import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createContext, Script } from 'node:vm';

const dir = import.meta.dir;
const shellSource = readFileSync(join(dir, 'client-shell.js'), 'utf8');
const cssSource = readFileSync(join(dir, 'client-shell.css'), 'utf8');
const htmlSource = readFileSync(join(dir, 'index.html'), 'utf8');
const opsSource = readFileSync(join(dir, 'operations.js'), 'utf8');
const xpSource = readFileSync(join(dir, 'xp-tracker.js'), 'utf8');
const raceSource = readFileSync(join(dir, 'race.js'), 'utf8');
const mapShellSource = readFileSync(join(dir, 'map-shell.js'), 'utf8');

function extractInlineScript(source: string): string {
    const match = source.match(/<script>([\s\S]*?)<\/script>/);
    if (!match?.[1]) throw new Error('Expected inline <script> block in index.html');
    return match[1];
}

const inlineHtmlScript = extractInlineScript(htmlSource);
const compiledInlineHtml = new Script(inlineHtmlScript);
const compiledXp = new Script(xpSource);
const compiledRace = new Script(raceSource);
const compiledShell = new Script(shellSource);
const compiledOps = new Script(opsSource);
const appHtmlStart = htmlSource.indexOf('<div class="app">');
const appHtmlEnd = htmlSource.indexOf('</div><script>', appHtmlStart);
const appInnerHtml = htmlSource.slice(appHtmlStart + '<div class="app">'.length, appHtmlEnd);
let cachedCssRules: CssRule[] | null = null;
const getCssRules = () => (cachedCssRules ??= parseCssRules(cssSource));

// Parse CSS blocks semantically so formatting/whitespace/property-order changes never break layout tests.
type CssRule = { media: string; selector: string; decls: Record<string, string> };

function parseCssRules(css: string): CssRule[] {
    const clean = css.replace(/\/\*[\s\S]*?\*\//g, '');
    const rules: CssRule[] = [];
    const parseBlock = (body: string, media: string) => {
        let i = 0;
        while (i < body.length) {
            const open = body.indexOf('{', i);
            if (open < 0) break;
            const header = body.slice(i, open).trim();
            let depth = 1;
            let j = open + 1;
            while (j < body.length && depth > 0) {
                if (body[j] === '{') depth++;
                else if (body[j] === '}') depth--;
                j++;
            }
            const inner = body.slice(open + 1, j - 1);
            if (header.startsWith('@media')) {
                parseBlock(inner, header);
            } else if (!header.startsWith('@')) {
                const decls: Record<string, string> = {};
                for (const part of inner.split(';')) {
                    const colon = part.indexOf(':');
                    if (colon < 0) continue;
                    const prop = part.slice(0, colon).trim().toLowerCase();
                    const val = part.slice(colon + 1).trim().replace(/\s+/g, ' ');
                    if (prop) decls[prop] = val;
                }
                for (const sel of header.split(',').map(s => s.trim().replace(/\s+/g, ' '))) {
                    if (sel) rules.push({ media, selector: sel, decls });
                }
            }
            i = j;
        }
    };
    parseBlock(clean, '');
    return rules;
}

function cssPropsFor(rules: CssRule[], selector: string, mediaSubstr = ''): Record<string, string> {
    const merged: Record<string, string> = {};
    for (const r of rules) {
        if (mediaSubstr ? !r.media.replace(/\s+/g, '').includes(mediaSubstr.replace(/\s+/g, '')) : r.media !== '') continue;
        if (r.selector === selector) Object.assign(merged, r.decls);
    }
    return merged;
}

interface FakeEl {
    tagName: string;
    className: string;
    id: string;
    type?: string;
    textContent: string;
    hidden: boolean;
    disabled: boolean;
    inert: boolean;
    checked: boolean;
    value: string;
    title: string;
    src: string;
    tabIndex: number;
    scrollTop: number;
    scrollHeight: number;
    clientHeight: number;
    clientWidth: number;
    offsetTop: number;
    offsetHeight: number;
    offsetWidth: number;
    width: number;
    height: number;
    _innerHTML: string;
    _h?: string | null;
    _inner?: string;
    _dismiss?: () => void;
    _p?: any[];
    _q?: any[];
    attrs: Record<string, string>;
    dataset: Record<string, string>;
    style: Record<string, string> & { setProperty?: (k: string, v: string) => void };
    children: FakeEl[];
    _childNodes: (string | FakeEl)[];
    _text: string;
    parentElement: FakeEl | null;
    contentWindow: { postMessage: (msg: any, origin?: string) => void } | null;
    listeners: Record<string, ((e: any) => void)[]>;
    classList: {
        add: (...c: string[]) => void;
        remove: (...c: string[]) => void;
        toggle: (c: string, force?: boolean) => boolean;
        contains: (c: string) => boolean;
    };
    setAttribute: (k: string, v: string) => void;
    getAttribute: (k: string) => string | null;
    hasAttribute: (k: string) => boolean;
    removeAttribute: (k: string) => void;
    addEventListener: (type: string, fn: (e: any) => void) => void;
    dispatchEvent: (type: string, event?: any) => void;
    append: (...nodes: any[]) => void;
    prepend: (...nodes: any[]) => void;
    before: (...nodes: any[]) => void;
    after: (...nodes: any[]) => void;
    insertBefore: (node: any, ref: any) => any;
    remove: () => void;
    replaceWith: (node: any) => void;
    replaceChildren: (...nodes: any[]) => void;
    insertAdjacentHTML: (pos: string, markup: string) => void;
    querySelector: (sel: string) => FakeEl | null;
    querySelectorAll: (sel: string) => FakeEl[];
    closest: (sel: string) => FakeEl | null;
    contains: (node: any) => boolean;
    matches: (sel: string) => boolean;
    focus: () => void;
    blur: () => void;
    click: () => void;
    getBoundingClientRect: () => { left: number; top: number; width: number; height: number };
    getClientRects: () => any[];
    getContext: (kind: string) => any;
    toDataURL: () => string;
    scrollIntoView: () => void;
    onclick: any;
    onchange: any;
    oninput: any;
    onsubmit: any;
    onkeydown: any;
    onload: any;
    onerror: any;
    innerHTML: string;
    readonly isConnected: boolean;
    readonly firstElementChild: FakeEl | null;
    readonly nextElementSibling: FakeEl | null;
    readonly attributes: { name: string; value: string }[];
    readonly outerHTML: string;
    content?: FakeEl;
}

const TOKEN_RE = /<\/?[a-zA-Z0-9-]+(?:\s+[^>]*)?>|[^<]+/g;
const TAG_RE = /^<([a-zA-Z0-9-]+)\s*([^>]*?)(\/?)>$/;
const ATTR_RE = /([A-Za-z0-9_-]+)(?:="([^"]*)")?/g;
const VOID_TAGS = new Set(['IMG', 'INPUT', 'BR', 'HR', 'META', 'LINK']);
const NOT_RE = /:not\(([^)]+)\)/;
const ATTR_SEL_RE = /\[([^\]=]+)(?:="([^"]*)")?\]/g;
const ID_SEL_RE = /#([A-Za-z0-9_-]+)/;
const CLASS_SEL_RE = /\.([A-Za-z0-9_-]+)/g;
const TAG_SEL_RE = /^([A-Za-z0-9-]+)/;
const SEL_PARTS_RE = /(?:\[[^\]]*\]|[^\s])+/g;

function makeDom() {
    let doc: any;
    const active = { current: null as FakeEl | null };
    const docListeners: Record<string, ((e: any) => void)[]> = {};

    function parseTagAttrs(raw: string) {
        const attrs: Record<string, string> = {};
        if (!raw) return attrs;
        for (const m of raw.matchAll(ATTR_RE)) {
            if (m[1]) attrs[m[1]] = m[2] ?? '';
        }
        return attrs;
    }

    function parseSimpleHtml(parent: FakeEl, markup: string) {
        doc?.onParse?.(markup);
        parent.children = [];
        parent._childNodes = [];
        parent._text = '';
        const tokens = String(markup).match(TOKEN_RE) || [];
        const stack: FakeEl[] = [parent];
        for (const tok of tokens) {
            if (tok.startsWith('</')) {
                if (stack.length > 1) stack.pop();
                continue;
            }
            if (tok.startsWith('<')) {
                const m = TAG_RE.exec(tok);
                if (!m) continue;
                const tag = m[1]!.toUpperCase();
                const attrs = parseTagAttrs(m[2] || '');
                const el = createEl(tag);
                for (const k in attrs) el.setAttribute(k, attrs[k]!);
                stack[stack.length - 1]!.append(el);
                if (m[3] !== '/' && !VOID_TAGS.has(tag)) stack.push(el);
            } else {
                const cur = stack[stack.length - 1]!;
                cur._text += tok;
                cur._childNodes.push(tok);
            }
        }
    }

    function matchesSelector(el: FakeEl, part: string): boolean {
        let p = part.trim();
        if (!p) return false;
        if (p.startsWith(':scope > ')) p = p.slice(9).trim();
        if (p.includes(':not(')) {
            const notMatch = NOT_RE.exec(p);
            if (notMatch) {
                if (matchesSelector(el, notMatch[1]!)) return false;
                p = p.replace(/:not\([^)]+\)/g, '');
            }
        }
        const hasAttr = p.includes('[');
        const attrMatches = hasAttr ? [...p.matchAll(ATTR_SEL_RE)] : null;
        const bare = hasAttr ? p.replace(/\[[^\]]+\]/g, '') : p;
        if (bare.includes('#')) {
            const idMatch = ID_SEL_RE.exec(bare);
            if (idMatch && el.id !== idMatch[1]) return false;
        }
        if (bare.includes('.')) {
            for (const m of bare.matchAll(CLASS_SEL_RE)) {
                if (!el.classList.contains(m[1]!)) return false;
            }
        }
        const tagMatch = TAG_SEL_RE.exec(bare);
        if (tagMatch && el.tagName !== tagMatch[1]!.toUpperCase()) return false;
        if (attrMatches) {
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
        }
        return true;
    }

    function walkMatch(root: FakeEl, sel: string, onlyFirst: boolean): FakeEl[] {
        const alts = sel.includes(',') ? sel.split(',').map(s => s.trim()).filter(Boolean) : [sel.trim()];
        const results: FakeEl[] = [];
        const checkList = (node: FakeEl, directOnly: boolean): boolean => {
            for (const ch of node.children) {
                for (let i = 0; i < alts.length; i++) {
                    const a = alts[i]!;
                    let ok: boolean;
                    if (a.startsWith(':scope > ')) ok = directOnly && matchesSelector(ch, a);
                    else if (a.includes(' ')) {
                        const parts = a.match(SEL_PARTS_RE) || [a];
                        ok = matchesSelector(ch, parts[parts.length - 1]!);
                    } else ok = matchesSelector(ch, a);
                    if (ok) {
                        results.push(ch);
                        if (onlyFirst) return true;
                        break;
                    }
                }
                if (checkList(ch, false)) return true;
            }
            return false;
        };
        checkList(root, true);
        return results;
    }

    function createCanvasCtx() {
        return {
            fillStyle: '',
            strokeStyle: '',
            lineWidth: 1,
            font: '',
            imageSmoothingEnabled: true,
            fillRect: () => {},
            clearRect: () => {},
            strokeRect: () => {},
            drawImage: () => {},
            beginPath: () => {},
            moveTo: () => {},
            lineTo: () => {},
            arc: () => {},
            closePath: () => {},
            fill: () => {},
            stroke: () => {},
            save: () => {},
            restore: () => {},
            scale: () => {},
            translate: () => {},
            rotate: () => {},
            clip: () => {},
            setLineDash: () => {},
            fillText: () => {},
            createImageData: (w: number, h: number) => ({ data: new Uint8Array(w * h * 4) }),
            getImageData: (x: number, y: number, w: number, h: number) => ({ data: new Uint8Array(w * h * 4) }),
            putImageData: () => {},
        };
    }

    function serializeEl(node: FakeEl): string {
        const tag = node.tagName.toLowerCase();
        const attrs = Object.entries(node.attrs)
            .map(([k, v]) => (v === '' && ['hidden', 'disabled', 'inert', 'checked'].includes(k) ? k : `${k}="${v}"`))
            .join(' ');
        const inner = node._childNodes.length
            ? node._childNodes.map(c => (typeof c === 'string' ? c : serializeEl(c))).join('')
            : node._text;
        return `<${tag}${attrs ? ' ' + attrs : ''}>${inner}</${tag}>`;
    }

    function createEl(tag = 'DIV'): FakeEl {
        const classes = new Set<string>();
        const style: any = { setProperty(k: string, v: string) { style[k] = v; } };
        const el: FakeEl = {
            tagName: tag.toUpperCase(),
            id: '',
            _text: '',
            get textContent() { return this._text; },
            set textContent(v: string) { this._text = String(v); this.children = []; this._childNodes = []; },
            hidden: false,
            disabled: false,
            inert: false,
            checked: false,
            value: '',
            title: '',
            src: '',
            tabIndex: 0,
            scrollTop: 0,
            scrollHeight: 0,
            clientHeight: 400,
            clientWidth: 0,
            offsetTop: 10,
            offsetHeight: 120,
            offsetWidth: 120,
            width: 146,
            height: 151,
            _innerHTML: '',
            attrs: {},
            dataset: {},
            style,
            children: [],
            _childNodes: [],
            parentElement: null,
            contentWindow: tag.toUpperCase() === 'IFRAME' ? { postMessage: () => {} } : null,
            listeners: {},
            get className() { return [...classes].join(' '); },
            set className(v: string) {
                classes.clear();
                for (const c of String(v || '').split(/\s+/).filter(Boolean)) classes.add(c);
                el.attrs.class = [...classes].join(' ');
            },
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
            setAttribute(k, v) {
                this.attrs[k] = String(v);
                if (k === 'id') this.id = String(v);
                else if (k === 'title') this.title = String(v);
                else if (k === 'src') this.src = String(v);
                else if (k === 'class') this.className = String(v);
                else if (k === 'hidden') this.hidden = true;
                else if (k === 'disabled') this.disabled = true;
                else if (k === 'inert') this.inert = true;
                else if (k.startsWith('data-')) {
                    const camel = k.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
                    this.dataset[camel] = String(v);
                }
            },
            getAttribute(k) { return k in this.attrs ? this.attrs[k]! : null; },
            hasAttribute(k) { return k in this.attrs; },
            removeAttribute(k) {
                delete this.attrs[k];
                if (k === 'inert') this.inert = false;
                if (k === 'hidden') this.hidden = false;
                if (k === 'disabled') this.disabled = false;
                if (k === 'src') this.src = '';
            },
            addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); },
            dispatchEvent(type, event = {}) {
                const ev = { target: this, currentTarget: this, preventDefault: () => {}, stopPropagation: () => {}, ...event };
                if (type === 'click' && typeof this.onclick === 'function') this.onclick(ev);
                for (const fn of this.listeners[type] ?? []) fn(ev);
            },
            append(...nodes) {
                for (const n of nodes) {
                    if (!n || typeof n === 'string') continue;
                    n.remove?.();
                    n.parentElement = this;
                    this.children.push(n);
                    this._childNodes.push(n);
                }
            },
            prepend(...nodes) {
                for (let i = nodes.length - 1; i >= 0; i--) {
                    const n = nodes[i];
                    if (!n || typeof n === 'string') continue;
                    n.remove?.();
                    n.parentElement = this;
                    this.children.unshift(n);
                    this._childNodes.unshift(n);
                }
            },
            before(...nodes) {
                if (!this.parentElement) return;
                for (const n of nodes) {
                    if (!n || typeof n === 'string') continue;
                    n.remove?.();
                    n.parentElement = this.parentElement;
                    const idx = this.parentElement.children.indexOf(this);
                    this.parentElement.children.splice(idx < 0 ? 0 : idx, 0, n);
                    const cidx = this.parentElement._childNodes.indexOf(this);
                    this.parentElement._childNodes.splice(cidx < 0 ? 0 : cidx, 0, n);
                }
            },
            after(...nodes) {
                if (!this.parentElement) return;
                const idx = this.parentElement.children.indexOf(this);
                let offset = idx < 0 ? this.parentElement.children.length : idx + 1;
                const cidx = this.parentElement._childNodes.indexOf(this);
                let coffset = cidx < 0 ? this.parentElement._childNodes.length : cidx + 1;
                for (const n of nodes) {
                    if (!n || typeof n === 'string') continue;
                    n.remove?.();
                    n.parentElement = this.parentElement;
                    this.parentElement.children.splice(offset++, 0, n);
                    this.parentElement._childNodes.splice(coffset++, 0, n);
                }
            },
            insertBefore(node, ref) {
                node.remove?.();
                node.parentElement = this;
                const idx = ref ? this.children.indexOf(ref) : -1;
                if (idx < 0) this.children.push(node); else this.children.splice(idx, 0, node);
                const cidx = ref ? this._childNodes.indexOf(ref) : -1;
                if (cidx < 0) this._childNodes.push(node); else this._childNodes.splice(cidx, 0, node);
                return node;
            },
            remove() {
                if (!this.parentElement) return;
                const i = this.parentElement.children.indexOf(this);
                if (i >= 0) this.parentElement.children.splice(i, 1);
                const ci = this.parentElement._childNodes.indexOf(this);
                if (ci >= 0) this.parentElement._childNodes.splice(ci, 1);
                this.parentElement = null;
            },
            replaceWith(node) {
                if (!this.parentElement) return;
                const idx = this.parentElement.children.indexOf(this);
                const cidx = this.parentElement._childNodes.indexOf(this);
                node.remove?.();
                node.parentElement = this.parentElement;
                if (idx >= 0) this.parentElement.children.splice(idx, 1, node);
                if (cidx >= 0) this.parentElement._childNodes.splice(cidx, 1, node);
                this.parentElement = null;
            },
            replaceChildren(...nodes) {
                for (const ch of [...this.children]) ch.parentElement = null;
                this.children = [];
                this._childNodes = [];
                this._text = '';
                this.append(...nodes);
                this._innerHTML = this._childNodes.map(c => (typeof c === 'string' ? c : serializeEl(c))).join('');
            },
            insertAdjacentHTML(_pos, markup) {
                this._innerHTML += String(markup);
                const tmp = createEl('DIV');
                parseSimpleHtml(tmp, markup);
                for (const ch of [...tmp.children]) this.append(ch);
            },
            querySelector(sel) { return walkMatch(this, sel, true)[0] ?? null; },
            querySelectorAll(sel) { return walkMatch(this, sel, false); },
            closest(sel) {
                let cur: FakeEl | null = this;
                while (cur) {
                    if (sel.split(',').some(s => matchesSelector(cur!, s))) return cur;
                    cur = cur.parentElement;
                }
                return null;
            },
            contains(node) {
                let cur = node;
                while (cur) { if (cur === this) return true; cur = cur.parentElement; }
                return false;
            },
            matches(sel) { return sel.split(',').some(s => matchesSelector(this, s)); },
            focus() { active.current = this; },
            blur() { if (active.current === this) active.current = null; },
            click() { this.dispatchEvent('click', { target: this }); },
            getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 400 }),
            getClientRects: () => [{ width: 100, height: 100 }],
            getContext: () => createCanvasCtx(),
            toDataURL: () => 'data:image/png;base64,',
            scrollIntoView: () => {},
            onclick: null,
            onchange: null,
            oninput: null,
            onsubmit: null,
            onkeydown: null,
            onload: null,
            onerror: null,
            get innerHTML() {
                return this._childNodes.length
                    ? this._childNodes.map(c => (typeof c === 'string' ? c : serializeEl(c))).join('')
                    : this._innerHTML;
            },
            set innerHTML(v: string) {
                this._innerHTML = String(v);
                if (this.tagName === 'TEMPLATE' && this.content) {
                    this.content.innerHTML = this._innerHTML;
                } else {
                    parseSimpleHtml(this, this._innerHTML);
                }
            },
            get attributes() { return Object.entries(this.attrs).map(([name, value]) => ({ name, value })); },
            get outerHTML() { return serializeEl(this); },
            get isConnected() {
                let cur: FakeEl | null = this;
                while (cur) { if (cur === doc.body) return true; cur = cur.parentElement; }
                return false;
            },
            get firstElementChild() { return this.children[0] ?? null; },
            get nextElementSibling() {
                if (!this.parentElement) return null;
                const i = this.parentElement.children.indexOf(this);
                return i >= 0 ? this.parentElement.children[i + 1] ?? null : null;
            },
        };
        if (el.tagName === 'TEMPLATE') el.content = createEl('FRAGMENT');
        return el;
    }

    const body = createEl('BODY');
    const app = createEl('DIV');
    app.className = 'app';
    app.innerHTML = appInnerHtml;
    const railFallback = createEl('NAV');
    railFallback.className = 'plugin-rail';
    app.append(railFallback);
    body.append(app);

    doc = {
        hidden: false,
        title: '',
        baseURI: 'http://127.0.0.1:3100/',
        body,
        documentElement: createEl('HTML'),
        createElement: (tag: string) => createEl(tag),
        querySelector: (sel: string) => body.querySelector(sel),
        querySelectorAll: (sel: string) => body.querySelectorAll(sel),
        getElementById: (id: string) => body.querySelector('#' + id),
        addEventListener: (t: string, fn: any) => { (docListeners[t] ??= []).push(fn); },
        hasFocus: () => false,
        get activeElement() { return active.current || body; },
    };

    return { doc, app, createEl, setActive: (el: FakeEl | null) => { active.current = el; } };
}

interface MountOpts {
    owner?: boolean;
    narrow?: boolean;
    withOperations?: boolean;
    fetcher?: (url: string) => Promise<any>;
    raf?: (cb: () => void) => number;
    shots?: { shots: any[]; cfg: Record<string, unknown> };
    DateImpl?: DateConstructor;
}

function mountDashboard(opts: MountOpts = {}) {
    const { doc, app, createEl, setActive } = makeDom();
    const winListeners: Record<string, ((e: any) => void)[]> = {};
    const mediaListeners: Record<string, ((e: any) => void)[]> = {};
    let narrow = opts.narrow ?? false;
    const storage = new Map<string, string>();
    const postedMessages: any[] = [];
    const rswFrame = doc.querySelector('#rsw') as FakeEl;
    rswFrame.contentWindow = { postMessage: (msg: any) => postedMessages.push(msg) };

    const ctx: any = {
        atlasOperator: () => opts.owner ?? true,
        addEventListener: (type: string, fn: (e: any) => void) => { (winListeners[type] ??= []).push(fn); },
        dispatchEvent: (type: string, ev: any) => { for (const fn of winListeners[type] ?? []) fn(ev); },
        FleetShim: (opts.owner ?? true) ? undefined : { signedIn: () => false },
        ...(opts.shots ? { atlasShots: () => opts.shots } : {}),
        document: doc,
        location: { origin: 'http://127.0.0.1:3100', search: '?static=1', hash: '', href: 'http://127.0.0.1:3100/?static=1', pathname: '/' },
        history: { replaceState: () => {} },
        localStorage: {
            getItem: (k: string) => storage.get(k) ?? null,
            setItem: (k: string, v: string) => { storage.set(k, String(v)); },
        },
        matchMedia: (q: string) => ({
            get matches() { return q.includes('740px') ? narrow : false; },
            addEventListener: (k: string, fn: any) => { (mediaListeners[k] ??= []).push(fn); },
        }),
        CSS: { escape: String },
        URL,
        URLSearchParams,
        AbortSignal: { timeout: () => undefined },
        AbortController: class { signal = {}; abort() {} },
        MutationObserver: class { observe() {} disconnect() {} takeRecords() { return []; } },
        ResizeObserver: class { observe() {} disconnect() {} },
        Image: class { onload: any; onerror: any; src = ''; complete = false; naturalWidth = 0; addEventListener() {} },
        Option: function (text: string, value: string) {
            const opt = createEl('OPTION');
            opt.textContent = text;
            opt.value = value;
            return opt;
        },
        navigator: { clipboard: { writeText: async () => {} } },
        crypto: { randomUUID: () => '00000000-0000-4000-8000-000000000000' },
        Date: opts.DateImpl ?? Date,
        performance: { now: () => 1000 },
        innerWidth: 1280,
        innerHeight: 720,
        setInterval: () => 0,
        clearInterval: () => {},
        setTimeout: () => 0,
        clearTimeout: () => {},
        requestAnimationFrame: opts.raf ?? ((cb: () => void) => { cb(); return 1; }),
        cancelAnimationFrame: () => {},
        fetch: opts.fetcher ?? (async () => ({ ok: false, json: async () => ({}) })),
        EventSource: class { onmessage: any; onerror: any; },
    };
    ctx.window = ctx;
    ctx.globalThis = ctx;

    const sandbox = createContext(ctx);
    compiledInlineHtml.runInContext(sandbox);
    compiledXp.runInContext(sandbox);
    compiledRace.runInContext(sandbox);
    compiledShell.runInContext(sandbox);
    if (opts.shots) ctx.atlasShots = () => opts.shots;
    if (opts.withOperations) compiledOps.runInContext(sandbox);

    return {
        ctx,
        doc,
        app,
        win: ctx,
        rswFrame,
        postedMessages,
        setActive,
        hud: doc.querySelector('.game-hud') as FakeEl,
        body: doc.querySelector('.client-plugin-body') as FakeEl,
        dispatchWindow(type: string, ev: any) {
            for (const fn of winListeners[type] ?? []) fn(ev);
        },
        setNarrow(v: boolean) {
            narrow = v;
            mediaListeners.change?.forEach(fn => fn({ matches: v }));
        },
        setViewer(mode: string, viewer: any) {
            ctx.__nextViewer = { mode, viewer };
            new Script('mode = __nextViewer.mode; VIEWER = __nextViewer.viewer;').runInContext(sandbox);
        },
        setState(state: any, selected?: string | null) {
            ctx.__nextState = { state, selected };
            new Script('S = __nextState.state; if (__nextState.selected !== undefined) sel = __nextState.selected; render();').runInContext(sandbox);
        },
        eval(expr: string): any {
            return new Script(expr).runInContext(sandbox);
        },
    };
}

test('1. Game Options container scrolls cleanly above the social and settings tab row without clipping', () => {
    const rules = getCssRules();
    expect(cssPropsFor(rules, '.game-tabs')).toMatchObject({
        position: 'absolute',
        right: '0',
        bottom: '0',
        width: '232px',
        'max-height': '100%',
        display: 'flex',
        'flex-direction': 'column',
        'pointer-events': 'auto',
    });
    expect(cssPropsFor(rules, '.tab-row')).toMatchObject({
        flex: 'none',
        position: 'relative',
        display: 'grid',
    });
    expect(cssPropsFor(rules, '.game-panel')).toMatchObject({
        flex: '0 1 auto',
        'min-height': '0',
        height: '292px',
        'max-height': 'calc(100% - 72px)',
        'overflow-y': 'auto',
        'overflow-x': 'hidden',
    });
    expect(cssPropsFor(rules, '.game-panel[data-tab="settings"] label')).toMatchObject({
        display: 'flex',
        'align-items': 'center',
        'justify-content': 'space-between',
    });
    expect(cssPropsFor(rules, '.game-panel', 'max-height:560px')).toMatchObject({
        height: '200px',
        'max-height': 'calc(100% - 72px)',
    });

    const dash = mountDashboard();
    dash.win.atlasClient.gameTab('settings');
    const panelEl = dash.hud.querySelector('#game-panel')!;
    const settingsBtn = dash.hud.querySelector('[data-game-tab="settings"]')!;
    expect(panelEl.dataset.tab).toBe('settings');
    expect(panelEl.innerHTML).toContain('Game Options');
    expect(panelEl.innerHTML).toContain('Show / hide chatbox');
    expect(panelEl.innerHTML).toContain('Places & camera');
    expect(settingsBtn.getAttribute('aria-pressed')).toBe('true');
});

test('2. Welcome modal centers inside a backdrop with Escape, backdrop dismiss, and focus return', () => {
    const rules = getCssRules();
    expect(cssPropsFor(rules, '.game-hud .visitor-backdrop')).toMatchObject({
        position: 'absolute',
        inset: '0',
        display: 'grid',
        'place-items': 'center',
    });
    const cardProps = cssPropsFor(rules, '.game-hud .visitor-card');
    expect(cardProps.position).toBe('relative');
    expect(cardProps['overflow-y']).toBe('auto');

    let lastOpener: FakeEl | null = null;
    const openWelcome = () => {
        const dash = mountDashboard({ owner: false });
        lastOpener = dash.doc.createElement('BUTTON');
        dash.doc.body.append(lastOpener);
        dash.setActive(lastOpener);
        dash.setViewer('3d', { state: 'ready', origin: 'http://127.0.0.1:3100', url: '/viewer/' });
        dash.setState({ now: 1000, bots: [] });
        return dash;
    };

    const dash1 = openWelcome();
    const backdrop = dash1.hud.querySelector('.visitor-backdrop')!;
    expect(backdrop).not.toBeNull();
    const dialog = backdrop.querySelector('.visitor-card')!;
    expect(dialog.getAttribute('role')).toBe('dialog');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.getAttribute('aria-labelledby')).toBe('visitor-card-title');
    expect(dash1.doc.activeElement.getAttribute('data-card')).toBe('boards');

    // Escape through the global keydown handler closes the modal and restores focus.
    dash1.dispatchWindow('keydown', { key: 'Escape', target: dash1.doc.activeElement, preventDefault() {}, stopPropagation() {} });
    expect(dash1.hud.querySelector('.visitor-backdrop')).toBeNull();
    expect(dash1.doc.activeElement).toBe(lastOpener);

    // Re-open and dismiss via backdrop click.
    const dash2 = openWelcome();
    const backdrop2 = dash2.hud.querySelector('.visitor-backdrop')!;
    backdrop2.onclick({ target: backdrop2 });
    expect(dash2.hud.querySelector('.visitor-backdrop')).toBeNull();

    // Re-open and click "See the hiscores".
    const dash3 = openWelcome();
    const boardsBtn = dash3.hud.querySelector('[data-card="boards"]')!;
    dash3.hud.querySelector('.visitor-backdrop')!.onclick({ target: boardsBtn });
    expect(dash3.hud.querySelector('.visitor-backdrop')).toBeNull();
    expect(dash3.win.atlasClient.selectedPlugin()).toBe('boards');
});

test('the welcome card comes with the first data, whatever the 3D view does, and the owner gets none', () => {
    for (const [mode, state] of [['3d', 'loading'], ['2d', 'unavailable'], ['3d', 'ready']] as const) {
        const dash = mountDashboard({ owner: false });
        dash.setViewer(mode, { state, origin: 'http://127.0.0.1:3100', url: '/viewer/' });
        expect(dash.hud.querySelector('.visitor-backdrop')).toBeNull();
        dash.setState({ now: 1000, bots: [] });
        expect(dash.hud.querySelector('.visitor-backdrop .visitor-world')).not.toBeNull();
        // It comes once.
        dash.dispatchWindow('keydown', { key: 'Escape', target: dash.doc.activeElement, preventDefault() {}, stopPropagation() {} });
        dash.setState({ now: 2000, bots: [] });
        expect(dash.hud.querySelector('.visitor-backdrop')).toBeNull();
    }
    const owner = mountDashboard({ owner: true });
    owner.setState({ now: 1000, bots: [] });
    expect(owner.hud.querySelector('.visitor-backdrop')).toBeNull();
});

test('a visitor gets the race panel, its rail button and a welcome card that leads to it; without a race there is none of them', () => {
    const race = { at: 1000, target: 4000, best: { account: 'Best', times: { attack: 900, overall: 3000 } }, runs: [{ account: 'Racer', state: 'playing', clock: 700, times: { attack: 600, overall: null } }] };
    const visit = (state: any) => {
        const dash = mountDashboard({ owner: false, withOperations: true });
        dash.setViewer('3d', { state: 'ready', origin: 'http://127.0.0.1:3100', url: '/viewer/' });
        dash.setState({ now: 1000, bots: [{ name: 'Racer', operation: 'observed', inWorld: true, fresh: true, at: 1000 }], ...state });
        return dash;
    };
    const dash = visit({ race });
    const card = dash.hud.querySelector('.visitor-backdrop')!;
    expect(card.innerHTML).toContain('Watch our bots race, live');
    expect(card.innerHTML).toContain('one clock');
    // One account in the world makes no tour. Two do.
    expect(card.querySelector('[data-card="tour"]')).toBeNull();
    const two = visit({ race, bots: ['Racer', 'Second'].map(name => ({ name, operation: 'observed', inWorld: true, fresh: true, at: 1000 })) });
    expect(two.hud.querySelector('[data-card="tour"]')).not.toBeNull();
    expect(two.doc.activeElement.getAttribute('data-card')).toBe('race');
    card.onclick({ target: card.querySelector('[data-card="race"]')! });
    expect(dash.win.atlasClient.selectedPlugin()).toBe('race');
    expect(dash.body.innerHTML).toContain('1 of 2 done, against Best');
    const quiet = visit({});
    expect(quiet.hud.querySelector('[data-card="race"]')).toBeNull();
    const plain = quiet.hud.querySelector('.visitor-backdrop')!.innerHTML;
    expect(plain).toContain('Watch our bots play, live');
    expect(plain).toContain('the gold names are our team of bots.</p>');
    expect(plain).not.toMatch(/race|clock/i);
    expect(quiet.win.atlasClient.selectedPlugin()).toBe('fleet');
    // The Info panel says what the race is only where there is one, and leads to the code and to the server.
    for (const [page, races] of [[dash, true], [quiet, false]] as const) {
        page.win.atlasClient.openPlugin('info');
        expect(page.body.innerHTML.includes('One new account must finish all 22 high score boards')).toBe(races);
        expect(page.body.innerHTML).toContain('href="https://github.com/Giftedx/rs-sdk-bot"');
        expect(page.body.innerHTML).toContain('href="https://rs-sdk.maxbittker.com"');
    }
});

test('a visitor starts on the skills, because the public file holds no inventory; the owner starts on the inventory', () => {
    for (const owner of [true, false]) {
        const dash = mountDashboard({ owner }), panel = dash.hud.querySelector('#game-panel')!;
        dash.setState({ now: 1000, bots: [{ name: 'Racer', operation: 'observed', inWorld: true, fresh: true, at: 1000 }] });
        expect(panel.dataset.tab).toBe(owner ? 'inventory' : 'skills');
        dash.win.atlasClient.gameTab('inventory');
        expect(panel.innerHTML).toContain(owner ? 'Select an account with a reported inventory.' : 'Inventories are not public.');
    }
});

test('no text of the Gear Advisor is under 11 px, and the account menu of a phone stands in the middle of the title bar', () => {
    const rules = getCssRules(), sizes = rules.filter(rule => /\.gear-/.test(rule.selector)).flatMap(rule => {
        const size = /([\d.]+)px/.exec(rule.decls['font-size'] ?? rule.decls.font ?? '');
        return size ? [[rule.selector, Number(size[1])] as const] : [];
    });
    expect(sizes.length).toBeGreaterThan(4);
    expect(sizes.filter(([, px]) => px < 11)).toEqual([]);
    // The general rule for <small> makes 7.7 px of the 11 px of a bonus.
    expect(cssPropsFor(rules, '.gear-bonus small')).toMatchObject({ 'font-size': '11px' });
    expect(cssPropsFor(rules, '.focus', 'max-width:740px')).toMatchObject({ position: 'static' });
    expect(cssPropsFor(rules, '.focus-menu')).toMatchObject({ left: '50%', width: '280px', 'margin-left': '-140px' });
});

test('Fleet opens with the list first and keeps operator tools inside the live panel', () => {
    for (const owner of [true, false]) {
        const dash = mountDashboard({ withOperations: true, owner });
        expect(dash.win.atlasClient.selectedPlugin()).toBe('fleet');
        dash.setState({
            now: 2000,
            bots: [{ name: 'Alice', operation: 'offline' }],
            fleetSides: { sides: [{ side: 'local', at: 1000 }] },
            coordination: { tasks: [] },
            world: { players: 25 },
        });
        expect(dash.body.querySelector('#op-fleet-search')).not.toBeNull();
        expect(dash.body.querySelector('.fl-main[data-value="Alice"]')).not.toBeNull();
        const details = dash.body.querySelector('details[data-detail-key="fleet-summary"]');
        expect(!!details).toBe(owner);
        if (owner) {
            expect(details!.querySelector('#op-fleet-deck')).not.toBeNull();
            expect(details!.querySelector('#op-fleet-sides')).not.toBeNull();
            expect(dash.body.querySelector('[data-op="bank-account"]')).not.toBeNull();
            dash.win.atlasClient.openPlugin('operations');
            expect(dash.win.atlasClient.selectedPlugin()).toBe('operations');
        }
    }
});

test('3. Fleet sidebar preserves account button DOM nodes across live ticks in both operations.js and index.html', () => {
    const dash = mountDashboard({ withOperations: true });
    dash.win.atlasClient.openPlugin('fleet');
    dash.setState({
        now: 2000,
        bots: [
            { name: 'Alice', operation: 'observed', inWorld: true, fresh: true, at: 1000, role: 'fishing', xpPerHour: 12000, skills: [{ name: 'Fishing', level: 60 }] },
            { name: 'Bob', operation: 'observed', inWorld: true, fresh: true, at: 1000, role: 'mining', xpPerHour: 8000, skills: [{ name: 'Mining', level: 55 }] },
        ],
        coordination: { tasks: [] },
        world: { players: 25 },
    }, 'Alice');

    const aliceBtnBefore = dash.body.querySelector('.fl-main[data-value="Alice"]');
    const aliceRowBefore = dash.body.querySelector('.fl-row[data-account-row="Alice"]');
    expect(aliceBtnBefore).not.toBeNull();
    dash.setActive(aliceBtnBefore);

    // Live tick updates Alice XP/hr, removes Bob, inserts Carl
    dash.setState({
        now: 3000,
        bots: [
            { name: 'Carl', operation: 'observed', inWorld: true, fresh: true, at: 3000, role: 'woodcutting', xpPerHour: 24000, skills: [{ name: 'Woodcutting', level: 70 }] },
            { name: 'Alice', operation: 'observed', inWorld: true, fresh: true, at: 3000, role: 'fishing', xpPerHour: 19500, skills: [{ name: 'Fishing', level: 61 }] },
        ],
        coordination: { tasks: [] },
        world: { players: 25 },
    });
    expect(dash.body.querySelector('.fl-main[data-value="Alice"]')).toBe(aliceBtnBefore);
    expect(dash.body.querySelector('.fl-row[data-account-row="Alice"]')).toBe(aliceRowBefore);
    expect(dash.doc.activeElement).toBe(aliceBtnBefore);
    expect(dash.body.querySelector('.fl-main[data-value="Bob"]')).toBeNull();
    expect(dash.body.querySelector('.fl-main[data-value="Carl"]')).not.toBeNull();

    // Only Alice leaves the world. Keep Carl's node without parsing his markup again.
    const parsed: string[] = [];
    dash.doc.onParse = (html: string) => {
        for (const row of html.matchAll(/data-account-row="([^"]+)"/g)) parsed.push(row[1]!);
    };
    dash.setState({
        now: 3000,
        bots: [
            { name: 'Carl', operation: 'observed', inWorld: true, fresh: true, at: 3000, role: 'woodcutting', xpPerHour: 24000, skills: [{ name: 'Woodcutting', level: 70 }] },
            { name: 'Alice', operation: 'offline', inWorld: false, fresh: false, at: 3000, role: 'fishing', xpPerHour: 19500, skills: [{ name: 'Fishing', level: 61 }] },
        ],
        coordination: { tasks: [] },
        world: { players: 24 },
    });
    expect(parsed).toEqual(['Alice']);
    expect(dash.body.querySelector('.fl-row[data-account-row="Alice"]')).toBe(aliceRowBefore);
    expect(dash.doc.activeElement).toBe(aliceBtnBefore);

    // Unchanged render creates zero new DOM elements in reconcileFleet
    const origCreate = dash.doc.createElement;
    let made = 0;
    dash.doc.createElement = (tag: string) => { made++; return origCreate(tag); };
    dash.eval('render(); render();');
    dash.doc.createElement = origCreate;
    // Note: client-shell render() updates statusbar/overlay; specifically #op-fleet-list Alice node stays identical
    expect(dash.body.querySelector('.fl-main[data-value="Alice"]')).toBe(aliceBtnBefore);
    expect(made).toBe(0);

    // 3b. index.html roster() preserves button.fleet-row DOM node identity
    const box = dash.doc.querySelector('#roster')!;
    const fleetCount = dash.doc.querySelector('#fleet-count')!;
    dash.setState({
        now: 5000,
        bots: [
            { name: 'Alice', operation: 'observed', inWorld: true, fresh: true, at: 5000, bankAt: 4000, xpPerTick: 12 },
            { name: 'Bob', operation: 'offline', inWorld: false, fresh: false, at: 2000, bankAt: 2000 },
        ],
    }, 'Alice');
    const rowBefore = box.querySelector('.fleet-row[data-account="Alice"]');
    expect(rowBefore).not.toBeNull();
    expect(fleetCount.textContent).toBe('1 playing · 1 in world · 2 tracked');

    dash.setState({
        now: 6000,
        bots: [
            { name: 'Zed', operation: 'observed', inWorld: true, fresh: true, at: 6000, bankAt: 6000, xpPerTick: 20 },
            { name: 'Alice', operation: 'observed', inWorld: true, fresh: false, at: 6000, bankAt: 6000, xpPerTick: 14 },
        ],
    });
    expect(box.querySelector('.fleet-row[data-account="Alice"]')).toBe(rowBefore);
    expect(fleetCount.textContent).toBe('2 playing · 2 in world · 2 tracked');
});

test('4. Fleet filter status counts strictly partition All in owner and public views with no off-by-one', () => {
    const mixedBots = [
        { name: 'Play1', operation: 'observed', inWorld: true, fresh: true, at: 1000, xpPerHour: 10000 },
        { name: 'Idle1', operation: 'observed', inWorld: true, fresh: true, action: 'idle', timeline: 'iiiiiiiiiiii', at: 1000 },
        { name: 'Wild1', operation: 'observed', inWorld: true, fresh: true, pos: { x: 3100, z: 3600, level: 0 }, at: 1000 },
        { name: 'Fail1', operation: 'failed', inWorld: false, fresh: false, at: 1000 },
        { name: 'Stale1', operation: 'active-stale', inWorld: true, fresh: false, at: 1000 },
        { name: 'Pause1', operation: 'paused', inWorld: false, fresh: false, at: 1000 },
        { name: 'Off1', operation: 'offline', inWorld: false, fresh: false, at: 1000 },
        { name: 'InWorldOffOp', operation: 'offline', inWorld: true, fresh: false, at: 1000 },
        { name: 'PracticeExcluded', practice: true, operation: 'observed', inWorld: true, fresh: true },
    ];

    for (const isOwner of [true, false]) {
        const dash = mountDashboard({ owner: isOwner, withOperations: true });
        dash.win.atlasClient.openPlugin('fleet');
        dash.setState({ now: 2000, bots: mixedBots, world: { players: 12 }, results: [] });

        const chipCounts: Record<string, number> = Object.fromEntries(
            dash.body.querySelector('[data-fleet-filter-bar]')!.querySelectorAll('button[data-op="fleet-filter"]').map(btn => [
                String(btn.getAttribute('data-value') || ''),
                Number(btn.querySelector('.op-count')?.textContent ?? '-1'),
            ]),
        );

        const sum = (chipCounts.working || 0) + (chipCounts.attention || 0) + (chipCounts.paused || 0) + (chipCounts.held || 0);
        expect(sum).toBe(chipCounts.all);
        expect(chipCounts.all).toBe(8);
        expect(chipCounts.working).toBe(3);
        expect(chipCounts.inworld).toBe(5);
        expect(chipCounts.attention).toBe(2);
        expect(chipCounts.paused).toBe(1);
        expect(chipCounts.held).toBe(2);
        expect(chipCounts.idle).toBe(1);

        // Clicking each filter chip renders exact count of rows
        for (const [fk, expected] of Object.entries(chipCounts)) {
            const btn = dash.body.querySelector('[data-fleet-filter-bar]')!.querySelector(`button[data-op="fleet-filter"][data-value="${fk}"]`)!;
            dash.app.dispatchEvent('click', { target: btn });
            const rows = dash.body.querySelectorAll('#op-fleet-list .fl-row[data-account-row]').length;
            expect(rows).toBe(expected);
        }

        if (isOwner) {
            expect(dash.body.innerHTML).toContain('3<i> / 8</i>');
            expect(dash.body.innerHTML).toContain('5 in world · 12 world players');
        }

        // Without timeline on any bot, Most idle chip does not appear
        dash.setState({ now: 2000, bots: mixedBots.map(({ timeline: _t, ...b }: any) => b), world: { players: 12 }, results: [] });
        expect(dash.body.innerHTML).not.toContain('data-value="idle"');
    }
});

test('5. XP Tracker surfaces active training rates, TTL, EHP, and clear live/reported labels without a tick timeline', () => {
    const dash = mountDashboard({ owner: false });
    dash.win.atlasClient.openPlugin('xp');

    // Case A: Hosted bot actively training Mining with no tick timeline and 0 local XP delta yet
    const miner = {
        name: 'ProMiner',
        fresh: true,
        inWorld: true,
        xpPerHour: 48_000,
        rateSkill: 'Mining',
        goalSkill: 'Mining',
        goalLevel: 85,
        skills: [{ name: 'Mining', level: 70, xp: 750_000 }],
    };
    dash.setState({ now: 10_000, bots: [miner], world: { tickMs: 400 } }, 'ProMiner');
    const statsHtml = () => dash.body.querySelector('.xp-stats')!.innerHTML;
    const resultsHtml = () => dash.body.querySelector('.xp-results')!.innerHTML;
    expect(resultsHtml()).toContain('Mining');
    expect(resultsHtml()).toContain('48,000 XP/hr');
    expect(statsHtml()).toContain('Reported rate <b>48,000/hr</b>');
    expect(resultsHtml()).toContain('class="xp-rate-tag reported"');
    expect(resultsHtml()).toContain('TTL ');
    expect(resultsHtml()).toContain('% EHP)');

    // Case B: Remote/level-only account sharing xpPerHour + rateSkill without exact skill xp
    const fisher = {
        name: 'CloudFisher',
        fresh: true,
        remote: true,
        xpPerHour: 32_000,
        rateSkill: 'Fishing',
        skills: [{ name: 'Fishing', level: 80 }],
    };
    dash.setState({ now: 11_000, bots: [fisher], world: { tickMs: 400 } }, 'CloudFisher');
    expect(resultsHtml()).toContain('Fishing');
    expect(resultsHtml()).toContain('32,000 XP/hr');
    expect(resultsHtml()).toContain('class="xp-rate-tag reported"');
    expect(resultsHtml()).toContain('TTL ');

    // Ensure atlasPluginIdle does not hide XP Tracker when xpPerHour > 0
    expect(dash.win.atlasPluginIdle('xp')).toBe(false);
});

test('6. Overlay renames public subheading to Fleet hiscores and advances Session clock only when live world feed confirms online', () => {
    let mockNow = 10_000_000;
    const MockDate = class extends Date {
        static now() { return mockNow; }
    } as unknown as DateConstructor;

    const dash = mountDashboard({ owner: false, DateImpl: MockDate });
    const overlayEl = dash.hud.querySelector('.game-overlay')!;
    const ibEl = dash.hud.querySelector('.game-infoboxes')!;

    // Public fleet summary uses Fleet hiscores
    dash.setState({
        now: mockNow,
        bots: [{ name: 'A', operation: 'observed', fresh: true }],
        boards: [{ board: 'Mining', best: { rank: 1, name: 'A' } }],
    }, null);
    expect(overlayEl.innerHTML).toContain('<h4 class="race">Fleet hiscores</h4>');

    // Advancing Session timer between 10-minute snapshots when live world feed confirms online
    const bot: any = {
        name: 'MinerOne',
        inWorld: true,
        fresh: true,
        uptime: 120_000,
        at: mockNow - 300_000,
        live: { seen: mockNow - 1_500 },
        skills: [],
    };
    dash.win.atlasRosterIn({ players: [['MinerOne', 3200, 3200, 0, 50]] });
    dash.setState({ now: mockNow, bots: [bot], roster: [['MinerOne', 3200, 3200, 0, 50]], clockOffset: 0 }, 'MinerOne');
    expect(overlayEl.innerHTML).toContain('<span>Session</span><b>7m 00s</b>');
    expect(ibEl.innerHTML).toContain('title="Session: 7m 00s"');

    // 15 seconds later without a new snapshot, Session timer advances cleanly to 7m 15s
    mockNow += 15_000;
    bot.live.seen = mockNow - 1_000;
    dash.win.atlasRosterIn({ players: [['MinerOne', 3200, 3200, 0, 50]] });
    dash.setState({ now: mockNow, bots: [bot], roster: [['MinerOne', 3200, 3200, 0, 50]], clockOffset: 0 }, 'MinerOne');
    expect(overlayEl.innerHTML).toContain('<span>Session</span><b>7m 15s</b>');

    // Without live world feed on a stale snapshot, clock stays frozen and marks stale
    delete bot.live;
    mockNow += 40_000; // expire LIVE_ROSTER_MS (30s)
    dash.setState({ now: mockNow - 40_000, bots: [bot], roster: [], clockOffset: 0 }, 'MinerOne');
    expect(overlayEl.innerHTML).toContain('<span>Session</span><b>2m 00s (stale)</b>');
    expect(ibEl.innerHTML).toContain('title="Session (stale snapshot): 2m 00s"');

    // Offline account omits Session and uses lastSeen accurately
    const offBot = { name: 'MinerOne', inWorld: false, uptime: 120_000, lastSeen: mockNow - 45_000, at: mockNow - 315_000, skills: [] };
    dash.setState({ now: mockNow, bots: [offBot], roster: [], clockOffset: 0 }, 'MinerOne');
    expect(overlayEl.innerHTML).not.toContain('<span>Session</span>');
    expect(overlayEl.innerHTML).toContain('<span>Last seen</span><b>45s ago</b>');
});

test('7. Chat log sorts merged messages chronologically across late snapshot arrivals, server offset, and equal timestamps', () => {
    let mockNow = 200_000;
    const MockDate = class extends Date {
        static now() { return mockNow; }
    } as unknown as DateConstructor;

    const dash = mountDashboard({ owner: true, DateImpl: MockDate });
    const logEl = dash.hud.querySelector('.game-chat-lines')!;
    const sendMsg = (data: any) => dash.dispatchWindow('message', {
        origin: 'http://127.0.0.1:3100',
        source: dash.rswFrame.contentWindow,
        data,
    });

    // Prime deaths and initial event at server t=105000 (browser 100000 with clockOffset=5000)
    const state: any = {
        now: 200_000,
        clockOffset: 5000,
        bots: [],
        events: [{ at: 105_000, name: 'Ann', text: 'First event' }],
        results: [],
    };
    dash.setState(state);

    sendMsg({ atlasChat: { key: 'k1', name: 'Bob', text: 'Live line', at: 155_000 } });
    // Equal-timestamp burst preserves insertion order
    sendMsg({ atlasChat: { key: 'k2', name: 'Bob', text: 'Equal A', at: 165_000 } });
    sendMsg({ atlasChat: { key: 'k3', name: 'Bob', text: 'Equal B', at: 165_000 } });

    // Late snapshot / account-switch event arrives with older server timestamp t=95000 (browser 90000) & death t=125000 (browser 120000)
    state.events.push({ at: 95_000, name: 'Ann', text: 'Older backfill event' });
    state.bots = [{ name: 'Ann', death: { at: 125_000, text: 'slain' } }];
    dash.setState(state);

    const html = logEl.innerHTML;
    const olderIdx = html.indexOf('Older backfill event');
    const firstIdx = html.indexOf('First event');
    const deathIdx = html.indexOf('Oh dear, you are dead!');
    const liveIdx = html.indexOf('Live line');
    const eqAIdx = html.indexOf('Equal A');
    const eqBIdx = html.indexOf('Equal B');

    expect(olderIdx).toBeGreaterThan(-1);
    expect(olderIdx).toBeLessThan(firstIdx);
    expect(firstIdx).toBeLessThan(deathIdx);
    expect(deathIdx).toBeLessThan(liveIdx);
    expect(liveIdx).toBeLessThan(eqAIdx);
    expect(eqAIdx).toBeLessThan(eqBIdx);
});

test('8. Collapsed sidebar sets aria-expanded=false, aria-hidden=true, inert, returns focus, and hides via CSS', () => {
    const rules = getCssRules();
    for (const sel of ['.client-collapsed .client-plugin', '.client-plugin[aria-hidden="true"]']) {
        expect(cssPropsFor(rules, sel)).toMatchObject({
            display: 'none!important',
            visibility: 'hidden!important',
            opacity: '0',
            transform: 'translateX(12px)',
            'pointer-events': 'none',
        });
    }
    expect(cssPropsFor(rules, '.app:not(.mobile-plugin) .client-plugin', 'max-width:740px')).toMatchObject({
        display: 'none!important',
        visibility: 'hidden!important',
        opacity: '0',
        transform: 'translateX(12px)',
        'pointer-events': 'none',
    });

    const dash = mountDashboard();
    const sidebarBtn = dash.doc.querySelector('#client-sidebar')!;
    const plugin = dash.doc.querySelector('.client-plugin')!;
    const innerBtn = dash.doc.createElement('BUTTON');
    plugin.append(innerBtn);
    dash.setActive(innerBtn);

    expect(sidebarBtn.getAttribute('aria-expanded')).toBe('true');
    expect(plugin.getAttribute('aria-hidden')).toBe('false');
    expect(plugin.inert).toBe(false);

    sidebarBtn.click();
    expect(dash.app.classList.contains('client-collapsed')).toBe(true);
    expect(sidebarBtn.getAttribute('aria-expanded')).toBe('false');
    expect(plugin.getAttribute('aria-hidden')).toBe('true');
    expect(plugin.inert).toBe(true);
    expect(dash.doc.activeElement).toBe(sidebarBtn);

    sidebarBtn.click();
    expect(dash.app.classList.contains('client-collapsed')).toBe(false);
    expect(plugin.getAttribute('aria-hidden')).toBe('false');
    expect(plugin.inert).toBe(false);

    dash.app.classList.remove('mobile-plugin');
    dash.setNarrow(true);
    expect(plugin.getAttribute('aria-hidden')).toBe('true');
    expect(plugin.inert).toBe(true);
});

test('9. Asset/DOM/copy hygiene: no empty img src, crisp rev-289 Hiscores icons, clear GE counts, explicit Go label', () => {
    // 9a. Empty image omission in infoboxes() & shotsView
    const dash = mountDashboard({
        withOperations: true,
        shots: {
            shots: [
                { id: '1', name: 'Ann', text: 'Level 20', at: 1000, url: '' },
                { id: '2', name: 'Bob', text: 'Death', at: 2000, url: '/shot.png' },
            ],
            cfg: { level: true, death: true, loot: 0 },
        },
    });
    dash.setState({
        now: 2000,
        bots: [{ name: 'NoUptime', inWorld: true, skills: [{ name: 'Attack', level: 40, currentLevel: 45 }] }],
    }, 'NoUptime');
    const ibHtml = dash.hud.querySelector('.game-infoboxes')!.innerHTML;
    expect(ibHtml).not.toContain('src=""');

    dash.win.atlasClient.openPlugin('activity');
    const shotsTab = dash.body.querySelector('[data-op="activity-filter"][data-value="shots"]')!;
    dash.app.dispatchEvent('click', { target: shotsTab });
    expect(dash.body.innerHTML).not.toContain('src=""');
    expect(dash.body.innerHTML).toContain('src="/shot.png"');

    // 9b. Hiscores bottom 3 tiles (Equipment, Bank, Runite) render real rev-289 assets instead of T/C/Ro text badges
    dash.setState({ now: 2000, bots: [], icons: { shark: 385 } }, null);
    expect(dash.eval('boardKey("Equipment (worn value)")')).toBe('equipment');
    expect(dash.eval('boardKey("Bank (bank value)")')).toBe('bank');
    expect(dash.eval('boardKey("Lava Maze Runite (ores)")')).toBe('runite');

    const equipHtml = dash.eval('skillIcon("Equipment (worn value)")');
    const bankHtml = dash.eval('skillIcon("Bank (bank value)")');
    const runiteHtml = dash.eval('skillIcon("Lava Maze Runite (ores)")');
    expect(equipHtml).toContain('src="client-assets/tab-equipment.png"');
    expect(equipHtml).not.toContain('/client-assets/');
    expect(bankHtml).not.toContain('ico none');
    expect(runiteHtml).not.toContain('ico none');
    expect(bankHtml).toContain('class="ico"');
    expect(bankHtml).toContain('title="Coins"');
    expect(runiteHtml).toContain('class="ico"');
    expect(runiteHtml).toContain('title="Runite ore"');

    // Show the rev 289 skill catalog when no account is selected.
    dash.win.atlasClient.gameTab('skills');
    const skillButtons = dash.hud.querySelectorAll('#game-panel .game-skill');
    expect(skillButtons).toHaveLength(20);
    const panelHtml = dash.hud.querySelector('#game-panel')!.innerHTML;
    expect(panelHtml).toContain('skill-slayer.png');
    for (const post2004 of ['Farming', 'Construction', 'Hunter', 'Summoning']) {
        expect(panelHtml).not.toContain(post2004);
    }

    // 9c. Clear Grand Exchange counts
    const geDash = mountDashboard({ owner: false });
    geDash.win.atlasClient.openPlugin('ge');
    geDash.setState({
        now: 2000,
        bots: [],
        economy: {
            pricesAt: 1000,
            supplies: [
                { id: 1, name: 'Shark', ask: 1000, bid: 950, vwap: 980, stock: 50 },
                { id: 2, name: 'Empty', ask: null, bid: null, vwap: 0, stock: 0 },
            ],
        },
    });
    expect(geDash.body.innerHTML).toContain('Showing 1 of 1 items (active offers)');
    expect(geDash.body.innerHTML).toContain('Show 1 with no offer (2 total)');
    geDash.body.dispatchEvent('click', { target: geDash.body.querySelector('[data-ge-all]')! });
    expect(geDash.body.innerHTML).toContain('Showing 2 of 2 items (1 active, 1 with no offer)');
    geDash.body.dispatchEvent('click', { target: geDash.body.querySelector('[data-ge-sort="flip"]')! });
    expect(geDash.body.innerHTML).toContain('profitable');
    expect(geDash.body.innerHTML).not.toContain('data-ge-all');

    // 9d. Explicit Go button accessible label in map-shell.js
    expect(mapShellSource).toContain('id="atlas-go"');
    expect(mapShellSource).toContain('aria-label="Go to place"');
});

test('10. Performance (lazy heavy JSONs, rAF minimap coalescing, no wasted overlay layout reads) & Fleet Wall status states', async () => {
    // 10a. Booting client-shell never fetches npc-drops.json, npc-spawns.json, or item-sources.json; npc opponent loads drops once
    const fetched: string[] = [];
    const dash = mountDashboard({
        fetcher: async (url: string) => {
            fetched.push(url);
            if (url.includes('npc-names.json')) return { ok: true, json: async () => ({ 1: ['Man', 2] }) };
            if (url.includes('npc-drops.json')) return { ok: true, json: async () => ({ byId: { 1: [['Bones', 'always']] } }) };
            return { ok: false, json: async () => ({}) };
        },
    });
    expect(fetched.some(u => u.includes('npc-drops.json'))).toBe(false);
    expect(fetched.some(u => u.includes('npc-spawns.json'))).toBe(false);
    expect(fetched.some(u => u.includes('item-sources.json'))).toBe(false);

    const sendRswMsg = (data: any) => dash.dispatchWindow('message', {
        origin: 'http://127.0.0.1:3100',
        source: dash.rswFrame.contentWindow,
        data,
    });

    sendRswMsg({ atlasOpponent: { kind: 'npc', type: 1, hp: [5, 7] } });
    await Bun.sleep(10);
    expect(fetched.filter(u => u.includes('npc-drops.json'))).toHaveLength(1);
    expect(dash.hud.querySelector('.game-opponent')!.innerHTML).toContain('Bones');

    sendRswMsg({ atlasOpponent: { kind: 'npc', type: 1, hp: [3, 7] } });
    await Bun.sleep(10);
    expect(fetched.filter(u => u.includes('npc-drops.json'))).toHaveLength(1);
    expect(fetched.filter(u => u.includes('npc-names.json'))).toHaveLength(1);

    // 10b. minimapSoon coalesces rapid calls in a single rAF callback
    const rafQueue: (() => void)[] = [];
    const miniDash = mountDashboard({
        raf: (cb: () => void) => { rafQueue.push(cb); return rafQueue.length; },
    });
    miniDash.setState({ now: 2000, bots: [{ name: 'A', inWorld: true, pos: { x: 3200, z: 3200, level: 0 } }] }, 'A');
    for (const cb of rafQueue.splice(0)) cb();
    const miniCanvas = miniDash.hud.querySelector('.game-minimap canvas')!;
    let draws = 0;
    const origCtx = miniCanvas.getContext.bind(miniCanvas);
    miniCanvas.getContext = (k: string) => { draws++; return origCtx(k); };
    const sendCam = () => miniDash.dispatchWindow('message', {
        origin: 'http://127.0.0.1:3100',
        source: miniDash.rswFrame.contentWindow,
        data: { atlasCamera3d: { x: 3200, z: 3200, yaw: 0 } },
    });
    sendCam();
    sendCam();
    sendCam();
    expect(rafQueue).toHaveLength(1);
    expect(draws).toBe(0);
    rafQueue[0]!();
    expect(draws).toBe(1);

    // 10c. overlay() does not read offsetHeight when HTML is unchanged
    const ovDash = mountDashboard();
    const ovEl = ovDash.hud.querySelector('.game-overlay')!;
    let heightReads = 0;
    Object.defineProperty(ovEl, 'offsetHeight', { get() { heightReads++; return 90; }, configurable: true });
    ovDash.setState({ now: 2000, bots: [{ name: 'A', operation: 'observed', fresh: true }] }, 'A');
    expect(heightReads).toBe(1);
    ovDash.eval('render()');
    expect(heightReads).toBe(1);

    // 10d. Fleet Wall Connecting... / Loading map... / Offline labels and Wall · X of Y shown accuracy
    const wallDash = mountDashboard();
    wallDash.setViewer('3d', { state: 'ready', origin: 'http://127.0.0.1:3100', url: '/viewer/' });
    wallDash.setState({
        now: 3000,
        bots: [
            { name: 'Ann', inWorld: true, fresh: true, phaseShort: 'Woodcutting' },
            { name: 'Bob', inWorld: true },
            { name: 'Cat', inWorld: true },
        ],
    }, 'Ann');

    const focusEl = wallDash.doc.querySelector('#client-focus')!;
    const wallBtn = focusEl.querySelector('.focus-wall')!;
    expect(wallBtn.hidden).toBe(false);
    focusEl.dispatchEvent('click', { target: wallBtn });
    const focusNameEl = focusEl.querySelector('.focus-name')!;
    const noteText = (name: string) => {
        const tiles = wallDash.doc.querySelectorAll('.wall-tile') as FakeEl[];
        const tile = tiles.find((t: FakeEl) => t.querySelector('.wall-name')?.textContent === name);
        return tile?.querySelector('.wall-note')?.textContent;
    };

    expect(focusNameEl.textContent).toBe('Wall · 0 of 3 shown');

    const rects = [
        { name: 'Ann', x: 0, y: 0, w: 100, h: 100 },
        { name: 'Bob', x: 104, y: 0, w: 100, h: 100 },
        { name: 'Cat', x: 208, y: 0, w: 100, h: 100 },
    ];
    wallDash.dispatchWindow('message', {
        origin: 'http://127.0.0.1:3100',
        source: wallDash.rswFrame.contentWindow,
        data: { viewerMultiLayout: { animating: false, ms: 0, at: 1000, rects } },
    });
    expect(noteText('Ann')).toBe('Connecting…');
    expect(focusNameEl.textContent).toBe('Wall · 0 of 3 shown');

    wallDash.dispatchWindow('message', {
        origin: 'http://127.0.0.1:3100',
        source: wallDash.rswFrame.contentWindow,
        data: { viewerMulti: { names: ['Ann', 'Bob', 'Cat'], shown: ['Ann', 'Cat'], offline: ['Cat'] } },
    });
    expect(noteText('Ann')).toBe('Woodcutting');
    expect(noteText('Bob')).toBe('Loading map…');
    expect(noteText('Cat')).toBe('Offline');
    expect(focusNameEl.textContent).toBe('Wall · 1 of 3 shown');
});
