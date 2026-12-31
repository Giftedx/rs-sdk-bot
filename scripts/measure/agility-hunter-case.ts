// Bench case: the laps of the Agility specialist while a player who can attack the account comes to the course and leaves.
import { openBot, settle } from '../../packages/core/src/bot';
import { waitTicks } from '../../packages/core/src/ticks';
import { runAgilitySpecialist } from '../agility-specialist';

const [bot, hunter] = process.argv.slice(2);
if (!bot || !hunter) throw Error('usage: agility-hunter-case.ts <bot> <hunter>');
void (async () => {
    await Bun.sleep(4_000);
    const h = await openBot(hunter, { onStop: async () => {} });
    await waitTicks(h, 15);
    await settle([h], true, 'hunter leaves', { log: line => console.log(`HUNTER ${line}`) });
})().catch(e => console.log(`HUNTER_ERROR ${e}`));
await runAgilitySpecialist(bot, ['AGI_ROUTE=laps', 'AGI_POTION=1', 'AGI_PRAY=1', 'AGI_PIPE_ALIGN=1']);
