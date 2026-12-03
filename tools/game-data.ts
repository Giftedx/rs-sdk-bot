// Engine content lookups for timing and outcome questions, from vendor/rs-sdk/server/content (the game is the source of
// truth). No game connection.
//
// Usage:
//   bun tools/game-data.ts npc|obj|loc <name or id>   the config block (stats, options, defences) and the pack id
//   bun tools/game-data.ts varp <name or id>          the var's pack id and name (save vars are keyed by id)
//   bun tools/game-data.ts script <pattern>           every trigger whose name or subject matches, with the lines
//                                                     that cost or gate ticks (p_delay, queues, pause buttons, chat
//                                                     modals) and the lines that change state (stat_advance, inv_*)
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = join(import.meta.dir, '..');
const CONTENT = join(ROOT, 'vendor', 'rs-sdk', 'server', 'content');

export function readPack(kind: string): Map<number, string> {
  const m = new Map<number, string>();
  const file = join(CONTENT, 'pack', `${kind}.pack`);
  if (!existsSync(file)) return m;
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const i = line.indexOf('=');
    if (i > 0) m.set(Number(line.slice(0, i)), line.slice(i + 1).trim());
  }
  return m;
}

// The [name] blocks of an unpacked config file whose debug name, `name=` line or pack id matches the query.
export function configBlocks(text: string, query: string, ids: ReadonlyMap<number, string>): { debug: string; id: number | undefined; lines: string[] }[] {
  const byName = new Map([...ids].map(([id, name]) => [name, id] as const));
  const q = query.toLowerCase(), asId = /^\d+$/.test(query) ? ids.get(Number(query)) : undefined;
  const out: { debug: string; id: number | undefined; lines: string[] }[] = [];
  let cur: { debug: string; id: number | undefined; lines: string[] } | null = null;
  for (const line of text.split(/\r?\n/)) {
    const h = /^\[([^\]]+)\]$/.exec(line);
    if (h) { cur = { debug: h[1]!, id: byName.get(h[1]!), lines: [] }; out.push(cur); continue; }
    if (cur && line.trim()) cur.lines.push(line);
  }
  return out.filter(b => b.debug === asId || b.debug.toLowerCase() === q || b.lines.some(l => l.toLowerCase() === `name=${q}`));
}

const TIMING = /\b(p_delay|weakqueue|strongqueue|longqueue|queue\*?|p_pausebutton|if_openchat|if_openmain|~objbox|~mesbox|p_countdialog|anim)\b/;
const STATE = /\b(stat_advance|inv_add|inv_del|npc_changetype\w*|loc_change\w*|%\w+ =)/;

function rs2Files(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) { if (e !== '_unpack' && e !== '_test') rs2Files(p, out); }
    else if (e.endsWith('.rs2')) out.push(p);
  }
  return out;
}

// Each trigger block (`[type,subject]` up to the next trigger) whose header matches, with its timing and state lines.
export function scriptTriggers(text: string, pattern: RegExp): { header: string; line: number; body: { line: number; text: string }[] }[] {
  const lines = text.split(/\r?\n/);
  const out: { header: string; line: number; body: { line: number; text: string }[] }[] = [];
  let cur: (typeof out)[number] | null = null;
  lines.forEach((text, i) => {
    const h = /^\[([a-z0-9_]+),([^\]]+)\]/.exec(text);
    if (h) { cur = pattern.test(text) ? { header: text.trim(), line: i + 1, body: [] } : null; if (cur) out.push(cur); return; }
    if (cur && (TIMING.test(text) || STATE.test(text))) cur.body.push({ line: i + 1, text: text.trim() });
  });
  return out;
}

if (import.meta.main) {
  const [kind, ...rest] = process.argv.slice(2);
  const query = rest.join(' ');
  if (!kind || !query) throw new Error('usage: bun tools/game-data.ts npc|obj|loc|varp|script <query>');
  if (kind === 'varp') {
    const ids = readPack('varp');
    for (const [id, name] of ids) if (String(id) === query || name.includes(query.toLowerCase())) console.log(`${id}=${name}`);
  } else if (kind === 'npc' || kind === 'obj' || kind === 'loc') {
    const file = join(CONTENT, 'scripts', '_unpack', '225', `all.${kind}`);
    for (const b of configBlocks(readFileSync(file, 'utf8'), query, readPack(kind))) {
      console.log(`[${b.debug}]${b.id !== undefined ? `  id ${b.id}` : ''}`);
      for (const l of b.lines) console.log(`  ${l}`);
    }
  } else if (kind === 'script') {
    const re = new RegExp(query, 'i');
    for (const f of rs2Files(join(CONTENT, 'scripts'))) {
      for (const t of scriptTriggers(readFileSync(f, 'utf8'), re)) {
        console.log(`${relative(ROOT, f).replace(/\\/g, '/')}:${t.line}  ${t.header}`);
        for (const b of t.body) console.log(`  ${b.line}: ${b.text}`);
      }
    }
  } else throw new Error(`unknown kind ${kind}`);
}
