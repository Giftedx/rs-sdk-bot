// Bench worker: the strict rune axe (rune-axe row) in one trip from the Falador west bank and back.
// Delegates to scripts/route/rune-axe.ts makeRuneAxe without final bank deposit so extra:rune-axe-make measures
// the 1-trip cycle time from Falador west bank back to Falador west bank.
// Usage: bun scripts/measure/rune-axe-make.ts <bot> (env CAP=<total ticks>)
import { finish, openBot } from '../../packages/core/src/bot';
import { makeRuneAxe } from '../route/rune-axe';

const [bot] = process.argv.slice(2);
const CAP = Number(process.env.CAP ?? 3000);
if (!bot || !Number.isSafeInteger(CAP) || CAP < 1) {
    console.log('RESULT fail usage: bun scripts/measure/rune-axe-make.ts <bot> (env CAP=<total ticks>)');
    process.exit(2);
}

let stopped = '';
const s = await openBot(bot, { onStop: async (_session, detail) => { stopped = String(detail); } }).catch(e => finish([], false, `login: ${String(e)}`));
try {
    const receipt = await makeRuneAxe(s, { cap: CAP, stop: () => !!stopped, bankFinal: false });
    await finish([s], receipt.ok, `rune-axe ${JSON.stringify(receipt)}`);
} catch (e) {
    await finish([s], false, `${String(e)}${stopped ? ` stopped=${stopped}` : ''}`);
}
