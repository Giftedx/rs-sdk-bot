import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { localFrame } from './server/state/local-frame';
import { clients, getLatest } from './server/state';
import { createFetchHandler } from './server/routes';

test('field patches preserve JSON semantics across changes, omissions, Unicode and deletions', () => {
    const state = { now: 1, pageVersion: 7, bots: [{ name: 'A', items: 'x'.repeat(500) }], obsolete: true, data: ['🌊'], count: 128 };
    const a = localFrame(state);
    expect(a.index.json).toBe(JSON.stringify(state));
    expect(a.patch).toBe('');
    const next = { ...state, now: 2, count: 129, obsolete: undefined, more: null };
    const b = localFrame(next, a.index);
    expect(b.index.json).toBe(JSON.stringify(next));
    expect(JSON.parse(b.patch)).toEqual({ patch: { now: 2, count: 129, more: null }, remove: ['obsolete'] });
    const c = localFrame({ ...next, data: ['🌈'] }, b.index);
    expect(JSON.parse(c.patch)).toEqual({ patch: { data: ['🌈'] }, remove: [] });
    expect(localFrame({ now: 8 }, c.index).patch).toBe('');
});

test('only a loopback opt-in client receives a patch and a slow reader gets a complete resync', async () => {
    const current = getLatest();
    const state = { now: 1, bots: [], requests: ['private'] };
    const json = JSON.stringify(state);
    const handler = createFetchHandler({current: () => json, getLatest: () => ({...current, at: Date.now(), json, tag: 'a'}), scanProcs: async () => {}});
    for (const [ip, path, delta] of [['127.0.0.1','/events?delta=1',true],['127.0.0.1','/events',false],['192.168.1.2','/events?delta=1',false]] as const) {
        const response = await handler(new Request('http://127.0.0.1:3100' + path), {requestIP: () => ({address: ip})});
        const reader = response.body!.getReader();
        const read = async () => JSON.parse(String((await reader.read()).value).slice(6));
        try {
            expect((await read()).bots).toEqual([]);
            const patch = JSON.stringify({patch: {now: 2, requests: ['private']}, remove: []});
            current.broadcast(JSON.stringify({...state, now: 2}), 'b', patch, 'a');
            const second = await read();
            expect(!!second.patch).toBe(delta);
            if (ip !== '127.0.0.1') expect(JSON.stringify(second)).not.toContain('private');
            if (!delta) continue;
            current.broadcast(json, 'c', patch, 'b');
            current.broadcast(json, 'd', patch, 'c');
            expect((await read()).patch).toBeDefined();
            current.broadcast(json, 'e', patch, 'd');
            expect(await read()).toEqual(state);
            for (let i = 0; i < 17; i++) current.broadcast(json, String(i));
            expect(clients.size).toBe(0);
        } finally { await reader.cancel(); }
    }
});

test('local streams stop when hidden and resume with fresh data, without accepting late events', () => {
    const html = readFileSync(new URL('./index.html',import.meta.url),'utf8');
    const start = html.indexOf("if(STATIC)fetch('/api/state')");
    const code = html.slice(start, html.indexOf('</script>',start));
    const sources: any[] = [], seen: any[] = [];
    let visibility = () => {};
    const env = {STATIC:false, window:{}, document:{hidden:false, addEventListener:(_:string,f:()=>void)=>{visibility=f;}},
        setInterval:()=>{}, EventSource:class {
            closed=false;
            constructor(public url:string){sources.push(this);}
            close(){this.closed=true;}
        },receive:(j:any)=>{seen.push({...j}); j.bots=[];}};
    new Function(...Object.keys(env),'let connected=true;'+code)(...Object.values(env));
    const send=(s:any,j:any)=>s.onmessage({data:JSON.stringify(j)});
    const first=sources[0];
    expect(first.url).toBe('/events?delta=1');
    send(first,{now:1,bots:[1],old:true});
    send(first,{patch:{now:2},remove:['old']});
    expect(seen[1].old).toBeUndefined();
    expect(seen[1].bots).toEqual([1]);
    env.document.hidden=true;visibility();expect(first.closed).toBeTrue();
    send(first,{now:3});
    env.document.hidden=false;visibility();visibility();
    expect(sources.length).toBe(2);
    send(sources[1],{now:4,bots:[2]});
    expect(seen.map(s=>s.now)).toEqual([1,2,4]);
});

test('a covered viewer slows only after readiness and restores its normal limit on reveal',()=>{
    const source=readFileSync(new URL('./client-shell.js',import.meta.url),'utf8');
    const code=source.slice(source.indexOf('  let viewerBudget='),source.indexOf('  window.atlasViewerBudget='));
    const sent:number[]=[];
    const frame={offsetWidth:354,offsetHeight:800,contentWindow:{postMessage:({fps}:any)=>sent.push(fps)}};
    const env={mode:'3d',VIEWER:{state:'loading',origin:'local'},$:()=>frame,document:{hidden:false},
        plugin:{offsetWidth:354,offsetHeight:800,getAttribute:()=> 'false'}, narrowViewport:{matches:true}};
    const sync=new Function(...Object.keys(env),code+';return syncViewerBudget;')(...Object.values(env));
    sync();expect(sent).toEqual([]);
    env.VIEWER.state='ready';sync(true);sync();
    frame.offsetWidth=440;sync();
    env.document.hidden=true;sync();env.document.hidden=false;sync();
    expect(sent).toEqual([1,20,1,20]);
});
