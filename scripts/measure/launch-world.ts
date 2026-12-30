// Practice only: the engine preload of way-out.ts, on the wall clock with the live shelves and the crowd. A file in the folder of
// WAY_OUT_DIR empties the shelf of an item (`empty-shelf`: the item id) or kills the account once (`die`: its name).
import { appendFileSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isMainThread } from 'node:worker_threads';

if (isMainThread && process.env.WAY_OUT_DIR) {
    await import('../../packages/practice/src/live-shelves');
    await import('../../packages/practice/src/live-crowd');
    interface P { username: string; playtime: number; x: number; z: number; level: number; levels: ArrayLike<number>; enqueueScript(script: unknown, type: number, delay: number, args: number[]): void }
    const load = (p: string) => import(pathToFileURL(join(process.cwd(), p)).href);
    const World = (await load('src/engine/World.ts')).default as { currentTick: number; playerLoop: { all(): Iterable<P> }; invs: Iterable<{ type: number; needsRestock: boolean; items: ({ id: number; count: number } | null)[] }>; processCleanup(): void };
    const InvType = (await load('src/cache/config/InvType.ts')).default as { getId(name: string): number };
    const scripts = (await load('src/engine/script/ScriptProvider.ts')).default as { getByName(name: string): unknown };
    const { PlayerQueueType } = await load('src/engine/entity/PlayerQueueRequest.ts') as { PlayerQueueType: { STRONG: number } };
    const dir = process.env.WAY_OUT_DIR, cleanup = World.processCleanup, shelf = join(dir, 'empty-shelf'), die = join(dir, 'die'), kick = join(dir, 'kick'), poison = join(dir, 'poison');
    let lines: string[] = [];
    World.processCleanup = function (this: typeof World) {
        if (existsSync(shelf)) for (const entry of readFileSync(shelf, 'utf8').split(',')) { const [id, shop] = entry.split('@'), only = shop ? InvType.getId(shop) : -1; for (const inv of World.invs) if (only < 0 || inv.type === only) for (const item of inv.items) if (item?.id === Number(id) && item.count) { item.count = 0; inv.needsRestock = true; } }
        const doomed = existsSync(die) ? readFileSync(die, 'utf8').trim() : '';
        for (const p of World.playerLoop.all()) {
            if (!p.username.startsWith('reh')) continue;
            lines.push(`${World.currentTick} ${Date.now()} ${p.playtime} ${p.x},${p.z},${p.level} ${p.levels[3]}`);
            if (doomed === p.username) {
                p.enqueueScript(scripts.getByName('[queue,damage_player]'), PlayerQueueType.STRONG, 0, [250]);
                rmSync(die, { force: true });
                console.log(`WAY_OUT_DIED ${p.playtime} ${p.x},${p.z},${p.level}`);
            }
        }
        // Poison of severity 8: eight hits, 30 ticks apart, of 2 points and then 1 (poison.rs2).
        if (existsSync(poison)) { const name = readFileSync(poison, 'utf8').trim(); for (const p of World.playerLoop.all()) if (p.username === name) { rmSync(poison, { force: true }); p.enqueueScript(scripts.getByName('[queue,poison_player]'), PlayerQueueType.STRONG, 0, [8]); console.log(`WAY_OUT_POISON ${p.playtime}`); } }
        // The server ends the session, as at a restart of the world: no client asked for it.
        if (existsSync(kick)) { const name = readFileSync(kick, 'utf8').trim(); rmSync(kick, { force: true }); for (const p of World.playerLoop.all()) if (p.username === name) { (p as unknown as { loggingOut: boolean }).loggingOut = true; console.log(`WAY_OUT_KICK ${p.playtime}`); } }
        if (lines.length && (lines.length >= 25 || World.currentTick % 25 === 0)) { appendFileSync(join(dir, 'ticks.txt'), lines.join('\n') + '\n'); lines = []; }
        cleanup.call(World);
    };
    console.log('LAUNCH_WORLD ready');
}
