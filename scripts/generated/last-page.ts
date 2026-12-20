// The last page of a server script, from the content scripts (vendor/rs-sdk/server/content/scripts). A continue page
// (~mesbox, ~objbox, ~doubleobjbox, ~chatnpc, ~chatplayer) is a script's last when nothing after it in its script can
// show a page or pause: no proc call, no jump, no p_pausebutton or p_delay, and no loop around it. A proc's page is the
// last only when every call of the proc is the last thing its own script does. The continue click on such a page ends
// the script in the same server cycle (ResumePauseButtonHandler runs it), so the script's protect is free for the next
// command in that cycle. quest-lib.ts uses this to send that command behind the click (TALK_EARLY). A script that gives
// XP or queues a script has no last page: a level-up runs [advancestat] (levelup.rs2) after it ends and shows its own
// page, so a command sent behind the click is refused (route chain 50304550294 seed 8, the Shilo bone key).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const CONTENT = join(import.meta.dir, '..', '..', 'vendor', 'rs-sdk', 'server', 'content', 'scripts');
// The continue-page procs of interface_chat/scripts/chat.rs2 (each ends in p_pausebutton).
const PAGE_CALL = /~(\.?mesbox|objbox|doubleobjbox2?|\.?chatnpc(?:noturn|range|_model|_specific)?|chatplayer)\(/;
// A statement after the page that can show another page or hold the script.
const MAY_PAUSE = /~|@|\bp_pausebutton\b|\bp_delay\b|\bp_countdialog\b|\bif_openchat\b|\bif_openmain\b|\bwhile\b/;
// A literal shorter than this, wildcards left out, matches too many pages to trust.
export const MIN_LITERAL_CHARS = 12;
// A statement anywhere in a script that can show a page after the script ends.
const QUEUES_PAGE = /\bstat_advance\b|\b(?:weak|strong|long)?queue\b/;
const queuesPage = (b: Block): boolean => b.lines.some(l => QUEUES_PAGE.test(l));

export interface Block { header: string; kind: string; name: string; lines: string[] }

const BLOCK_HEADER = /^\[([a-z0-9_]+),([^\]]+)\]/;
const PROC_CALL = /~([^\s(~;,{}="']+)\(/g;
const NON_ASCII = /[^\x00-\x7f]/;

/** The trigger blocks (`[kind,name]` up to the next header) of one .rs2 file, comments removed. */
export function parseBlocks(text: string): Block[] {
    const out: Block[] = [];
    let cur: Block | null = null;
    const rawLines = text.split('\n');
    for (let i = 0; i < rawLines.length; i++) {
        let raw = rawLines[i]!;
        if (raw.length > 0 && raw.charCodeAt(raw.length - 1) === 13) raw = raw.slice(0, -1);
        const cmt = raw.indexOf('//');
        const line = cmt === -1 ? raw : raw.slice(0, cmt);
        if (line.length > 0 && line.charCodeAt(0) === 91) {
            const h = BLOCK_HEADER.exec(line);
            if (h) { cur = { header: line.trim(), kind: h[1]!, name: h[2]!, lines: [] }; out.push(cur); continue; }
        }
        cur?.lines.push(line);
    }
    return out;
}

const countChar = (s: string, code: number): number => {
    let n = 0;
    for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) === code) n++;
    return n;
};

/** True when line `at` of the block is the last thing its script does: no loop around it and nothing after it that may pause. */
export function endsBlock(lines: readonly string[], at: number): boolean {
    const cur = lines[at]!;
    const after = cur.slice(cur.indexOf(');') + 2);
    if (MAY_PAUSE.test(after) || after.includes('{')) return false;
    let depth = 0;
    let returned = false;
    for (let i = at + 1; i < lines.length; i++) {
        const l = lines[i]!.trim();
        // The other branches of the if-else chain or the other cases of the switch that holds the page do not run after
        // it: skip them to the brace that closes the chain or the switch (quest_murder.rs2 [oploc2,quest_murder_beehive]
        // shows one mesbox in each branch of an if-else, then returns).
        if (depth <= 0 && (/^}\s*else\b/.test(l) || /^(?:case\b|default\b)/.test(l))) {
            let d = 1;
            // A partial block or a statement after its closing brace cannot prove an early click safe.
            for (; i < lines.length; i++) {
                const line = lines[i]!.replace(/"(?:[^"\\]|\\.)*"/g, '');
                for (let j = 0; j < line.length; j++) {
                    if (line[j] === '{') d++;
                    if (line[j] !== '}') continue;
                    d--;
                    if (d !== 0) continue;
                    const tail = line.slice(j + 1).trim();
                    if (!tail) break;
                    if (!/^else\b[^{}]*\{/.test(tail)) return false;
                }
                if (d === 0) break;
            }
            if (d !== 0) return false;
            depth -= 1;
            continue;
        }
        if (MAY_PAUSE.test(l)) return false;
        if (depth <= 0 && /^return\b/.test(l)) { returned = true; break; }
        depth += countChar(l, 123) - countChar(l, 125);
    }
    void returned;
    let hasWhileBefore = false;
    for (let i = 0; i < at; i++) {
        if (lines[i]!.includes('while')) { hasWhileBefore = true; break; }
    }
    if (!hasWhileBefore) return true;
    const open: string[] = [];
    for (let i = 0; i < at; i++) {
        const l = lines[i]!;
        const opens = countChar(l, 123);
        const closes = countChar(l, 125);
        for (let k = 0; k < opens; k++) open.push(l);
        for (let k = 0; k < closes; k++) open.pop();
    }
    return !open.some(l => /\bwhile\b/.test(l));
}

const STRING_LIT = /"((?:[^"\\]|\\.)*)"/g;
/** The text argument of a page call: its last string literal. */
export function pageLiteral(line: string): string | undefined {
    const start = line.search(PAGE_CALL);
    if (start === -1) return undefined;
    STRING_LIT.lastIndex = start;
    let last: string | undefined;
    let m: RegExpExecArray | null;
    while ((m = STRING_LIT.exec(line)) !== null) last = m[1]!;
    return last;
}

const normal = (s: string): string => s.replace(/@[a-z0-9]{3}@/gi, '').replace(/<\/?col(=[^>]*)?>/gi, '').replace(/\s+/g, ' ').trim();

/** A pattern for the page a literal shows: `<...>` interpolations match any text, `|` line breaks any spacing. Null when too short. */
export function literalPattern(lit: string): RegExp | null {
    const parts = normal(lit).split(/<[^>]*>/);
    if (parts.join('').replace(/\s/g, '').length < MIN_LITERAL_CHARS) return null;
    const esc = parts.map(p => p.replace(/[.*+?^${}()[\]\\]/g, '\\$&').replace(/\s*\|\s*/g, '\\s*').replace(/ /g, '\\s+')).join('.*?');
    return new RegExp(`(?:^|\\s)${esc}$`, 'i');
}

/** For each page literal, whether every place that shows it is its script's last page. */
export function lastPages(blocks: readonly Block[]): Map<string, boolean> {
    const nBlocks = blocks.length;
    const queues = new Uint8Array(nBlocks);
    // Only procs defined in `blocks` can ever be queried via procEnds(b.name, ...).
    const procNames = new Set<string>();
    for (let bi = 0; bi < nBlocks; bi++) {
        const b = blocks[bi]!;
        if (b.kind === 'proc') procNames.add(b.name);
    }
    // Index ~proc( call sites for known procs in one linear pass so procEnds avoids O(procs * totalLines) scans.
    const callSites = new Map<string, { bi: number; line: number; pos: number }[]>();
    for (let bi = 0; bi < nBlocks; bi++) {
        const lines = blocks[bi]!.lines;
        let q = 0;
        for (let i = 0; i < lines.length; i++) {
            const l = lines[i]!;
            if (!q && QUEUES_PAGE.test(l)) q = 1;
            if (procNames.size === 0 || !l.includes('~')) continue;
            PROC_CALL.lastIndex = 0;
            let firstName: string | null = null;
            let seenMulti: Set<string> | null = null;
            let m: RegExpExecArray | null;
            while ((m = PROC_CALL.exec(l)) !== null) {
                const name = m[1]!;
                if (!procNames.has(name)) continue;
                if (firstName === null) {
                    firstName = name;
                } else if (name === firstName || seenMulti?.has(name)) {
                    continue;
                } else {
                    if (!seenMulti) seenMulti = new Set([firstName]);
                    seenMulti.add(name);
                }
                let list = callSites.get(name);
                if (!list) { list = []; callSites.set(name, list); }
                list.push({ bi, line: i, pos: m.index });
            }
        }
        queues[bi] = q;
    }

    const memo = new Map<string, boolean>();
    // Every call of the proc ends its own script, up to four procs deep.
    const procEnds = (name: string, depth: number): boolean => {
        const known = memo.get(name);
        if (known !== undefined) return known;
        if (depth > 4) return false;
        memo.set(name, false);
        let calls = 0, ok = true;
        // Fallback scan only if a synthetic proc name contains chars excluded from PROC_CALL.
        if (/[\s(~;,{}="']/.test(name)) {
            const call = new RegExp(`~${name.replace(/\./g, '\\.')}\\(`);
            for (let bi = 0; bi < nBlocks && ok; bi++) {
                const b = blocks[bi]!;
                for (let i = 0; i < b.lines.length && ok; i++) {
                    const l = b.lines[i]!;
                    if (!call.test(l)) continue;
                    calls++;
                    const tail = l.slice(l.search(call));
                    const rest = tail.slice(tail.indexOf(');') + 2);
                    if (MAY_PAUSE.test(rest) || queues[bi] === 1 || !endsBlock(b.lines, i) || (b.kind === 'proc' && !procEnds(b.name, depth + 1))) ok = false;
                }
            }
        } else {
            const sites = callSites.get(name);
            if (sites) {
                for (let s = 0; s < sites.length && ok; s++) {
                    const { bi, line, pos } = sites[s]!;
                    const b = blocks[bi]!;
                    const l = b.lines[line]!;
                    calls++;
                    const semi = l.indexOf(');', pos);
                    const rest = semi === -1 ? l.slice(pos + 1) : l.slice(semi + 2);
                    if (MAY_PAUSE.test(rest) || queues[bi] === 1 || !endsBlock(b.lines, line) || (b.kind === 'proc' && !procEnds(b.name, depth + 1))) ok = false;
                }
            }
        }
        const ends = ok && calls > 0;
        memo.set(name, ends);
        return ends;
    };

    const out = new Map<string, boolean>();
    for (let bi = 0; bi < nBlocks; bi++) {
        const b = blocks[bi]!;
        const lines = b.lines;
        const bQueues = queues[bi] === 1;
        for (let i = 0; i < lines.length; i++) {
            const l = lines[i]!;
            if (!l.includes('~') || !PAGE_CALL.test(l)) continue;
            const lit = pageLiteral(l);
            if (lit === undefined) continue;
            const last = !bQueues && endsBlock(lines, i) && (b.kind !== 'proc' || procEnds(b.name, 0));
            out.set(lit, (out.get(lit) ?? true) && last);
        }
    }
    return out;
}

function rs2Files(dir: string, out: string[] = []): string[] {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = join(dir, e.name);
        if (e.isDirectory() || (e.isSymbolicLink() && statSync(p).isDirectory())) {
            if (e.name !== '_unpack' && e.name !== '_test') rs2Files(p, out);
        } else if (e.name.endsWith('.rs2')) out.push(p);
    }
    return out;
}

interface PatternEntry {
    lit: string;
    tailCompact: string;
    last: boolean;
    re: RegExp | null;
}

interface PageIndex {
    exact: Map<string, boolean>;
    tail6: Map<string, PatternEntry[]>;
    tail4: Map<string, PatternEntry[]>;
    fallback: PatternEntry[];
}

function buildIndex(pages: ReadonlyMap<string, boolean>): PageIndex {
    const exact = new Map<string, boolean>();
    const tail6 = new Map<string, PatternEntry[]>();
    const tail4 = new Map<string, PatternEntry[]>();
    const fallback: PatternEntry[] = [];
    for (const [lit, last] of pages) {
        const norm = normal(lit);
        const parts = norm.split(/<[^>]*>/);
        let nonWs = 0;
        for (let i = 0; i < parts.length; i++) nonWs += parts[i]!.replace(/\s/g, '').length;
        if (nonWs < MIN_LITERAL_CHARS) continue;

        const ascii = !NON_ASCII.test(norm);
        if (ascii && parts.length === 1 && !norm.includes('|')) {
            const key = norm.toLowerCase();
            exact.set(key, (exact.get(key) ?? true) && last);
            continue;
        }
        const tailCompact = ascii ? parts[parts.length - 1]!.replace(/[\s|]+/g, '').toLowerCase() : '';
        const entry: PatternEntry = { lit, tailCompact, last, re: null };
        if (tailCompact.length >= 6) {
            const k = tailCompact.slice(-6);
            let bucket = tail6.get(k);
            if (!bucket) { bucket = []; tail6.set(k, bucket); }
            bucket.push(entry);
        } else if (tailCompact.length >= 4) {
            const k = tailCompact.slice(-4);
            let bucket = tail4.get(k);
            if (!bucket) { bucket = []; tail4.set(k, bucket); }
            bucket.push(entry);
        } else {
            fallback.push(entry);
        }
    }
    return { exact, tail6, tail4, fallback };
}

let cachedIndex: PageIndex | undefined;
/** Builds the last-page index now, so no click waits for it. */
export const warmLastPages = (): void => { pageIndex(); };
function pageIndex(): PageIndex {
    if (cachedIndex) return cachedIndex;
    const blocks: Block[] = [];
    try {
        for (const f of rs2Files(CONTENT)) {
            const src = readFileSync(f, 'utf8');
            if (!src.includes('~')) continue;
            blocks.push(...parseBlocks(src));
        }
    } catch { /* no content: no page is known */ }
    cachedIndex = buildIndex(lastPages(blocks));
    return cachedIndex;
}

const CONTINUE = /\s*click here to continue\s*$/i;
/** True when the open page's text is a known script's last page and no other script shows the same text as a middle page. */
export function isLastPage(pageText: string, table?: readonly { re: RegExp; last: boolean }[]): boolean {
    const text = normal(pageText).replace(CONTINUE, '');
    if (!text) return false;
    if (table !== undefined) {
        let hit = false;
        for (const p of table) {
            if (!p.re.test(text)) continue;
            if (!p.last) return false;
            hit = true;
        }
        return hit;
    }

    const idx = pageIndex();
    const low = text.toLowerCase();
    let hit = false;

    let start = 0;
    while (low.length - start >= MIN_LITERAL_CHARS) {
        const v = idx.exact.get(start === 0 ? low : low.slice(start));
        if (v === false) return false;
        if (v === true) hit = true;
        const sp = low.indexOf(' ', start);
        if (sp === -1) break;
        start = sp + 1;
    }

    const compact = low.replace(/ /g, '');
    if (compact.length >= 6) {
        const b6 = idx.tail6.get(compact.slice(-6));
        if (b6) {
            for (let i = 0; i < b6.length; i++) {
                const e = b6[i]!;
                if (!compact.endsWith(e.tailCompact)) continue;
                const re = e.re ?? (e.re = literalPattern(e.lit)!);
                if (!re.test(text)) continue;
                if (!e.last) return false;
                hit = true;
            }
        }
    }
    if (compact.length >= 4) {
        const b4 = idx.tail4.get(compact.slice(-4));
        if (b4) {
            for (let i = 0; i < b4.length; i++) {
                const e = b4[i]!;
                if (!compact.endsWith(e.tailCompact)) continue;
                const re = e.re ?? (e.re = literalPattern(e.lit)!);
                if (!re.test(text)) continue;
                if (!e.last) return false;
                hit = true;
            }
        }
    }
    const fb = idx.fallback;
    for (let i = 0; i < fb.length; i++) {
        const e = fb[i]!;
        if (e.tailCompact.length > 0 && !compact.endsWith(e.tailCompact)) continue;
        const re = e.re ?? (e.re = literalPattern(e.lit)!);
        if (!re.test(text)) continue;
        if (!e.last) return false;
        hit = true;
    }
    return hit;
}
