import { RESERVED_ACCOUNTS } from '../../../core/src/specialist-boards';
import {
    SPECIALIST_SPECS,
    type SpecialistSpec,
} from '../../../planner/src/specialists';
import type { Campaign, CampaignSupplyRequirement } from '../contracts';

export interface SpecialistCampaignSpec {
    readonly account: string;
    readonly board: string;
    readonly category: number;
    readonly protectedClock: true;
    readonly status: 'reserved' | 'retired';
    readonly script: string;
    readonly defaultArgs?: readonly string[];
    readonly defaultEnv?: Readonly<Record<string, string>>;
    readonly planTicks?: number;
    readonly weight: number;
    readonly defaultStagingHolder: string | null;
    readonly defaultRehearsalReportPath?: string;
    readonly requiredSupplies: readonly CampaignSupplyRequirement[];
}

function supply(
    itemId: number,
    itemName: string,
    count: number,
    stage: string,
): CampaignSupplyRequirement {
    return { itemId, itemName, count, stage };
}

function fromPlannerSpec(spec: SpecialistSpec): SpecialistCampaignSpec {
    return {
        account: spec.account,
        board: spec.board,
        category: spec.category,
        protectedClock: spec.protectedClock,
        status: spec.status,
        script: spec.script,
        ...(spec.defaultArgs ? { defaultArgs: spec.defaultArgs } : {}),
        ...(spec.defaultEnv ? { defaultEnv: spec.defaultEnv } : {}),
        planTicks: spec.planTicks,
        weight: spec.weight,
        defaultStagingHolder: spec.defaultStagingHolder,
        ...(spec.defaultRehearsalReportPath ? { defaultRehearsalReportPath: spec.defaultRehearsalReportPath } : {}),
        requiredSupplies: spec.requiredSupplies,
    };
}

/**
 * Declarative launch specifications for all 19 reserved specialist accounts,
 * unified with Wave 1's canonical `packages/planner/src/specialists.ts`.
 */
export const SPECIALIST_CAMPAIGN_SPECS: readonly SpecialistCampaignSpec[] =
    SPECIALIST_SPECS.map(fromPlannerSpec);

/**
 * Retired specialist launches recorded in `.practice/specialist-launch/` that keep
 * protected clocks offline (`RESERVED_ACCOUNTS`).
 */
export const RETIRED_SPECIALIST_CAMPAIGN_SPECS: readonly SpecialistCampaignSpec[] = [
    {
        account: 'justthetip',
        board: 'Fletching',
        category: 10,
        protectedClock: true,
        status: 'retired',
        script: 'scripts/fletching-specialist.ts',
        planTicks: 54,
        weight: 1.0,
        defaultStagingHolder: 'Moneyshot',
        defaultRehearsalReportPath: '.practice/specialist-launch/rehearsal-fletching/justthetip-fletching-99.receipt.json',
        requiredSupplies: [
            supply(39, 'Bronze arrowtips', 75, 'Fletching'),
            supply(40, 'Iron arrowtips', 105, 'Fletching'),
            supply(41, 'Steel arrowtips', 150, 'Fletching'),
            supply(42, 'Mithril arrowtips', 240, 'Fletching'),
            supply(43, 'Adamant arrowtips', 510, 'Fletching'),
            supply(44, 'Rune arrowtips', 2640, 'Fletching'),
            supply(53, 'Headless arrow', 3720, 'Fletching'),
        ],
    },
    {
        account: 'dipyourwick',
        board: 'Thieving',
        category: 18,
        protectedClock: true,
        status: 'retired',
        script: 'scripts/thieving-specialist.ts',
        defaultArgs: ['--live'],
        planTicks: 2145,
        weight: 1.0,
        defaultStagingHolder: 'Moneyshot',
        defaultRehearsalReportPath: '.practice/specialist-launch/rehearsal-thieving/dipyourwick-thieving-99.receipt.json',
        requiredSupplies: [
            supply(1897, 'Chocolate cake', 27, 'Thieving'),
            supply(2552, 'Ring of dueling(8)', 1, 'Thieving'),
        ],
    },
    {
        account: 'nockandload',
        board: 'Fletching',
        category: 10,
        protectedClock: true,
        status: 'retired',
        script: 'scripts/fletching-specialist.ts',
        planTicks: 54,
        weight: 1.0,
        defaultStagingHolder: 'NabTheKnob',
        defaultRehearsalReportPath: '.practice/specialist-launch/rehearsal-fletching/nockandload-fletching.receipt.json',
        requiredSupplies: [
            supply(39, 'Bronze arrowtips', 60, 'Fletching'),
            supply(40, 'Iron arrowtips', 90, 'Fletching'),
            supply(41, 'Steel arrowtips', 135, 'Fletching'),
            supply(42, 'Mithril arrowtips', 225, 'Fletching'),
            supply(43, 'Adamant arrowtips', 495, 'Fletching'),
            supply(44, 'Rune arrowtips', 2595, 'Fletching'),
            supply(53, 'Headless arrow', 3600, 'Fletching'),
        ],
    },
    {
        account: 'halfinch',
        board: 'Thieving',
        category: 18,
        protectedClock: true,
        status: 'retired',
        script: 'scripts/thieving-specialist.ts',
        defaultArgs: ['--live'],
        planTicks: 2117,
        weight: 1.0,
        defaultStagingHolder: 'Moneyshot',
        defaultRehearsalReportPath: '.practice/specialist-launch/rehearsal-thieving/halfinch-thieving-99.receipt.json',
        requiredSupplies: [
            supply(1897, 'Chocolate cake', 27, 'Thieving'),
            supply(2552, 'Ring of dueling(8)', 1, 'Thieving'),
        ],
    },
];

export const ALL_SPECIALIST_CAMPAIGN_SPECS: readonly SpecialistCampaignSpec[] = [
    ...SPECIALIST_CAMPAIGN_SPECS,
    ...RETIRED_SPECIALIST_CAMPAIGN_SPECS,
];

const RESERVED_ACCOUNT_SET: ReadonlySet<string> = new Set(RESERVED_ACCOUNTS.map((a) => a.toLowerCase()));

export const SPECIALIST_CAMPAIGN_BY_ACCOUNT: ReadonlyMap<string, SpecialistCampaignSpec> = (() => {
    const map = new Map<string, SpecialistCampaignSpec>();
    for (let i = 0; i < ALL_SPECIALIST_CAMPAIGN_SPECS.length; i++) {
        const spec = ALL_SPECIALIST_CAMPAIGN_SPECS[i]!;
        map.set(spec.account.toLowerCase(), spec);
    }
    return map;
})();

export function getSpecialistCampaignSpec(account: string): SpecialistCampaignSpec | undefined {
    return SPECIALIST_CAMPAIGN_BY_ACCOUNT.get(account.toLowerCase());
}

export function isReservedSpecialistAccount(account: string): boolean {
    return RESERVED_ACCOUNT_SET.has(account.toLowerCase());
}

export function toDefaultSpecialistCampaign(spec: SpecialistCampaignSpec): Campaign {
    return {
        id: `campaign:${spec.account.toLowerCase()}`,
        account: spec.account.toLowerCase(),
        protectedClock: true,
        board: spec.board,
        requiredSupplies: spec.requiredSupplies.map((req) => ({ ...req })),
        stagingHolder: spec.defaultStagingHolder,
        rehearsalProof: null,
        hiscoreMargin: null,
        state: 'staging',
        weight: spec.weight,
    };
}
