import {test,expect} from 'bun:test';
import {readFileSync} from 'node:fs';
import boards from '../../planner/src/public-hiscores.json';
import {questDefinitions,questFlags,questFolder,questJournalNames} from '../src/quest-status';

test('questlist keys with a different content folder resolve the right quest',()=>{
 expect(questFolder('creatureoffenkenstrain')).toBe('quest_fenk');
 expect(questFolder('fortress')).toBe('quest_blackknight');
 expect(questFolder('cook')).toBe('quest_cook');
});

test('all enabled journal components map and only observed server colours determine state',()=>{
 const defs=questDefinitions(), journal=questJournalNames();
 const count=boards.contentQuestCount;
 // The routed quests and the quests with no route make the whole journal, and the points add up to the content's.
 expect(boards.questCount+boards.unroutedQuestNames.length).toBe(count);
 const rows=JSON.parse(readFileSync(new URL('../../../knowledge/quests.json',import.meta.url),'utf8')) as {folder:string;questPoints:number}[];
 const points=(names:readonly string[])=>rows.filter(r=>names.includes(journal.get(r.folder)!)).reduce((n,r)=>n+r.questPoints,0);
 expect(points([...journal.values()])).toBe(boards.contentQuestPoints);
 expect(points(boards.unroutedQuestNames)).toBe(boards.contentQuestPoints-boards.maxQuestPoints);
 // The labels that the quest list spells in another way keep the project's names.
 for(const name of ["Black Knight's Fortress","Hero's Quest",'In Search of the Myreque','Shades of Mortton'])expect([...journal.values()]).toContain(name);
 expect(defs).toHaveLength(count);
 expect(new Set(defs.map(d=>d.id)).size).toBe(count);
 expect(journal.size).toBe(count);
 for(const d of defs)expect(journal.get(questFolder(d.key))).toBe(d.name);
 expect(defs).toContainEqual({id:12129,key:'creatureoffenkenstrain',name:'Creature of Fenkenstrain'});
 const client={ingame:true,ifType:(id:number)=>({colour:({1:0xff0000,2:0xf80000,3:0xf8f800,4:0x00f800} as any)[id]})};
 const flags=questFlags(client,[1,2,3,4,5].map(id=>({id,name:String(id)})));
 expect(flags?.map(f=>f.state)).toEqual(['unknown','not started','started','complete','unknown']);
 expect(questFlags({...client,ingame:false})).toBeNull();expect(questFlags(null)).toBeNull();
});

test('quest observations stay on their own client and do not need game actions',()=>{
 const defs=[{id:7333,name:"Cook's Assistant"}];
 const a={ingame:true,ifType:()=>({colour:0x00f800})},b={ingame:true,ifType:()=>({colour:0xf80000})};
 expect(questFlags(a,defs)?.[0]?.state).toBe('complete');expect(questFlags(b,defs)?.[0]?.state).toBe('not started');expect(questFlags(a,defs)?.[0]?.state).toBe('complete');
});
