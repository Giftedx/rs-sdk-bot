// Plays several worker scripts in a row on one login. Each script opens "its" account as usual and gets a loan of the session
// that is online already, so a run of many legs has one login, one logout and one RESULT line. The loan and the step host are
// those of the plan rows (ironman-live-run/plan-row-live.ts).
import { finish, openBot, type OpenBotOptions } from '../packages/core/src/bot';
import type { Step } from '../packages/core/src/chain-step';
import type { Session } from '../packages/core/src/inprocess';
import { indentWriter } from '../packages/core/src/run-child';
import { executionContext } from '../vendor/rs-sdk/sdk/execution-context';
import { adoptStopRoute, borrowSession, closeLentDialog, lendRelog, openRoutedSession, runStepInProcess, type BorrowedSessionHandle } from './ironman-live-run/plan-row-live';

export interface HeldAccount {
    /** Plays one script on the held login and returns its RESULT line. */
    run(step: Step): Promise<string>;
    /** Logs the account out, prints the only RESULT line of the run and ends the process. */
    end(ok: boolean, detail: string): Promise<never>;
}

export function holdAccount(account: string): HeldAccount {
    const key = account.toLowerCase();
    const write = indentWriter(text => process.stdout.write(text));
    // The START, LOGOUT and RESULT lines of the run and its tick record are those of the script that holds the login.
    const record = { script: process.argv[1]!, argv: process.argv.slice(2), env: { ...process.env } };
    const log = (line: string) => { process.stdout.write(line + '\n'); };
    let live: Session | null = null, ended = false;
    const run = async (step: Step): Promise<string> => {
        let loan: BorrowedSessionHandle | null = null;
        let release = () => {};
        const open: typeof openBot = async (name, o) => {
            if (name.toLowerCase() !== key) throw Error(`a leg of ${account} opened ${name}`);
            // The session outlives the step that opens it, so it stays outside the abort scope of that step.
            const real = live && !ended ? live : await openRoutedSession(
                routed => executionContext.exit(() => openBot(name, { ...routed, record, log, stopLimit: true })), o as OpenBotOptions);
            live = real;
            ended = false;
            release();
            release = adoptStopRoute(real, o);
            const handle = loan = borrowSession(real, { restoreEater: true });
            lendRelog(handle, real, { isActive: () => live === real && !ended, release, onLoggedOut: () => { ended = true; }, log: line => write(line + '\n') });
            await closeLentDialog(real);
            return handle.session;
        };
        try {
            const res = await runStepInProcess({ account, step, open, online: name => name.toLowerCase() === key && live !== null && !ended, out: line => write(line + '\n') });
            if ((loan as BorrowedSessionHandle | null)?.realEnded()) ended = true;
            return res.result || 'RESULT fail no result';
        } finally {
            release();
            (loan as BorrowedSessionHandle | null)?.cleanup();
        }
    };
    const end = async (ok: boolean, detail: string): Promise<never> => {
        if (live && !ended) return finish([live], ok, detail);
        console.log(`RESULT ${ok ? 'ok' : 'fail'} ${detail}`);
        process.exit(ok ? 0 : 1);
    };
    return { run, end };
}
