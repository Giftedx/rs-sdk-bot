import { afterEach, expect, test } from 'bun:test';
import { MAIN, SECRET_MARK, SECRET_RE } from './server/config';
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
        mainPlan: { source: 'packages/dashboard/haggis-plan.json', boards: [] },
        results: [{ at: now - 500, name: MAIN, ok: true, goal: 'haggis_1', text: 'ok' }],
        events: [{ at: now - 500, name: MAIN, text: 'Secret Haggis event' }],
        alerts: [{ name: MAIN, text: 'Secret Haggis2 alert' }],
        ...over,
    };
}

function maskOwnerJson(state: unknown): { json: string; tag: string } {
    const json = JSON.stringify(state).replace(SECRET_RE, SECRET_MARK);
    const tag = `W/"${Bun.hash(json.replace(/"now":\d+/, '"now":0')).toString(36)}"`;
    return { json, tag };
}

test('SECRET_RE masks Haggis, haggis_1, Haggis2, and MAIN_MARK case-insensitively without word-boundary bypass', () => {
    const samples = ['Haggis', 'haggis', 'haggis_1', 'Haggis2', 'prefix_HAGGIS_suffix', SECRET_MARK, '⟦main⟧'];
    for (const s of samples) {
        const masked = s.replace(SECRET_RE, SECRET_MARK);
        expect(masked).not.toMatch(/haggis/i);
        expect(masked).toContain(SECRET_MARK);
    }
    expect('haggis_1'.replace(SECRET_RE, SECRET_MARK)).toBe(`${SECRET_MARK}_1`);
    expect('Haggis2'.replace(SECRET_RE, SECRET_MARK)).toBe(`${SECRET_MARK}2`);
});

test('createFetchHandler projects non-loopback /api/state and /events through publicView while loopback keeps owner state', async () => {
    const baseLatest = getLatest();
    const { json: maskedBody, tag: ownerTag } = maskOwnerJson(sampleOwnerState());
    const fetch = createFetchHandler({
        current: () => maskedBody,
        getLatest: () => ({ ...baseLatest, at: Date.now(), json: maskedBody, tag: ownerTag }),
        maybeScanProcs: () => {},
        scanProcs: async () => {},
    });

    const loopbackServer = { requestIP: () => ({ address: '127.0.0.1' }) };
    const remoteServer = { requestIP: () => ({ address: '192.168.1.50' }) };
    const missingIpServer = { requestIP: () => null };

    // Loopback /api/state retains full owner state and masks Haggis variants
    const localRes = await fetch(new Request('http://127.0.0.1:3100/api/state'), loopbackServer);
    expect(localRes.status).toBe(200);
    const localText = await localRes.text();
    expect(localText).not.toMatch(/haggis/i);
    const localJson = JSON.parse(localText);
    expect(localJson.bots.find((b: any) => b.name === 'Worker').bank).toHaveLength(1);
    expect(localJson.bots.some((b: any) => b.name === SECRET_MARK)).toBe(true);
    expect(localJson.requests).toHaveLength(1);
    expect(localJson.prs).toHaveLength(1);
    expect(localJson.sys.procs).toHaveLength(1);
    expect(localRes.headers.get('etag')).toBe(ownerTag);

    // Loopback ETag 304 works on ownerTag
    const local304 = await fetch(new Request('http://127.0.0.1:3100/api/state', { headers: { 'if-none-match': ownerTag } }), loopbackServer);
    expect(local304.status).toBe(304);

    // Non-loopback /api/state strips Haggis, haggis_1, MAIN_MARK, bots[].bank, requests, prs, sys.procs
    for (const srv of [remoteServer, missingIpServer]) {
        const pubRes = await fetch(new Request('http://192.168.1.10:3100/api/state'), srv);
        expect(pubRes.status).toBe(200);
        const pubText = await pubRes.text();
        expect(pubText).not.toMatch(/haggis/i);
        expect(pubText).not.toContain(SECRET_MARK);
        const pubJson = JSON.parse(pubText);
        expect(pubJson.hosted?.kind).toBe('public');
        expect(pubJson.bots.map((b: any) => b.name)).toEqual(['Worker']);
        expect(pubJson.bots[0].bank).toBeUndefined();
        expect(pubJson.requests).toBeUndefined();
        expect(pubJson.prs).toBeUndefined();
        expect(pubJson.sys).toBeUndefined();
        expect(pubJson.mainPlan).toBeUndefined();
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
    expect(remoteChunk).not.toMatch(/haggis/i);
    expect(remoteChunk).not.toContain(SECRET_MARK);
    const remoteEvent = JSON.parse(remoteChunk.replace(/^data: /, '').trim());
    expect(remoteEvent.hosted?.kind).toBe('public');
    expect(remoteEvent.bots.map((b: any) => b.name)).toEqual(['Worker']);
    expect(remoteEvent.bots[0].bank).toBeUndefined();
    expect(remoteEvent.requests).toBeUndefined();
    expect(remoteEvent.prs).toBeUndefined();
    expect(remoteEvent.sys).toBeUndefined();
});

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

    const tick1 = maskOwnerJson(sampleOwnerState());
    latest.broadcast(tick1.json, tick1.tag);

    expect(localFrames).toHaveLength(1);
    expect(publicFrames).toHaveLength(1);
    const localPayload1 = JSON.parse(localFrames[0]!.replace(/^data: /, '').trim());
    const pubPayload1 = JSON.parse(publicFrames[0]!.replace(/^data: /, '').trim());
    expect(localPayload1.requests).toHaveLength(1);
    expect(pubPayload1.requests).toBeUndefined();
    expect(pubPayload1.bots[0].bank).toBeUndefined();
    expect(publicFrames[0]).not.toMatch(/haggis/i);
    expect(publicFrames[0]).not.toContain(SECRET_MARK);

    // Tick 2: only private fields change (prs, requests, sys.procs, Worker bank) -> loopback gets full update, public gets unchanged ping
    const tick2 = maskOwnerJson(sampleOwnerState({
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

    // Tick 3: if a public-projected field unexpectedly contains SECRET_MARK, public broadcast fails closed
    const badTick = maskOwnerJson(sampleOwnerState({
        bots: [{ name: 'Worker', server: 'rs-sdk-demo.fly.dev', at: Date.now(), inWorld: true, action: 'helping Haggis' }],
    }));
    latest.broadcast(badTick.json, badTick.tag);
    expect(localFrames).toHaveLength(3);
    expect(publicFrames).toHaveLength(2);
});

test('non-loopback /api/state and /events fail closed with 503 if publicView rejects leaked secret', async () => {
    const baseLatest = getLatest();
    const { json: badBody, tag } = maskOwnerJson(sampleOwnerState({
        bots: [{ name: 'Worker', server: 'rs-sdk-demo.fly.dev', at: Date.now(), inWorld: true, action: 'helping Haggis' }],
    }));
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
    const { json: maskedBody, tag: ownerTag } = maskOwnerJson(sampleOwnerState());
    const fetch = createFetchHandler({
        current: () => maskedBody,
        getLatest: () => ({ ...baseLatest, at: Date.now(), json: maskedBody, tag: ownerTag }),
        maybeScanProcs: () => {},
        scanProcs: async () => {},
    });
    const loopbackServer = { requestIP: () => ({ address: '127.0.0.1' }) };

    for (const path of ['/api/reveal', '/api/hidden-names', '/api/death-recap?name=Worker']) {
        const res = await fetch(new Request(`http://evil.example:3100${path}`), loopbackServer);
        expect(res.status).toBe(403);
        expect(await res.text()).not.toContain(MAIN);
    }
    const reveal = await fetch(new Request('http://127.0.0.1:3100/api/reveal'), loopbackServer);
    expect(reveal.status).toBe(200);
    expect(await reveal.text()).toBe(MAIN);
    expect((await fetch(new Request('http://localhost:3100/api/reveal'), loopbackServer)).status).toBe(200);

    const stateRes = await fetch(new Request('http://evil.example:3100/api/state'), loopbackServer);
    expect(stateRes.status).toBe(200);
    const stateText = await stateRes.text();
    expect(stateText).not.toContain(SECRET_MARK);
    const stateJson = JSON.parse(stateText);
    expect(stateJson.hosted?.kind).toBe('public');
    expect(stateJson.bots[0].bank).toBeUndefined();
    expect(stateRes.headers.get('etag')).not.toBe(ownerTag);

    const sseRes = await fetch(new Request('http://evil.example:3100/events'), loopbackServer);
    const reader = sseRes.body!.getReader();
    const first = String((await reader.read()).value);
    await reader.cancel();
    expect(first).not.toContain(SECRET_MARK);
    expect(first).toContain('"public"');

    const timing = await fetch(new Request('http://evil.example:3100/api/viewer-timing', { method: 'POST', headers: { origin: 'http://evil.example:3100', 'content-type': 'application/json' }, body: '{"ms":1}' }), loopbackServer);
    expect(timing.status).toBe(403);
});

test('/api/player refuses cross-site requests before queueing a lookup', async () => {
    const fetch = createFetchHandler({ maybeScanProcs: () => {}, scanProcs: async () => {} });
    const loopbackServer = { requestIP: () => ({ address: '127.0.0.1' }) };
    const crossSite = await fetch(new Request('http://127.0.0.1:3100/api/player?name=Worker', { headers: { 'sec-fetch-site': 'cross-site' } }), loopbackServer);
    expect(crossSite.status).toBe(403);
    const foreignOrigin = await fetch(new Request('http://127.0.0.1:3100/api/player?name=Worker', { headers: { origin: 'http://evil.example' } }), loopbackServer);
    expect(foreignOrigin.status).toBe(403);
});

test('the dashboard page forbids framing by other origins', async () => {
    const fetch = createFetchHandler({ maybeScanProcs: () => {}, scanProcs: async () => {} });
    const res = await fetch(new Request('http://127.0.0.1:3100/'), { requestIP: () => ({ address: '127.0.0.1' }) });
    expect(res.headers.get('content-security-policy')).toContain("frame-ancestors 'self'");
    expect(res.headers.get('x-frame-options')).toBe('SAMEORIGIN');
});
