import { readFileSync } from 'node:fs';
import { expect, test } from 'bun:test';
import { spareSlots } from './quest-lib';

test('the talk with the panning guide answers each of his choice pages, also after he has had his tea', () => {
    const server = readFileSync('vendor/rs-sdk/server/content/scripts/quests/quest_itexam/scripts/panning_guide.rs2', 'utf8');
    const source = readFileSync('scripts/generated/quest-dig.ts', 'utf8');
    const list = /talkId\('panning guide', NPC\.guide, \[(.*?)\], /.exec(source)![1]!;
    const patterns = [...list.matchAll(/\/((?:[^/\\]|\\.)+)\/([a-z]*)/g)].map(m => new RegExp(m[1]!, m[2]));
    // converseDialogue (quest-lib.ts) clicks the first option in page order that a pattern matches.
    const pages = [...server.matchAll(/~p_choice\d\(([^)]*)\)/g)].map(m => [...m[1]!.matchAll(/"([^"]*)"/g)].map(o => o[1]!));
    expect(pages.map(options => options.find(o => patterns.some(p => p.test(o))))).toEqual(['So how do I become invited then?', 'Thank you!']);
});

test('the digs for the talisman drop every uncut opal and stop at once when the pack stays full', () => {
    const source = readFileSync('scripts/generated/quest-dig.ts', 'utf8');
    expect(source).toContain('const TALISMAN_KEEP_MAX: Record<number, number> = { ...KEEP_MAX, [ITEM.uncutOpal]: 0, [ITEM.charcoal]: 1 };');
    const loop = source.slice(source.indexOf("await q.walk('to level 3 site'"), source.indexOf("if (!q.has(ITEM.talisman)) await q.fail('talisman');"));
    expect(loop.indexOf('await dropJunk(3, TALISMAN_KEEP_MAX);')).toBeGreaterThan(0);
    expect(loop.indexOf('if (free() === 0) await q.fail(')).toBeGreaterThan(loop.indexOf('await dropJunk(3, TALISMAN_KEEP_MAX);'));
    // The pack of a stopped run: 28 items, 8 of them uncut opals. A cap of 0 frees each of their slots.
    const pack = [954, 954, 703, 233, 590, 676, 677, 691, 563, 329, 995, 1755, 556, 669, 670, 1625, 1625, 692, 1625, 1625, 554, 1978, 1625, 229, 1625, 1625, 973, 1061];
    const inv = pack.map((id, slot) => ({ id, slot }));
    expect(spareSlots(inv, new Set(pack))).toEqual([]);
    expect(spareSlots(inv, new Set(pack), { 1625: 0 }).map(slot => pack[slot])).toEqual(pack.filter(id => id === 1625));
});
