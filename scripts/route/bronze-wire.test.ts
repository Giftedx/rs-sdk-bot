import { expect, test } from 'bun:test';
import { bronzeBarBankPlan, wireSite } from './bronze-wire';

test('Sea Slug handoff and bank resume use the same local wire loop', () => {
    const site = wireSite({worldX:2716, worldZ:3302, level:0});
    expect(site.bank).toEqual({x:2612, z:3093, level:0});
    expect(site.stand).toEqual({x:2613, z:3082, level:0});
    expect(wireSite({worldX:site.bank.x, worldZ:site.bank.z, level:0})).toEqual(site);
    expect(wireSite({worldX:3185, worldZ:3436, level:0}).town).toBe('Varrock');
});

test('bronzeBarBankPlan withdraws all needed banked bronze bars in one batch instead of capping at 1', () => {
    expect(bronzeBarBankPlan(4, 0, 0, 11)).toEqual({ barsLeft: 4, takeBars: 4, needBars: 0 });
    expect(bronzeBarBankPlan(4, 1, 1, 11)).toEqual({ barsLeft: 2, takeBars: 2, needBars: 0 });
    expect(bronzeBarBankPlan(4, 0, 0, 2)).toEqual({ barsLeft: 4, takeBars: 2, needBars: 2 });
    expect(bronzeBarBankPlan(4, 0, 0, 0)).toEqual({ barsLeft: 4, takeBars: 0, needBars: 4 });
    expect(bronzeBarBankPlan(4, 4, 0, 11)).toEqual({ barsLeft: 0, takeBars: 0, needBars: 0 });
});
