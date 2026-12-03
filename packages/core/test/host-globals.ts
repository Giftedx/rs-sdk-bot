// runHost marks its process as a bot host through two globals. A test file that runs the host shares its process with
// the other files of a CI shard, where those globals would switch status.ts to the asynchronous hosted-pool writer
// and session-lifecycle.ts, route-query.ts and shop-shelf.ts to their hosted paths. This hook puts them back as the
// file found them.
import { afterAll } from 'bun:test';

const HOST_GLOBALS = ['__rsBotHost', '__rsBotHostCurrent'] as const;

export function restoreHostGlobalsAfterAll(): void {
    const g = globalThis as Record<string, unknown>;
    const before = HOST_GLOBALS.map(key => [key, Object.hasOwn(g, key), g[key]] as const);
    afterAll(() => {
        for (const [key, had, value] of before) {
            if (had) g[key] = value;
            else delete g[key];
        }
    });
}
