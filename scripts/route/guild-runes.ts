// One visit to the Magic Guild store for the runes of later rows, paid by High Alchemy (packages/workers/src/market/spare-alch.ts).
import { runGuildRunesCli } from '../../packages/workers/src/market/spare-alch';

if (import.meta.main) await runGuildRunesCli(process.argv[2], process.env);
