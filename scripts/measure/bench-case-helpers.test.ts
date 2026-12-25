import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { createSaveData } from '../../vendor/rs-sdk/sdk/test/utils/save-generator';
import { agilityFixturePreset, NATIVE_NULL_VARPS } from './bench-case-helpers';

test('the null varps are the permanent coord and boolean varps of the server content', () => {
    const root = new URL('../../vendor/rs-sdk/server/content/', import.meta.url);
    const pack = readFileSync(new URL('pack/varp.pack', root), 'utf8').split(/\r?\n/);
    const definitions = [
        [4, 'ownedmcannon', 'quests/quest_mcannon/configs/quest_mcannon.varp', 'coord'],
        [9, 'beehive_free', 'areas/area_seers/configs/bees.varp', 'boolean'],
        [13, 'hemenster_pipe_stashed', 'quests/quest_fishingcompo/configs/quest_fishingcompo.varp', 'boolean'],
        [16, 'arhein_crate_coord', 'quests/quest_arthur/configs/quest_arthur.varp', 'coord'],
        [28, 'ikov_icearrowchest_coord', 'quests/quest_ikov/configs/quest_ikov.varp', 'coord'],
        [64, 'exit_essence_mine_coord', 'skill_runecraft/configs/essence_mine.varp', 'coord'],
        [181, 'fluffs_crate', 'quests/quest_fluffs/configs/quest_fluffs.varp', 'coord'],
        [209, 'macro_event_target_coord', 'macro events/configs/antimacro.varp', 'coord'],
    ] as const;
    expect(Object.keys(NATIVE_NULL_VARPS).map(Number)).toEqual(definitions.map(([id]) => id));
    for (const [id, name, path, type] of definitions) {
        expect(pack).toContain(`${id}=${name}`);
        const section = readFileSync(new URL('scripts/' + path, root), 'utf8').split(`[${name}]`)[1]!.split('[')[0]!;
        expect(section).toContain('scope=perm');
        expect(section).toContain('type=' + type);
        expect(NATIVE_NULL_VARPS[id]).toBe(-1);
    }
});

test('an agility fixture starts with the null varps and full special energy, and a varp of the preset wins', () => {
    const input = { position: { x: 2460, z: 3445, level: 0 }, varps: { 266: 1, 77: 2 } };
    const preset = agilityFixturePreset(input);
    expect(preset.position).toEqual(input.position);
    expect(input.varps).toEqual({ 266: 1, 77: 2 });
    // The generated save must hold the values before the first login.
    const bytes = Buffer.from(createSaveData(preset)), varp = (id: number) => bytes.readInt32BE(135 + id * 4);
    expect(bytes.readUInt16BE(133)).toBe(309);
    for (const id of Object.keys(NATIVE_NULL_VARPS).map(Number)) expect(varp(id)).toBe(-1);
    expect([varp(300), varp(266), varp(77)]).toEqual([1000, 1, 2]);
    expect(agilityFixturePreset({ varps: { 4: 123 } }).varps![4]).toBe(123);
});
