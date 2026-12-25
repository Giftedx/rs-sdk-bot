import { afterEach, expect, test } from 'bun:test';
import { constants, gunzipSync } from 'node:zlib';
import { MAIN } from './server/config';
import { createFetchHandler } from './server/routes';
import { clients, getLatest } from './server/state';

const addedControllers: ReadableStreamDefaultController[] = [];

afterEach(() => {
    for (const c of addedControllers.splice(0)) {
        clients.delete(c);
        try { c.close(); } catch { /* already closed */ }
    }
});

function sampleOwnerState(over: Record<string, unknown> = {}, now = 1_700_000_000_000) {
    return {
        now,
        world: { players: 12, connected: true },
        worldPlayers: 12,
        bots: [
            {
                name: MAIN,
                server: 'rs-sdk-demo.fly.dev',
                at: now - 1000,
                inWorld: true,
                skills: [{ name: 'Attack', level: 99 }],
                bank: [{ id: 995, name: 'Coins', count: 500_000 }],
                inventory: [{ id: 385, name: 'Shark', count: 1 }],
            },
            {
                name: 'Worker',
                server: 'rs-sdk-demo.fly.dev',
                at: now - 1000,
                inWorld: true,
                skills: [{ name: 'Fishing', level: 80 }],
                bank: [{ id: 995, name: 'Coins', count: 123_456 }],
                inventory: [{ id: 385, name: 'Shark', count: 2 }],
            },
            {
                name: 'PracticeBot',
                practice: true,
                at: now - 1000,
                skills: [{ name: 'Mining', level: 50 }],
            },
        ],
        boards: [{ board: 'Attack', top: { name: MAIN, rank: 1, level: 99 }, best: { name: MAIN, rank: 1, level: 99 } }],
        rivals: [{ board: 'Attack', ours: { name: MAIN, rank: 1 }, rows: [{ name: MAIN, rank: 1, fleet: true }, { name: 'Worker', rank: 2, fleet: true }] }],
        roster: [[MAIN, 3200, 3200, 0, 126], ['Worker', 3100, 3100, 0, 50]],
        requests: [{ id: 'req-1', text: 'Move Haggis to haggis_1 spot' }],
        prs: [{ number: 1, title: 'Fix Haggis2 route', headRefName: 'fix/haggis_1-route' }],
        sys: { freeGB: 12, totalGB: 32, procs: [{ pid: 42, script: 'haggis_1.ts', mb: 512, accounts: [MAIN] }] },
        results: [{ at: now - 500, name: MAIN, ok: true, goal: 'haggis_1', text: 'ok' }],
        events: [{ at: now - 500, name: MAIN, text: 'Secret Haggis event' }],
        alerts: [{ name: MAIN, text: 'Secret Haggis2 alert' }],
        ...over,
    };
}

function ownerJson(state: unknown): { json: string; tag: string } {
    const json = JSON.stringify(state);
    const tag = `W/"${Bun.hash(json.replace(/"now":\d+/, '"now":0')).toString(36)}"`;
    return { json, tag };
}

test('/api/state, /api/our-names and the public view name Haggis and IronHaggis verbatim', async () => {
    const baseLatest = getLatest();
    const { json, tag } = ownerJson(sampleOwnerState({ bots: [
        { name: MAIN, server: 'rs-sdk-demo.fly.dev', at: 1_699_999_999_000, inWorld: true, skills: [{ name: 'Attack', level: 99 }] },
        { name: 'IronHaggis', server: 'rs-sdk-demo.fly.dev', at: 1_699_999_999_000, inWorld: true, skills: [{ name: 'Mining', level: 60 }] },
    ] }));
    const fetch = createFetchHandler({
        current: () => json,
        getLatest: () => ({ ...baseLatest, at: Date.now(), json, tag }),
        maybeScanProcs: () => {},
        scanProcs: async () => {},
    });
    const local = JSON.parse(await (await fetch(new Request('http://127.0.0.1:3100/api/state'), { requestIP: () => ({ address: '127.0.0.1' }) })).text());
    expect(local.bots.map((b: any) => b.name)).toEqual(['Haggis', 'IronHaggis']);
    expect(local.alerts[0].text).toBe('Secret Haggis2 alert');
    const pubText = await (await fetch(new Request('http://192.168.1.10:3100/api/state'), { requestIP: () => ({ address: '192.168.1.50' }) })).text();
    expect(pubText).not.toContain('⟦');
    expect(JSON.parse(pubText).bots.map((b: any) => b.name)).toEqual(['Haggis', 'IronHaggis']);
});

test('createFetchHandler projects non-loopback /api/state and /events through publicView while loopback keeps owner state', async () => {
    const baseLatest = getLatest();
    const { json: maskedBody, tag: ownerTag } = ownerJson(sampleOwnerState());
    const fetch = createFetchHandler({
        current: () => maskedBody,
        getLatest: () => ({ ...baseLatest, at: Date.now(), json: maskedBody, tag: ownerTag }),
        maybeScanProcs: () => {},
        scanProcs: async () => {},
    });

    const loopbackServer = { requestIP: () => ({ address: '127.0.0.1' }) };
    const remoteServer = { requestIP: () => ({ address: '192.168.1.50' }) };
    const missingIpServer = { requestIP: () => null };

    // Loopback /api/state retains full owner state
    const localRes = await fetch(new Request('http://127.0.0.1:3100/api/state'), loopbackServer);
    expect(localRes.status).toBe(200);
    const localText = await localRes.text();
    const localJson = JSON.parse(localText);
    expect(localJson.bots.find((b: any) => b.name === 'Worker').bank).toHaveLength(1);
    expect(localJson.bots.some((b: any) => b.name === MAIN)).toBe(true);
    expect(localJson.requests).toHaveLength(1);
    expect(localJson.prs).toHaveLength(1);
    expect(localJson.sys.procs).toHaveLength(1);
    expect(localRes.headers.get('etag')).toBe(ownerTag);

    // Loopback ETag 304 works on ownerTag
    const local304 = await fetch(new Request('http://127.0.0.1:3100/api/state', { headers: { 'if-none-match': ownerTag } }), loopbackServer);
    expect(local304.status).toBe(304);

    // Non-loopback /api/state strips bots[].bank, requests, prs, sys.procs and practice bots
    for (const srv of [remoteServer, missingIpServer]) {
        const pubRes = await fetch(new Request('http://192.168.1.10:3100/api/state'), srv);
        expect(pubRes.status).toBe(200);
        const pubText = await pubRes.text();
        const pubJson = JSON.parse(pubText);
        expect(pubJson.hosted?.kind).toBe('public');
        expect(pubJson.bots.map((b: any) => b.name)).toEqual([MAIN, 'Worker']);
        expect(pubJson.bots.every((b: any) => b.bank === undefined)).toBe(true);
        expect(pubJson.requests).toBeUndefined();
        expect(pubJson.prs).toBeUndefined();
        expect(pubJson.sys).toBeUndefined();
        const pubTag = pubRes.headers.get('etag');
        expect(pubTag).toBeTruthy();
        expect(pubTag).not.toBe(ownerTag);

        // Sending ownerTag to non-loopback must NOT match
        const ownerTagTry = await fetch(new Request('http://192.168.1.10:3100/api/state', { headers: { 'if-none-match': ownerTag } }), srv);
        expect(ownerTagTry.status).toBe(200);
        const pub304 = await fetch(new Request('http://192.168.1.10:3100/api/state', { headers: { 'if-none-match': pubTag! } }), srv);
        expect(pub304.status).toBe(304);
    }

    // SSE /events loopback vs non-loopback
    const readSseChunk = async (res: Response) => {
        const reader = res.body!.getReader();
        const { value } = await reader.read();
        await reader.cancel();
        return typeof value === 'string' ? value : new TextDecoder().decode(value);
    };
    const localSseRes = await fetch(new Request('http://127.0.0.1:3100/events'), loopbackServer);
    expect(localSseRes.status).toBe(200);
    const localChunk = await readSseChunk(localSseRes);
    const localEvent = JSON.parse(localChunk.replace(/^data: /, '').trim());
    expect(localEvent.requests).toHaveLength(1);
    expect(localEvent.prs).toHaveLength(1);
    expect(localEvent.sys.procs).toHaveLength(1);
    expect(localEvent.bots.find((b: any) => b.name === 'Worker').bank).toHaveLength(1);

    const remoteSseRes = await fetch(new Request('http://192.168.1.10:3100/events'), remoteServer);
    expect(remoteSseRes.status).toBe(200);
    const remoteChunk = await readSseChunk(remoteSseRes);
    const remoteEvent = JSON.parse(remoteChunk.replace(/^data: /, '').trim());
    expect(remoteEvent.hosted?.kind).toBe('public');
    expect(remoteEvent.bots.map((b: any) => b.name)).toEqual([MAIN, 'Worker']);
    expect(remoteEvent.bots.every((b: any) => b.bank === undefined)).toBe(true);
    expect(remoteEvent.requests).toBeUndefined();
    expect(remoteEvent.prs).toBeUndefined();
    expect(remoteEvent.sys).toBeUndefined();
});

test('the local shell serves the hosted theme and its inventory and tab backgrounds', async () => {
    const handler = createFetchHandler();
    const get = (path: string) => handler(new Request('http://127.0.0.1:3100/' + path), { requestIP: () => ({ address: '127.0.0.1' }) });
    const page = await (await get('')).text();
    expect(page.match(/href="runelite-chrome\.css"/g)).toHaveLength(1);
    expect(page.indexOf('runelite-chrome.css')).toBeGreaterThan(page.indexOf('operations.css'));
    const theme = await get('runelite-chrome.css');
    expect(theme.headers.get('content-type')).toContain('text/css');
    const css = await theme.text();
    for (const name of ['invback.png', 'redstone2.png', 'chatback.png']) {
        expect(css).toContain('client-assets/' + name);
        const image = await get('client-assets/' + name);
        expect(image.status).toBe(200);
        expect(image.headers.get('content-type')).toContain('image/png');
    }
});

test('map index lists only shipped tiles', async () => {
    const handler = createFetchHandler();
    const res = await handler(new Request('http://127.0.0.1:3100/map-squares/index.json'), { requestIP: () => ({ address: '127.0.0.1' }) });
    const keys = await res.json();
    expect(keys).toContain('51_154');
    expect(keys).not.toContain('51_153');
});

test('gzip sends complete SSE frames before close and cancels the source on disconnect', async () => {
    const { json, tag } = ownerJson(sampleOwnerState());
    const active = new Set<ReadableStreamDefaultController>();
    const handler = createFetchHandler({
        clients: active,
        getLatest: () => ({ ...getLatest(), at: Date.now(), json, tag }),
        scanProcs: async () => {},
    });
    const open = (encoding: string) => handler(new Request('http://127.0.0.1:3100/events', {
        headers: { 'Accept-Encoding': encoding },
    }), { requestIP: () => ({ address: '127.0.0.1' }) });
    const plain = await open('br, gzip;q=0.0, *');
    expect(plain.headers.get('content-encoding')).toBeNull();
    await plain.body!.cancel();
    const response = await open('br, GZip;q=1');
    expect(response.headers.get('content-encoding')).toBe('gzip');
    expect(response.headers.get('vary')).toBe('Accept-Encoding');
    const reader = response.body!.getReader();
    const chunks: Uint8Array[] = [];
    const readUntil = async (expected: string) => {
        let text = '';
        while (text.length < expected.length) {
            const chunk = await reader.read();
            if (chunk.done) throw Error('early stream end');
            chunks.push(chunk.value);
            text = gunzipSync(Buffer.concat(chunks), { finishFlush: constants.Z_SYNC_FLUSH }).toString();
        }
        expect(text).toBe(expected);
    };
    const first = 'data: ' + json + '\n\n', next = 'data: {"unchanged":true}\n\n';
    await readUntil(first);
    for (const client of active) client.enqueue(next);
    await readUntil(first + next);
    await reader.cancel();
    await Bun.sleep(0);
    expect(active.size).toBe(0);
}, 3000);

test('SSE broadcast separates loopback and public tags and never leaks private state changes to public clients', () => {
    const latest = getLatest();
    const localFrames: string[] = [];
    const publicFrames: string[] = [];
    const localCtrl = { desiredSize: 1, enqueue: (chunk: string) => localFrames.push(chunk), close: () => {} } as unknown as ReadableStreamDefaultController;
    const publicCtrl = { desiredSize: 1, enqueue: (chunk: string) => publicFrames.push(chunk), close: () => {} } as unknown as ReadableStreamDefaultController;

    addedControllers.push(localCtrl, publicCtrl);
    clients.add(localCtrl);
    clients.add(publicCtrl);
    latest.publicClients.add(publicCtrl);

    const tick1 = ownerJson(sampleOwnerState());
    latest.broadcast(tick1.json, tick1.tag);

    expect(localFrames).toHaveLength(1);
    expect(publicFrames).toHaveLength(1);
    const localPayload1 = JSON.parse(localFrames[0]!.replace(/^data: /, '').trim());
    const pubPayload1 = JSON.parse(publicFrames[0]!.replace(/^data: /, '').trim());
    expect(localPayload1.requests).toHaveLength(1);
    expect(pubPayload1.requests).toBeUndefined();
    expect(pubPayload1.bots[0].bank).toBeUndefined();

    // Tick 2: only private fields change (prs, requests, sys.procs, Worker bank) -> loopback gets full update, public gets unchanged ping
    const tick2 = ownerJson(sampleOwnerState({
        requests: [{ id: 'req-2', text: 'New private request' }],
        prs: [{ number: 2, title: 'Another PR' }],
        sys: { freeGB: 10, totalGB: 32, procs: [{ pid: 99, script: 'secret.ts', mb: 200, accounts: [] }] },
    }));
    latest.broadcast(tick2.json, tick2.tag);

    expect(localFrames).toHaveLength(2);
    expect(publicFrames).toHaveLength(2);
    const localPayload2 = JSON.parse(localFrames[1]!.replace(/^data: /, '').trim());
    const pubPayload2 = JSON.parse(publicFrames[1]!.replace(/^data: /, '').trim());
    expect(localPayload2.requests[0].id).toBe('req-2');
    expect(pubPayload2.unchanged).toBe(true);
    expect(pubPayload2.tag).not.toBe(tick2.tag);

    // Tick 3: a public field that names the main account goes out to public clients like any other change
    const namedTick = ownerJson(sampleOwnerState({
        bots: [{ name: 'Worker', server: 'rs-sdk-demo.fly.dev', at: Date.now(), inWorld: true, action: 'helping Haggis' }],
    }));
    latest.broadcast(namedTick.json, namedTick.tag);
    expect(localFrames).toHaveLength(3);
    expect(publicFrames).toHaveLength(3);
    expect(publicFrames[2]).toContain('helping Haggis');
});

test('non-loopback /api/state and /events fail closed with 503 if the public projection fails', async () => {
    const baseLatest = getLatest();
    const badBody = '{not json', tag = 'W/"bad"';
    const fetch = createFetchHandler({
        current: () => badBody,
        getLatest: () => ({ ...baseLatest, at: Date.now(), json: badBody, tag }),
        maybeScanProcs: () => {},
        scanProcs: async () => {},
    });
    const remoteServer = { requestIP: () => ({ address: '192.168.1.50' }) };

    const stateRes = await fetch(new Request('http://192.168.1.50:3100/api/state'), remoteServer);
    expect(stateRes.status).toBe(503);
    expect(await stateRes.text()).toBe('public state unavailable');

    const sseRes = await fetch(new Request('http://192.168.1.50:3100/events'), remoteServer);
    expect(sseRes.status).toBe(503);
    expect(await sseRes.text()).toBe('public state unavailable');
});

test('a loopback peer under a foreign Host (DNS rebinding) gets the public view, not owner-only routes', async () => {
    const baseLatest = getLatest();
    const { json: maskedBody, tag: ownerTag } = ownerJson(sampleOwnerState());
    const fetch = createFetchHandler({
        current: () => maskedBody,
        getLatest: () => ({ ...baseLatest, at: Date.now(), json: maskedBody, tag: ownerTag }),
        maybeScanProcs: () => {},
        scanProcs: async () => {},
    });
    const loopbackServer = { requestIP: () => ({ address: '127.0.0.1' }) };

    const recap = await fetch(new Request('http://evil.example:3100/api/death-recap?name=Worker'), loopbackServer);
    expect(recap.status).toBe(403);

    const stateRes = await fetch(new Request('http://evil.example:3100/api/state'), loopbackServer);
    expect(stateRes.status).toBe(200);
    const stateText = await stateRes.text();
    const stateJson = JSON.parse(stateText);
    expect(stateJson.hosted?.kind).toBe('public');
    expect(stateJson.bots[0].bank).toBeUndefined();
    expect(stateRes.headers.get('etag')).not.toBe(ownerTag);

    const sseRes = await fetch(new Request('http://evil.example:3100/events'), loopbackServer);
    const reader = sseRes.body!.getReader();
    const first = String((await reader.read()).value);
    await reader.cancel();
    expect(first).toContain('"public"');

    const post = await fetch(new Request('http://evil.example:3100/api/control', { method: 'POST', headers: { origin: 'http://evil.example:3100', 'content-type': 'application/json' }, body: '{}' }), loopbackServer);
    expect(post.status).toBe(403);
});

test('/api/player refuses cross-site requests before queueing a lookup', async () => {
    const fetch = createFetchHandler({ maybeScanProcs: () => {}, scanProcs: async () => {} });
    const loopbackServer = { requestIP: () => ({ address: '127.0.0.1' }) };
    const crossSite = await fetch(new Request('http://127.0.0.1:3100/api/player?name=Worker', { headers: { 'sec-fetch-site': 'cross-site' } }), loopbackServer);
    expect(crossSite.status).toBe(403);
    const foreignOrigin = await fetch(new Request('http://127.0.0.1:3100/api/player?name=Worker', { headers: { origin: 'http://evil.example' } }), loopbackServer);
    expect(foreignOrigin.status).toBe(403);
});

test('the dashboard page and the 3D viewer forbid framing by other origins', async () => {
    const fetch = createFetchHandler({ maybeScanProcs: () => {}, scanProcs: async () => {} });
    const res = await fetch(new Request('http://127.0.0.1:3100/'), { requestIP: () => ({ address: '127.0.0.1' }) });
    expect(res.headers.get('content-security-policy')).toContain("frame-ancestors 'self'");
    expect(res.headers.get('x-frame-options')).toBe('SAMEORIGIN');
    for (const path of ['/viewer/?client=1', '/static/js/none.js', '/race.js', '/none']) {
        const other = await fetch(new Request('http://127.0.0.1:3100' + path), { requestIP: () => ({ address: '127.0.0.1' }) });
        expect(other.headers.get('content-security-policy')).toBe("frame-ancestors 'self'");
    }
});

test('the server hides its errors, refuses a wrong method and lets only its own scripts run', async () => {
    const from = { requestIP: () => ({ address: '127.0.0.1' }) }, base = 'http://127.0.0.1:3100';
    const broken = createFetchHandler({ current: () => { throw Error('secret F:/path/file.ts'); } });
    const quiet = console.error;
    console.error = () => {};
    try {
        const res = await broken(new Request(base + '/api/state'), from);
        expect(res.status).toBe(500);
        expect(await res.text()).not.toMatch(/secret|file\.ts/);
    } finally { console.error = quiet; }
    const handler = createFetchHandler();
    // Bun hands a request with a bad Host over with a path as its URL.
    expect((await handler({ url: '/api/state', method: 'GET', headers: new Headers() } as Request, from)).status).toBe(400);
    for (const method of ['DELETE', 'PUT', 'POST']) expect((await handler(new Request(base + '/api/state', { method }), from)).status).toBe(405);
    const page = await handler(new Request(base + '/'), from), csp = page.headers.get('content-security-policy')!;
    expect(csp).toMatch(/^script-src 'self' 'sha256-[^']+'; object-src 'none'; base-uri 'none'/);
    expect(csp).not.toMatch(/unsafe|https?:/);
    const html = await page.text();
    expect(html.match(/<script>/g)).toHaveLength(1);
    // The page asks no other site for a file, so it works offline and tells nobody that it is open.
    expect(html).not.toMatch(/<(?:link|script|img)[^>]+(?:href|src)="https?:/);
    for (const path of ['/', '/race.js', '/client-assets/none.png', '/api/our-names']) expect((await handler(new Request(base + path), from)).headers.get('x-content-type-options')).toBe('nosniff');
    expect((await handler(new Request(base + '/api/our-names'), from)).headers.get('cross-origin-resource-policy')).toBe('cross-origin');
});
