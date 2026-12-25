// Usage: bun packages/practice/src/register-proof-account.ts <account>
// Logs one local practice account in for 3 ticks and logs it out, so that the server registers it before its worker
// starts. fresh-rune-supply-proof.ts starts it.
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {openBot,finish} from '../../core/src/bot';
import {waitTicks} from '../../core/src/ticks';
import {rsSdkRoot} from './paths';

/** True when the text of a bot.env names the default local engine. Any other server is refused. */
export const localPracticeProfile=(env:string)=>/^SERVER=localhost:8888\r?$/m.test(env);

if(import.meta.main){
    const name=process.argv[2];
    if(!name||!localPracticeProfile(readFileSync(join(rsSdkRoot(),'bots',name,'bot.env'),'utf8')))throw Error('practice account required');
    const session=await openBot(name);await waitTicks(session,3);await finish([session],true,'practice ownership registered');
}
