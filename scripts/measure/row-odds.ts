// Scratch: one line for each play of a row: the result, the deaths and the lowest Hitpoints with their place.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { join } from 'node:path';
const [dir, seed] = process.argv.slice(2) as [string, string];
const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]);
const files = walk(dir);
const logs = files.filter(f => /\.log$/.test(f) && !/bench\.log$|output/.test(f)).map(f => readFileSync(f, 'utf8')).join('\n');
let audit: any = {};
try { audit = JSON.parse(readFileSync(join(dir, 'audit.json'), 'utf8')).rows.at(-1); } catch {}
const low: any[] = []; let min: any, max = 0, points = 99, minPts: any, ticks = 0, starved = 0;
for (const f of files.filter(f => /\.ndjson\.gz$/.test(f)).sort()) {
    const s: any = {};
    let text = ''; try { text = gunzipSync(readFileSync(f)).toString(); } catch { continue; }
    for (const line of text.split('\n')) {
        if (!line.startsWith('{"k":"s"')) continue;
        let l: any; try { l = JSON.parse(line); } catch { continue; }
        Object.assign(s, l.d); for (const k of l.x ?? []) delete s[k];
        const p = s.player; if (!p || typeof p.hp !== 'number') continue;
        ticks++; max = Math.max(max, p.maxHp ?? 0);
        const by = (s.nearbyNpcs ?? []).filter((n: any) => n.targetIndex >= 32768 && n.distance <= 10).map((n: any) => n.name);
        const at = { hp: p.hp, of: p.maxHp, at: `${p.worldX},${p.worldZ},${p.level}`, t: l.t, pray: s.prayers?.prayerPoints, by: [...new Set(by)].join('+') };
        if (!min || p.hp / (p.maxHp || 1) < min.hp / (min.of || 1)) min = at;
        if ((s.prayers?.prayerPoints ?? 99) < points) { points = s.prayers.prayerPoints; minPts = at.at; }
    }
}
const deaths = [...new Set([...logs.matchAll(/DEATH at=(\S+).*?by=(\S+)/g)].map(m => `${m[1]}:${m[2]}`))];
console.log('ROW_ODDS ' + JSON.stringify({ row: audit.id, seed: Number(seed), ok: audit.ok === true, ticks: audit.ticks, min, points, pointsAt: minPts, deaths, stop: audit.ok ? undefined : String(audit.result ?? '').slice(0, 260), warn: (logs.match(/WARN hp/g) ?? []).length }));
