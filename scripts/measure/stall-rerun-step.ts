// Practice only: the step of scripts/measure/stall-rerun.ts. It talks to the Cook. With `stand` it then never answers his
// first page, as the live script before the boss of Haunted Mine did; with `answer` it goes on to the next page.
// Usage: bun scripts/measure/stall-rerun-step.ts <bot> stand|answer
import { finish, openBot } from '../../packages/core/src/bot';
import { waitTicks } from '../../packages/core/src/ticks';

const [bot, mode] = process.argv.slice(2);
if (!bot || (mode !== 'stand' && mode !== 'answer')) { console.log('RESULT fail usage: bun scripts/measure/stall-rerun-step.ts <bot> stand|answer'); process.exit(2); }
const s = await openBot(bot);
const open = () => !!s.sdk.getDialog()?.isOpen;
const cook = s.sdk.getState()?.nearbyNpcs.find(n => /^cook$/i.test(n.name)), talk = cook?.optionsWithIndex.find(o => /talk/i.test(o.text));
if (!cook || !talk) await finish([s], false, 'no Cook in view');
await s.direct({ type: 'interactNpc', npcIndex: cook!.index, optionIndex: talk!.opIndex, reason: 'SDK' });
for (let i = 0; i < 20 && !open(); i++) await waitTicks(s, 1);
if (!open()) await finish([s], false, 'the Cook opened no page');
if (mode === 'stand') { console.log(`MILESTONE stand from ${s.tick()}`); for (let i = 1; ; i++) { await waitTicks(s, 1); if (i % 25 === 0) console.log(`MILESTONE stand ${i} ticks at ${Math.round(performance.now())} ms`); } }
const words = () => JSON.stringify(s.sdk.getState()?.dialog?.allComponents?.map((c: { text?: string }) => c.text) ?? null), first = words();
void s.sdk.sendClickDialog(0);
for (let i = 0; i < 10 && words() === first; i++) await waitTicks(s, 1);
await finish([s], words() !== first, 'the first page is answered');
