import {expect,test} from 'bun:test';
import {readFileSync} from 'node:fs';

const source=readFileSync(new URL('./operations.js',import.meta.url),'utf8');
const cut=(from:string,to:string)=>{const a=source.indexOf(from),b=source.indexOf(to,a);if(a<0||b<0)throw new Error(`missing ${from}`);return source.slice(a,b);};
const code=cut(' const button=',' const tasks=')+cut(' const title=',' const jobButton=')+cut(' function page(',' // A side that has said nothing')+cut(' const span=',' const some=')+cut(' const more=',' const fact=')+cut(' // How far each goal is',' function leasesCard(')+cut(' const pluginNames=','\n');
const now=1_800_000_000_000;
const goals=(progress:any,typed='')=>new Function('S','E','isOwner','observedAt','lateBy','ago','nf','body',`${code};return goals();`)
 ({now,objectives:{progress}},(text:unknown)=>String(text).replace(/[<>"&]/g,c=>`&#${c.charCodeAt(0)};`),()=>true,()=>now,()=>0,()=>'0s',String,{querySelector:()=>({value:typed})}) as string;
const card=(over:any={})=>({title:'Iron Man race',metric:'15 of 22 boards',meta:'Racer plays.\nIt is ahead.',share:15/22,blocker:'Agility.',next:'Agility closes.',rows:[{label:'Winner',value:'score 10',source:'race-splits.ts',at:now-21*864e5}],opens:'race',...over});

test('the first goal leads the panel, and each goal says how far it is, what is missing and what comes next',()=>{
 const html=goals([card(),card({title:'Every quest',metric:'69 of 69',share:1,blocker:'',next:'',opens:undefined,rows:[]})]);
 expect(html).toContain('<div class="op-heading op-lead">15 of 22 boards</div>');
 expect(html).toContain('--share:68%');expect(html).toContain('<p>Racer plays.</p><p>It is ahead.</p><p><b>Missing:</b> Agility.</p><p><b>Next:</b> Agility closes.</p>');
 expect(html).toContain('data-op="open" data-value="race">Open Race</button>');
 const second=html.slice(html.indexOf('<h3>Every quest</h3>'));
 expect(second).toContain('<strong>69 of 69</strong>');expect(second).not.toMatch(/Missing|Next:|data-op|<details/);
});

test('the lines behind a goal stay closed, with an age in words when they are old',()=>{
 const html=goals([card({rows:[{label:'Winner',value:'score 10',source:'race-splits.ts',at:now-21*864e5},{label:'<b>',value:'new',source:'"x"',at:now-60_000}]})]);
 expect(html).toContain('<details class="op-more" data-detail-key="ops-goal-0"><summary><b>Details</b><span>2 lines</span>');
 expect(html).toContain('title="race-splits.ts"><span>Winner</span><b class="">score 10 · 21 days old</b>');
 expect(html).toContain('<span>&#60;b&#62;</span><b class="">new</b>');
});

test('without goals the panel says so, and a request that is half typed stays',()=>{
 expect(goals([],'More "gold"')).toContain('The goals come with the next data of the server.');
 expect(goals(undefined,'More "gold"')).toContain('value="More &#34;gold&#34;"');
});
