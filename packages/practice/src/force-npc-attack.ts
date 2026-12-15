// Practice-only engine preload. Loaded into every bun process through BUN_OPTIONS=--preload; it acts only in the
// engine main thread (cwd holds src/engine/World.ts). After each World hunt step it makes every active NPC of type
// FORCE_NPC (debugname) within FORCE_NPC_RANGE tiles of a matching player target that player with opplayer2, the
// mode the aggressive_melee hunt sets. It logs each forced target and each hit the player takes to FORCE_NPC_OUT.
import {existsSync, appendFileSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {isMainThread} from 'node:worker_threads';

const SCRIPT = 0, OPPLAYER2 = 8; // const enums Interaction.SCRIPT and NpcMode.OPPLAYER2

async function install(root: string) {
    const load = (p: string) => import(pathToFileURL(join(root, p)).href);
    await load('tools/pack/PackAll.ts');
    const World = (await load('src/engine/World.ts')).default;
    const NpcType = (await load('src/cache/config/NpcType.ts')).default;
    const Player = (await load('src/engine/entity/Player.ts')).default;
    const name = process.env.FORCE_NPC!, range = Number(process.env.FORCE_NPC_RANGE ?? '6');
    const who = new RegExp(process.env.FORCE_NPC_PLAYER ?? '^aiobf_');
    const out = process.env.FORCE_NPC_OUT ?? join(root, 'force-npc.log');
    const log = (line: string) => appendFileSync(out, `t=${World.currentTick} ${line}\n`);
    let type = -1;
    const processWorld = World.processWorld;
    World.processWorld = function (this: typeof World) {
        processWorld.call(this);
        if (type < 0) type = NpcType.getId(name);
        if (type < 0) return;
        const players = [...this.playerLoop.all()].filter((p: any) => who.test(p.username));
        this.npcs.forEachActive((npc: any) => {
            if (npc.type !== type) return;
            for (const p of players as any[]) {
                if (p.level !== npc.level || Math.max(Math.abs(p.x - npc.x), Math.abs(p.z - npc.z)) > range) continue;
                if (npc.target === p) return;
                npc.setInteraction(SCRIPT, p, OPPLAYER2);
                log(`force npc=${name}#${npc.nid} at=${npc.x},${npc.z} player=${p.username} at=${p.x},${p.z} hp=${p.levels[3]}`);
                return;
            }
        });
    };
    const applyDamage = Player.prototype.applyDamage;
    Player.prototype.applyDamage = function (this: any, damage: number, kind: number) {
        const before = this.levels[3];
        const r = applyDamage.call(this, damage, kind);
        if (who.test(this.username)) log(`hit player=${this.username} at=${this.x},${this.z} damage=${damage} type=${kind} hp=${before}->${this.levels[3]}`);
        return r;
    };
    log(`installed npc=${name} range=${range} player=${who}`);
}

if (!import.meta.main && isMainThread && process.env.FORCE_NPC && existsSync(join(process.cwd(), 'src/engine/World.ts')))
    await install(process.cwd());
