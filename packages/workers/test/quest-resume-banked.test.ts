import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PRESETS } from '../../practice/src/presets';
import { bankedStage, lostItemAsks, QUEST_RESUME, resumeFrom, resumeStart } from '../src/quest/resume';

const has = (...ids: number[]) => (id: number) => (ids.includes(id) ? 1 : 0);
const bank = (...ids: number[]) => ids.map((id) => ({ id, count: 1 }));
const COUNTS = [1, 2, 8, 1000];
const NONE = has();
const at = { x: 3278, z: 3404, level: 0 };
const stages = Object.entries(QUEST_RESUME).flatMap(([quest, resume]) => [...Array(resume!.complete).keys(), ...(quest === 'horror' ? [1.25, 1.5] : [])].map((stage) => ({ quest, resume: resume!, stage })))
    .filter(({ resume, stage }) => resumeFrom(resume, stage, at) !== undefined);
const carried = ({ resume, stage }: (typeof stages)[number], count: (id: number) => number) =>
    ({ spent: resume.spent?.(stage, count, () => 0) ?? [], extra: resume.extra?.(stage, count) ?? [] });
/** Each item that the rows of the stage count. */
const counted = (s: (typeof stages)[number]) => {
    const ids = new Set<number>();
    for (const n of [0, 1]) for (const rows of [carried, ({ resume, stage }: typeof s, count: (id: number) => number) => resume.held?.(stage, count)]) rows(s, (id) => (ids.add(id), n));
    return [...ids];
};

test('an empty bank changes no row of any resumed quest', () => {
    for (const s of stages) {
        for (const login of [NONE, () => 1]) {
            const start = resumeStart(s.resume, s.quest, s.stage, { here: at, held: login, varp: () => 0 });
            if (start.kind !== 'resume' || start.inPlace) continue;
            const { spent, held, extra } = bankedStage(s.resume, s.stage, login, [], () => 0);
            expect({ ...s, spent, held, extra }).toEqual({ ...s, spent: start.spent, held: start.held, extra: start.extra });
        }
    }
});

test('an item in the bank gives the same materials as in the pack, and the bank pass takes it', () => {
    for (const s of stages) {
        const none = JSON.stringify(carried(s, NONE));
        const items = counted(s);
        for (const id of items) {
            const pack = carried(s, has(id));
            if (JSON.stringify(pack) === none) continue;
            const { spent, held, extra } = bankedStage(s.resume, s.stage, NONE, bank(id), () => 0);
            // A rope in the pack tells the Dig Site that the other one is tied. A banked rope tells nothing.
            const material = pack.spent.includes(id) && !carried(s, NONE).spent.includes(id);
            if (material) expect([s.quest, id]).toEqual(['dig', 954]);
            expect({ ...s, id, spent, extra, taken: held.includes(id) }).toEqual({ ...s, id, ...(material ? carried(s, NONE) : pack), taken: !material });
        }
        // All of them at once: some count only beside another one, such as the two pieces of jewellery of Family Crest.
        for (const count of COUNTS) {
            const { spent, held, extra } = bankedStage(s.resume, s.stage, NONE, items.map((id) => ({ id, count })), () => 0);
            expect({ ...s, count, spent, extra }).toEqual({ ...s, count, ...carried(s, () => count) });
            // A stack in `held` leaves the bank whole, so no coins and no runes may stand there.
            expect({ ...s, stacks: held.filter((id) => id === 995 || (id >= 554 && id <= 566)) }).toEqual({ ...s, stacks: [] });
        }
    }
});

test('the banked items of a stage take at most one slot more, and the kit with them fits the pack', () => {
    for (const s of stages) {
        const kit = (PRESETS[`quest_${s.quest}`] ?? PRESETS[`quest_${s.resume.key}`])?.inventory ?? [];
        const slots = (rows: { spent: readonly number[]; held: readonly number[] }, owned: readonly number[]) => {
            const left = kit.filter((i) => !rows.spent.includes(i.id));
            return left.length + new Set(rows.held.filter((id) => owned.includes(id) && !left.some((i) => i.id === id))).size;
        };
        const items = counted(s);
        for (const owned of [items, ...items.map((id) => [id])]) {
            const now = slots(bankedStage(s.resume, s.stage, NONE, bank(...owned), () => 0), owned);
            const login = slots({ ...carried(s, NONE), held: s.resume.held?.(s.stage, NONE) ?? [] }, owned);
            expect({ ...s, owned, fits: now <= 28 && now <= login + 1 }).toEqual({ ...s, owned, fits: true });
        }
    }
});

test('a cage of Scorpion Catcher must be carried: the pass takes the banked one', () => {
    const { scorpion } = QUEST_RESUME;
    const cages = scorpion!.held!(1, NONE), filled = counted({ quest: 'scorpion', resume: scorpion!, stage: 1 }).find((id) => !scorpion!.held!(1, has(id)).length)!;
    expect(bankedStage(scorpion!, 1, NONE, bank(filled)).held).toEqual([...cages]);
});

test('a pass after a cut one keeps the rows: the item is in the pack by now, and the bank is empty', () => {
    // The sweep hands over the pack, the worn slots and the bank, so the place of the item changes no row.
    const sweep = readFileSync(join(import.meta.dir, '../src/quest/sweep.ts'), 'utf8');
    expect(sweep).toContain('heldAtEntry, [...pack(), ...s.sdk.getEquipment(), ...rows()], questVarp)');
    const { squire } = QUEST_RESUME;
    expect(bankedStage(squire!, 6, NONE, bank(667)).spent).toEqual([2325, 2351]);
    // An item that the account used up after the login still counts, as at the login.
    expect(bankedStage(squire!, 6, has(667), []).spent).toEqual([2325, 2351]);
});

test('the materials of an item that may be banked are known before the bank opens', () => {
    const { druid, regicide } = QUEST_RESUME;
    expect(lostItemAsks(druid!, 2, NONE)).toEqual([2132, 2134, 2136, 2138]);
    expect(lostItemAsks(druid!, 2, has(522, 523, 524))).toEqual([2138]);
    expect(lostItemAsks(druid!, 2, has(522, 523, 524, 525))).toEqual([]);
    // A quest from its start asks for its first materials: no item is lost.
    expect(lostItemAsks(regicide!, 1, NONE)).toEqual([]);
});
