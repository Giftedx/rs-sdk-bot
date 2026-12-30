import { cleanLines } from './text';

export type DoorKind = 'open' | 'one_way' | 'key' | 'quest' | 'skill' | 'team' | 'locked' | 'conditional' | 'unknown';
export interface DoorNeed { skill?: string; level?: number; varp?: string; item?: string; side?: string; worn?:string; whenAxis?:boolean; minimum?:number;team?:0|1 }
export interface OpenDoorVariant {id:number;x:number;z:number;level:number;angle:number}
// Pinned doubledoors.rs2 uses door_open's straight-wall offset, then +3 for
// the left leaf and +1 for the right leaf. The pack/config supplies the ID.
export function openedTeamDoor(loc:string,at:{x:number;z:number;level:number;angle:number},id:number):OpenDoorVariant|undefined {
 const match=loc.match(/^castlewars_(?:saradomin|zamorak)_maindoor([lr])$/);if(!match||!Number.isInteger(at.angle)||at.angle<0||at.angle>3)return;
 const delta=[[-1,0],[0,1],[1,0],[0,-1]][at.angle]!;
 return {id,x:at.x+delta[0]!,z:at.z+delta[1]!,level:at.level,angle:(at.angle+(match[1]==='l'?3:1))%4};
}
export interface Trigger { body: string; src: string }
export type Triggers = Map<string, Trigger>; // key: `<type>,<name>`, e.g. `oploc1,brasskeydoor`, `label,open_x`

// Reads every [type,name] block from RuneScript files. A body runs to the next line that starts with `[`.
// A one-line trigger (`[oploc1,x] @label;`) keeps the text after the header as its body.
export function parseTriggers(files: { text: string; file: string }[]): Triggers {
    const out: Triggers = new Map();
    for (const { text, file } of files) {
        const lines = cleanLines(text);
        let key: string | null = null;
        let start = 0;
        let body: string[] = [];
        const flush = () => { if (key && !out.has(key)) out.set(key, { body: body.join('\n'), src: `${file}:${start}` }); };
        lines.forEach((l, i) => {
            const m = l.match(/^\[(\w+),([^\]]+)\](.*)$/);
            if (m) {
                flush();
                key = `${m[1]},${m[2]}`;
                start = i + 1;
                body = m[3]!.trim() ? [m[3]!.trim()] : [];
            } else if (key) {
                body.push(l);
            }
        });
        flush();
    }
    return out;
}

const REFUSAL = /(mes|mesbox|chatnpc\w*)\(.*(locked|won't|can't|cannot|not experienced|need|isn't|only .+ may pass)/i;
const OPEN_PROC = /~(open_door|open_door_reversed|open_and_close_door\w*|open_and_close_double\w*|doubledoor\w*|open_double\w*|open_reverse_double\w*|open_gate|open_outer_gate)\b/i;

// Follows one `@label` or `~proc` call that the trigger body makes, so checks inside it count.
function expand(body: string, t: Triggers): string {
    let out = body;
    for (const m of body.matchAll(/@(\w+)/g)) out += '\n' + (t.get(`label,${m[1]}`)?.body ?? '');
    for (const m of body.matchAll(/~(\w+)/g)) {
        if (OPEN_PROC.test(`~${m[1]}`)) continue;
        out += '\n' + (t.get(`proc,${m[1]}`)?.body ?? '');
    }
    return out;
}

export type StageConstants = ReadonlyMap<string, { value: number }>;
const thresholdValue = (text: string | undefined, constants: StageConstants | undefined): number | undefined => {
    const m = text?.trim().match(/^(?:\^(\w+)|(\d+))$/);
    return m?.[1] !== undefined ? constants?.get(m[1])?.value : m?.[2] !== undefined ? Number(m[2]) : undefined;
};
const gateOpens = (varp: string, rhs: string) => new RegExp(`if\\s*\\(\\s*%${varp}\\s*>=\\s*${rhs}\\s*\\)\\s*\\{\\s*~\\w*open\\w*\\(`);

// The stage from which a quest gate opens: `if (%v >= ^stage) { ~open...` in the trigger, or the same test on a
// parameter of the proc that the trigger calls with the stage (Paterdomus gates.rs2: pip_underground_door1 calls
// ~check_priest_peril_gate(^priestperil_find_drezel_key), and the proc opens `if (%priestperil >= $required_progress)`).
// Only a varp that the body names once: any other test of it could refuse at a stage this test admits.
function gateMinimum(trigBody: string, body: string, varp: string, t: Triggers, constants: StageConstants | undefined): number | undefined {
    if ((body.match(new RegExp(`%${varp}\\b`, 'g')) ?? []).length !== 1) return undefined;
    const direct = body.match(gateOpens(varp, '(\\^\\w+|\\d+)'));
    if (direct) return thresholdValue(direct[1], constants);
    for (const call of trigBody.matchAll(/~(\w+)\(([^;]*)\)\s*;/g)) {
        const proc = t.get(`proc,${call[1]}`);
        const params = proc?.body.match(/^\(([^)]*)\)/)?.[1]?.split(',').map(p => p.trim().split(/\s+/).pop()!) ?? [];
        const index = params.findIndex(p => proc && gateOpens(varp, `\\${p}`).test(proc.body));
        if (index >= 0) return thresholdValue(call[2]!.split(',')[index], constants);
    }
    return undefined;
}

// The `lock_inversed` field of each thieving locked door (skill_thieving/configs/doors/locked_door.dbrow), by loc name.
export function lockedDoorRows(rows: readonly { props: Record<string, string[] | undefined> }[]): Map<string, boolean> {
    const out = new Map<string, boolean>();
    for (const r of rows) {
        if (r.props.table?.[0] !== 'locked_door') continue;
        const data = new Map((r.props.data ?? []).map(d => [d.slice(0, d.indexOf(',')), d.slice(d.indexOf(',') + 1)]));
        const loc = data.get('loc');
        if (loc) out.set(loc, data.get('lock_inversed') === 'true');
    }
    return out;
}

// A thieving locked door (locked_door.rs2 attempt_open_locked_door) takes `$entering = ~check_axis_locactive(coord)`
// and refuses Open when `$locked` is true: `$locked = $entering`, or `~not_bool($entering)` when the door's dbrow sets
// lock_inversed. So Open passes from one side with no lockpick, and whenAxis is the check_axis value that refuses.
// Pick Lock from the other side can fail, so the route never enters through it. The Yanille druid room door (loc_2559,
// lock_inversed) opens from the room side, so the route leaves the room by it.
function thievingLockedDoor(body: string, inversed: boolean | undefined): boolean | undefined {
    if (inversed === undefined) return undefined;
    if (!/~attempt_open_locked_door\(\s*loc_type\s*,\s*~check_axis_locactive\(coord\)\s*\)/.test(body)) return undefined;
    if (!/def_boolean\s+\$locked\s*=\s*\$entering\b/.test(body) || !/\$locked\s*=\s*~not_bool\(\$entering\)/.test(body)) return undefined;
    return !inversed;
}

export function classifyDoor(loc: string, category: string | undefined, t: Triggers, constants?: StageConstants, lockedDoors?: ReadonlyMap<string, boolean>): { kind: DoorKind; need?: DoorNeed; trigger: string } {
    const trig = t.get(`oploc1,${loc}`) ?? (category ? t.get(`oploc1,_${category}`) : undefined);
    const useTrig = t.get(`oplocu,${loc}`);
    if (!trig && !useTrig) return { kind: 'unknown', trigger: '' };
    const src = trig?.src ?? useTrig!.src;
    const body = trig ? expand(trig.body, t) : '';
    const lockedWhenAxis = thievingLockedDoor(body, lockedDoors?.get(loc));
    if (lockedWhenAxis !== undefined) return { kind: 'one_way', need: { side: `thieving locked door: Open refuses when check_axis_locactive is ${lockedWhenAxis}`, whenAxis: lockedWhenAxis }, trigger: src };
    const cw=loc.match(/^castlewars_(saradomin|zamorak)_maindoor[lr]$/);
    if(cw){const enemy=cw[1]==='saradomin'?'zamorak':'saradomin';if(body.includes(`%castlewars_team = ^castlewars_team_${enemy}`)&&/~check_axis_locactive\(coord\) = true/.test(body)&&/It's shut, you'll have to break it down\./.test(body))return {kind:'team',need:{team:cw[1]==='saradomin'?0:1,whenAxis:true},trigger:src};}
    // These thresholds are pinned quest constants, not generic varp truthiness.
    // quest_troll.rs2 forces a fight instead of opening the north door until Dad yields.
    if (/^troll_stronghold_arena_exit_(left|right)$/.test(loc) && /%troll_quest\s*<\s*\^troll_defeated_dad/.test(body)) {
        return { kind: 'quest', need: { varp: 'troll_quest', minimum: constants?.get('troll_defeated_dad')?.value ?? 20 }, trigger: src };
    }
    if(loc==='championdoor'&&/%qp\s*<\s*32/.test(body))return {kind:'quest',need:{varp:'qp',minimum:32},trigger:src};
    // Dwarf Cannon (quest_mcannon/scripts/locs/mcannon_doors.rs2, quest_mcannon.constant): Nulodion's door opens from
    // ^mcannon_tasked_with_speaking_to_nulodion (9), the cannon shed's from ^mcannon_tasked_with_fixing_cannon (6).
    if(loc==='mcannondoor'&&/%mcannon\s*<\s*\^mcannon_tasked_with_speaking_to_nulodion/.test(body))return {kind:'quest',need:{varp:'mcannon',minimum:9},trigger:src};
    if(loc==='mcannondoor1'&&/%mcannon\s*>=\s*\^mcannon_tasked_with_fixing_cannon/.test(body))return {kind:'quest',need:{varp:'mcannon',minimum:6},trigger:src};
    if(/^herodoor_[lr]$/.test(loc)&&/%heroquest\s*>=\s*\^hero_complete/.test(body))return {kind:'quest',need:{varp:'heroquest',minimum:15},trigger:src};
    // Paterdomus temple (temple_doors.rs2): the way in opens from ^priestperil_return_to_drezel (4), and an altar stands behind it.
    if(/^priestperiltempledoor[lr]$/.test(loc)&&/%priestperil\s*<\s*\^priestperil_return_to_drezel/.test(body))return {kind:'quest',need:{varp:'priestperil',minimum:constants?.get('priestperil_return_to_drezel')?.value??4},trigger:src};
    if(/^legendsguilddoor[lr]$/.test(loc)&&/%legendsquest\s*>=\s*\^legends_returned_to_radimus/.test(body))return {kind:'quest',need:{varp:'legendsquest',minimum:50},trigger:src};
    if(/^legendsguildgate[lr]$/.test(loc)&&/%legendsquest\s*>\s*\^legends_not_started/.test(body)&&/if\s*\(\$entering = false\)/.test(body))return {kind:'quest',need:{varp:'legendsquest',minimum:1,whenAxis:true},trigger:src};
    // Varrock SE gate (east_gate.rs2) only searches during Biohazard and still opens for every members player.
    if (/^guidorgate[lr]closed$/.test(loc) && /@open_varrockgate\b/.test(body)) return { kind: 'open', trigger: src };
    if (/^barbariangate[lr]$/.test(loc) && /%barcrawl\s*!\s*\^barcrawl_complete/.test(body)) return { kind: 'quest', need: { varp: 'barcrawl', minimum: 2 }, trigger: src };
    if (/^viking_fencegate_[lr]$/.test(loc) && /%viking\s*<\s*\^viking_complete/.test(body)) return { kind: 'quest', need: { varp: 'viking', minimum: 10 }, trigger: src };
    // The goblin keep gate under the Observatory refuses only a player north of it, and only while its lock varp is 0
    // (quest_itgronigen.rs2, _observatory_dungeon_gate). The gate is a wall on the north edge of its tile (shape 0,
    // angle 1), so the refused player is not on the gate's own tile: whenAxis is false. The way out to the north stays open.
    if(/^keepgate_closed(?:_left)?$/.test(loc)&&/%itkeepgatelock\s*=\s*0\s*&\s*coordz\(coord\)\s*>\s*coordz\(loc_coord\)/.test(body))return {kind:'quest',need:{varp:'itkeepgatelock',minimum:1,whenAxis:false},trigger:src};
    // The magic door of Dragon Slayer (magic_door.rs2:2-28) refuses only a player on its west side, who is not on the
    // door's own tile (a wall of shape 0, angle 0), until the four items have opened it once. The client gets no
    // %dragon_oracle, so the way in stays shut for a route and the way out of the chest room is open.
    if (loc === 'dragon_slayer_magic_door' && /\$entering = false & %dragon_oracle\s*<\s*\^quest_dragon_gone_through_oracle_door/.test(body)) {
        return { kind: 'quest', need: { varp: 'dragon_oracle', whenAxis: false }, trigger: src };
    }
    // Tenzing's house (quest_death.rs2:46-79) stands between Burthorpe and the stile to Death Plateau. He opens the front
    // door for a visitor (~death_get_map >= 2) and the back door for one with his map (>= 7). Those stages are bits of
    // varp death_map, and the quest list shows only the finished quest, so the gate asks for that. Both are walls of
    // shape 0. The front door refuses a player off its tile (outside), the back door one on its tile (inside).
    const tenzing = /^death_sherpa_(back)?door$/.exec(loc);
    if (tenzing && /~death_get_map\s*>=\s*\^death_(spoken_tenzing|got_map)/.test(body)) {
        return { kind: 'quest', need: { varp: 'death_equiproom', minimum: constants?.get('death_complete')?.value ?? 80, whenAxis: !!tenzing[1] }, trigger: src };
    }

    if (useTrig && /last_useitem|inv_total/.test(useTrig.body)) {
        // The Phoenix hideout door (quest_blackarmgang.rs2 unlock_weaponstore_door) sets `$leaving = ~check_axis(...)`
        // and refuses only `if($leaving = false & $key_used = false)`: the leaving side opens with no key.
        const alias = body.match(/def_boolean\s+\$(\w+)\s*=\s*~check_axis(?:_locactive)?\([^;]+\);/);
        const guard = alias ? body.match(new RegExp('if\\s*\\(\\s*\\$' + alias[1] + '\\s*=\\s*(true|false)\\s*&[^)]*\\)\\s*\\{\\s*mes\\("[^"]*locked')) : null;
        // The Witch's House front door (quest_ball.rs2 witchhousedoor) opens on Open `if(inv_total(inv, witches_doorkey)
        // > 0 | $leaving = true)`: the holder of the key passes, and the side named after `|` passes with no key, so the
        // refused side is the other one. The walker passes doors with Open, so only Open's own item test names the key.
        const free = !guard && alias ? body.match(new RegExp('if\\s*\\(\\s*inv_total\\(inv,\\s*(\\w+)\\)\\s*>\\s*0\\s*\\|\\s*\\$' + alias[1] + '\\s*=\\s*(true|false)\\s*\\)\\s*\\{')) : null;
        const directUse = useTrig.body.match(/last_useitem\s*=\s*(\w+)/)?.[1];
        const openKey = directUse && new RegExp(`inv_total\\(inv,\\s*${directUse}\\b`).test(body) ? directUse : undefined;
        const item = [...useTrig.body.matchAll(/case\s+(\w+)\s*:/g)].map(m => m[1]!).find(c => c !== 'default') ?? free?.[1] ?? openKey;
        const whenAxis = guard ? guard[1] === 'true' : free ? free[2] !== 'true' : undefined;
        const need: DoorNeed = { ...(item ? { item } : {}), ...(whenAxis !== undefined ? { whenAxis } : {}) };
        return { kind: 'key', need: Object.keys(need).length ? need : undefined, trigger: src };
    }
    const skill = body.match(/stat\((\w+)\)\s*<\s*(\d+)/);
    if (skill) {
        const worn=body.match(/inv_total\(worn,\s*(\w+)\)\s*<\s*1/);
        const alias=body.match(/def_boolean\s+\$(\w+)\s*=\s*~check_axis(?:_locactive)?\([^;]+\);/);
        const aliasGuard=alias?body.match(new RegExp('if\\s*\\(\\s*\\$'+alias[1]+'\\s*=\\s*(true|false)\\b')):null;
        const directGuard=/if\s*\(\s*~check_axis\([^)]*\)\s*=\s*true\s*\)/.test(body);
        const whenAxis=directGuard?true:aliasGuard?aliasGuard[1]==='true':undefined;
        return {kind:'skill',need:{skill:skill[1],level:Number(skill[2]),...(worn?{worn:worn[1]}:{}),...(whenAxis!==undefined?{whenAxis}:{})},trigger:src};
    }
    const varp = body.match(/%(\w+)/);
    // A quest check inside `if (~check_axis(...) = true)` refuses only the entering side (sheepherder_gate.rs2:
    // leaving the plague-sheep pen is never checked); whenAxis lets the route keep it shut one way only.
    if (varp && REFUSAL.test(body)) {
        const minimum = trig ? gateMinimum(trig.body, body, varp[1]!, t, constants) : undefined;
        return { kind: 'quest', need: { varp: varp[1], ...(minimum !== undefined ? { minimum } : {}), ...(/if\s*\(\s*~check_axis\([^)]*\)\s*=\s*true\s*\)/.test(body) ? { whenAxis: true } : {}) }, trigger: src };
    }
    const side = body.match(/coord([xz])\(coord\)\s*([<>]=?)\s*coord[xz]\(loc_coord\)/);
    if (side && REFUSAL.test(body)) return { kind: 'one_way', need: { side: `refuses when player ${side[1]} ${side[2]} door ${side[1]}` }, trigger: src };
    if (!useTrig && !/%|\bstat\(/.test(body) && (OPEN_PROC.test(body) || /\bp_teleport\s*\(/.test(body)) && REFUSAL.test(body)) {
        const axisDirect = body.match(/if\s*\(\s*~check_axis(_locactive)?\s*\([^)]*\)\s*=\s*(true|false)\s*\)\s*\{[^}]*\breturn\s*;/);
        if (axisDirect) return { kind: 'one_way', need: { side: `refuses when check_axis${axisDirect[1] ?? ''} is ${axisDirect[2]}`, whenAxis: axisDirect[2] === 'true' }, trigger: src };
    }
    // Open and refusal branches are not an unconditional Open operation. The thieving-door
    // handler takes an axis-derived entering flag, aliases it to locked, and may invert it via DB.
    // Do not guess a cardinal permitted side without the DB row and loc angle.
    if (OPEN_PROC.test(body) && REFUSAL.test(body)) {
        const axis = /~check_axis(?:_locactive)?\s*\(/.test(body);
        const enteringLock = /boolean\s+\$entering\b/.test(body)
            && /def_boolean\s+\$locked\s*=\s*\$entering\b/.test(body)
            && /if\s*\(\s*\$locked\s*=\s*true\s*\)/.test(body);
        if (axis && enteringLock) return { kind: 'one_way', need: { side: 'Open depends on entering side; locked_door.lock_inversed determines orientation' }, trigger: src };
        return { kind: 'conditional', trigger: src };
    }
    if (OPEN_PROC.test(body) || (!REFUSAL.test(body) && !/(?:\bif\s*\(|switch_|%|\bstat\(|\breturn\s*;)/.test(body) && /\bloc_change\s*\(/.test(body))) return { kind: 'open', trigger: src };
    if (REFUSAL.test(body)) return { kind: 'locked', trigger: src };
    return { kind: 'unknown', trigger: src };
}
