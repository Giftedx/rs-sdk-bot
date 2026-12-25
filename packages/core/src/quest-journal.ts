import type { Session } from './inprocess';
import { componentId } from './logout';
import { holdSessionPrayer } from './prayer-guard';

export type JournalQuestReader = {
    s: {
        client?: Session['client'];
        sdk: { getDialog(): { isOpen?: boolean } | null | undefined };
        direct: Session['direct'];
    };
    waitUntil: (f: () => boolean, ticks: number) => Promise<boolean>;
};

// The journal text without colour tags (@dbl@, @str@), markup and line breaks (|), with single spaces.
export function journalText(body: string): string {
    return body.replace(/@[a-z0-9]+@/gi, '').replace(/<[^>]*>/g, '').replace(/\|/g, ' ').replace(/\s+/g, ' ').trim();
}

const JOURNAL_TITLE = 8144;

// Reads the live quest journal modal (interface 8134) when the server does not transmit the quest varp.
// Holds PRAYER_GUARD across the open/read/close so a same-tick prayer flick (if_close) cannot slam modal 8134 shut.
// A hit closes the modal too (npc_combat_melee.rs2 playerhit_n_melee), also in the tick that opens it, and the texts of the
// journal stay in the client. So the title is blank before the click, and the texts that come with the title count.
export async function readQuestJournalStage<T>(
    q: JournalQuestReader,
    questKey: string,
    titleRe: RegExp,
    parseStage: (body: string) => T | undefined,
): Promise<T> {
    const c = q.s.client as any;
    if (!c) throw Error(`${questKey} journal client unavailable`);
    const close = async () => {
        if (c.mainModalId !== -1) await q.s.direct({ type: 'closeModal', reason: 'SDK' });
        if (!await q.waitUntil(() => c.mainModalId === -1, 5)) throw Error(`${questKey} journal close unobserved`);
    };
    if (q.s.sdk.getDialog()?.isOpen) throw Error(`${questKey} journal blocked by dialogue`);
    const hold = holdSessionPrayer(q.s.sdk);
    try {
        await close();
        const openAndRead = async (ticks: number): Promise<T | undefined> => {
            const title = c.ifMutable?.(JOURNAL_TITLE) as { text?: string } | undefined;
            if (title) title.text = '';
            await q.s.direct({ type: 'clickComponent', componentId: componentId(`questlist:${questKey}`), reason: 'SDK' });
            let stage: T | undefined;
            const seen = await q.waitUntil(() => {
                if ((c.mainModalId !== 8134 && !title) || !titleRe.test(c.ifType(JOURNAL_TITLE)?.text ?? '')) return false;
                const body = Array.from({ length: 50 }, (_, i) => c.ifType(8145 + i + (i > 0 ? 1 : 0))?.text ?? '').join(' ');
                stage = parseStage(body);
                return stage !== undefined;
            }, ticks);
            // The window comes after the texts. When no hit closed it, it can show one tick later, and close() must see it.
            if (seen && c.mainModalId !== 8134) await q.waitUntil(() => c.mainModalId === 8134, 1);
            return seen ? stage : undefined;
        };
        let stage = await openAndRead(5);
        if (stage === undefined && c.mainModalId !== 8134 && !q.s.sdk.getDialog()?.isOpen) {
            await close();
            stage = await openAndRead(5);
        }
        await close();
        if (stage === undefined) throw Error(`${questKey} stage unobserved within deadline`);
        return stage;
    } finally {
        hold.release();
    }
}
