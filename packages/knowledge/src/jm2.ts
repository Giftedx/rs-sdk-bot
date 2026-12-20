export interface Spawn {
    id: number;
    x: number;
    z: number;
    level: number;
    src: string;
}
export type LocSpawn = Spawn & { shape: number; angle: number };
export type ObjSpawn = Spawn & { count: number };

export interface Jm2Filter {
    locIds?: ReadonlySet<number>;
    objIds?: ReadonlySet<number>;
    npcs?: boolean;
}

const HEAD_RE = /^==== (\w+) ====$/;

// File m<MX>_<MZ>.jm2. Sections: ==== MAP / LOC / NPC / OBJ ====. Lines: `level x z: id [a b]`.
export function parseJm2(fileName: string, text: string, filter?: Jm2Filter): { npcs: Spawn[]; locs: LocSpawn[]; objs: ObjSpawn[] } {
    const out = { npcs: [] as Spawn[], locs: [] as LocSpawn[], objs: [] as ObjSpawn[] };
    const m = fileName.match(/m(\d+)_(\d+)\.jm2$/);
    if (!m) return out;
    const baseX = Number(m[1]) * 64;
    const baseZ = Number(m[2]) * 64;
    const srcPrefix = `maps/${fileName}:`;
    const wantNpc = filter?.npcs ?? true;
    const locIds = filter?.locIds;
    const objIds = filter?.objIds;
    const wantLoc = !locIds || locIds.size > 0;
    const wantObj = !objIds || objIds.size > 0;

    let section = '';
    let lineNo = 0;
    let pos = 0;
    const total = text.length;
    // Monotonic cursor to the next '//' comment at or after pos, keeping comment stripping O(N) per file.
    let nextComment = text.indexOf('//');

    while (pos <= total) {
        const nl = text.indexOf('\n', pos);
        const end = nl === -1 ? total : nl;
        lineNo++;

        const wantCur = (section === 'NPC' && wantNpc)
            || (section === 'LOC' && wantLoc)
            || (section === 'OBJ' && wantObj);

        if (!wantCur) {
            // Skip MAP and filtered-out sections without per-line allocations or regexes.
            // Jump directly to the next line that contains '====' if any.
            const mark = text.indexOf('====', pos);
            if (mark === -1) break;
            if (mark >= end) {
                const lineStart = text.lastIndexOf('\n', mark) + 1;
                let idx = end + 1;
                while (idx < lineStart) {
                    const nxt = text.indexOf('\n', idx);
                    if (nxt === -1 || nxt >= lineStart) break;
                    lineNo++;
                    idx = nxt + 1;
                }
                pos = lineStart;
                if (nl === -1) break;
                continue;
            }
            if (nextComment !== -1 && nextComment < pos) nextComment = text.indexOf('//', pos);
            let p = pos;
            let pEnd = nextComment !== -1 && nextComment < end ? nextComment : end;
            if (pEnd > p && text.charCodeAt(pEnd - 1) === 13) pEnd--;
            while (p < pEnd && text.charCodeAt(p) <= 32) p++;
            while (pEnd > p && text.charCodeAt(pEnd - 1) <= 32) pEnd--;
            if (pEnd - p >= 10 && text.charCodeAt(p) === 61 && text.startsWith('====', p)) {
                const head = HEAD_RE.exec(text.slice(p, pEnd));
                if (head) section = head[1]!;
            }
            if (nl === -1) break;
            pos = nl + 1;
            continue;
        }

        if (end > pos) {
            if (nextComment !== -1 && nextComment < pos) nextComment = text.indexOf('//', pos);
            let p = pos;
            let pEnd = nextComment !== -1 && nextComment < end ? nextComment : end;
            if (pEnd > p && text.charCodeAt(pEnd - 1) === 13) pEnd--;
            while (p < pEnd && text.charCodeAt(p) <= 32) p++;
            while (pEnd > p && text.charCodeAt(pEnd - 1) <= 32) pEnd--;

            if (p < pEnd) {
                const first = text.charCodeAt(p);
                if (first === 61 /* '=' */) {
                    if (pEnd - p >= 10 && text.startsWith('====', p)) {
                        const head = HEAD_RE.exec(text.slice(p, pEnd));
                        if (head) {
                            section = head[1]!;
                            if (nl === -1) break;
                            pos = nl + 1;
                            continue;
                        }
                    }
                } else if (first >= 48 && first <= 57) {
                    // Inline zero-allocation parse for `^(\d+) (\d+) (\d+): (\d+)(?: (\d+))?(?: (\d+))?$`
                    let lv = first - 48;
                    p++;
                    let c: number;
                    while (p < pEnd && (c = text.charCodeAt(p)) >= 48 && c <= 57) { lv = lv * 10 + (c - 48); p++; }
                    if (p < pEnd && text.charCodeAt(p) === 32) {
                        p++;
                        if (p < pEnd && (c = text.charCodeAt(p)) >= 48 && c <= 57) {
                            let lx = c - 48;
                            p++;
                            while (p < pEnd && (c = text.charCodeAt(p)) >= 48 && c <= 57) { lx = lx * 10 + (c - 48); p++; }
                            if (p < pEnd && text.charCodeAt(p) === 32) {
                                p++;
                                if (p < pEnd && (c = text.charCodeAt(p)) >= 48 && c <= 57) {
                                    let lz = c - 48;
                                    p++;
                                    while (p < pEnd && (c = text.charCodeAt(p)) >= 48 && c <= 57) { lz = lz * 10 + (c - 48); p++; }
                                    if (p + 2 < pEnd && text.charCodeAt(p) === 58 && text.charCodeAt(p + 1) === 32) {
                                        p += 2;
                                        if ((c = text.charCodeAt(p)) >= 48 && c <= 57) {
                                            let id = c - 48;
                                            p++;
                                            while (p < pEnd && (c = text.charCodeAt(p)) >= 48 && c <= 57) { id = id * 10 + (c - 48); p++; }
                                            const keep = section === 'NPC'
                                                || (section === 'LOC' && (!locIds || locIds.has(id)))
                                                || (section === 'OBJ' && (!objIds || objIds.has(id)));
                                            if (keep) {
                                                let hasA = false, a = 0, hasB = false, b = 0;
                                                let ok = p === pEnd;
                                                if (!ok && text.charCodeAt(p) === 32) {
                                                    p++;
                                                    if (p < pEnd && (c = text.charCodeAt(p)) >= 48 && c <= 57) {
                                                        a = c - 48;
                                                        hasA = true;
                                                        p++;
                                                        while (p < pEnd && (c = text.charCodeAt(p)) >= 48 && c <= 57) { a = a * 10 + (c - 48); p++; }
                                                        ok = p === pEnd;
                                                        if (!ok && text.charCodeAt(p) === 32) {
                                                            p++;
                                                            if (p < pEnd && (c = text.charCodeAt(p)) >= 48 && c <= 57) {
                                                                b = c - 48;
                                                                hasB = true;
                                                                p++;
                                                                while (p < pEnd && (c = text.charCodeAt(p)) >= 48 && c <= 57) { b = b * 10 + (c - 48); p++; }
                                                                ok = p === pEnd;
                                                            }
                                                        }
                                                    }
                                                }
                                                if (ok) {
                                                    if (section === 'NPC') {
                                                        out.npcs.push({ id, x: baseX + lx, z: baseZ + lz, level: lv, src: srcPrefix + lineNo });
                                                    } else if (section === 'LOC') {
                                                        out.locs.push({ id, x: baseX + lx, z: baseZ + lz, level: lv, src: srcPrefix + lineNo, shape: hasA ? a : 10, angle: hasB ? b : 0 });
                                                    } else {
                                                        out.objs.push({ id, x: baseX + lx, z: baseZ + lz, level: lv, src: srcPrefix + lineNo, count: hasA ? a : 1 });
                                                    }
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }

        if (nl === -1) break;
        pos = nl + 1;
    }
    return out;
}

export const tileKey = (x: number, z: number, level: number): number => (level * 16384 + z) * 16384 + x;

// Tile facts from a map file's MAP section (`level x z: h<height> o<overlay> u<underlay> f<flags>`), as tileKey:
// - bridges: level-1 tiles with the bridge flag (LINK_BELOW, 0x2). The engine moves every loc and the floor of such
//   a tile one level down, and drops a level-0 loc there (server/engine/src/engine/GameMap.ts). The client scene
//   keeps the map level.
// - floors: tiles above level 0, on their engine level, with an overlay or underlay. An upper-level tile without one
//   is open air: its collision is open, but no walk reaches it.
export function mapTiles(fileName: string, text: string): { bridges: Set<number>; floors: Set<number> } {
    const out = { bridges: new Set<number>(), floors: new Set<number>() };
    const m = fileName.match(/m(\d+)_(\d+)\.jm2$/);
    if (!m) return out;
    const baseX = Number(m[1]) * 64, baseZ = Number(m[2]) * 64;
    const start = text.indexOf('==== MAP ====');
    if (start < 0) return out;
    const next = text.indexOf('====', start + 13);
    const end = next < 0 ? text.length : next;
    const firstNl = text.indexOf('\n', start);
    if (firstNl < 0 || firstNl + 1 >= end) return out;
    const floored: number[] = [];
    const total = text.length;
    let pos = firstNl + 1;
    while (pos < end) {
        const nl = text.indexOf('\n', pos);
        const scanEnd = nl === -1 ? total : nl;
        const c0 = text.charCodeAt(pos);
        if (c0 >= 49 && c0 <= 51 && pos + 5 < scanEnd && text.charCodeAt(pos + 1) === 32) {
            const level = c0 - 48;
            let p = pos + 2;
            const xStart = p;
            let lx = 0;
            while (p < scanEnd) {
                const d = text.charCodeAt(p) - 48;
                if (d < 0 || d > 9) break;
                lx = lx * 10 + d;
                p++;
            }
            if (p > xStart && p < scanEnd && text.charCodeAt(p) === 32) {
                p++;
                const zStart = p;
                let lz = 0;
                while (p < scanEnd) {
                    const d = text.charCodeAt(p) - 48;
                    if (d < 0 || d > 9) break;
                    lz = lz * 10 + d;
                    p++;
                }
                if (p > zStart && p < scanEnd && text.charCodeAt(p) === 58 /* ':' */) {
                    const x = baseX + lx, z = baseZ + lz;
                    let foundFlag = level !== 1;
                    let hasFloor = false;
                    for (p++; p + 2 < scanEnd; p++) {
                        if (text.charCodeAt(p) !== 32) continue;
                        const tag = text.charCodeAt(p + 1);
                        if (!foundFlag && tag === 102 /* 'f' */) {
                            const d0 = text.charCodeAt(p + 2) - 48;
                            if (d0 >= 0 && d0 <= 9) {
                                let fv = d0;
                                let q = p + 3;
                                while (q < scanEnd) {
                                    const d = text.charCodeAt(q) - 48;
                                    if (d < 0 || d > 9) break;
                                    fv = fv * 10 + d;
                                    q++;
                                }
                                foundFlag = true;
                                if ((fv & 2) !== 0) out.bridges.add(tileKey(x, z, 1));
                                if (hasFloor) break;
                                p = q - 1;
                            }
                        } else if (!hasFloor && (tag === 111 /* 'o' */ || tag === 117 /* 'u' */)) {
                            const d0 = text.charCodeAt(p + 2) - 48;
                            if (d0 >= 0 && d0 <= 9) {
                                hasFloor = true;
                                if (foundFlag) break;
                                p += 2;
                            }
                        }
                    }
                    if (hasFloor) floored.push(x, z, level);
                }
            }
        }
        if (nl === -1) break;
        pos = nl + 1;
    }
    for (let i = 0; i < floored.length; i += 3) {
        const x = floored[i]!, z = floored[i + 1]!, level = floored[i + 2]!;
        const engine = out.bridges.has(tileKey(x, z, 1)) ? level - 1 : level;
        if (engine >= 1) out.floors.add(tileKey(x, z, engine));
    }
    return out;
}

// The engine level of a loc or floor from the map file, or -1 when the engine drops it.
export function engineLocLevel(loc: { x: number; z: number; level: number }, bridges: ReadonlySet<number>): number {
    return bridges.has(tileKey(loc.x, loc.z, 1)) ? loc.level - 1 : loc.level;
}
