import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { castsForKills, castsPerKill, killCastMoments, strikeHitChance } from '../src/gather/combat';
import { KILL_SOURCES } from '../src/gather/sources';

const repo = join(import.meta.dir, '..', '..', '..');

test('one hitpoint dies on the first cast that hits for 1 or more: a geometric count', () => {
    // maxhit 1, pHit 1: a cast deals 0 or 1 with chance 1/2 each, so E = 2 and Var = (1 - 1/2) / (1/2)^2 = 2.
    const m = killCastMoments(1, 1, 1);
    expect(m.mean).toBeCloseTo(2, 12);
    expect(m.variance).toBeCloseTo(2, 12);
});

test('overkill: two hitpoints at maxhit 2 take more casts than hitpoints over the mean hit', () => {
    // pHit 1: damage 0, 1, 2 with 1/3 each. E[1] = 1.5; E[2] = (1 + E[1]/3) / (2/3) = 2.25. Mean damage 1 gives 2.
    expect(killCastMoments(2, 2, 1).mean).toBeCloseTo(2.25, 12);
    expect(killCastMoments(0, 8, 0.5)).toEqual({ mean: 0, variance: 0 });
    expect(killCastMoments(5, 8, 0).mean).toBe(Infinity);
});

test('the strike hit chance is the server roll: (Magic + 9) * 64 against (npc magic + 9) * (magicdefence + 64)', () => {
    // Chicken: magicdefence -42, so its roll is 10 * 22 = 220; Magic 13: 22 * 64 = 1408 > 220.
    expect(strikeHitChance(2138, 13)).toBeCloseTo(1 - 222 / (2 * 1409), 12);
    // Bear: no magic line, so magic 1 and bonus 0: 10 * 64 = 640; Magic 1: 640, not above it.
    expect(strikeHitChance(2136, 1)).toBeCloseTo(640 / (2 * 641), 12);
    expect(strikeHitChance(-1, 99)).toBe(0);
});

test('a series budget grows with the kills, its margin with their square root', () => {
    const one = castsForKills(288, 1, 8, 13), hundred = castsForKills(288, 100, 8, 13);
    const { mean } = killCastMoments(KILL_SOURCES[288]!.hp, 8, strikeHitChance(288, 13));
    expect(hundred).toBeGreaterThan(100 * mean);
    expect(hundred).toBeLessThan(100 * one);
    expect(castsPerKill(288, 8, 13)).toBe(Math.ceil(mean));
    expect(castsForKills(288, 0, 8)).toBe(0);
});

test('KILL_SOURCES magic stats match the first npc of each source in the pinned all.npc', () => {
    const npcs: { id: number; src: string }[] = JSON.parse(readFileSync(join(repo, 'knowledge/npcs.json'), 'utf8'));
    const lines = readFileSync(join(repo, 'vendor/rs-sdk/server/content/scripts/_unpack/225/all.npc'), 'utf8').split(/\r?\n/);
    for (const [item, src] of Object.entries(KILL_SOURCES)) {
        const at = Number(npcs.find(n => n.id === src.npcs[0])!.src.split(':').pop());
        let hp = 0, magic = 1, magicDefence = 0;
        for (let i = at; i < lines.length && !lines[i]!.startsWith('['); i++) {
            const l = lines[i]!;
            if (l.startsWith('hitpoints=')) hp = Number(l.slice(10));
            else if (l.startsWith('magic=')) magic = Number(l.slice(6));
            else if (l.startsWith('param=magicdefence,')) magicDefence = Number(l.slice(19));
        }
        expect({ item, hp, magic, magicDefence }).toEqual({ item, hp: src.hp, magic: src.magic ?? 1, magicDefence: src.magicDefence ?? 0 });
    }
});
