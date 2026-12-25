// Quest journals travel as one shared list plus, for each bot, the ids of its finished and started quests. A bot row
// that held all 68 quest objects (about 4 KB) now holds two short id lists. The page expands them back in `receive`
// (index.html expandQuests, the same rule as expandQuests below; dashboard-trim.test.ts compares the two).
// The longest journal gives the list. A quest of the list that a journal leaves out is unknown for that bot. A bot with a
// quest that is not in the list keeps its full `quests` array.
export type QuestRow={id:number;name:string;state:string};

export function packQuests<T extends {quests?:unknown}>(bots:T[]):{bots:any[];questList:{id:number;name:string}[]}{
 const longest=bots.reduce<QuestRow[]>((best,b)=>Array.isArray(b.quests)&&b.quests.length>best.length?b.quests:best,[]);
 const list=longest.map(q=>({id:q.id,name:q.name})),names=new Map(list.map(q=>[q.id,q.name]));
 const out=bots.map((b:any)=>{
  if(!Array.isArray(b.quests)||!b.quests.length||!b.quests.every((q:QuestRow)=>names.get(q.id)===q.name))return b;
  const {quests,...rest}=b,pick=(state:string)=>quests.filter((q:QuestRow)=>q.state===state).map((q:QuestRow)=>q.id);
  const listed=new Set(quests.map((q:QuestRow)=>q.id)),missing=list.filter(q=>!listed.has(q.id)).map(q=>q.id);
  const done=pick('complete'),started=pick('started'),unknown=[...pick('unknown'),...missing];
  return {...rest,questsDone:done,...(started.length?{questsStarted:started}:{}),...(unknown.length?{questsUnknown:unknown}:{})};
 });
 return {bots:out,questList:list};
}

export function expandQuests(state:any){
 if(!Array.isArray(state?.bots)||!Array.isArray(state.questList))return state;
 const list=state.questList;
 for(const b of state.bots){
  if(!Array.isArray(b?.questsDone))continue;
  const done=new Set(b.questsDone),started=new Set(b.questsStarted??[]),unknown=new Set(b.questsUnknown??[]);
  b.quests=list.map((q:any)=>({id:q.id,name:q.name,state:done.has(q.id)?'complete':started.has(q.id)?'started':unknown.has(q.id)?'unknown':'not started'}));
  delete b.questsDone;delete b.questsStarted;delete b.questsUnknown;
 }
 return state;
}
