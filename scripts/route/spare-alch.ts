// High Alchemy on banked gear that no later row needs (packages/workers/src/market/spare-alch.ts): coins for a row's farm.
import { runSpareAlchCli } from '../../packages/workers/src/market/spare-alch';

if (import.meta.main) await runSpareAlchCli(process.argv.slice(2));
