// The staff of fire of the alchemy row, bought in Varrock with the coins of its own bows (packages/workers/src/market/stock-staff.ts).
import { runStockStaffCli } from '../../packages/workers/src/market/stock-staff';

if (import.meta.main) await runStockStaffCli(process.argv.slice(2));
