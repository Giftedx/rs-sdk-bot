import type { ConfigBlock } from './config';
import { invert } from './items';

// Every item that can be worn, from its own config block: slot, the bonuses of the equipment screen, attack speed and
// range, the bow and arrow tier, the special attack, and what it takes to wear (levelrequire/scripts/tier*.rs2).
export const BONUS_PARAMS = {
    stabattack: 'stabAttack', slashattack: 'slashAttack', crushattack: 'crushAttack', magicattack: 'magicAttack', rangeattack: 'rangeAttack',
    stabdefence: 'stabDefence', slashdefence: 'slashDefence', crushdefence: 'crushDefence', magicdefence: 'magicDefence', rangedefence: 'rangeDefence',
    strengthbonus: 'strength', rangebonus: 'rangeStrength', prayerbonus: 'prayer',
} as const;
export type Bonus = (typeof BONUS_PARAMS)[keyof typeof BONUS_PARAMS];
export const BONUSES = Object.values(BONUS_PARAMS) as Bonus[];
export type Skill = 'attack' | 'strength' | 'defence' | 'ranged' | 'magic' | 'slayer' | 'agility';

export interface Gear {
    id: number;
    debugname: string;
    name: string;
    slot: string; // wearpos
    covers: string[]; // wearpos2/wearpos3: slots this item also takes (a two-handed weapon covers lefthand)
    bonuses: Record<Bonus, number>; // 0 where the config gives none
    attackRate?: number; // ticks between attacks (param attackrate)
    attackRange?: number; // tiles (param attackrange)
    tier?: number; // param levelrequire: a bow fires arrows of its tier or lower (player_ranged.rs2:97)
    special?: { energy: number; pvp: boolean }; // param sa_energy (of 1000) or specwep=^true; pvp: pvp_special_attack.rs2 has a case
    requires: { skills: Partial<Record<Skill, number>>; quest?: string; note?: string; src?: string };
    members: boolean;
    tradeable: boolean;
    cost: number;
    slashes?: boolean; // a weapon whose param slashattack_anim is not the unarmed punch: it slashes a web (slash_checker.rs2)
    staffOnly?: boolean; // named next to a staffmodlevel check (appearance.rs2: poisoned_dagger_p, every bonus 255)
    src: string; // the [debugname] header line
}

// Items a script names on a line that checks staffmodlevel: kit for the server's staff, not for players.
export function parseStaffItems(files: readonly { text: string }[]): Set<string> {
    const out = new Set<string>();
    for (const { text } of files) {
        if (!text.includes('staffmodlevel')) continue;
        for (const line of text.split(/\r?\n/)) if (line.includes('staffmodlevel')) for (const m of line.matchAll(/=\s*([a-z0-9_]+)\s*\)/g)) out.add(m[1]!);
    }
    return out;
}

// The quests the levelrequire labels name (levelrequire.rs2: each checks that quest's varp before the levels).
const QUESTS: Record<string, string> = {
    death_equiproom: 'Death Plateau',
    zanaris: 'Lost City', heroes: "Hero's Quest", regicide: 'Regicide', legends: "Legends Quest", dragon_slayer: 'Dragon Slayer', viking: 'The Fremennik Trials',
    mm: 'Monkey Madness', deserttreasure: 'Desert Treasure', roving_elves: 'Roving Elves',
};
// The token "slayer" in levelrequire_dragon_slayer_quest_defence belongs to the quest.
const LABEL_SKILLS: readonly Skill[] = ['attack', 'strength', 'defence', 'ranged', 'magic'];
const WIELD_SKILLS: ReadonlySet<string> = new Set([...LABEL_SKILLS, 'slayer']);

/** crystal_equipment.constant: ^crystal_equip_level and ^crystal_equip_agility (gear.test.ts reads them from the content). */
const CRYSTAL_LEVEL = 70, CRYSTAL_AGILITY = 50;

// `[opheld2,<item>] @levelrequire_<label>(<levels...>, last_slot);` -> the levels in the order the label names its skills.
export function parseRequirements(files: readonly { text: string; file: string }[]): Map<string, Gear['requires']> {
    const out = new Map<string, Gear['requires']>();
    for (const { text, file } of files) {
        const lines = text.split(/\r?\n/);
        lines.forEach((line, i) => {
            // crystal_equipment.rs2 checks the quest and both levels in its own label: Ranged for the bow, Defence for the shield.
            const crystal = /^\[opheld2,(roving_crystal_(bow|shield)_\w+)\]\s*@crystal_equip\(last_slot\);/.exec(line);
            if (crystal) {
                out.set(crystal[1]!, { skills: { [crystal[2] === 'bow' ? 'ranged' : 'defence']: CRYSTAL_LEVEL, agility: CRYSTAL_AGILITY }, quest: QUESTS.roving_elves, src: `${file}:${i + 1}` });
                return;
            }
            let m = /^\[opheld2,(\w+)\]\s*@levelrequire_(\w+)\(([^)]*)\)/.exec(line);
            let quest: string | undefined, at = i;
            if (!m) {
                // The block form: `[opheld2,<item>]`, then `if (%<varp> < ^<quest>_complete) { ... return; }`, then the call on its own line.
                const head = /^\[opheld2,(\w+)\]\s*$/.exec(line);
                if (!head) return;
                const inline: Gear['requires'] = { skills: {} };
                let questSource: string | undefined;
                for (let j = i + 1; j < lines.length && !lines[j]!.startsWith('['); j++) {
                    // Some handlers reject low stats directly, then equip without a levelrequire label.
                    if (/^\s*if\s*\(stat_base\(/.test(lines[j]!)) {
                        for (const gate of lines[j]!.matchAll(/stat_base\((\w+)\)\s*<\s*(\d+)/g)) {
                            if (!WIELD_SKILLS.has(gate[1]!)) throw Error(`Unknown wield skill at ${file}:${j + 1}`);
                            inline.skills[gate[1] as Skill] = Number(gate[2]);
                            inline.src ??= `${file}:${j + 1}`;
                        }
                    }
                    if ((inline.src || quest) && /^\s*~equip\(last_slot\);/.test(lines[j]!)) {
                        if (quest) inline.quest = quest;
                        // requires.src is the level check. Quest-only gates keep their source in the note.
                        if (!inline.src) inline.note = `Equip requires ${quest} (${questSource})`;
                        out.set(head[1]!, inline);
                        return;
                    }
                    const gate = /^\s*if\s*\(%(\w+)\s*<\s*\^\w+_complete\)/.exec(lines[j]!);
                    if (gate && QUESTS[gate[1]!]) {
                        quest = QUESTS[gate[1]!];
                        questSource = `${file}:${j + 1}`;
                    }
                    const call = /^\s*@levelrequire_(\w+)\(([^)]*)\)/.exec(lines[j]!);
                    if (call) { m = [lines[j]!, head[1]!, call[1]!, call[2]!] as unknown as RegExpExecArray; at = j; break; }
                }
                if (!m) return;
            }
            const [, item, label, argText] = m;
            const args = argText!.split(',').map(a => a.trim()).filter(a => a !== 'last_slot').map(Number);
            const src = `${file}:${at + 1}`;
            if (label === 'iban_staff') { out.set(item!, { skills: { magic: 50, attack: 50 }, note: 'Iban staff', src }); return; }
            const questKey = Object.keys(QUESTS).find(k => label!.startsWith(`${k}_quest`) || (k === 'viking' && label!.startsWith('viking_quest')));
            const parsedSkills = label!.split('_').filter((t): t is Skill => (LABEL_SKILLS as readonly string[]).includes(t));
            // levelrequire_viking_quest_helm delegates to levelrequire_defence($level); levelrequire_defence_and_strength passes one $level for both skills.
            const skills: Skill[] = label === 'viking_quest_helm' ? ['defence'] : parsedSkills;
            const req: Gear['requires'] = { skills: {}, src };
            skills.forEach((s, j) => { const n = args.length === 1 ? args[0] : args[j]; if (Number.isFinite(n)) req.skills[s] = n!; });
            if (questKey) req.quest = QUESTS[questKey];
            else if (quest) req.quest = quest;
            out.set(item!, req);
        });
    }
    return out;
}

// The maul checks the worn weapon before the action delay, outside the switch.
export function parsePvpSpecials(text: string): Set<string> {
    const out = new Set<string>();
    for (const m of text.matchAll(/if\s*\(\$weapon\s*=\s*(\w+)\)\s*\{\s*@pvp_\w+_sa;/g)) out.add(m[1]!);
    for (const m of text.matchAll(/case ([\w, ]+) : @/g)) for (const n of m[1]!.split(',')) out.add(n.trim());
    return out;
}

// The default= of each param block (.param files): a param an item does not set takes it (combat.param: attackrate
// 4, attackrange 0, sa_energy 1000).
export function paramDefaults(blocks: ConfigBlock[]): Map<string, number> {
    const out = new Map<string, number>();
    for (const b of blocks) { const d = b.props.default?.[0]; if (d !== undefined && /^-?\d+$/.test(d)) out.set(b.name, Number(d)); }
    return out;
}

// Untradeable guild-only gear gated by quest completion at the guild shop rather than an opheld2 levelrequire script.
const QUEST_ONLY_GEAR_GATES: Readonly<Record<string, Gear['requires']>> = {
    cape_of_legends: { skills: {}, quest: 'Legends Quest', note: 'Sold only in Legends Guild shop (requires Legends Quest)' },
};

export function buildGear(blocks: ConfigBlock[], pack: Map<number, string>, requirements: Map<string, Gear['requires']>, pvpSpecials: Set<string>, defaults = new Map<string, number>(), staff = new Set<string>(), constants: ReadonlyMap<string, number> = new Map()): Gear[] {
    const ids = invert(pack);
    const out: Gear[] = [];
    for (const b of blocks) {
        const slot = b.props.wearpos?.[0];
        const id = ids.get(b.name);
        if (!slot || id === undefined) continue;
        const bonuses = Object.fromEntries(BONUSES.map(k => [k, 0])) as Record<Bonus, number>;
        const rawParam = (key: string) => { const v = b.props.param?.find(p => p.startsWith(key + ',')); return v?.slice(key.length + 1).trim(); };
        const param = (key: string) => { const v = rawParam(key); return v === undefined ? undefined : v.startsWith('^') ? constants.get(v.slice(1)) : Number(v); };
        for (const [key, name] of Object.entries(BONUS_PARAMS)) bonuses[name] = param(key) ?? 0;
        // A special weapon with no sa_energy costs the param's default; a weapon with no attackrate attacks at its default.
        const special = pvpSpecials.has(b.name) || param('sa_energy') !== undefined || rawParam('specwep') === '^true';
        const energy = special ? param('sa_energy') ?? defaults.get('sa_energy') : undefined;
        const weapon = slot === 'righthand';
        out.push({
            id, debugname: b.name, name: b.props.name?.[0] ?? b.name, slot,
            covers: [b.props.wearpos2?.[0], b.props.wearpos3?.[0]].filter((x): x is string => !!x),
            bonuses,
            ...(param('attackrate') !== undefined || weapon ? { attackRate: param('attackrate') ?? defaults.get('attackrate') ?? 4 } : {}),
            ...(param('attackrange') !== undefined ? { attackRange: param('attackrange') } : {}),
            ...(param('levelrequire') !== undefined ? { tier: param('levelrequire') } : {}),
            ...(energy !== undefined ? { special: { energy, pvp: pvpSpecials.has(b.name) } } : {}),
            requires: requirements.get(b.name) ?? QUEST_ONLY_GEAR_GATES[b.name] ?? { skills: {} },
            members: b.props.members?.[0] === 'yes',
            tradeable: b.props.tradeable?.[0] !== 'no',
            cost: Number(b.props.cost?.[0] ?? 1),
            ...(weapon && (rawParam('slashattack_anim') ?? 'human_unarmedpunch') !== 'human_unarmedpunch' ? { slashes: true } : {}),
            ...(staff.has(b.name) ? { staffOnly: true } : {}),
            src: `${b.file}:${b.line}`,
        });
    }
    return out.sort((a, b) => a.id - b.id);
}
