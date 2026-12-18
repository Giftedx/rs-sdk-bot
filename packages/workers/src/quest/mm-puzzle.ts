// The Monkey Madness reinitialisation puzzle (mm_puzzle.rs2): a 5x5 sliding puzzle in inventory
// reinitialisation_inv, shown on reinitialisation_puzzle:com_3. Slot i holds tile i+1 when solved; slot 24 is empty
// (reinit_puzzle_complete checks slots 0-23). The scramble is a 255-step random walk of the empty slot
// (shuffle_reinit_puzzle). A click on a tile next to the empty slot moves it there ([opheld5,_mm_reinit]).
// The board is an array of 25 numbers: tile number 1-24, 0 for the empty slot.

const N = 5;

function manhattan(b: number[]): number {
    let h = 0;
    for (let i = 0; i < 25; i++) {
        const t = b[i]!;
        if (t === 0) continue;
        const g = t - 1;
        h += Math.abs((i % N) - (g % N)) + Math.abs(Math.floor(i / N) - Math.floor(g / N));
    }
    return h;
}

// Linear conflict on rows and columns (2 moves for each pair of tiles in their goal line but in reverse order).
function conflict(b: number[]): number {
    let c = 0;
    for (let r = 0; r < N; r++) {
        for (let a = 0; a < N; a++) {
            const ta = b[r * N + a]!;
            if (ta === 0 || Math.floor((ta - 1) / N) !== r) continue;
            for (let k = a + 1; k < N; k++) {
                const tb = b[r * N + k]!;
                if (tb !== 0 && Math.floor((tb - 1) / N) === r && tb < ta) c += 2;
            }
        }
    }
    for (let col = 0; col < N; col++) {
        for (let a = 0; a < N; a++) {
            const ta = b[a * N + col]!;
            if (ta === 0 || (ta - 1) % N !== col) continue;
            for (let k = a + 1; k < N; k++) {
                const tb = b[k * N + col]!;
                if (tb !== 0 && (tb - 1) % N === col && tb < ta) c += 2;
            }
        }
    }
    return c;
}

const heur = (b: number[]): number => manhattan(b) + conflict(b);

export function solved(b: number[]): boolean {
    for (let i = 0; i < 24; i++) if (b[i] !== i + 1) return false;
    return true;
}

function neighbours(e: number): number[] {
    const out: number[] = [];
    if (e % N !== 0) out.push(e - 1);
    if (e % N !== N - 1) out.push(e + 1);
    if (e >= N) out.push(e - N);
    if (e < 20) out.push(e + N);
    return out;
}

// Binary heap on f.
class Heap<T> {
    private a: { f: number; v: T }[] = [];
    get size(): number { return this.a.length; }
    push(f: number, v: T): void {
        const a = this.a;
        a.push({ f, v });
        let i = a.length - 1;
        while (i > 0) {
            const p = (i - 1) >> 1;
            if (a[p]!.f <= a[i]!.f) break;
            [a[p], a[i]] = [a[i]!, a[p]!];
            i = p;
        }
    }
    pop(): T | undefined {
        const a = this.a;
        if (a.length === 0) return undefined;
        const top = a[0]!.v;
        const last = a.pop()!;
        if (a.length > 0) {
            a[0] = last;
            let i = 0;
            for (;;) {
                const l = 2 * i + 1, r = l + 1;
                let m = i;
                if (l < a.length && a[l]!.f < a[m]!.f) m = l;
                if (r < a.length && a[r]!.f < a[m]!.f) m = r;
                if (m === i) break;
                [a[m], a[i]] = [a[i]!, a[m]!];
                i = m;
            }
        }
        return top;
    }
}

// Weighted A*: returns the slots to click, in order (each click moves that slot's tile into the empty slot).
export function solve(start: number[], weight = 1.6, maxNodes = 3_000_000): number[] | null {
    if (solved(start)) return [];
    type Node = { b: number[]; e: number; g: number; prev: Node | null; click: number };
    const key = (b: number[]): string => String.fromCharCode(...b.map(x => x + 65));
    const root: Node = { b: start, e: start.indexOf(0), g: 0, prev: null, click: -1 };
    const open = new Heap<Node>();
    const best = new Map<string, number>([[key(start), 0]]);
    open.push(weight * heur(start), root);
    let n = 0;
    while (open.size > 0 && n < maxNodes) {
        const cur = open.pop()!;
        n++;
        if (solved(cur.b)) {
            const path: number[] = [];
            for (let x: Node | null = cur; x && x.click >= 0; x = x.prev) path.push(x.click);
            return path.reverse();
        }
        for (const s of neighbours(cur.e)) {
            if (cur.prev && s === cur.prev.e) continue;
            const b = cur.b.slice();
            b[cur.e] = b[s]!;
            b[s] = 0;
            const k = key(b);
            const g = cur.g + 1;
            const old = best.get(k);
            if (old !== undefined && old <= g) continue;
            best.set(k, g);
            open.push(g + weight * heur(b), { b, e: s, g, prev: cur, click: s });
        }
    }
    return null;
}

// Search only the blank and one or two target tiles. All other unlocked tiles
// are interchangeable until their turn. At most 25^3 states per search.
const adjacent = Array.from({length: 25}, (_, i) => neighbours(i));
function byLines(start: number[], columnsFirst: boolean): number[] | null {
    const b = start.slice(), path: number[] = [];
    const locked = new Uint8Array(25);
    const parent = new Int16Array(25 ** 3), queue = new Int16Array(parent.length);
    const place = (first: number, second = first): boolean => {
        const code = (e: number, a: number, c: number) => e + 25 * (a + 25 * c);
        const root = code(b.indexOf(0), b.indexOf(first + 1), b.indexOf(second + 1));
        parent.fill(-1);
        queue[0] = parent[root] = root;
        let tail = 1;
        for (let head = 0; head < tail; head++) {
            const cur = queue[head]!, e = cur % 25, a = Math.floor(cur / 25) % 25, c = Math.floor(cur / 625);
            if (a === first && c === second) {
                const clicks: number[] = [];
                for (let k = cur; k !== root; k = parent[k]!) clicks.push(k % 25);
                for (const slot of clicks.reverse()) {
                    if (!applyClick(b, slot)) return false;
                    path.push(slot);
                }
                locked[first] = locked[second] = 1;
                return true;
            }
            for (const s of adjacent[e]!) {
                if (locked[s]) continue;
                const next = code(s, a === s ? e : a, c === s ? e : c);
                if (parent[next] !== -1) continue;
                parent[next] = cur;
                queue[tail++] = next;
            }
        }
        return false;
    };
    // Place the last pair together so the corner cannot trap the final tile.
    for (let edge = 0; edge < N - 2; edge++) {
        for (const col of [columnsFirst, !columnsFirst]) {
            const cell = (i: number) => col ? i * N + edge : edge * N + i;
            for (let i = edge + Number(col !== columnsFirst); i < N - 2; i++) {
                if (!place(cell(i))) return null;
            }
            if (!place(cell(N - 2), cell(N - 1))) return null;
        }
    }
    // The last 2x2 is a cycle. Its parity fixes the remaining two tiles.
    return place(18, 19) && place(23) && solved(b) ? path : null;
}

// A click is one move and the server takes 5 a tick, so the solution length sets the ticks; the search time is online
// time too (0.6 s a tick). On 40 boards of the server's scramble (.practice/mm-jail/puzzle-bench2.ts in the iron-review-a
// worktree): weight 1.6 with 4096 nodes then the line method, mean 28.6 ticks (max 37.0); weight 2 with 200000 nodes,
// then weight 3 with 100000, then the line method, mean 16.1 ticks (max 23.3) with the search time, at most 0.8 s.
// Route chain 50295358473 seed 8 took 115 moves (23 ticks).
export function solvePanel(start: number[], shortSearch = 200_000): number[] | null {
    if (start.length !== 25 || new Set(start).size !== 25 || start.some(t => !Number.isInteger(t) || t < 0 || t > 24)) return null;
    let inversions = 0;
    for (const [i, tile] of start.entries()) {
        if (tile) for (let j = 0; j < i; j++) if (start[j]! > tile) inversions++;
    }
    if (inversions % 2) return null;
    const short = solve(start, 2, shortSearch) ?? solve(start, 3, shortSearch >> 1);
    if (short) return short;
    const rows = byLines(start, false), cols = byLines(start, true);
    return rows && (!cols || rows.length <= cols.length) ? rows : cols;
}

// Same scramble as shuffle_reinit_puzzle: 255 steps of the empty slot from the solved board.
export function scramble(moves = 255, rnd: () => number = Math.random): number[] {
    const b = Array.from({ length: 25 }, (_, i) => (i < 24 ? i + 1 : 0));
    let e = 24;
    for (let m = 0; m < moves; m++) {
        const ns = neighbours(e);
        const s = ns[Math.floor(rnd() * ns.length)]!;
        b[e] = b[s]!;
        b[s] = 0;
        e = s;
    }
    return b;
}

export function applyClick(b: number[], slot: number): boolean {
    const e = b.indexOf(0);
    if (!neighbours(e).includes(slot)) return false;
    b[e] = b[slot]!;
    b[slot] = 0;
    return true;
}

if (import.meta.main) {
    const lens: number[] = [];
    let worst = 0;
    for (let i = 0; i < Number(process.argv[2] ?? 30); i++) {
        const b = scramble();
        const t0 = performance.now();
        const p = solve(b);
        const ms = performance.now() - t0;
        worst = Math.max(worst, ms);
        if (!p) { console.log('FAIL', b.join(',')); continue; }
        const c = b.slice();
        for (const s of p) if (!applyClick(c, s)) throw new Error('bad click');
        if (!solved(c)) throw new Error('not solved');
        lens.push(p.length);
    }
    lens.sort((a, b) => a - b);
    console.log(`n=${lens.length} min=${lens[0]} median=${lens[lens.length >> 1]} max=${lens[lens.length - 1]} worstMs=${worst.toFixed(0)}`);
}
