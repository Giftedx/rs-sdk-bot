// Screenshot a page with the installed Edge over the DevTools protocol (no extra packages).
// Usage: bun tools/shot.ts <url> <out.png> [width=1600] [height=1200] [waitMs=4000]
import { existsSync, writeFileSync } from 'node:fs';

/** The time limit of one picture. A page that never loads or draws must not hold the caller. */
const LIMIT_MS = 90_000;

export interface ShotArgs {
    url: string;
    out: string;
    width: number;
    height: number;
    waitMs: number;
}

export function parseShotArgs(argv: readonly string[]): ShotArgs {
    const [url, out, wArg, hArg, waitArg, extra] = argv;
    if (!url || !out || extra !== undefined) {
        throw new Error('usage: bun tools/shot.ts <url> <out.png> [width=1600] [height=1200] [waitMs=4000]');
    }
    let parsedUrl: URL;
    try {
        parsedUrl = new URL(url);
    } catch {
        throw new Error(`shot: invalid url: ${url}`);
    }
    if (!['http:', 'https:', 'file:'].includes(parsedUrl.protocol)) {
        throw new Error(`shot: unsupported url protocol: ${parsedUrl.protocol}`);
    }
    if (!out.trim()) throw new Error('shot: output path must not be empty');
    const width = Number(wArg ?? 1600), height = Number(hArg ?? 1200), waitMs = Number(waitArg ?? 4000);
    if (!Number.isSafeInteger(width) || width <= 0) throw new Error(`shot: invalid width: ${wArg}`);
    if (!Number.isSafeInteger(height) || height <= 0) throw new Error(`shot: invalid height: ${hArg}`);
    if (!Number.isSafeInteger(waitMs) || waitMs < 0) throw new Error(`shot: invalid waitMs: ${waitArg}`);
    return { url: parsedUrl.toString(), out, width, height, waitMs };
}

if (import.meta.main) {
    if (process.argv.slice(2).some(a => a === '--help' || a === '-h')) {
        console.log('Saves a picture of a web page. It stops after 90 s and names the step that did not end.\nUsage: bun tools/shot.ts <url> <out.png> [width=1600] [height=1200] [waitMs=4000]');
        process.exit(0);
    }
    let args: ShotArgs;
    try {
        args = parseShotArgs(process.argv.slice(2));
    } catch (err) {
        console.error(err instanceof Error ? err.message : String(err));
        process.exit(2);
    }
    const { url, out, width: W, height: H, waitMs: WAIT } = args;
    const EDGE = process.env.SHOT_EDGE ?? 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
    if (!existsSync(EDGE)) {
        console.error(`shot: Edge binary not found at ${EDGE}`);
        process.exit(2);
    }
    const port = 9300 + Math.floor(Math.random() * 500);
    Bun.spawn([EDGE, '--headless=new', '--disable-gpu', `--remote-debugging-port=${port}`, `--user-data-dir=${process.env.TEMP}\\shot-${port}`, `--window-size=${W},${H}`, 'about:blank'], { stdout: 'ignore', stderr: 'ignore', windowsHide: true });
    // The spawned msedge.exe is only a launcher: it starts the real browser and exits, so killing its pid or tree misses
    // the browser (seen: 11-16 headless Edge processes left after shots, about 70% CPU). Every exit path kills
    // each Edge process that uses this shot's own profile folder.
    // One pass can miss children Edge starts while it is being killed (seen: 9 left after a shot), so repeat until the
    // query finds none, at most 5 passes.
    const killTree = () => {
        for (let pass = 0; pass < 5; pass++) {
            try {
                const r = Bun.spawnSync(['powershell', '-NoProfile', '-Command',
                    `$p = Get-CimInstance Win32_Process -Filter "Name='msedge.exe'" | Where-Object { $_.CommandLine -match 'shot-${port}' }; $p | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }; @($p).Count`],
                    { stdout: 'pipe', stderr: 'ignore', windowsHide: true });
                if (Number(r.stdout.toString().trim()) === 0) return;
            } catch { return; }
            Bun.sleepSync(500);
        }
    };
    for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(sig, () => { killTree(); process.exit(1); });
    let step = 'start of Edge';
    setTimeout(() => { console.error(`shot: stopped after ${LIMIT_MS / 1000} s in the step "${step}"`); killTree(); process.exit(1); }, LIMIT_MS);
    try {
        let wsUrl = '';
        for (let i = 0; i < 150 && !wsUrl; i++) {
            await Bun.sleep(200);
            try { const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json() as any[]; wsUrl = list.find(t => t.type === 'page')?.webSocketDebuggerUrl ?? ''; } catch { /* not up yet */ }
        }
        if (!wsUrl) throw new Error('shot: Edge started, but it opened no page to draw on in 30 s');
        step = 'connection to Edge';
        const ws = new WebSocket(wsUrl);
        await new Promise(r => (ws.onopen = r));
        let id = 0;
        const pending = new Map<number, (v: any) => void>();
        ws.onmessage = e => { const m = JSON.parse(String(e.data)); if (m.id && pending.has(m.id)) { pending.get(m.id)!(m.result); pending.delete(m.id); } };
        const call = (method: string, params: object = {}) => new Promise<any>(r => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
        step = 'page size';
        await call('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
        step = `load of ${url}`;
        await call('Page.navigate', { url });
        step = `wait of ${WAIT} ms for the page to draw`;
        await Bun.sleep(WAIT);
        step = 'picture of the page';
        const shot = await call('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
        writeFileSync(out, Buffer.from(shot.data, 'base64'));
        console.log(`shot ${out}`);
        ws.close();
    } finally { killTree(); }
    process.exit(0);
}
