import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { FAVOUR, FAVOUR_COMPLETE, FAVOUR_ITEM as I, TEA_CUPS, favourKit, kitShort, kitWithdraw, supplyStopDue, lampsLeft, lightsLeft, teaHerbsLeft, vanePartsLeft } from '../src/quest/favour';
import { guildActorFacts } from '../../core/src/guild-facts';

const pack = (...ids: number[]) => (id: number) => ids.filter(i => i === id).length;
const kit = (stage: number, multi = 0, held = pack()) => Object.fromEntries(favourKit(stage, multi, held).map(n => [n.key, n.count]));

describe('One Small Favour state', () => {
    test('the kit of a fresh start, and what each state no longer needs', () => {
        expect(kit(0)).toEqual({ steel: 4, bronze: 1, iron: 1, guam: 2, marentill: 1, harralander: 1, bowl: 1, cup: 1, chisel: 1, hammer: 1, pot: 1, cages: 5 });
        expect(kit(FAVOUR.apothecary).steel).toBe(1);
        expect(kit(FAVOUR.teaMade)).toEqual({ steel: 1, bronze: 1, iron: 1, chisel: 1, hammer: 1, pot: 1, cages: 5 });
        expect(kit(FAVOUR.lightsFixed).chisel).toBeUndefined();
        expect(kit(FAVOUR.vaneFixed)).toEqual({ pot: 1, cages: 5 });
        expect(kit(FAVOUR.horvikCages)).toEqual({ cages: 5 });
        expect(kit(FAVOUR.backSeth)).toEqual({});
    });

    test('a started tea asks only for its missing herbs, and a made part asks for no bar', () => {
        const cup = pack(4470);
        expect(teaHerbsLeft(4470)).toEqual([I.guam, I.guam]);
        const needs = kit(FAVOUR.tea, 0, cup);
        expect(needs.guam).toBe(2);
        expect(['marentill', 'harralander', 'bowl', 'cup'].filter(k => k in needs)).toEqual([]);
        expect(TEA_CUPS.every(id => teaHerbsLeft(id)!.length > 0)).toBe(true);
        expect(kit(FAVOUR.vaneParts, 1 << 22, pack(I.pillarFixed))).toEqual({ steel: 1, hammer: 1, pot: 1, cages: 5 });
    });

    test('a need counts each form, and the bank gives only what is short', () => {
        const need = { key: 'guam', ids: [I.guam, I.grimyGuam], count: 2 };
        expect(kitShort(need, pack(I.grimyGuam))).toBe(1);
        expect(kitWithdraw(need, pack(I.grimyGuam), () => 5)).toEqual([{ id: I.guam, amount: 1 }]);
        expect(kitWithdraw(need, pack(), id => id === I.grimyGuam ? 1 : 0)).toEqual([{ id: I.grimyGuam, amount: 1 }]);
        expect(kitWithdraw(need, pack(I.guam, I.guam), () => 5)).toEqual([]);
    });

    // Live run, plan-64-slayer-99: the restart stood at the druid tower with all that the bank had for it in the pack.
    test('a restart goes to the bank only for an item or for room', () => {
        expect(supplyStopDue({ bankKnown: true, takes: 0, free: 14, wanted: 10 })).toBe(false);
        expect(supplyStopDue({ bankKnown: true, takes: 1, free: 14, wanted: 10 })).toBe(true);
        expect(supplyStopDue({ bankKnown: true, takes: 0, free: 9, wanted: 10 })).toBe(true);
        expect(supplyStopDue({ bankKnown: false, takes: 0, free: 14, wanted: 10 })).toBe(true);
    });

    // favour_lights.rs2 and quest_favour.constant: fixed bits 1 to 8, searched bits 12 down to 9 and 16 down to 13.
    test('the landing lights: all eight in walking order, then those with no fixed bit', () => {
        expect(lightsLeft(0).map(l => l.index)).toEqual([0, 4, 5, 1, 2, 6, 7, 3]);
        expect(lightsLeft((1 << 1) | (1 << 8)).map(l => l.index)).toEqual([4, 5, 1, 2, 6, 3]);
        expect(lightsLeft(1 << 12).filter(l => l.searched).map(l => l.index)).toEqual([0]);
        expect(lightsLeft(1 << 16).filter(l => l.searched).map(l => l.index)).toEqual([4]);
        expect(lightsLeft(0b111111110)).toEqual([]);
    });

    test('the vane parts and the lamps follow their bits', () => {
        expect(vanePartsLeft(0).map(p => p.name)).toEqual(['ornament', 'directionals', 'pillar']);
        expect(vanePartsLeft(1 << 21).map(p => p.name)).toEqual(['ornament', 'pillar']);
        expect(vanePartsLeft(7 << 20)).toEqual([]);
        expect(lampsLeft(FAVOUR.backYanni, 0)).toBe(0);
        expect([0, 1, 2].map(used => lampsLeft(FAVOUR_COMPLETE, used << 29))).toEqual([2, 1, 0]);
        // Bit 31 of the varp makes the word negative.
        expect(lampsLeft(FAVOUR_COMPLETE, (1 << 31) | (1 << 29))).toBe(1);
    });

    test('the script has a handler for every state, in rising order', () => {
        const text = readFileSync(new URL('../../../scripts/generated/quest-favour.ts', import.meta.url), 'utf8');
        const rows = [...text.matchAll(/^ {8}\[F\.(\w+)( - 1)?, '/gm)].map(m => FAVOUR[m[1] as keyof typeof FAVOUR] - (m[2] ? 1 : 0));
        expect(rows.length).toBeGreaterThan(35);
        expect(rows).toEqual([...rows].sort((a, b) => a - b));
        expect(rows.at(-1)).toBe(FAVOUR.backYanni);
        expect(Object.values(FAVOUR).filter(s => s < FAVOUR_COMPLETE).every(s => rows.some(last => s <= last))).toBe(true);
    });

    test('the router reads the stage that the server sent, not a local write', () => {
        const client = (sent: number, local: number) => ({ ingame: true, varServ: { 416: sent }, var: { 416: local } });
        expect(guildActorFacts(client(175, 0)).varps.onesmallfavour).toBe(175);
        expect(guildActorFacts(client(0, 175)).varps.onesmallfavour).toBeUndefined();
    });
});
