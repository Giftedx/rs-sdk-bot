// Practice only. Match the generated script's basename for its talk plan and food reservations.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { serverFromEnv } from '../../packages/core/src/bot';
import { isLocalServer } from '../../packages/core/src/localserver';
import { resolveBotEnvPath } from '../../packages/core/src/practice-paths';

const name = process.argv[2] ?? '';
if (!/^[A-Za-z0-9]{1,12}$/.test(name) || process.env.SIM_LOCKSTEP !== '1') throw Error('requires a lockstep practice account');
const server = serverFromEnv(readFileSync(resolveBotEnvPath(name, resolve(import.meta.dir, '../..')), 'utf8'));
if (!isLocalServer(server)) throw Error('Shilop fixture refuses a live endpoint');
const { runQuestFluffs } = await import('../generated/quest-fluffs');

let retry: number | undefined;
await runQuestFluffs(async (q, sent, drained) => {
    const opened = q.T();
    const coins = () => q.cnt(995);
    const clue = () => q.sawText(/broken fence/i);
    if (!q.dialogOpen() || coins() !== 100 || clue() || drained !== opened + 5) throw Error('expected an unpaid Shilop plan');
    if (retry === undefined) {
        // CLOSE_MODAL is handled at the end of the server tick. Let the real burst run
        // and the normal worker decide when its remaining queued answers have drained.
        const close = await q.s.sdk.sendCloseModal();
        if (!close.success) throw Error('could not interrupt Shilop');
        let closed: number | undefined;
        const off = q.s.onTick(() => {
            if (q.dialogOpen()) closed = undefined;
            else closed ??= q.T();
        });
        return () => {
            off();
            retry = q.T();
            if (closed === undefined || closed <= opened || coins() !== 100 || clue() || retry !== Math.max(drained, closed + 2)) {
                throw Error(`unpaid Shilop settlement opened=${opened} closed=${closed} drained=${drained} settled=${retry} coins=${coins()}`);
            }
            console.log(`SHILOP_UNPAID opened=${opened} closed=${closed} drained=${drained} settled=${retry} coins=${coins()}`);
        };
    }
    if (sent !== retry) throw Error(`Shilop retry sent at ${sent}, expected ${retry}`);
    let charge: number | undefined, clueTick: number | undefined;
    const off = q.s.onTick(() => {
        if (coins() === 0) charge ??= q.T();
        if (clue()) clueTick ??= q.T();
    });
    return () => {
        off();
        if (coins() !== 0 || charge === undefined || clueTick === undefined || charge > clueTick) throw Error('missing Shilop payment or clue');
        console.log(`SHILOP_PAID retry=${sent} opened=${opened} charge=${charge} clue=${clueTick} coins=${coins()}`);
    };
});
