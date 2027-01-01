// Train Slayer through Turael, resuming an active assignment with the enchanted gem.
import { runSlayerTrainingCli } from '../../packages/workers/src/combat/slayer-training';
import { inAtollVillage, type AtollTrip } from '../../packages/workers/src/combat/atoll-guards';

/** The trip of the quest script, loaded only for an account that takes it. */
const atollTrip: AtollTrip = async (s, stop) => {
    const { runQuestMM } = await import('../generated/quest-mm');
    if (stop()) return;
    await runQuestMM({ session: s, keepAlive: true, shop: [], temple: true, stop });
    if (stop()) return;
    if (!inAtollVillage(s.sdk.getState()?.player)) throw Error('the trip to Ape Atoll ended outside the temple');
};

if (import.meta.main) await runSlayerTrainingCli(process.argv.slice(2), atollTrip);
