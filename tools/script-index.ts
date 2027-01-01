// The index of every script: one line for each file under scripts/, tools/, and for each command file under
// packages/, with its group and what it does. Usage:
//   bun tools/script-index.ts [word ...]   lines that hold every word (no word: all lines)
//   bun tools/script-index.ts --json       the records, with the source of each description
// No worker imports this file or tools/script-descriptions.ts, so an edit to either changes no worker release
// (packages/core/src/worker-release.ts).
import {readdirSync,readFileSync,existsSync} from 'node:fs';
import {dirname,join,relative,resolve} from 'node:path';
import {aioRoutes,AIO_CATEGORIES,type AioCategory,type AioRoute} from '../scripts/aio';
import {listGeneratedQuestScripts} from '../scripts/aio-quester';
import {SCRIPT_DESCRIPTIONS} from './script-descriptions';
import {entryById,entryStatus,expand,OWNER_WORDS_FILE,OWNER_WORDS_HEADING,rank,repoReader,search,tableRows,TASK_MAP_FILE,TASK_MAP_HEADING,terms,type SearchDoc} from './capabilities';

const repo = resolve(import.meta.dir, '..');

// Scripts that are not game work a route can start. Each entry gives the cause. A new game script gets a route in
// its aio-<category>.ts file and not an entry here.
export const OUTSIDE_CATALOG: Readonly<Record<string, string>> = {
 'scripts/claim-account.ts': 'fleet control: registers a new account name',
 'scripts/cloud-recover.ts': 'fleet control: recovers held live sessions',
 'scripts/cloud-recovery.ts': 'fleet control helper: bounds exact recovery and bank inspection participants',
 'scripts/cloud-launch.ts': 'fleet control: starts Claude Code and Codex cloud sessions for silent cloud sides',
 'scripts/cloud-side.ts': 'fleet control: sets up a cloud side and keeps its swarm, fleet agent and planner running',
 'scripts/fleet-vault.ts': 'fleet control: seals and restores account credentials in the fleet vault',
 'scripts/fleet-agent.ts': 'fleet control: syncs fleet data and runs this side of each order',
 'scripts/fleet-health.ts': 'fleet control: audits owned accounts for stranding or loops and automates bounded recovery',
 'scripts/fleet-order.ts': 'fleet control: places a transfer order between two sides',
 'scripts/route-stage.ts': 'fleet control: places the fleet orders of one route step at the bank the route account visits next',
 'scripts/fleet-owner-claim.ts': 'fleet control: reserves an account name for a side',
 'scripts/fleet-sync.ts': 'fleet control: shares orders, receipts and snapshots between the sides',
 'scripts/fleet.ts': 'fleet control: job templates and account credentials',
 'scripts/fleet-trade-settlement.ts': 'helper of fleet control (scripts/fleet-sync.ts, scripts/route-stage.ts); re-exports packages/core/src/fleet-trade-settlement.ts',
 'scripts/generated/boatardy.ts': 'practice measurement from a preset; scripts/generated/thieving60.ts holds a copy of its route',
 'scripts/generated/cakestall.ts': 'practice measurement of 300 ticks from a preset cake stall recording',
 'scripts/generated/copper5.ts': 'practice measurement from a preset copper ore recording',
 'scripts/generated/gecourier.ts': 'practice measurement from a preset; packages/workers/src/logistics/trade.ts (food-courier) holds a copy of its route',
 'scripts/generated/thieve300.ts': 'practice measurement of 300 ticks from a preset thieving recording',
 'scripts/generated/thieveguards.ts': 'practice measurement of 300 ticks from a preset guard thieving recording',
 'scripts/generated/thieveknights.ts': 'practice measurement of 300 ticks from a preset knight thieving recording',
 'scripts/haggis-gate.ts': 'the launch gate of the main account',
 'scripts/iron-firemaking-solo.ts': 'Iron Man order FireOnly: the live-runner starts it for a new account alone',
 'scripts/iron-crabs.ts': 'Iron Man orders DefenceOnly and StrengthOnly: the live-runner starts it as the last step of the row waterfall, for a new account alone',
 'scripts/iron-ranged-crabs.ts': 'Iron Man order RangeOnly: the live-runner starts it twice in the row ranged-dragons, at the cows and at the rock crabs, for a new account alone',
 'scripts/iron-crabs-lib.ts': 'helper of scripts/iron-crabs.ts: the choices of the rock crab trainer',
 'scripts/ironman-cooking-specialist.ts': 'Iron Man route: the one step of the order CookOnly (scripts/ironman-live-run/plan-stages.ts), a new account to Cooking 99',
 'scripts/iron-mining-solo.ts': 'the Mining board route of a new Iron Man account; the launch order MineOnly plays it',
 'scripts/iron-magic-specialist.ts': 'the Magic board route of a new Iron Man account; the launch order MagicOnly plays it',
 'scripts/iron-fishing-specialist.ts': 'the Fishing board route of a new Iron Man account; the launch order FishOnly plays it',
 'scripts/iron-thief.ts': 'Iron Man order SneakOnly: the live-runner starts it as the row thieve-knights, for a new account alone',
 'scripts/iron-crafting-gems.ts': 'Iron Man order CraftOnly: the live-runner starts it for a new account, and gem-shelf-helper.ts plays its helper',
 'scripts/gem-shelf-helper.ts': 'started by hand or from swarm.json on a normal account before iron-crafting-gems.ts',
 'scripts/iron-woodcutting-solo.ts': 'Iron Man orders WoodOnly and, with BOARD=fletching, FletchOnly: the live-runner starts it for a new account alone',
 'scripts/monitor.ts': 'fleet control: the watchdog of the machine and the swarm',
 'scripts/provision-readiness.ts': 'fleet control: checks the crew of an account provision',
 'scripts/companion-tank.ts': 'specialist route: holds one Deserted Keep post, or takes duels at the Duel Arena, for a combat specialist; tools/specialist-launch.ts --tanks starts it',
 'scripts/companion-thrower.ts': 'specialist route: prepares the helper that throws knives in the Woodcutting run at the oaks (scripts/woodcutting-oak-beat.ts), or shows that it is ready',
 'scripts/thieving-knockout-specialist.ts': 'specialist route: a new account to Thieving 99 with a supplier, four fighters and four helpers of its own; no catalog route can bring those accounts, and tools/specialist-launch.ts starts it',
 'scripts/thieving-market-lib.ts': 'module of scripts/thieving-knockout-specialist.ts: the stalls of East Ardougne while helpers fight the guards',
 'scripts/specialist-companions.ts': 'module of tools/specialist-launch.ts: the jobs of the holder and the tanks, and the checks of their levels, stock and memory',
 'scripts/specialist-holders.ts': 'module of tools/specialist-launch.ts: the part, the checks and the job of each holder when the rehearsal had several suppliers',
 'scripts/ranged-live-prep.ts': 'specialist prep worker for Ranged live kit: buys Thessalia leather body, brews and decants Prayer potions (scripts/ranged-specialist.ts)',
 'scripts/session-check.ts': 'fleet control: the login and logout check of a session recovery',
 'scripts/squad-ready.ts': 'report: the kit of each gang squad account from its own stock, each missing piece with its nearest owned donor, and the staging plan',
 'scripts/squad-watch.ts': 'fleet control: watches the log and the status files of a gang squad run and exits with one line when a person must look',
 'scripts/swarm.ts': 'fleet control: the controller that starts each live job',
};

// The folders that the reach rule covers (scripts/aio-reach.test.ts).
export const CATALOG_FOLDERS = ['scripts', 'scripts/generated', 'scripts/pk-live'] as const;

const posix = (p: string) => p.replace(/\\/g, '/');
const isScript = (name: string) => name.endsWith('.ts') && !name.endsWith('.test.ts') && !name.endsWith('.d.ts');
const code = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');

function tree(root: string, folder: string): string[] {
 if (!existsSync(join(root, folder))) return [];
 return readdirSync(join(root, folder), {withFileTypes: true}).flatMap(e =>
  e.name === 'node_modules' ? [] : e.isDirectory() ? tree(root, `${folder}/${e.name}`) : isScript(e.name) ? [`${folder}/${e.name}`] : []);
}

// The scripts in `folders` that a route reaches. A script is reached when a route names it, or when a reached script
// imports it or names its path in code.
export function reachedScripts(
 folders: readonly string[] = CATALOG_FOLDERS,
 root = repo,
 filesOverride?: readonly string[],
 textCache?: Map<string, string>,
): {files: string[]; reached: Set<string>} {
 const files = filesOverride ? [...filesOverride] : folders.flatMap(folder => readdirSync(join(root, folder)).filter(isScript).map(f => `${folder}/${f}`));
 const known = new Set(files);
 const readText = (file: string) => {
  let raw = textCache?.get(file);
  if (raw === undefined) {
   raw = readFileSync(join(root, file), 'utf8');
   textCache?.set(file, raw);
  }
  return raw;
 };
 const links = (file: string) => {
  const raw = readText(file);
  const text = code(raw), out: string[] = [];
  for (const m of text.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s*)['"](\.{1,2}\/[^'"]+)['"]/g)) {
   const target = posix(relative(root, resolve(root, dirname(file), m[1]!)));
   out.push(target.endsWith('.ts') ? target : `${target}.ts`);
  }
  for (const m of text.matchAll(/scripts\/[A-Za-z0-9_\-/]+\.ts/g)) out.push(m[0]);
  return out.filter(f => known.has(f));
 };
 const reached = new Set<string>(), queue = ['scripts/aio.ts', ...aioRoutes().map(r => r.script), ...listGeneratedQuestScripts(root)];
 while (queue.length) {
  const file = queue.pop()!;
  if (reached.has(file) || !known.has(file)) continue;
  reached.add(file);
  queue.push(...links(file));
 }
 return {files, reached};
}

export function unreachedScripts(root = repo): string[] {
 const {files, reached} = reachedScripts(CATALOG_FOLDERS, root);
 return files.filter(f => !reached.has(f)).sort();
}

const HEADER_MIN = 60, HEADER_MAX = 240;
// A sentence that records a proof, a measurement or a licence. The description starts after it.
const RECORD_SENTENCE = /^(?:PROOF|MEASURED|Behaviou?r source|BSD attribution)\b/;

function sentences(paragraph: string): string[] {
 const out: string[] = [];
 let start = 0;
 for (const m of paragraph.matchAll(/\.(?=\s)/g)) {
  const head = paragraph.slice(start, m.index);
  // Not an end: an abbreviation, a list number that starts the sentence, or a full stop inside an open double quote.
  if (/(?:^|[\s(])(?:e\.g|i\.e|vs|etc|approx|cf)$/i.test(head) || /^\s*\d+$/.test(head) || (head.split('"').length - 1) % 2 === 1) continue;
  out.push(paragraph.slice(start, m.index + 1).trim());
  start = m.index + 1;
 }
 const rest = paragraph.slice(start).trim();
 return rest ? [...out, rest] : out;
}

// The description that the header comment of a file gives, or '' when the file has no header comment. It is the
// first sentence of the comment that starts the file; when that sentence is shorter than HEADER_MIN characters, the
// sentences after it in the same paragraph follow, up to HEADER_MAX characters. A usage line, a command line, a list
// and an empty comment line end the paragraph. Not a header: a line that switches a checker off or on, and one
// comment line directly above a declaration (it documents that declaration).
export function headerSentence(source: string): string {
 let i = 0, comments = 0, block = false, open = true;
 const words: string[] = [];
 let pos = source.startsWith('\uFEFF') ? 1 : 0;
 const len = source.length;
 let firstLine = true;
 let next = '';
 while (pos <= len) {
  const nl = source.indexOf('\n', pos);
  const endPos = nl < 0 ? len : nl;
  const line = (endPos > pos && source.charCodeAt(endPos - 1) === 13 ? source.slice(pos, endPos - 1) : source.slice(pos, endPos)).trim();
  pos = nl < 0 ? len + 1 : nl + 1;
  if (firstLine) {
   firstLine = false;
   if (line.startsWith('#!')) { i++; continue; }
  }
  let text: string;
  if (block) {
   const end = line.indexOf('*/');
   text = (end < 0 ? line : line.slice(0, end)).replace(/^\*+\s?/, '');
   if (end >= 0) block = false;
  } else if (line.startsWith('//')) text = line.replace(/^\/\/+\s?/, '');
  else if (line.startsWith('/*')) {
   const end = line.indexOf('*/', 2);
   text = (end < 0 ? line.slice(2) : line.slice(2, end)).replace(/^\*+\s?/, '');
   block = end < 0;
  } else if (!line && !comments) { i++; continue; }
  else { next = line; break; }
  i++;
  text = text.trim();
  if (/^(?:@ts-|eslint-|biome-|prettier-|istanbul |c8 )/.test(text)) continue;
  comments++;
  if (!open) continue;
  const usage = /^(?:usage|run|example|examples|env)\b[^.:]{0,25}:|\busage:\s/i.exec(text);
  if (!text || /^(?:\d+[.)]|[-*])\s/.test(text) || /^(?:bun|[A-Z_]+=\S+) /.test(text) || usage?.index === 0) {
   if (words.length) open = false;
   continue;
  }
  if (usage) {
   words.push(text.slice(0, usage.index));
   open = false;
  } else words.push(text);
 }
 if (comments === 1 && next && !/^(?:import\b|export\s*(?:\*|\{|type\s*\{)|['"]use )/.test(next)) return '';
 let parts = sentences(words.join(' ').replace(/\s+/g, ' ').trim());
 while (parts.length > 1 && RECORD_SENTENCE.test(parts[0]!)) parts = parts.slice(1);
 let out = parts[0] ?? '';
 for (const s of parts.slice(1)) {
  if (out.length >= HEADER_MIN || out.length + 1 + s.length > HEADER_MAX) break;
  out += ` ${s}`;
 }
 return out.replace(/:$/, '');
}

export type ScriptGroup = AioCategory | 'helpers' | 'tools' | 'quests' | 'measure' | 'packages';
export const SCRIPT_GROUPS: readonly ScriptGroup[] = [...AIO_CATEGORIES, 'helpers', 'tools', 'quests', 'measure', 'packages'];
export const SCRIPT_GROUP_TITLES: Readonly<Record<ScriptGroup, string>> = {
 skiller: 'the skiller entry and the scripts that its routes start',
 fighter: 'the fighter entry and the scripts that its routes start',
 boss: 'the boss entry and the scripts that its routes start',
 pvp: 'the pvp entry and the scripts that its routes start',
 quester: 'the quester entry and the scripts that its routes start',
 market: 'the market entry and the scripts that its routes start',
 logistics: 'the logistics entry and the scripts that its routes start',
 helpers: 'helpers that a route reaches',
 tools: 'tools, reports and fleet control',
 quests: 'generated quest scripts (quester sweep, order and chain run them)',
 measure: 'practice measurements (scripts/measure)',
 packages: 'commands under packages/',
};

export type DescriptionSource = 'route' | 'outside' | 'header' | 'table' | 'none';
export interface ScriptLine {
 path: string;
 group: ScriptGroup;
 source: DescriptionSource;
 description: string;
}

// The command files under packages/: a file with `import.meta.main` in code under packages/<name>/src, and under
// packages/dashboard and packages/dashboard/tools.
function collectPackageCommands(root = repo, textCache?: Map<string, string>): string[] {
 const packages = readdirSync(join(root, 'packages'), {withFileTypes: true}).filter(e => e.isDirectory()).map(e => e.name);
 const flat = (folder: string) => existsSync(join(root, folder)) ? readdirSync(join(root, folder)).filter(isScript).map(f => `${folder}/${f}`) : [];
 const files = [...packages.flatMap(p => tree(root, `packages/${p}/src`)), ...flat('packages/dashboard'), ...flat('packages/dashboard/tools')];
 return files.filter(f => {
  const raw = readFileSync(join(root, f), 'utf8');
  if (!raw.includes('import.meta.main')) return false;
  if (!code(raw).includes('import.meta.main')) return false;
  textCache?.set(f, raw);
  return true;
 }).sort();
}

export function packageCommands(root = repo): string[] {
 return collectPackageCommands(root);
}

export function scriptIndex(root = repo, table: Readonly<Record<string, string>> = SCRIPT_DESCRIPTIONS): ScriptLine[] {
 const routes = aioRoutes(), quests = new Set(listGeneratedQuestScripts(root));
 const routesByScript = new Map<string, AioRoute[]>();
 for (const r of routes) {
  const list = routesByScript.get(r.script);
  if (list) list.push(r);
  else routesByScript.set(r.script, [r]);
 }
 const textCache = new Map<string, string>();
 const scriptFiles = tree(root, 'scripts');
 // The reach rule covers three folders. The index also follows the imports into the other script folders.
 const reachFiles = scriptFiles.filter(f => dirname(f) !== 'scripts/measure');
 const folders = [...new Set(reachFiles.map(f => dirname(f)))];
 const {reached} = reachedScripts(folders, root, reachFiles, textCache);
 const readText = (path: string) => {
  let raw = textCache.get(path);
  if (raw === undefined) {
   raw = readFileSync(join(root, path), 'utf8');
   textCache.set(path, raw);
  }
  return raw;
 };
 const line = (path: string, packaged: boolean): ScriptLine => {
  const mine = routesByScript.get(path) ?? [];
  const category = /^scripts\/aio-([a-z]+)\.ts$/.exec(path)?.[1] as AioCategory | undefined;
  const group: ScriptGroup = packaged ? 'packages'
   : path.startsWith('tools/') ? 'tools'
   : mine.length ? mine[0]!.category
   : category && AIO_CATEGORIES.includes(category) ? category
   : path.startsWith('scripts/measure/') ? 'measure'
   : quests.has(path) ? 'quests'
   : reached.has(path) && !(path in OUTSIDE_CATALOG) ? 'helpers'
   : 'tools';
  if (mine.length) return {path, group, source: 'route', description: mine.map(r => `${r.category} ${r.name}: ${r.description}`).join('; ')};
  if (path in OUTSIDE_CATALOG) return {path, group, source: 'outside', description: OUTSIDE_CATALOG[path]!};
  const header = headerSentence(readText(path));
  if (header) return {path, group, source: 'header', description: header};
  if (path in table) return {path, group, source: 'table', description: table[path]!};
  return {path, group, source: 'none', description: ''};
 };
 const lines = [...scriptFiles.map(f => line(f, false)), ...tree(root, 'tools').map(f => line(f, false)), ...collectPackageCommands(root, textCache).map(f => line(f, true))];
 const order = (l: ScriptLine) => SCRIPT_GROUPS.indexOf(l.group);
 return lines.sort((a, b) => order(a) - order(b) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

// The table entries to delete: the file is gone, or a source that comes before the table describes it.
export function staleDescriptions(root = repo, table: Readonly<Record<string, string>> = SCRIPT_DESCRIPTIONS): {path: string; cause: string}[] {
 const lines = new Map(scriptIndex(root, table).map(l => [l.path, l]));
 const causes: Record<DescriptionSource, string> = {route: 'a route describes it', outside: 'OUTSIDE_CATALOG describes it', header: 'its header comment describes it', table: '', none: ''};
 return Object.keys(table).flatMap(path => {
  const l = lines.get(path);
  if (!l) return [{path, cause: existsSync(join(root, path)) ? 'the index does not list the file' : 'the file is gone'}];
  return l.source === 'table' ? [] : [{path, cause: causes[l.source]}];
 });
}

// Plain text: a title line for each group, then one line a script with its group, its path and its description.
export function formatScriptIndex(lines: readonly ScriptLine[]): string {
 const out: string[] = [];
 for (const group of SCRIPT_GROUPS) {
  const rows = lines.filter(l => l.group === group);
  if (!rows.length) continue;
  out.push(`# ${group}: ${SCRIPT_GROUP_TITLES[group]} (${rows.length})`);
  for (const l of rows) out.push(`${group}\t${l.path}\t${l.description || '(no description)'}`);
 }
 return out.join('\n');
}

export function sourceCounts(lines: readonly ScriptLine[]): Record<DescriptionSource, number> {
 const counts: Record<DescriptionSource, number> = {route: 0, outside: 0, header: 0, table: 0, none: 0};
 for (const l of lines) counts[l.source]++;
 return counts;
}

// The table readers, the search and the registry live in tools/capabilities.ts; these names stay for their callers.
export { OWNER_WORDS_FILE, OWNER_WORDS_HEADING, TABLES_FILE as OWNER_IDEAS_FILE, tableRows, TASK_MAP_FILE, TASK_MAP_HEADING } from './capabilities';

export const OWNER_IDEAS_HEADING = 'Owner ideas';

// The rows of the table under the heading (the task map by default) that hold a query word, a plural or stem of it,
// or a synonym (tools/capability-registry.ts SYNONYM_GROUPS), as Markdown table lines, the rows with most words first.
export function capabilityRows(markdown: string, words: readonly string[], heading = TASK_MAP_HEADING): string[] {
 const docs: SearchDoc[] = tableRows(markdown, heading).map((cells, i) => ({kind: 'task-map', key: String(i), text: `| ${cells.join(' | ')} |`}));
 return rank(docs, terms(words.join(' '))).map(h => h.doc.text);
}

// A phrase of common words matches a hundred entries. The search puts the best first, so a longer list costs tokens and helps nobody.
const CAPABILITY_ENTRIES = 40, CAPABILITY_SCRIPTS = 20;

if (import.meta.main) {
 const args = process.argv.slice(2);
 if (args.includes('--help') || args.includes('-h')) {
  console.log('Lists the scripts of the repository, or what already covers a task.\nUsage: bun tools/script-index.ts [word ...]\n       bun tools/script-index.ts --json\n       bun tools/script-index.ts --capability <word ...>');
  process.exit(0);
 }
 if (args[0] === '--capability') {
  const query = args.slice(1).join(' '), r = search(query), read = repoReader();
  const more = (n: number, max: number) => { if (n > max) console.log(`and ${n - max} more. Use more exact words.`); };
  console.log(`# capability registry entries: ${r.entries.length}. bun tools/brief.ts "${query}" prints the best 3 with their modules and places, bun tools/brief.ts <ID> prints one.`);
  for (const h of r.entries.slice(0, CAPABILITY_ENTRIES)) {
   const e = entryById(h.doc.key)!, st = entryStatus(e, read);
   console.log(`${e.id} ${e.title}: ${st.served.length} places served, ${st.unserved.length} not served`);
  }
  more(r.entries.length, CAPABILITY_ENTRIES);
  console.log(`# owner words rows in ${OWNER_WORDS_FILE} (${OWNER_WORDS_HEADING}): ${r.ownerWords.length}`);
  for (const h of r.ownerWords) console.log(h.doc.text);
  console.log(`# task map rows in ${TASK_MAP_FILE} (${TASK_MAP_HEADING}): ${r.taskMap.length}`);
  for (const h of r.taskMap) console.log(h.doc.text);
  console.log(`# nearest source files (name, exports, header comment): ${r.files.length}`);
  for (const h of r.files) console.log(h.doc.key);
  const q = terms(query), hits = (l: ScriptLine) => { const t = new Set(terms(`${l.group} ${l.path} ${l.description}`)); return q.filter(w => [...expand(w)].some(s => t.has(s))).length; };
  const scripts = scriptIndex().map(l => ({ l, n: hits(l) })).filter(x => x.n).sort((a, b) => b.n - a.n);
  console.log(`# scripts, the most matched words first: ${scripts.length}`);
  console.log(formatScriptIndex(scripts.slice(0, CAPABILITY_SCRIPTS).map(x => x.l)));
  more(scripts.length, CAPABILITY_SCRIPTS);
  process.exit(0);
 }
 const all = scriptIndex();
 if (args[0] === '--json') console.log(JSON.stringify(all, null, 1));
 else {
  const words = args.map(a => a.toLowerCase());
  const lines = all.filter(l => words.every(w => `${l.group} ${l.path} ${l.description}`.toLowerCase().includes(w)));
  console.log(formatScriptIndex(lines));
  const n = sourceCounts(lines);
  console.log(`# ${lines.length} of ${all.length} scripts; description from a route ${n.route}, the outside-catalog cause ${n.outside}, a header comment ${n.header}, the table ${n.table}, none ${n.none}`);
 }
}
