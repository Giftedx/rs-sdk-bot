// Train Slayer through Turael, resuming an active assignment with the enchanted gem.
import { runSlayerTrainingCli } from '../../packages/workers/src/combat/slayer-training';

if (import.meta.main) await runSlayerTrainingCli(process.argv.slice(2));
