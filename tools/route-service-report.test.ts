import { expect, test } from 'bun:test';
import { serviceReport, serviceRuns } from './route-service-report';

test('the report counts each service from its start, its largest counters and its stop', () => {
    const log = [
        'ROUTE_SERVICE_START {"pid":1,"port":1,"rev":"a","dataKey":"k","workers":3,"started":1000}',
        'ROUTE_SERVICE_STATS {"pid":1,"planCount":4,"planCacheHits":1}',
        'ROUTE_SERVICE_STATS {"pid":9,"planCount":50,"planCacheHits":50}',
        'ROUTE_SERVICE_STATS {"pid":1,"planCount":10,"planCacheHits":3}',
        'ROUTE_SERVICE_STOP {"pid":1,"why":"idle","planCount":10,"planCacheHits":3}',
        'ROUTE_SERVICE_START {"pid":2,"port":1,"rev":"a","dataKey":"k","workers":3,"started":5000}',
        'ROUTE_PLAN_CACHE_LOAD {"pid":2,"loaded":7}',
        'ROUTE_SERVICE_IDLE_HOLD {"pid":2,"liveJob":"IronKilt"}',
        'ROUTE_SERVICE_STATS {"pid":2,"planCount":10,"planCacheHits":6,"planCacheNearHits":2}',
        'ROUTE_SERVICE_STATS {bad json',
        'ROUTE_SERVICE_STOP {"pid":2,"why":"route worker compatibility revision changed","planCount":10,"planCacheHits":6,"planCacheNearHits":2}',
    ].join('\n');
    const runs = serviceRuns(log);
    expect(runs).toEqual([
        { pid: 1, started: 1000, stop: 'idle', plans: 10, hits: 3, nearHits: 0, loaded: 0, holds: 0 },
        { pid: 2, started: 5000, stop: 'route worker compatibility revision changed', plans: 10, hits: 6, nearHits: 2, loaded: 7, holds: 1 },
    ]);
    expect(serviceReport(runs)).toEqual({ services: 2, stops: { idle: 1, 'route worker compatibility revision changed': 1 }, plans: 20, hits: 9, nearHits: 2, loaded: 7, holds: 1, hitShare: 0.45 });
    expect(serviceReport(runs, 2000)).toMatchObject({ services: 1, plans: 10, hits: 6, hitShare: 0.6 });
});
