// Practice only: the engine preload of launch-rehearsal.ts. stack.ts loads the live shelves and the crowd in lockstep only,
// and this rehearsal runs on the wall clock. It also writes one line for each tick of the rehearsed player.
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isMainThread } from 'node:worker_threads';

if (isMainThread && process.env.LAUNCH_TICKS) {
    await import('../../packages/practice/src/live-shelves');
    await import('../../packages/practice/src/live-crowd');
    interface P { username: string; playtime: number; x: number; z: number; level: number; levels: ArrayLike<number>; stats: ArrayLike<number> }
    const World = (await import(pathToFileURL(join(process.cwd(), 'src/engine/World.ts')).href)).default as { currentTick: number; playerLoop: { all(): Iterable<P> }; processCleanup(): void };
    const file = process.env.LAUNCH_TICKS, cleanup = World.processCleanup;
    let lines: string[] = [];
    World.processCleanup = function (this: typeof World) {
        for (const p of World.playerLoop.all()) if (p.username.startsWith('reh')) lines.push(`${World.currentTick} ${Date.now()} ${p.playtime} ${p.x},${p.z},${p.level} ${p.levels[3]} ${Array.from(p.stats).reduce((a, b) => a + b, 0)}`);
        if (lines.length && (lines.length >= 25 || World.currentTick % 25 === 0)) { appendFileSync(file, lines.join('\n') + '\n'); lines = []; }
        cleanup.call(World);
    };
    console.log('LAUNCH_WORLD ready');
}
