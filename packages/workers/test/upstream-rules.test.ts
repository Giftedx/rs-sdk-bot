// The server rules behind our constants and methods that an open pull request of MaxBittker/rs-sdk, or the LostCity sync
// in TiuTalk/rs-sdk, changes. The first test fails on the SDK pin that brings such a change, and its name says which of our
// files to change then. The second test plays each change on the pinned text and proves that the first one would see it.
import { expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dir, '../../..');
const scripts = join(root, 'vendor/rs-sdk/server/content/scripts');

type Rule = {
    /** Where the change comes from. */ from: string;
    /** File under server/content/scripts. */ file: string;
    /** The text that holds now. */ now: string;
    /** The same place after the change. */ then: string;
    /** Our file and a word in it that rests on the rule. */ ours: [file: string, word: string];
    /** What to do when the change arrives. */ act: string;
};

const RULES: Rule[] = [
    {
        from: 'MaxBittker/rs-sdk#142', file: 'areas/area_lostcity/configs/lostcity.npc',
        now: 'param=owned_shop,cheapringshop\nparam=shop_sell_multiplier,500\n',
        then: 'param=owned_shop,cheapringshop\nparam=shop_sell_multiplier,1000\n',
        ours: ['packages/workers/src/bank-artisan/smithing.ts', 'IRKSOL_RUBY_RING_BOUND'],
        act: 'Irksol sells ruby rings at the double price: price the forging rings again',
    },
    {
        from: 'MaxBittker/rs-sdk#144', file: 'skill_slayer/scripts/slayer_task.rs2',
        now: '    if (.finduid(%npc_aggressive_player) = true & uid ! .uid) {\n        ~slayer_credit_kill($key, divide($xp, 2));\n',
        then: '    if (.finduid(%npc_aggressive_player) = true & uid ! .uid) {\n        if (.%slayer_target = $key & .%slayer_count > 0) {\n            ~slayer_credit_kill($key, divide($xp, 2));\n',
        ours: ['packages/workers/src/combat/slayer-crowd.ts', 'crowd'],
        act: 'a shared kill halves the Slayer XP only when the other player has the same task: a crowd costs less',
    },
    {
        from: 'MaxBittker/rs-sdk#146', file: 'skill_slayer/scripts/npcs/aberrant_specter.rs2',
        now: 'if (~npc_player_hit_roll(^magic_style) = true | inv_total(worn, slayer_nosepeg) = 0) {',
        then: 'if (inv_total(worn, slayer_nosepeg) = 0 | (~npc_player_hit_roll(^magic_style) = true & ~check_protect_prayer(^magic_style) = false)) {',
        ours: ['packages/workers/src/combat/slayer-training.ts', "'aberrant specters'"],
        act: 'Protect from Magic blocks aberrant specters: measure the task against the skip again',
    },
    {
        from: 'MaxBittker/rs-sdk#136', file: 'skill_cooking/scripts/cooking_inv/scripts/wine/wine.rs2',
        now: '[proc,ferment_wines_login]\nsettimer(fermenting_wine, 20);',
        then: '[proc,ferment_wines_login]\nif (stat(cooking) < 35) {\n    return;\n}\nsettimer(fermenting_wine, 20);',
        ours: ['scripts/cooking-specialist.ts', 'COOKING_FERMENT_TICKS'],
        act: 'login wine needs Cooking 35: the Cooking specialist and the loginWine trick need another start',
    },
    {
        from: 'MaxBittker/rs-sdk#137', file: 'skill_magic/scripts/spells/charge.rs2',
        now: '    ~give_spell_xp($spell_data);\n}',
        then: '    ~give_spell_xp($spell_data);\n    p_delay(2);\n}',
        ours: ['scripts/magic-specialist.ts', 'spamChargeTo99'],
        act: 'Charge goes from 5 casts a tick to 1 cast in 3 ticks: compare Magic 80 to 99 with the other spells again',
    },
    {
        from: 'TiuTalk/rs-sdk@a690545338', file: 'npc/scripts/ai_spawn.rs2',
        now: '%npc_combat_xp_multiplier = npc_param(combat_xp_multiplier);',
        then: 'def_int $config_multiplier = npc_param(combat_xp_multiplier);',
        ours: ['packages/knowledge/src/method-model/activities.ts', 'combat_xp_multiplier'],
        act: 'the server computes the combat and Slayer XP multiplier of an NPC from its levels and bonuses: our models read 1000',
    },
];

const read = (file: string) => readFileSync(join(scripts, file), 'utf8').replaceAll('\r\n', '\n');

if (existsSync(scripts)) {
    for (const r of RULES) {
        test(`${r.from} is not in the pinned server (${r.ours[0]}: ${r.act})`, () => {
            expect(read(r.file)).toContain(r.now);
            expect(readFileSync(join(root, r.ours[0]), 'utf8')).toContain(r.ours[1]);
        });
    }
    test('each change removes the text that its rule looks for', () => {
        for (const r of RULES) expect([r.from, read(r.file).replace(r.now, () => r.then).includes(r.now)]).toEqual([r.from, false]);
    });
}
