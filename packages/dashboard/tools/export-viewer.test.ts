import { expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import vm from 'node:vm';
import { VIEWER_FEATURES, VIEWER_MANIFEST_SHA256, checkViewerBundle, reviewedLocalViewer, viewerEntry } from '../viewer';
import { dropSourceMaps, earlyCacheScript, hostedIndex, hostedScript, hostedStyle } from './export-viewer';

test('the hosted viewer keeps no source map beside a script or a style', () => {
    const viewer = mkdtempSync(join(tmpdir(), 'viewer-maps-'));
    try {
        for (const [dir, files] of [['js', ['main.1.js', 'main.1.js.map', '29.2.chunk.js.map']], ['css', ['main.3.css', 'main.3.css.map']]] as const) {
            mkdirSync(join(viewer, 'static', dir), { recursive: true });
            for (const f of files) writeFileSync(join(viewer, 'static', dir, f), '');
        }
        dropSourceMaps(viewer);
        expect(readdirSync(join(viewer, 'static', 'js'))).toEqual(['main.1.js']);
        expect(readdirSync(join(viewer, 'static', 'css'))).toEqual(['main.3.css']);
    } finally { rmSync(viewer, { recursive: true, force: true }); }
});

const POLICY = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'"/>`;
test('the hosted viewer index loads relative files, the bridge first, and no service worker', () => {
    const html = hostedIndex('<!doctype html><html><head>' + POLICY + '<script src="/coi-serviceworker.js"></script><link rel="icon" href="/favicon.ico"/><script defer="defer" src="/static/js/main.0123abcd.js"></script><link href="/static/css/main.4567cdef.css" rel="stylesheet"></head></html>');
    expect(html).not.toContain('coi-serviceworker');
    expect(html).toContain('<head><script src="bridge.js"></script><link rel="stylesheet" href="client-viewer.css">');
    expect(html).toContain('src="static/js/main.0123abcd.js"');expect(html).toContain('href="favicon.ico"');
    expect(() => hostedIndex('<head>' + POLICY + '<script src="/coi-serviceworker.js"></script><script src="/other.js"></script>')).toThrow('absolute path');
});
test('a viewer index without a content policy stops the export', () => {
    const html = (policy: string) => '<head><meta charset="utf-8"/>' + policy + '<script src="/coi-serviceworker.js"></script></head>';
    expect(hostedIndex(html(POLICY))).toContain('<meta charset="utf-8"/>' + POLICY);
    for (const policy of ['', POLICY.replace("'none'", '*'), POLICY.replace('Content-Security-Policy', 'Content-Security-Policy-Report-Only')]) expect(() => hostedIndex(html(policy))).toThrow('no content policy');
    // A script of the build before the policy runs without it.
    expect(() => hostedIndex(html('<script src="/static/js/a.js"></script>' + POLICY))).toThrow('no content policy');
});
test('the early cache script follows the bridge, fetches only files the browser store lacks, and refuses unsafe names', async () => {
    const script = earlyCacheScript('rs-sdk-289', ['main_file_cache.dat', 'main_file_cache.idx0']);
    const html = hostedIndex('<!doctype html><html><head>' + POLICY + '<script src="/coi-serviceworker.js"></script><script defer="defer" src="/static/js/main.0123abcd.js"></script></head></html>', script);
    expect(html).toContain('<head><script src="bridge.js"></script><link rel="stylesheet" href="client-viewer.css"><script>(async()=>');
    expect(() => earlyCacheScript('a"b', [])).toThrow('unsafe');
    expect(() => earlyCacheScript('ok', ['../x'])).toThrow('unsafe');
    // Run the script body with a store that already holds the .dat file: only the index file is fetched.
    const prevPrefetch = (globalThis as any).__atlasCachePrefetch;
    try {
        delete (globalThis as any).__atlasCachePrefetch;
        const fetched: string[] = [], opened: string[] = [], stored: string[] = [];
        const body = script.slice('<script>'.length, -'</script>'.length);
        const run = new Function('document', 'caches', 'fetch', `return ${body}`);
        await run(
            { baseURI: 'https://example.test/site/viewer/' },
            { open: async (n: string) => { opened.push(n); return { match: async (u: string) => u.endsWith('.dat') ? {} : undefined, put: async (u: string) => { stored.push(u); } }; } },
            (u: string) => { fetched.push(u); return Promise.resolve({ ok: true, status: 200, headers: new Headers() }); }
        );
        expect(opened).toEqual(['rs-sdk-289']);
        expect(fetched).toEqual(['/site/viewer/caches/rs-sdk-289/main_file_cache.idx0']);
        await Promise.all([...(globalThis as any).__atlasCachePrefetch.files.values()]);
        expect(stored).toEqual(['/site/viewer/caches/rs-sdk-289/main_file_cache.idx0']);

        // Shared __atlasCachePrefetch suppresses duplicate fetches across reloads or parent shim prefetch.
        fetched.length = 0; stored.length = 0;
        await run(
            { baseURI: 'https://example.test/site/viewer/' },
            { open: async () => ({ match: async (u: string) => u.endsWith('.dat') ? {} : undefined, put: async (u: string) => { stored.push(u); } }) },
            (u: string) => { fetched.push(u); return Promise.resolve({ ok: true, status: 200, headers: new Headers() }); }
        );
        expect(fetched).toEqual([]);
        expect(stored).toEqual([]);

        // A sibling in-flight entry already registered in __atlasCachePrefetch.files is skipped even on a cold cache.
        (globalThis as any).__atlasCachePrefetch.files.set('/site/viewer/caches/rs-sdk-289/main_file_cache.dat', Promise.resolve(true));
        fetched.length = 0; stored.length = 0;
        await run(
            { baseURI: 'https://example.test/site/viewer/' },
            { open: async () => ({ match: async () => undefined, put: async (u: string) => { stored.push(u); } }) },
            (u: string) => { fetched.push(u); return Promise.resolve({ ok: true, status: 200, headers: new Headers() }); }
        );
        expect(fetched).toEqual([]);
        expect(stored).toEqual([]);

        // Partial (206 / Content-Range) responses are neither stored nor retained in files so CacheFiles.ts can resume them.
        (globalThis as any).__atlasCachePrefetch.files.clear();
        fetched.length = 0; stored.length = 0;
        let finishFetch!: (r: unknown) => void;
        const pendingFetch = new Promise(resolve => { finishFetch = resolve; });
        await run(
            { baseURI: 'https://example.test/site/viewer/' },
            { open: async () => ({ match: async () => undefined, put: async (u: string) => { stored.push(u); } }) },
            (u: string) => { fetched.push(u); return pendingFetch; }
        );
        expect((globalThis as any).__atlasCachePrefetch.files.size).toBe(2);
        finishFetch({ ok: true, status: 206, headers: new Headers({ 'Content-Range': 'bytes 0-10/20' }) });
        const partialResults = await Promise.all([...(globalThis as any).__atlasCachePrefetch.files.values()]);
        expect(partialResults).toEqual([false, false]);
        expect(fetched).toEqual(['/site/viewer/caches/rs-sdk-289/main_file_cache.dat', '/site/viewer/caches/rs-sdk-289/main_file_cache.idx0']);
        expect(stored).toEqual([]);
        expect((globalThis as any).__atlasCachePrefetch.files.size).toBe(0);

        // Cross-realm parent Map (as when shim.js runs in window.parent) is recognized by duck-typing and reused cleanly.
        const ParentMap = vm.runInNewContext('Map') as typeof Map;
        const crossFiles = new ParentMap<string, Promise<boolean>>([
            ['/site/viewer/caches/rs-sdk-289/main_file_cache.dat', Promise.resolve(true)],
            ['/site/viewer/caches/rs-sdk-289/main_file_cache.idx0', Promise.resolve(true)],
        ]);
        expect(crossFiles instanceof Map).toBe(false);
        fetched.length = 0; stored.length = 0;
        const iframeGlobal: any = {
            parent: { __atlasCachePrefetch: { ready: Promise.resolve(), files: crossFiles } },
            document: { baseURI: 'https://example.test/site/viewer/' },
            caches: { open: async () => ({ match: async () => undefined, put: async (u: string) => { stored.push(u); } }) },
            fetch: (u: string) => { fetched.push(u); return Promise.resolve({ ok: true, status: 200, headers: new Headers() }); },
            URL, Promise, Map,
        };
        await vm.runInNewContext(body, iframeGlobal);
        expect(iframeGlobal.__atlasCachePrefetch.files).toBe(crossFiles);
        expect(fetched).toEqual([]);
        expect(stored).toEqual([]);
    } finally {
        if (prevPrefetch === undefined) delete (globalThis as any).__atlasCachePrefetch;
        else (globalThis as any).__atlasCachePrefetch = prevPrefetch;
    }
});
// A main bundle in one short text: its two root paths and every feature the page drives.
const BUNDLE = 'x,n.p="/",y;const de="/caches/";a.renderPainted();b.renderPainted();' + VIEWER_FEATURES.map(f => f[1]).join(';');
test('only the two reviewed manifest hashes can serve a local viewer', () => {
    expect(reviewedLocalViewer(VIEWER_MANIFEST_SHA256)).toBe(true);
    expect(reviewedLocalViewer('11A2C030BCE161AAF5060B25EB243E7E3054AEDC2FDC4E695E124F0E7856AB02')).toBe(true);
    expect(reviewedLocalViewer('0'.repeat(64))).toBe(false);
});
test('a build without a feature the page drives stops the export, and the check names the feature', () => {
    expect(checkViewerBundle(BUNDLE)).toBe(BUNDLE);
    expect(() => hostedScript(true, BUNDLE.replace('b.renderPainted();', ''))).toThrow('painted bodies');
    for (const [what, text] of VIEWER_FEATURES) expect(() => checkViewerBundle(BUNDLE.replace(text, ''))).toThrow(what);
    expect(() => hostedScript(true, BUNDLE.replace('u_maxPlane', 'u_other'))).toThrow('floor limit in the shader');
    expect(() => hostedScript(true, BUNDLE.replace('setWarmTiles(', ''))).toThrow('prewarm message');
});
test('the entry names come from the build manifest', () => {
    expect(viewerEntry('{"files":{"main.js":"/static/js/main.0123abcd.js","main.css":"/static/css/main.4567cdef.css"}}')).toEqual({ main: '/static/js/main.0123abcd.js', css: '/static/css/main.4567cdef.css' });
    for (const bad of ['{}', '{"files":{"main.js":"/static/js/../x.js","main.css":"/static/css/a.css"}}', '{"files":{"main.js":"/other/main.js","main.css":"/static/css/a.css"}}'])
        expect(() => viewerEntry(bad)).toThrow();
});
// RS_WORLD_DIR names another rs-world checkout; the default is the one the dashboard serves.
test('the reviewed build holds every feature, takes the hosted paths and still parses', () => {
    const build = join(process.env.RS_WORLD_DIR ?? join(import.meta.dir, '..', '..', '..', 'vendor', 'rs-world'), 'build');
    if (!process.env.RS_WORLD_DIR && !existsSync(join(build, 'asset-manifest.json'))) return;
    const manifest = readFileSync(join(build, 'asset-manifest.json'), 'utf8');
    const hash = createHash('sha256').update(manifest).digest('hex').toUpperCase();
    if (!process.env.RS_WORLD_DIR && hash !== VIEWER_MANIFEST_SHA256) return;
    expect(hash).toBe(VIEWER_MANIFEST_SHA256);
    expect(hostedIndex(readFileSync(join(build, 'index.html'), 'utf8'))).not.toContain('unsafe');
    const main = hostedScript(true, readFileSync(join(build, viewerEntry(manifest).main.slice(1)), 'utf8'));
    expect(() => new Function(main)).not.toThrow();
    expect(main).not.toMatch(/="\/caches\/"|\.p="\/"/);
});
test('a path of the build machine in a script stops the export', () => {
    for (const main of [true, false]) expect(() => hostedScript(main, BUNDLE + ';x="file:///C:/build/node_modules/a/b.js"')).toThrow('Local file URL');
});
test('script public paths follow where the page and the worker are served; fonts stay beside the styles', () => {
    const main = hostedScript(true, BUNDLE);
    expect(main).toStartWith('x,n.p=new URL(".",document.baseURI).pathname,y;const de=new URL("caches/",document.baseURI).pathname;');
    expect(hostedScript(true, BUNDLE.replace('n.p=', 'r.p=').replace('de=', 'ue='))).toStartWith('x,r.p=new URL(".",document.baseURI).pathname,y;const ue=new URL("caches/",document.baseURI).pathname;');
    expect(() => hostedScript(true, 'n.p="/"')).toThrow('cache path');
    expect(() => hostedScript(true, BUNDLE + ';n.p="/"')).toThrow('main public path');
    expect(hostedScript(false, '},i.p="/",')).toBe('},i.p=new URL("../../",self.location.href).pathname,');
    expect(hostedStyle('src:url(/static/media/RuneScape-Bold-12.ttf)')).toBe('src:url(../media/RuneScape-Bold-12.ttf)');
});
