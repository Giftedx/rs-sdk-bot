import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { createHash } from 'node:crypto';
import { Duplex } from 'node:stream';
import { constants, createGzip } from 'node:zlib';
import { isLocalRequest } from '../collection';
import { deathRecap } from '../death-recap';
import { createOperatorControl } from '../operator-control';
import { reviewedLocalViewer, viewerAssetRoute, viewerBridgeSource, viewerEntry } from '../viewer';
import { lookupView } from '../world-view';
import { nameplateNames, playerKey } from '../player-name';
import { isLocalServer } from '../../core/src/localserver';
import { gameDialAddress } from '../../core/src/websocket-proxy';
import { dashboardDir, shellFiles, DEMO, getMapBytes, liveAccounts, PAGE_FILE, remoteNames, root } from './config';
import { gearCatalogResponse } from './market';
import { clients, current, FIRST_STATE_MAX_AGE_MS, getLatest, maybeScanProcs, scanProcs, viewerTimings } from './state';
import { lookupPlayer, recapCache, roster, world } from './world';

const operatorControl=createOperatorControl({root,readOnly:process.env.DASH_READ_ONLY==='1'});

// The page embeds the rs-world viewer (COEP require-corp); credentialless keeps Google Fonts loadable.
const ISO = { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'credentialless' };
// The page holds the operator command nonce, so no other origin may frame it (clickjacking).
// It also shows names and chat of other players, so only the page's own files and its one inline script may run.
let pageHeadersCache: { mtimeMs: number; size: number; headers: Record<string, string> } | null = null;
function pageHeaders(): Record<string, string> {
    const st = statSync(PAGE_FILE);
    if (!pageHeadersCache || pageHeadersCache.mtimeMs !== st.mtimeMs || pageHeadersCache.size !== st.size) {
        // The browser hashes a script after it turns each CRLF into LF.
        const html = readFileSync(PAGE_FILE, 'utf8').replace(/\r\n?/g, '\n');
        const hashes = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => `'sha256-${createHash('sha256').update(m[1]!).digest('base64')}'`);
        pageHeadersCache = { mtimeMs: st.mtimeMs, size: st.size, headers: { ...ISO, 'X-Frame-Options': 'SAMEORIGIN', 'content-type': 'text/html;charset=utf-8',
            'Content-Security-Policy': `script-src 'self' ${hashes.join(' ')}; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'self'` } };
    }
    return pageHeadersCache.headers;
}
const POST_ROUTES = new Set(['/api/control', '/api/viewer-timing']);
const SAFE_HEADERS = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'cross-origin-resource-policy': 'same-origin' };
function safe(res: Response): Response {
    for (const [name, value] of Object.entries(SAFE_HEADERS)) if (!res.headers.has(name)) res.headers.set(name, value);
    return res;
}
function failed(e: unknown): Response {
    console.error(`dashboard request failed: ${e instanceof Error ? e.stack ?? e.message : String(e)}`);
    return safe(new Response('The dashboard server could not answer. Its log has the reason.', { status: 500 }));
}
// DASH_VIEWER_ROOT names another rs-world folder (build/ and caches/), for a server whose pin differs from the build in root.
const viewerRoot=resolve(process.env.DASH_VIEWER_ROOT??join(root,'vendor','rs-world')),viewerBuild=join(viewerRoot,'build'),viewerCaches=join(viewerRoot,'caches');
const VIEWER_ISO={...ISO,'Cross-Origin-Embedder-Policy':'require-corp','Cross-Origin-Resource-Policy':'same-origin'};
const SHELL_ASSETS = new Set(shellFiles.map(name => '/' + name));
const LOOPBACK_ONLY_ROUTES = new Set(['/api/death-recap']);
const CLIENT_JSON_ASSETS = new Set(['npc-names.json','item-stats.json','item-list.json','resources.json','multiway.json','skill-actions.json','pk-kits.json','agility.json','npc-spawns.json','npc-hunt.json','map-icons.json','item-sources.json','npc-drops.json','item-bonuses.json','spellbook.json','quest-rewards.json','item-alch.json','cooking.json','quest-reqs.json','thieving.json','gather-chance.json','runecraft.json','npc-defence.json','npc-loot.json','weapon-speed.json']);
let viewerStaticReal: string | null = null;
let viewerCachesReal: string | null = null;
let mapSquaresIndexCache: { mtimeMs: number; json: string } | null = null;

let manifestCache: { mtimeMs: number; size: number; valid: boolean; entry: { main: string; css: string } | null } | null = null;
function viewerAvailable() {
    try {
        const manifestPath = join(viewerBuild, 'asset-manifest.json');
        const st = statSync(manifestPath);
        let parsed = manifestCache;
        if (!parsed || parsed.mtimeMs !== st.mtimeMs || parsed.size !== st.size) {
            const text = readFileSync(manifestPath, 'utf8');
            const valid = reviewedLocalViewer(createHash('sha256').update(text).digest('hex').toUpperCase());
            const entry = valid ? viewerEntry(text) : null;
            parsed = { mtimeMs: st.mtimeMs, size: st.size, valid, entry };
            manifestCache = parsed;
        }
        if (!parsed.valid || !parsed.entry) return false;
        return existsSync(join(viewerBuild, 'index.html')) && existsSync(join(viewerCaches, 'caches.json'))
            && existsSync(join(viewerBuild, parsed.entry.main.slice(1))) && existsSync(join(viewerBuild, parsed.entry.css.slice(1)));
    } catch { return false; }
}
let viewerIndexCache: { mtimeMs: number; size: number; standard: string; client: string } | null = null;
function viewerIndexHtml(clientMode: boolean): string {
    const indexPath = join(viewerBuild, 'index.html');
    const st = statSync(indexPath);
    if (!viewerIndexCache || viewerIndexCache.mtimeMs !== st.mtimeMs || viewerIndexCache.size !== st.size) {
        const base = readFileSync(indexPath, 'utf8').replace(/<script\s+src="\/coi-serviceworker\.js"><\/script>/, '');
        viewerIndexCache = {
            mtimeMs: st.mtimeMs,
            size: st.size,
            standard: base.replace('<head>', '<head><script src="/api/viewer-bridge.js"></script>'),
            client: base.replace('<head>', '<head><script src="/api/viewer-bridge.js"></script><link rel="stylesheet" href="/client-viewer.css">'),
        };
    }
    return clientMode ? viewerIndexCache.client : viewerIndexCache.standard;
}
function viewerAsset(pathname:string):Response|null {
    const route=viewerAssetRoute(pathname);
    if(route===null)return null;
    if(route==='bad')return new Response('bad viewer path',{status:400});
    const isStatic=route.root==='static';
    const base=isStatic?join(viewerBuild,'static'):viewerCaches;
    try {
        let realBase=isStatic?viewerStaticReal:viewerCachesReal;
        if(!realBase){
            realBase=realpathSync(base);
            if(isStatic)viewerStaticReal=realBase;else viewerCachesReal=realBase;
        }
        const file=realpathSync(resolve(base,route.relative));
        if(!file.startsWith(realBase+sep)||!statSync(file).isFile())return new Response('not found',{status:404});
        return new Response(Bun.file(file),{headers:{...VIEWER_ISO,'cache-control':isStatic?'public,max-age=3600':'no-cache'}});
    }catch{return new Response('not found',{status:404});}
}

function acceptsGzip(req: Request) {
    return req.headers.get('accept-encoding')?.split(',').some(part => {
        const match = /^gzip(?:\s*;\s*q=(0(?:\.\d{0,3})?|1(?:\.0{0,3})?))?$/i.exec(part.trim());
        return match && (match[1] === undefined || Number(match[1]) > 0);
    });
}

export type FetchHandlerDeps = {
    clients?: typeof clients;
    current?: typeof current;
    getLatest?: typeof getLatest;
    maybeScanProcs?: typeof maybeScanProcs;
    scanProcs?: typeof scanProcs;
};

export function createFetchHandler(deps: FetchHandlerDeps = {}) {
    const stateClients = deps.clients ?? clients;
    const readCurrent = deps.current ?? current;
    const readLatest = deps.getLatest ?? getLatest;
    const checkProcs = deps.maybeScanProcs ?? maybeScanProcs;
    const triggerProcs = deps.scanProcs ?? scanProcs;
    type Peer = { requestIP: (req: Request) => { address: string } | null };
    return function fetch(req: Request, server: Peer): Response | Promise<Response> {
        const url = URL.parse(req.url);
        if (!url) return safe(new Response('bad request', { status: 400 }));
        if (req.method !== 'GET' && req.method !== 'HEAD' && !POST_ROUTES.has(url.pathname)) return safe(new Response('method not allowed', { status: 405, headers: { allow: 'GET, HEAD' } }));
        try {
            const res = route(req, url, server);
            return res instanceof Response ? safe(res) : res.then(safe, failed);
        } catch (e) { return failed(e); }
    };
    function route(req: Request, url: URL, server: Peer): Response | Promise<Response> {
        // Owner-only data needs a loopback peer and a local Host (DNS rebinding sends a foreign Host from 127.0.0.1).
        const local = isLocalRequest(req, server.requestIP(req)?.address ?? '');
        if(url.pathname==='/api/control')return operatorControl(req,server.requestIP(req)?.address??'');
        if(url.pathname==='/RUNELITE-LICENSE.txt')return new Response(Bun.file(join(dashboardDir,'RUNELITE-LICENSE.txt')),{headers:{'content-type':'text/plain;charset=utf-8'}});
        if (SHELL_ASSETS.has(url.pathname)) return new Response(Bun.file(join(dashboardDir, url.pathname.slice(1))), { headers: { 'content-type': url.pathname.endsWith('.css') ? 'text/css' : 'text/javascript', 'cache-control': 'no-store' } });
        if (url.pathname === '/items.json') {
            const file = Bun.file(join(dashboardDir, 'items.json'));
            const tag = `W/"${file.size.toString(36)}-${Math.floor(file.lastModified).toString(36)}"`;
            if (req.headers.get('if-none-match') === tag) return new Response(null, { status: 304, headers: { etag: tag, 'cache-control': 'public,max-age=86400' } });
            return new Response(file, { headers: { 'content-type': 'application/json', etag: tag, 'cache-control': 'public,max-age=86400' } });
        }
        if(url.pathname.startsWith('/client-assets/')) {
            const name=url.pathname.slice('/client-assets/'.length);
            if(!CLIENT_JSON_ASSETS.has(name)&&!/^[a-zA-Z0-9_-]+\.(png|ttf|txt)$/.test(name))return new Response('Invalid asset',{status:400});
            const assetPath=join(dashboardDir,'client-assets',name);
            if(typeof existsSync==='function'&&!existsSync(assetPath))return new Response('not found',{status:404});
            const file=Bun.file(assetPath);
            // A data file changes with each page round (a new field, a new skill); the browser asks again each time and
            // gets a 304 when it is the same (a weak ETag of its size and time). Images and fonts keep the hour.
            if(!name.endsWith('.json'))return new Response(file,{headers:{'cache-control':'public,max-age=3600'}});
            const tag=`W/"${file.size.toString(36)}-${Math.floor(file.lastModified).toString(36)}"`;
            if(url.searchParams.has('v')){if(req.headers.get('if-none-match')===tag)return new Response(null,{status:304,headers:{etag:tag,'cache-control':'public,max-age=86400'}});return new Response(file,{headers:{etag:tag,'cache-control':'public,max-age=86400'}});}
            if(req.headers.get('if-none-match')===tag)return new Response(null,{status:304,headers:{etag:tag,'cache-control':'no-cache'}});
            return new Response(file,{headers:{etag:tag,'cache-control':'no-cache'}});
        }
        if (url.pathname === '/api/player') {
            const name = url.searchParams.get('name') ?? '';
            // Only the dashboard page asks; a cross-site page must not queue outbound hiscore fetches.
            const site = req.headers.get('sec-fetch-site'), origin = req.headers.get('origin');
            if ((site && site !== 'same-origin' && site !== 'none') || (origin && origin !== url.origin)) return new Response('forbidden', { status: 403 });
            if (!/^[A-Za-z0-9_ -]{1,12}$/.test(name)) return Response.json({ error: 'a player name is 1-12 letters, digits, spaces, - or _' }, { status: 400 });
            return lookupPlayer(name).then(hit => hit ? Response.json(lookupView(name, hit.rows, hit.at, roster.get(playerKey(name)), Date.now(), hit.worn, hit.wornAt, world.connected ? world.tickAt : null, hit.ironman ?? null)) : Response.json({error:'Player service unavailable; try again'},{status:502}));
        }
        if (url.pathname === '/api/viewer-health') {const available=viewerAvailable();return Response.json({available,url:'/viewer/?live='+encodeURIComponent(gameDialAddress(DEMO.replace(/^http/,'ws')+'/worldfeed')),reason:available?null:'Reviewed 3D viewer assets/cache are unavailable or the build version is unsupported; 2D remains available.'},{headers:{'cache-control':'no-store'}});}
        if(url.pathname==='/api/viewer-bridge.js')return viewerAvailable()?new Response(viewerBridgeSource(),{headers:{...VIEWER_ISO,'content-type':'text/javascript;charset=utf-8','cache-control':'no-store'}}):new Response('Unsupported viewer build',{status:503});
        if(url.pathname==='/viewer'||url.pathname==='/viewer/') {
            if(!viewerAvailable())return new Response('3D viewer assets unavailable',{status:503});
            // Native isolation headers replace this root-scoped service worker;
            // the viewer must not install a worker over the dashboard itself.
            return new Response(viewerIndexHtml(url.searchParams.get('client')==='1'),{headers:{...VIEWER_ISO,'content-type':'text/html;charset=utf-8','cache-control':'no-store'}});
        }
        const asset=viewerAsset(url.pathname);if(asset)return asset;
        // The page relays the 3D viewer's follow-change timings (time until the destination is loaded).
        if (url.pathname === '/api/viewer-timing' && req.method === 'POST') {
            if (!local) return new Response('forbidden', { status: 403 });
            const origin = req.headers.get('origin');
            if (!origin || origin !== url.origin) return new Response('forbidden', { status: 403 });
            if (!req.headers.get('content-type')?.toLowerCase().startsWith('application/json')) return new Response('unsupported media type', { status: 415 });
            return req.text().then((raw) => {
                if (raw.length > 4096) return new Response('too large', { status: 413 });
                const t = JSON.parse(raw) as any;
                const nn = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.trunc(v) : 0;
                if (t && typeof t.ms === 'number' && Number.isFinite(t.ms) && t.ms >= 0) {
                    viewerTimings.unshift({ at: Date.now(), mode: String(t.mode ?? '').slice(0, 24), ms: t.ms, tiles: nn(t.tiles), frames: nn(t.frames), blankFrames: nn(t.blankFrames), holdFrames: nn(t.holdFrames) });
                    viewerTimings.length = Math.min(viewerTimings.length, 40);
                }
                return new Response('ok');
            }).catch(() => new Response('bad', { status: 400 }));
        }
        if (url.pathname === '/api/state') {
            if (local) checkProcs();
            const body = readCurrent();
            const latest = readLatest();
            if (!local) {
                try {
                    const pub = latest.publicState(body);
                    if (pub.tag && req.headers.get('if-none-match') === pub.tag) {
                        return new Response(null, { status: 304, headers: { etag: pub.tag, 'cache-control': 'no-cache' } });
                    }
                    return new Response(pub.json, { headers: { 'content-type': 'application/json', ...(pub.tag ? { etag: pub.tag, 'cache-control': 'no-cache' } : {}) } });
                } catch {
                    return new Response('public state unavailable', { status: 503, headers: { 'cache-control': 'no-store' } });
                }
            }
            const tag = latest.tag;
            if (tag && req.headers.get('if-none-match') === tag) return new Response(null, { status: 304, headers: { etag: tag, 'cache-control': 'no-cache' } });
            return new Response(body, { headers: { 'content-type': 'application/json', ...(tag ? { etag: tag, 'cache-control': 'no-cache' } : {}) } });
        }
        // Our live accounts, for the viewer's gold nameplates.
        if (url.pathname === '/api/our-names') return Response.json(nameplateNames([...liveAccounts(), ...remoteNames()]), { headers: { 'access-control-allow-origin': 'http://localhost:3000', 'cross-origin-resource-policy': 'cross-origin', 'cache-control': 'no-store' } });
        if (LOOPBACK_ONLY_ROUTES.has(url.pathname) && !local) return new Response('forbidden', { status: 403 });
        // Death recap: the newest death in the account's tick records, read when the page asks, kept for 30 s.
        if (url.pathname === '/api/death-recap') {
            const name = url.searchParams.get('name') ?? '';
            if (!/^[A-Za-z0-9_ -]{1,12}$/.test(name)) return Response.json({ error: 'not available' }, { status: 404 });
            const key = name.toLowerCase(), hit = recapCache.get(key);
            if (hit && Date.now() - hit.at < 30_000) return Response.json({ recap: hit.recap });
            return Promise.resolve(deathRecap(root, name, 8, srv => isLocalServer(srv) ? null : world.tickMs)).then((recap) => {
                recapCache.delete(key);
                recapCache.set(key, { at: Date.now(), recap });
                if (recapCache.size > 256) {
                    const oldest = recapCache.keys().next().value;
                    if (oldest !== undefined) recapCache.delete(oldest);
                }
                return Response.json({ recap });
            });
        }
        if (url.pathname === '/api/gear-catalog') {
            const { body, tag } = gearCatalogResponse();
            if (req.headers.get('if-none-match') === tag) return new Response(null, { status: 304, headers: { etag: tag, 'cache-control': 'no-cache' } });
            return new Response(body, { headers: { 'content-type': 'application/json', etag: tag, 'cache-control': 'no-cache' } });
        }
        if (url.pathname === '/api/map') {
            const mapBytes = getMapBytes();
            return mapBytes ? new Response(mapBytes, { headers: { 'content-type': 'application/octet-stream' } }) : new Response('building', { status: 503 });
        }
        if (url.pathname === '/events') {
            let me: ReadableStreamDefaultController;
            const latest = readLatest();
            const rawBody = latest.json && Date.now() - latest.at < FIRST_STATE_MAX_AGE_MS ? latest.json : readCurrent();
            const active = readLatest();
            let initialBody = rawBody;
            let initialTag = active.tag;
            if (!local) {
                try {
                    const pub = active.publicState(rawBody);
                    initialBody = pub.json;
                    initialTag = pub.tag;
                } catch {
                    return new Response('public state unavailable', { status: 503, headers: { 'cache-control': 'no-store' } });
                }
            }
            const stream = new ReadableStream({
                start(c) {
                    me = c;
                    if (!local) active.publicClients.add(c);
                    else if (url.searchParams.get('delta') === '2') active.deltaClients.add(c);
                    stateClients.add(c);
                    if (local && stateClients.size === 1) void triggerProcs();
                    c.enqueue(`data: ${initialBody}\n\n`);
                    if (initialTag) active.tags.set(c, initialTag);
                },
                cancel() { stateClients.delete(me); },
            });
            const headers = new Headers({ 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive', vary: 'Accept-Encoding' });
            if (!acceptsGzip(req)) return new Response(stream, { headers });
            // Flush each event, including short heartbeats. Pipe cancellation removes the client.
            const gzip = createGzip({ level: 1, flush: constants.Z_SYNC_FLUSH });
            headers.set('content-encoding', 'gzip');
            // Node and the browser declare different overloads for the same Web Streams reader.
            const pair = Duplex.toWeb(gzip) as unknown as ReadableWritablePair<Uint8Array, string>;
            return new Response(stream.pipeThrough(pair), { headers });
        }
        if (url.pathname === '/map-squares/index.json') {
            const dir = join(dashboardDir, 'map-squares');
            if (!existsSync(dir)) return new Response('[]', { headers: { 'content-type': 'application/json', 'cache-control': 'no-cache' } });
            const mtimeMs = statSync(dir).mtimeMs;
            if (!mapSquaresIndexCache || mapSquaresIndexCache.mtimeMs !== mtimeMs) {
                const names = readdirSync(dir).filter(n => /^\d{1,3}_\d{1,3}\.png$/.test(n)).map(n => n.slice(0,-4));
                mapSquaresIndexCache = { mtimeMs, json: JSON.stringify(names) };
            }
            return new Response(mapSquaresIndexCache.json, { headers: { 'content-type': 'application/json', 'cache-control': 'no-cache' } });
        }
        if (url.pathname === '/items.png') return new Response(Bun.file(join(dashboardDir, 'items.png')), { headers: { 'content-type': 'image/png', 'cache-control': 'max-age=86400' } });
        if (/^\/map-squares\/\d{1,3}_\d{1,3}\.png$/.test(url.pathname)) { const file = join(dashboardDir, 'map-squares', url.pathname.slice(13)); return existsSync(file) ? new Response(Bun.file(file), { headers: { 'content-type': 'image/png', 'cache-control': 'max-age=86400' } }) : new Response('no square', { status: 404 }); }
        // The game's map art (packages/dashboard/tools/export-world-map.ts); absent, the page keeps the collision map.
        if (url.pathname === '/worldmap.png') { const file = join(dashboardDir, 'worldmap.png'); return existsSync(file) ? new Response(Bun.file(file), { headers: { 'content-type': 'image/png', 'cache-control': 'max-age=86400' } }) : new Response('no world map', { status: 404 }); }
        if (url.pathname === '/' || url.pathname === '/index.html') return new Response(Bun.file(PAGE_FILE), { headers: pageHeaders() });
        return new Response('not found', { status: 404 });
    }
}
