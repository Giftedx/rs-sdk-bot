// The goods and XP of a live account on the save of a practice run. Each practice run has its own luck, so its bank at a
// row edge is not the bank of the live account. A probe from this save plays the next rows with the coins, runes and
// food that the account owns. The quests, the place and the settings of the save stay.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { questFinals, questFolder } from '../../packages/core/src/guild-facts';
import { parsePracticeSave } from '../../packages/core/src/player-save';
import { questDefinitions } from '../../packages/core/src/quest-status';
import { levelForXp } from '../../packages/core/src/xp-curve';
import type { Attack } from '../../packages/practice/src/live-attack';

/** Slot, item and count. */
type Item = [number, number, number];
export interface LiveGoods { skills: [level: number, xp: number][]; pack: Item[]; worn: Item[]; bank: Item[]; /** The complete quests. */ quests?: string[] }
type StatusItem = { id: number; count: number; slot?: number };
export interface GoodsStatus {
  skills: { currentLevel: number; xp: number }[];
  inventory: StatusItem[]; equipment: StatusItem[]; bank: StatusItem[] | null; bankAt: number | null;
}

// The containers of a save (inv.pack): their id, and the size for a save that holds no such container.
const CONTAINERS = [['pack', 93, 28], ['worn', 94, 14], ['bank', 95, 0]] as const;

/** The goods in the status file of a live account (.practice/live/status). The bank is the one that it saw last. */
export function goodsOf(status: GoodsStatus): LiveGoods {
  if (!status.bankAt || !status.bank?.length) throw Error('the status of the account holds no bank');
  const placed = (list: StatusItem[]): Item[] => list.map(i => [i.slot!, i.id, i.count]);
  return checkGoods({
    skills: status.skills.map(s => [s.currentLevel, s.xp]),
    pack: placed(status.inventory), worn: placed(status.equipment),
    bank: status.bank.map((i, slot) => [slot, i.id, i.count]),
  });
}

/** The goods in a save, as the account would know them after a visit to its bank. The bank of an early save is empty. */
export function goodsOfSave(raw: Uint8Array): LiveGoods {
  const save = parsePracticeSave(raw);
  const [pack, worn, bank] = CONTAINERS.map(([, id]) => (save.inventories[id] ?? []).map((i): Item => [i.slot, i.id, i.count]));
  return checkGoods({ skills: save.skills.map(s => [s.level, s.xp]), pack: pack!, worn: worn!, bank: bank! });
}

/** Each item that the account owns in the pack, worn and in the bank, with its count. `held` leaves out the bank. */
export function ownedOfSave(raw: Uint8Array, held = false): Map<number, number> {
  const { inventories } = parsePracticeSave(raw), owned = new Map<number, number>();
  for (const [name, id] of CONTAINERS) if (!held || name !== 'bank') for (const i of inventories[id] ?? []) owned.set(i.id, (owned.get(i.id) ?? 0) + i.count);
  return owned;
}

/** These goods without the items of `ids`, for a row after a loss. Null when none of them is there. */
export function goodsWithout(goods: LiveGoods, ids: ReadonlySet<number>): LiveGoods | null {
  const keep = (items: Item[]) => items.filter(([, id]) => !ids.has(id));
  const pack = keep(goods.pack), worn = keep(goods.worn), bank = keep(goods.bank).map(([, id, count], slot): Item => [slot, id, count]);
  return pack.length + worn.length + bank.length === goods.pack.length + goods.worn.length + goods.bank.length ? null : { ...goods, pack, worn, bank };
}

let questFields: { name: string; complete: number; varp: number; from: number; size: number }[] | undefined;
/** Where the server keeps the state of each quest: a varp of its own (pack/varp.pack), or some bits of one (*.varbit). */
function questFieldsOf() {
  if (questFields) return questFields;
  const content = resolve(import.meta.dir, '../../vendor/rs-sdk/server/content');
  const varps = new Map(readFileSync(join(content, 'pack/varp.pack'), 'utf8').split(/\r?\n/).map(l => l.split('=')).map(([id, name]) => [name!, Number(id)]));
  const bits = new Map<string, { varp: string; from: number; size: number }>();
  for (const file of new Bun.Glob('scripts/quests/**/*.varbit').scanSync(content))
    for (const m of readFileSync(join(content, file), 'utf8').matchAll(/^\[(\w+)\]\s+basevar=(\w+)\s+startbit=(\d+)\s+endbit=(\d+)/gm))
      bits.set(m[1]!, { varp: m[2]!, from: Number(m[3]), size: Number(m[4]) - Number(m[3]) + 1 });
  const finals = questFinals();
  return questFields = questDefinitions().flatMap(({ key, name }) => {
    const final = finals.get(questFolder(key));
    if (!final) return [];
    const at = bits.get(final.varp) ?? { varp: final.varp, from: 0, size: 32 }, varp = varps.get(at.varp);
    return varp === undefined ? [] : [{ name, complete: final.complete, varp, from: at.from, size: at.size }];
  });
}

/** These varps with each quest complete but the named ones. It sets the bits of a quest whose state is a part of its varp too. */
export function varpsWithQuestsDone(varps: Readonly<Record<number, number>>, open: readonly string[]): Record<number, number> {
  const out: Record<number, number> = { ...varps }, fields = questFieldsOf();
  for (const name of open) if (!fields.some(q => q.name === name)) throw Error(`no quest ${name}`);
  for (const q of fields) {
    const now = out[q.varp] ?? 0, mask = q.size === 32 ? 0xFFFF_FFFF : (2 ** q.size - 1) * 2 ** q.from, state = Math.floor((now >>> q.from) % 2 ** q.size);
    const want = open.includes(q.name) ? 0 : Math.max(state, q.complete);
    out[q.varp] = ((now & ~mask) | (want << q.from)) >>> 0;
  }
  return out;
}

/** The names of the complete quests in a save, as the quest list shows them. Some quests go on after their completion value. */
export function questsOfSave(raw: Uint8Array): string[] {
  const { vars } = parsePracticeSave(raw);
  return questFieldsOf().filter(q => Math.floor(((vars[q.varp] ?? 0) >>> q.from) % 2 ** q.size) >= q.complete).map(q => q.name);
}

function checkGoods(goods: LiveGoods): LiveGoods {
  const int = (n: unknown, low: number, high: number) => Number.isSafeInteger(n) && (n as number) >= low && (n as number) <= high;
  if (goods.skills?.length !== 21 || !goods.skills.every(([level, xp], i) => int(level, i === 3 ? 1 : 0, 255) && int(xp, 0, 200_000_000)))
    throw Error('the goods hold no 21 skills');
  for (const [name] of CONTAINERS) {
    const items = goods[name];
    if (!Array.isArray(items) || new Set(items.map(i => i[0])).size !== items.length ||
        !items.every(([slot, id, count]) => int(slot, 0, 1999) && int(id, 0, 65_534) && int(count, 1, 2_147_483_647)))
      throw Error(`the goods hold an invalid ${name}`);
  }
  return goods;
}

// The skills in the order of the client (vendor/rs-sdk server/webclient/src/bot/types.ts SKILL_NAMES).
const SKILLS = 'Attack Defence Strength Hitpoints Ranged Prayer Magic Cooking Woodcutting Fletching Fishing Firemaking Crafting Smithing Mining Herblore Agility Thieving Slayer Stat19 Runecraft'.split(' ');

/** The status row of an account with these goods. A live account keeps this file from stage to stage, so it knows its bank
 *  before it opens it. A practice account without the file walks to a bank and farms coins that it already owns. */
export function goodsStatusRow(goods: LiveGoods, name: string, server: string, at: number, itemName: (id: number) => string | undefined) {
  const held = (list: Item[]) => list.map(([slot, id, count]) => ({ id, name: itemName(id) ?? `item ${id}`, count, slot }));
  return {
    name, server, at, bankAt: at,
    skills: goods.skills.map(([level, xp], i) => ({ name: SKILLS[i]!, level: levelForXp(xp), currentLevel: level, xp })),
    inventory: held(goods.pack), equipment: held(goods.worn), bank: held(goods.bank),
    ...(goods.quests ? { quests: goods.quests.map(quest => ({ name: quest, state: 'complete' })) } : {}),
  };
}

const seenFile = (save: string) => save + '.seen.json';
/** Keeps the goods beside a start save, for the status file of the account that plays it (bench-exec.ts). */
export const writeSeenGoods = (save: string, goods: LiveGoods): void => writeFileSync(seenFile(save), JSON.stringify(goods));
export const readSeenGoods = (save: string): LiveGoods | null =>
  existsSync(seenFile(save)) ? checkGoods(JSON.parse(readFileSync(seenFile(save), 'utf8'))) : null;

/** A live entry that ended before the stage was done: its last logged-in tick in the stage, how it ended, and the ticks
 *  that nobody was logged in after it. After a `drop` the character stood in the world with no client. */
export interface LiveStop { at: number; how: 'stop' | 'drop'; gap: number }
/** The failed tries of a stage. An entry that another player killed has an attack here and no stop. */
export interface LiveTries { stops: LiveStop[]; attacks: Attack[] }
/** One stage of a live run: the account at its start, and the logged-in ticks that it took. */
export interface LiveStage { ticks: number; /** The live row has not ended, so `ticks` are only a part of it. */ open?: boolean; goods: LiveGoods; tries?: LiveTries }
export type LiveStages = Record<string, Record<string, LiveStage>>;
/** tools/live-stages.ts writes this file from the live tick records. */
export const LIVE_STAGES_FILE = resolve(import.meta.dir, 'live-stages.json.gz');
export const readLiveStages = (): LiveStages => JSON.parse(new TextDecoder().decode(Bun.gunzipSync(readFileSync(LIVE_STAGES_FILE)))) as LiveStages;
export function liveStagesOf(account: string): Record<string, LiveStage> {
  const runs = readLiveStages();
  const stages = runs[account];
  if (!stages) throw Error(`${account} has no recorded stages, only ${Object.keys(runs).join(', ')}`);
  for (const s of Object.values(stages)) checkGoods(s.goods);
  return stages;
}

/** The goods as one word for a workflow input, and the short name of that word for the title of the run. */
export const encodeGoods = (goods: LiveGoods) => Buffer.from(Bun.gzipSync(JSON.stringify(goods))).toString('base64url');
export const goodsId = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 8);
export function decodeGoods(text: string, id: string): LiveGoods {
  if (goodsId(text) !== id) throw Error(`the goods are not those of ${id}`);
  return checkGoods(JSON.parse(new TextDecoder().decode(Bun.gunzipSync(Buffer.from(text, 'base64url')))));
}

function container(id: number, size: number, items: readonly Item[]): Buffer {
  const bySlot = new Map(items.map(i => [i[0], i]));
  if (items.some(i => i[0] >= size)) throw Error(`container ${id} has ${size} slots`);
  const out: number[] = [id >> 8, id & 255, size >> 8, size & 255];
  for (let slot = 0; slot < size; slot++) {
    const item = bySlot.get(slot);
    if (!item) { out.push(0, 0); continue; }
    const [, obj, count] = item, saved = obj + 1;
    out.push(saved >> 8, saved & 255);
    if (count < 255) out.push(count);
    else out.push(255, count >>> 24, count >>> 16 & 255, count >>> 8 & 255, count & 255);
  }
  return Buffer.from(out);
}

/** The save with the XP, the pack, the worn items and the bank of these goods. */
export function withGoods(raw: Uint8Array, goods: LiveGoods): Uint8Array {
  const { version } = parsePracticeSave(raw), b = Buffer.from(raw);
  for (const [i, [level, xp]] of goods.skills.entries()) {
    b.writeInt32BE(xp * 10, 28 + i * 5);
    b.writeUInt8(level, 32 + i * 5);
  }
  // The variables stand before the containers: two bytes for the id, then 7 bits of the value in each byte. Before
  // version 7 each one took four bytes.
  let at = 135;
  for (let left = b.readUInt16BE(133); left > 0; left--) {
    at += version < 7 ? 4 : 2;
    while (version >= 7 && b.readUInt8(at++) & 128);
  }
  const head = b.subarray(0, at), parts = new Map<number, Buffer>();
  for (let left = b.readUInt8(at++); left > 0; left--) {
    const start = at, id = b.readUInt16BE(at), size = b.readUInt16BE(at + 2);
    at += 4;
    for (let slot = 0; slot < size; slot++) {
      const empty = b.readUInt16BE(at) === 0;
      at += 2;
      if (!empty) at += b.readUInt8(at) === 255 ? 5 : 1;
    }
    parts.set(id, b.subarray(start, at));
  }
  for (const [name, id, size] of CONTAINERS) parts.set(id, container(id, parts.get(id)?.readUInt16BE(2) ?? size, goods[name]));
  const body = Buffer.concat([head, Buffer.from([parts.size]), ...parts.values(), b.subarray(at, -4)]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(Bun.hash.crc32(body) >>> 0);
  return Buffer.concat([body, crc]);
}
