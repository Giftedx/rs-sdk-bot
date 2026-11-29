// Unified WorkerModule resolver and default registry spanning all 9 worker families.
import {
    createWorkerRegistry,
    type WorkerFamily,
    type WorkerModule,
    type WorkerRegistry,
} from './contracts';

export const UNIFIED_WORKER_IDS: Readonly<Record<WorkerFamily, string>> = {
    gather: 'gather:unified',
    'bank-artisan': 'bank-artisan:unified',
    combat: 'combat:aio',
    agility: 'agility:unified',
    runecraft: 'runecraft:unified',
    quest: 'quest:unified',
    market: 'market',
    logistics: 'logistics',
    pvp: 'pvp:unified',
};

const ID_TO_FAMILY: Readonly<Record<string, WorkerFamily>> = {
    'gather:unified': 'gather',
    'bank-artisan:unified': 'bank-artisan',
    'combat:aio': 'combat',
    'agility:unified': 'agility',
    'runecraft:unified': 'runecraft',
    'quest:unified': 'quest',
    market: 'market',
    logistics: 'logistics',
    'pvp:unified': 'pvp',
};

const moduleLoaders: Readonly<Record<WorkerFamily, () => WorkerModule<any, any, any, any>>> = {
    gather: () => (require('./gather') as typeof import('./gather')).gatherWorker,
    'bank-artisan': () => (require('./bank-artisan') as typeof import('./bank-artisan')).bankArtisanWorker,
    combat: () => (require('./combat/module') as typeof import('./combat/module')).combatWorkerModule,
    agility: () => (require('./agility') as typeof import('./agility')).agilityWorker,
    runecraft: () => (require('./runecraft') as typeof import('./runecraft')).runecraftWorker,
    quest: () => (require('./quest/module') as typeof import('./quest/module')).questModule,
    market: () => (require('./market/module') as typeof import('./market/module')).marketModule,
    logistics: () => (require('./logistics/module') as typeof import('./logistics/module')).logisticsWorker,
    pvp: () => (require('./pvp/module') as typeof import('./pvp/module')).pvpModule,
};

/**
 * Resolves any unified WorkerModule by WorkerFamily ('gather', 'combat', ...) or canonical id
 * ('gather:unified', 'combat:aio', ...) without eagerly loading unrelated families.
 */
export function resolveWorkerModule(familyOrId: WorkerFamily | string): WorkerModule<any, any, any, any> {
    const family = (familyOrId in moduleLoaders
        ? familyOrId
        : ID_TO_FAMILY[familyOrId]) as WorkerFamily | undefined;
    if (!family) {
        throw Error(`Unknown worker family or module id: ${familyOrId}`);
    }
    return moduleLoaders[family]();
}

/**
 * Registers all 9 unified WorkerModule implementations into a single WorkerRegistry.
 */
export function createDefaultWorkerRegistry(): WorkerRegistry {
    const modules = (Object.keys(moduleLoaders) as WorkerFamily[]).map(family => moduleLoaders[family]());
    return createWorkerRegistry(modules);
}
