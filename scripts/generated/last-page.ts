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

/** The trigger blocks (`[kind,name]` up to the next header) of one .rs2 file, comments removed. */
export function parseBlocks(text: string): Block[] {
    const out: Block[] = [];
    let cur: Block | null = null;
    for (const raw of text.split(/\r?\n/)) {
        const line = raw.replace(/\/\/.*$/, '');
        const h = /^\[([a-z0-9_]+),([^\]]+)\]/.exec(line);
        if (h) { cur = { header: line.trim(), kind: h[1]!, name: h[2]!, lines: [] }; out.push(cur); continue; }
        cur?.lines.push(line);
    }
    return out;
}

const count = (s: string, c: string): number => s.split(c).length - 1;

/** True when line `at` of the block is the last thing its script does: no loop around it and nothing after it that may pause. */
export function endsBlock(lines: readonly string[], at: number): boolean {
    const open: string[] = [];
    for (let i = 0; i < at; i++) {
        const l = lines[i]!;
        for (let k = 0; k < count(l, '{'); k++) open.push(l);
        for (let k = 0; k < count(l, '}'); k++) open.pop();
    }
    if (open.some(l => /\bwhile\b/.test(l))) return false;
    const after = lines[at]!.slice(lines[at]!.indexOf(');') + 2);
    if (MAY_PAUSE.test(after) || after.includes('{')) return false;
    let depth = 0;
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
        if (depth <= 0 && /^return\b/.test(l)) return true;
        depth += count(l, '{') - count(l, '}');
    }
    return true;
}

/** The text argument of a page call: its last string literal. */
export function pageLiteral(line: string): string | undefined {
    const call = line.slice(line.search(PAGE_CALL));
    const lits = [...call.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map(m => m[1]!);
    return lits[lits.length - 1];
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
    const procs = new Map<string, Block>();
    for (const b of blocks) if (b.kind === 'proc') procs.set(b.name, b);
    const memo = new Map<string, boolean>();
    // Every call of the proc ends its own script, up to four procs deep.
    const procEnds = (name: string, depth: number): boolean => {
        const key = `${name}`;
        const known = memo.get(key);
        if (known !== undefined) return known;
        if (depth > 4) return false;
        memo.set(key, false);
        const call = new RegExp(`~${name.replace(/\./g, '\\.')}\\(`);
        let calls = 0, ok = true;
        for (const b of blocks) b.lines.forEach((l, i) => {
            if (!ok || !call.test(l)) return;
            calls++;
            const tail = l.slice(l.search(call));
            const rest = tail.slice(tail.indexOf(');') + 2);
            if (MAY_PAUSE.test(rest) || queuesPage(b) || !endsBlock(b.lines, i) || (b.kind === 'proc' && !procEnds(b.name, depth + 1))) ok = false;
        });
        const ends = ok && calls > 0;
        memo.set(key, ends);
        return ends;
    };
    const out = new Map<string, boolean>();
    for (const b of blocks) b.lines.forEach((l, i) => {
        if (!PAGE_CALL.test(l)) return;
        const lit = pageLiteral(l);
        if (lit === undefined) return;
        const last = !queuesPage(b) && endsBlock(b.lines, i) && (b.kind !== 'proc' || procEnds(b.name, 0));
        out.set(lit, (out.get(lit) ?? true) && last);
    });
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

let cached: { re: RegExp; last: boolean }[] | undefined;
/** Builds the table now (about 0.8 s), so no click waits for it. */
export const warmLastPages = (): void => { patterns(); };
function patterns(): { re: RegExp; last: boolean }[] {
    if (cached) return cached;
    const blocks: Block[] = [];
    try { for (const f of rs2Files(CONTENT)) blocks.push(...parseBlocks(readFileSync(f, 'utf8'))); } catch { /* no content: no page is known */ }
    cached = [];
    for (const [lit, last] of lastPages(blocks)) {
        const re = literalPattern(lit);
        if (re) cached.push({ re, last });
    }
    return cached;
}

const CONTINUE = /\s*click here to continue\s*$/i;
/** True when the open page's text is a known script's last page and no other script shows the same text as a middle page. */
export function isLastPage(pageText: string, table: readonly { re: RegExp; last: boolean }[] = patterns()): boolean {
    const text = normal(pageText).replace(CONTINUE, '');
    if (!text) return false;
    let hit = false;
    for (const p of table) {
        if (!p.re.test(text)) continue;
        if (!p.last) return false;
        hit = true;
    }
    return hit;
}
