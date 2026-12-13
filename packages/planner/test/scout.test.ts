import { test, expect } from 'bun:test';
import { parseBoard, boardGaps, observeProfile, fetchBoard } from '../src/scout';
import { parseScoutArgs } from '../src/scout-cli';

test('a fresh Ironman profile keeps the account separator', async () => {
    const args = parseScoutArgs(['--fresh-account=Iron_Test']);
    expect(args.freshAccounts).toEqual(['iron_test']);
    const request = (async (url: string) => {
        expect(String(url)).toContain('/hiscores/player/iron_test?profile=main');
        return new Response('Player "iron_test" not found.', { status: 404 });
    }) as typeof fetch;
    expect((await observeProfile('https://rs-sdk-demo.fly.dev', args.freshAccounts[0]!, request)).status).toBe(404);
    expect(() => parseScoutArgs(['--fresh-account=Iron_'])).toThrow();
});

const span = (t: number, s: string) => `<span title="${t.toLocaleString()} ticks" style="font-variant-numeric: tabular-nums">${s}</span>`;
const PAGE = `<html><body><table><tr>
<td>1<br>
2<br>
</td><td><a href="/hiscores/player/stunbaron?profile=main" class="c">stunbaron</a><br>
<a href="/hiscores/player/claudefable5?profile=main" class="c">claudefable5</a><br>
</td><td>99<br>
98<br>
</td><td>${span(35912, '2h 59m 33s')}<br>
${span(670400, '55h 52m 00s')}<br>
</td></tr></table></body></html>`;

test('parseBoard reads rank, name, level and exact ticks from the title attribute', () => {
    expect(parseBoard(PAGE)).toEqual([
        { rank: 1, name: 'stunbaron', level: 99, ticks: 35912 },
        { rank: 2, name: 'claudefable5', level: 98, ticks: 670400 },
    ]);
});

test('target snapshots require a readable leader and explicit matching tick units', () => {
    const normalized = PAGE.replaceAll(' ticks"', ' ticks normalized to 400 ms per tick"');
    expect(parseBoard(normalized, 400)).toEqual(parseBoard(PAGE));
    expect(() => parseBoard(PAGE, 400)).toThrow('400 ms');
    expect(() => parseBoard(normalized.replace('400 ms', '300 ms'), 400)).toThrow('400 ms');
    expect(() => parseBoard(normalized.replace('>1<br>', '>2<br>'), 400)).toThrow('leader');
    expect(() => parseBoard('<html>Board unavailable</html>', 400)).toThrow('leader');
});
test('boardGaps ranks boards by how much faster our plan is than the current #1', () => {
    const gaps = boardGaps([
        { board: 'fishing', leader: { rank: 1, name: 'a', level: 99, ticks: 20_000 }, ourTicks: 10_000 },
        { board: 'mining', leader: { rank: 1, name: 'b', level: 99, ticks: 9_000 }, ourTicks: 10_000 },
        { board: 'cooking', leader: null, ourTicks: 5_000 },
    ]);
    expect(gaps.map(g => [g.board, g.winnable, g.marginTicks])).toEqual([
        ['cooking', true, Infinity],
        ['fishing', true, 10_000],
        ['mining', false, -1_000],
    ]);
});


test('profile freshness observes the exact lowercase account and rejects a generic 404', async () => {
    const base='https://rs-sdk-demo.fly.dev', url='https://rs-sdk.maxbittker.com/hiscores/player/shaftshooter?profile=main';
    const request=(body:string,status:number)=>(async (input:unknown,init:RequestInit)=>{
        expect(input).toBe(url);
        expect(init.redirect).toBe('error');
        return new Response(body,{status});
    }) as typeof fetch;
    expect(await observeProfile(base,'Shaftshooter',request('Player "shaftshooter" not found.',404)))
        .toMatchObject({name:'shaftshooter',status:404});
    expect(await observeProfile(base,'Shaftshooter',request('profile',200))).toMatchObject({status:200});
    await expect(observeProfile(base,'Shaftshooter',request('Not Found',404))).rejects.toThrow('invalid 404');
    expect(base).toBe('https://rs-sdk-demo.fly.dev');
});

test('public board fetch dials the canonical demo while custom bases and the supplied identity stay intact',async()=>{
 const original=globalThis.fetch,urls:string[]=[];
 globalThis.fetch=(async input=>{urls.push(String(input));return new Response(PAGE);}) as typeof fetch;
 try{
  const bases=['https://rs-sdk-demo.fly.dev','http://localhost:8888','https://custom.example:7443','https://rs-sdk-demo.fly.dev:443'];
  for(const base of bases)await fetchBoard(base,0);
  expect(urls).toEqual(['https://rs-sdk.maxbittker.com/hiscores?category=0&profile=main',
   ...bases.slice(1).map(base=>base+'/hiscores?category=0&profile=main')]);
  expect(bases[0]).toBe('https://rs-sdk-demo.fly.dev');
 }finally{globalThis.fetch=original;}
});
