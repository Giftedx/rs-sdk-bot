// Renders the dashboard's item sheet, NPC names, world map and map squares from the engine pack of the pinned SDK, on a
// clean runner: the PC renders nothing beside a live run. The exporters write in packages/dashboard; this script then
// copies what they wrote to .practice/dashboard-art, which the measure job retains.
// Run: gh workflow run CI --ref <branch> -f measure_script=scripts/measure/dashboard-art.ts
// Get: bun tools/run-files.ts <run id> dashboard-art --get, then copy the files over packages/dashboard.
import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dir, '..', '..'), WORLD = join(ROOT, 'vendor', 'rs-world');
const DASHBOARD = join(ROOT, 'packages', 'dashboard'), OUT = join(ROOT, '.practice', 'dashboard-art');
const PACK = join(ROOT, 'vendor', 'rs-sdk', 'server', 'engine', 'data', 'pack');
// The renderer: the public rs-world fork at a fixed commit.
const WORLD_REPO = 'https://github.com/Giftedx/rs-world.git', WORLD_COMMIT = '363a90d700823b017eb263a9e93951bd22dd4d44';

function run(cwd: string, ...cmd: string[]): void {
    console.log(`$ ${cmd.join(' ')}`);
    const p = Bun.spawnSync(cmd, { cwd, stdio: ['ignore', 'inherit', 'inherit'], windowsHide: true });
    if (p.exitCode !== 0) throw Error(`${cmd.slice(0, 3).join(' ')} ended with ${p.exitCode}`);
}

if (!existsSync(join(PACK, 'main_file_cache.dat'))) throw Error(`no engine pack at ${PACK}`);
if (!existsSync(WORLD)) {
    mkdirSync(WORLD, { recursive: true });
    run(WORLD, 'git', 'init', '-q');
    run(WORLD, 'git', 'fetch', '-q', '--depth', '1', WORLD_REPO, WORLD_COMMIT);
    run(WORLD, 'git', 'checkout', '-q', 'FETCH_HEAD');
    run(WORLD, 'bun', 'install', '--production', '--ignore-scripts', '--no-save');
}
run(WORLD, 'bun', 'scripts/sync-rs-sdk-cache.ts', '--pack', PACK, '--name', 'rs-sdk-289', '--revision', '289');

const tools = join(DASHBOARD, 'tools');
rmSync(join(DASHBOARD, 'map-squares'), { recursive: true, force: true });
run(ROOT, 'bun', join(tools, 'export-item-icons.ts'));
run(ROOT, 'bun', join(tools, 'export-npc-names.ts'));
run(WORLD, 'bun', join(tools, 'export-world-map.ts'));
run(WORLD, 'bun', join(tools, 'export-world-map.ts'), '--underground');

rmSync(OUT, { recursive: true, force: true });
for (const f of ['items.json', 'items.png', 'worldmap.png', 'index.html', 'map-squares', 'client-assets/npc-names.json']) {
    cpSync(join(DASHBOARD, f), join(OUT, f), { recursive: true });
}
console.log(`RESULT ok dashboard art in ${OUT}`);
