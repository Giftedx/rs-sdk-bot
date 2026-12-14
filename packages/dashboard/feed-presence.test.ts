import {expect,test} from 'bun:test';
import {readFileSync} from 'node:fs';
import {RosterFeed} from '../core/src/roster-feed';
import {gameDialAddress} from '../core/src/websocket-proxy';
import {fleetDisplayNames,playerKey,nameplateNames} from './player-name';
const server=readFileSync(new URL('./server/world.ts',import.meta.url),'utf8');

test('a full world roster removes departed players without waiting for the stale-data timeout',()=>{
 const code=new Bun.Transpiler({loader:'ts'}).transformSync(server.slice(server.indexOf('const roster ='),server.indexOf('const serverTick =')));
 let socket:any;class Socket{onmessage:any;constructor(readonly url:string){socket=this;}send(){}close(){}}
 const env={WebSocket:Socket,setTimeout:()=>{},RosterFeed,gameDialAddress,fleetDisplayNames,playerKey,
  liveAccounts:()=>['Test_Owner','TestOwner'],remoteNames:()=>['Test_Remote']};
 const state=new Function(...Object.keys(env),`${code};connectFeed();return {roster,firstSeen,world};`)(...Object.values(env));
 expect(socket.url).toBe('wss://rs-sdk.maxbittker.com/worldfeed');
 const send=(p:any)=>socket.onmessage({data:JSON.stringify({t:'roster',k:10,p})});
 send([[1,'Worker',3200,3200,0,10],[2,'Other',3201,3200,0,10]]);
 // A change frame: slot 1 leaves, slot 3 joins, slot 2 moves.
 socket.onmessage({data:JSON.stringify({t:'roster',k:20,d:1,lv:[1],j:[[3,'Third',3100,3100,0,5]],m:[[2,3300,3301,1]]})});
 expect([...state.roster.keys()].sort()).toEqual(['other','third']);expect(state.roster.get('other')).toMatchObject({x:3300,z:3301,level:1,combat:10});
 expect(state.world.players).toBe(2);expect(state.world.tick).toBe(20);
 send([[1,'Worker',3200,3200,0,10],[2,'Other',3201,3200,0,10]]);
 expect(state.roster.size).toBe(2);
 send([[2,'Other',3201,3200,0,10]]);
 expect(state.roster.has('worker')).toBe(false);expect(state.firstSeen.has('worker')).toBe(true);
 expect(state.world.players).toBe(1);
 send([null]);expect(state.roster.has('other')).toBe(true);expect(state.world.players).toBe(1);
 send([]);expect(state.roster.size).toBe(0);expect(state.world.players).toBe(0);
 send([[1,'Test Owner',1,2,0,3],[2,'TestOwner',4,5,1,10],[3,'Test Remote',6,7,0,5],[4,'Someone Else',8,9,0,5]]);
 expect(state.roster.get('test_owner')).toMatchObject({name:'Test_Owner',x:1});
 expect(state.roster.get('testowner')).toMatchObject({name:'TestOwner',x:4});
 expect(state.roster.get('test_remote').name).toBe('Test_Remote');
 expect(state.roster.get('someone_else').name).toBe('Someone Else');
 expect(state.firstSeen.has('test_owner')).toBe(true);
 expect(nameplateNames(env.liveAccounts())).toEqual(['Test_Owner','TestOwner','Test Owner']);
});
