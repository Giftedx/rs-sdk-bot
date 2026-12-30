// Headless LiteClient memory slimming via synchronous Bun.plugin transforms and post-unpack fallback trims.
// Keeps vendor/rs-sdk untouched while eliminating unused 3D rendering scratch tables, eager LruCache HashTables,
// unused config tables, IfType rope strings, and per-bot array duplication.
import { plugin } from 'bun';
import { readFileSync } from 'node:fs';
import { PUBLIC_GROUND_DECODER_FLAG, REVEAL_LEDGER_FLAG } from '../ironman-ground-gate';
import { recordVendorRewriteMiss } from '../vendor-rewrite';
import { vendor } from './transport';

export function slimClientStreamSource(src: string): string {
    return replaceOrKeep(src, [
        [
            `    async readBytes(dst: Uint8Array, off: number, len: number): Promise<void> {
        if (this.dummy) {
            return;
        }

        await this.wsin.readBytes(dst, off, len);
    }`,
            `    readByteSync(): number {
        if (this.dummy) {
            return 0;
        }
        return this.wsin.readByteSync();
    }

    readU16Sync(): number {
        if (this.dummy) {
            return 0;
        }
        return this.wsin.readU16Sync();
    }

    readBytesSync(dst: Uint8Array, off: number, len: number): boolean {
        if (this.dummy) {
            return true;
        }
        return this.wsin.readBytesSync(dst, off, len);
    }

    async readBytes(dst: Uint8Array, off: number, len: number): Promise<void> {
        if (this.dummy) {
            return;
        }

        await this.wsin.readBytes(dst, off, len);
    }`,
        ],
        [
            `class WebSocketEvent {
    private readonly bytes: Uint8Array;
    private position: number;

    constructor(bytes: Uint8Array) {
        this.bytes = bytes;
        this.position = 0;
    }

    get available(): number {
        return this.bytes.length - this.position;
    }

    get read(): number {
        return this.bytes[this.position++];
    }

    get len(): number {
        return this.bytes.length;
    }

    readBytes(dst: Uint8Array, off: number, len: number): number {
        const count = Math.min(len, this.available);
        dst.set(this.bytes.subarray(this.position, this.position + count), off);
        this.position += count;
        return count;
    }
}`,
            `class WebSocketEvent {
    private bytes: Uint8Array;
    private position: number;

    constructor(bytes: Uint8Array) {
        this.bytes = bytes;
        this.position = 0;
    }

    reset(bytes: Uint8Array): void {
        this.bytes = bytes;
        this.position = 0;
    }

    get available(): number {
        return this.bytes.length - this.position;
    }

    get read(): number {
        return this.bytes[this.position++];
    }

    readU16(): number {
        const p = this.position;
        this.position = p + 2;
        return (this.bytes[p] << 8) | this.bytes[p + 1];
    }

    get len(): number {
        return this.bytes.length;
    }

    readBytes(dst: Uint8Array, off: number, len: number): number {
        const avail = this.bytes.length - this.position;
        const count = len < avail ? len : avail;
        const pos = this.position;
        if (count <= 64) {
            const src = this.bytes;
            for (let i = 0; i < count; i++) {
                dst[off + i] = src[pos + i];
            }
        } else {
            dst.set(this.bytes.subarray(pos, pos + count), off);
        }
        this.position = pos + count;
        return count;
    }
}`,
        ],
        [
            `    private event: WebSocketEvent | null = null;`,
            `    private event: WebSocketEvent | null = null;
    private reusableEvent: WebSocketEvent | null = null;`,
        ],
        [
            `    private onmessage = (e: MessageEvent): void => {
        if (this.closed) {
            return;
        }

        const event: WebSocketEvent = new WebSocketEvent(new Uint8Array(e.data));

        this.total += event.available;

        if (this.callback) {
            const cb = this.callback;
            this.callback = null;
            cb(event);
        } else {
            this.queue.push(event);
        }
    };`,
            `    private onmessage = (e: MessageEvent): void => {
        if (this.closed) {
            return;
        }

        const raw = e.data instanceof Uint8Array ? e.data : new Uint8Array(e.data);
        const len = raw.length;
        this.total += len;

        if (this.callback) {
            const cb = this.callback;
            this.callback = null;
            cb(new WebSocketEvent(raw));
        } else if (this.queueRead === this.queue.length && (!this.event || this.event.available === 0)) {
            let ev = this.reusableEvent;
            if (ev) {
                ev.reset(raw);
            } else {
                ev = new WebSocketEvent(raw);
                this.reusableEvent = ev;
            }
            this.event = ev;
        } else {
            this.queue.push(new WebSocketEvent(raw));
        }
    };`,
        ],
        [
            `    async readBytes(dst: Uint8Array, off: number, len: number): Promise<Uint8Array> {
        let remaining = len;
        let dstPos = off;

        while (remaining > 0) {
            let event = this.nextEvent();
            if (!event) {
                if (this.closed) {
                    throw this.socket;
                }

                event = await this.waitForEvent();
            }

            const count = event.readBytes(dst, dstPos, remaining);
            this.total -= count;
            dstPos += count;
            remaining -= count;
        }

        return dst;
    }`,
            `    readByteSync(): number {
        if (this.total < 1) {
            return -1;
        }
        let ev = this.event;
        if (!ev || ev.available === 0) {
            ev = this.nextEvent();
            if (!ev) {
                return -1;
            }
        }
        this.total--;
        return ev.read;
    }

    readU16Sync(): number {
        if (this.total < 2) {
            return -1;
        }
        const ev = this.event;
        if (ev && ev.available >= 2) {
            this.total -= 2;
            return ev.readU16();
        }
        const hi = this.readByteSync();
        if (hi < 0) return -1;
        const lo = this.readByteSync();
        if (lo < 0) return -1;
        return (hi << 8) | lo;
    }

    readBytesSync(dst: Uint8Array, off: number, len: number): boolean {
        if (len === 0) {
            return true;
        }
        if (this.total < len) {
            return false;
        }
        const cur = this.event;
        if (cur && cur.available >= len) {
            cur.readBytes(dst, off, len);
            this.total -= len;
            return true;
        }
        let remaining = len;
        let dstPos = off;
        while (remaining > 0) {
            const event = this.nextEvent();
            if (!event) {
                return false;
            }
            const count = event.readBytes(dst, dstPos, remaining);
            this.total -= count;
            dstPos += count;
            remaining -= count;
        }
        return true;
    }

    async readBytes(dst: Uint8Array, off: number, len: number): Promise<Uint8Array> {
        let remaining = len;
        let dstPos = off;

        while (remaining > 0) {
            let event = this.nextEvent();
            if (!event) {
                if (this.closed) {
                    throw this.socket;
                }

                event = await this.waitForEvent();
            }

            const count = event.readBytes(dst, dstPos, remaining);
            this.total -= count;
            dstPos += count;
            remaining -= count;
        }

        return dst;
    }`,
        ],
        [
            `        } else if (this.queueRead === this.queue.length) {
            this.queue = [];
            this.queueRead = 0;
        }`,
            `        } else if (this.queueRead === this.queue.length) {
            this.queue.length = 0;
            this.queueRead = 0;
        }`,
        ],
    ], 'ClientStream.ts');
}

export function slimPacketSource(src: string): string {
    return replaceOrKeep(src, [
        [
            `    g1(): number {
        return this.view.getUint8(this.pos++);
    }

    // signed
    g1b(): number {
        return this.view.getInt8(this.pos++);
    }

    g2(): number {
        const result: number = this.view.getUint16(this.pos);
        this.pos += 2;
        return result;
    }

    // signed
    g2b(): number {
        const result: number = this.view.getInt16(this.pos);
        this.pos += 2;
        return result;
    }

    g3(): number {
        const result: number = (this.view.getUint8(this.pos++) << 16) | this.view.getUint16(this.pos);
        this.pos += 2;
        return result;
    }

    g4(): number {
        const result: number = this.view.getInt32(this.pos);
        this.pos += 4;
        return result;
    }`,
            `    g1(): number {
        return this.data[this.pos++];
    }

    // signed
    g1b(): number {
        const v = this.data[this.pos++];
        return v > 127 ? v - 256 : v;
    }

    g2(): number {
        const d = this.data;
        const p = this.pos;
        this.pos = p + 2;
        return (d[p] << 8) | d[p + 1];
    }

    // signed
    g2b(): number {
        const d = this.data;
        const p = this.pos;
        this.pos = p + 2;
        const v = (d[p] << 8) | d[p + 1];
        return v > 32767 ? v - 65536 : v;
    }

    g3(): number {
        const d = this.data;
        const p = this.pos;
        this.pos = p + 3;
        return (d[p] << 16) | (d[p + 1] << 8) | d[p + 2];
    }

    g4(): number {
        const d = this.data;
        const p = this.pos;
        this.pos = p + 4;
        return (d[p] << 24) | (d[p + 1] << 16) | (d[p + 2] << 8) | d[p + 3];
    }`,
        ],
        [
            `    gsmarts(): number {
        return this.view.getUint8(this.pos) < 0x80 ? this.g1() - 0x40 : this.g2() - 0xc000;
    }

    gsmart(): number {
        return this.view.getUint8(this.pos) < 0x80 ? this.g1() : this.g2() - 0x8000;
    }

    gjstr(): string {
        const view: DataView = this.view;
        const length: number = view.byteLength;
        let str: string = '';
        let b: number;
        while ((b = view.getUint8(this.pos++)) !== 10 && this.pos < length) {
            str += String.fromCharCode(b);
        }
        return str;
    }`,
            `    gsmarts(): number {
        return this.data[this.pos] < 0x80 ? this.g1() - 0x40 : this.g2() - 0xc000;
    }

    gsmart(): number {
        return this.data[this.pos] < 0x80 ? this.g1() : this.g2() - 0x8000;
    }

    gjstr(): string {
        const data: Uint8Array = this.data;
        const length: number = data.length;
        let pos: number = this.pos;
        let str: string = '';
        let b: number;
        while (pos < length && (b = data[pos++]) !== 10 && pos < length) {
            str += String.fromCharCode(b);
        }
        this.pos = pos;
        return str;
    }`,
        ],
        [
            `    p1Enc(opcode: number): void {
        this.view.setUint8(this.pos++, (opcode + (this.random?.nextInt ?? 0)) & 0xff);
    }

    p1(value: number): void {
        this.view.setUint8(this.pos++, value);
    }

    p2(value: number): void {
        this.view.setUint16(this.pos, value);
        this.pos += 2;
    }`,
            `    p1Enc(opcode: number): void {
        this.data[this.pos++] = (opcode + (this.random?.nextInt ?? 0)) & 0xff;
    }

    p1(value: number): void {
        this.data[this.pos++] = value;
    }

    p2(value: number): void {
        const d = this.data;
        const p = this.pos;
        d[p] = value >>> 8;
        d[p + 1] = value;
        this.pos = p + 2;
    }`,
        ],
        [
            `    gBit(n: number): number {
        let bytePos: number = this.bitPos >>> 3;
        let remaining: number = 8 - (this.bitPos & 7);
        let value: number = 0;
        this.bitPos += n;

        for (; n > remaining; remaining = 8) {
            value += (this.view.getUint8(bytePos++) & Packet.bitmask[remaining]) << (n - remaining);
            n -= remaining;
        }

        if (n === remaining) {
            value += this.view.getUint8(bytePos) & Packet.bitmask[remaining];
        } else {
            value += (this.view.getUint8(bytePos) >>> (remaining - n)) & Packet.bitmask[n];
        }

        return value;
    }`,
            `    gBit(n: number): number {
        const data = this.data;
        let bytePos: number = this.bitPos >>> 3;
        let remaining: number = 8 - (this.bitPos & 7);
        this.bitPos += n;

        if (n <= remaining) {
            const b = data[bytePos];
            return n === remaining ? (b & Packet.bitmask[remaining]) : ((b >>> (remaining - n)) & Packet.bitmask[n]);
        }

        let value: number = 0;
        for (; n > remaining; remaining = 8) {
            value += (data[bytePos++] & Packet.bitmask[remaining]) << (n - remaining);
            n -= remaining;
        }

        if (n === remaining) {
            value += data[bytePos] & Packet.bitmask[remaining];
        } else {
            value += (data[bytePos] >>> (remaining - n)) & Packet.bitmask[n];
        }

        return value;
    }`,
        ],
    ], 'Packet.ts');
}

export function slimClientEntitySource(src: string): string {
    return replaceOrKeep(src, [
        [
            'export default abstract class ClientEntity extends ModelSource {',
            'const _MOVE_DX = new Int8Array([-1, 0, 1, -1, 1, -1, 0, 1]);\nconst _MOVE_DZ = new Int8Array([1, 1, 1, 0, 0, -1, -1, -1]);\n\nexport default abstract class ClientEntity extends ModelSource {',
        ],
        [
            `                for (let i: number = this.routeLength; i > 0; i--) {
                    this.routeX[i] = this.routeX[i - 1];
                    this.routeZ[i] = this.routeZ[i - 1];
                    this.routeRun[i] = this.routeRun[i - 1];
                }

                this.routeX[0] = x;
                this.routeZ[0] = z;
                this.routeRun[0] = false;`,
            `                // Headless LiteClient snaps directly to routeX[0]/routeZ[0] and never reads route history [1..9].
                this.routeX[0] = x;
                this.routeZ[0] = z;
                this.routeRun[0] = false;`,
        ],
        [
            `    moveCode(running: boolean, direction: number): void {
        let nextX: number = this.routeX[0];
        let nextZ: number = this.routeZ[0];

        if (direction === 0) {
            nextX--;
            nextZ++;
        } else if (direction === 1) {
            nextZ++;
        } else if (direction === 2) {
            nextX++;
            nextZ++;
        } else if (direction === 3) {
            nextX--;
        } else if (direction === 4) {
            nextX++;
        } else if (direction === 5) {
            nextX--;
            nextZ--;
        } else if (direction === 6) {
            nextZ--;
        } else if (direction === 7) {
            nextX++;
            nextZ--;
        }

        if (this.primaryAnim !== -1 && SeqType.list[this.primaryAnim].postanim_move === PostanimMove.ABORTANIM) {
            this.primaryAnim = -1;
        }

        if (this.routeLength < 9) {
            this.routeLength++;
        }

        for (let i: number = this.routeLength; i > 0; i--) {
            this.routeX[i] = this.routeX[i - 1];
            this.routeZ[i] = this.routeZ[i - 1];
            this.routeRun[i] = this.routeRun[i - 1];
        }

        this.routeX[0] = nextX;
        this.routeZ[0] = nextZ;
        this.routeRun[0] = running;
    }`,
            `    moveCode(running: boolean, direction: number): void {
        if ((direction & ~7) === 0) {
            this.routeX[0] += _MOVE_DX[direction];
            this.routeZ[0] += _MOVE_DZ[direction];
        }

        if (this.primaryAnim !== -1 && SeqType.list[this.primaryAnim].postanim_move === PostanimMove.ABORTANIM) {
            this.primaryAnim = -1;
        }

        if (this.routeLength < 9) {
            this.routeLength++;
        }

        this.routeRun[0] = running;
    }`,
        ],
    ], 'ClientEntity.ts');
}

const trimmedIfLists = new WeakSet<object>();
let slimPluginInstalled = false;
let lastMiss: string | undefined;

function replaceOrKeep(src: string, pairs: readonly [string, string][], label = 'unknown'): string {
    let out = src;
    for (let i = 0; i < pairs.length; i++) {
        const [needle, repl] = pairs[i]!;
        if (!out.includes(needle)) {
            console.warn(`HEADLESS_SLIM_MISS ${JSON.stringify({ label, step: i, needle: needle.slice(0, 80) })}`);
            lastMiss = `step ${i} needle ${JSON.stringify(needle.slice(0, 80))}`;
            return src;
        }
        out = out.replace(needle, repl);
    }
    return out;
}

export function slimLruCacheSource(src: string): string {
    return replaceOrKeep(src, [
        [
            '    readonly table: HashTable<T> = new HashTable(1024);',
            '    table: HashTable<T> | null = null;',
        ],
        [
            '    find(key: bigint): T | null {\n        const node = this.table.find(key);',
            '    find(key: bigint): T | null {\n        if (!this.table) return null;\n        const node = this.table.find(key);',
        ],
        [
            '        this.table.put(node, key);',
            '        (this.table ??= new HashTable(1024)).put(node, key);',
        ],
        [
            '    clear(): void {\n        while (true) {',
            '    clear(): void {\n        if (!this.table) return;\n        while (true) {',
        ],
    ], 'LruCache.ts');
}

export function slimModelSource(src: string): string {
    return replaceOrKeep(src, [
        ['    static tmpVertexX: Int32Array = new Int32Array(2000);', '    static tmpVertexX: Int32Array = new Int32Array(0);'],
        ['    static tmpVertexY: Int32Array = new Int32Array(2000);', '    static tmpVertexY: Int32Array = new Int32Array(0);'],
        ['    static tmpVertexZ: Int32Array = new Int32Array(2000);', '    static tmpVertexZ: Int32Array = new Int32Array(0);'],
        ['    static tempFTran: Int32Array = new Int32Array(2000);', '    static tempFTran: Int32Array = new Int32Array(0);'],
        ['    static faceClippedX: boolean[] = new TypedArray1d(4096, false);', '    static faceClippedX: boolean[] = [];'],
        ['    static faceNearClipped: boolean[] = new TypedArray1d(4096, false);', '    static faceNearClipped: boolean[] = [];'],
        ['    static vertexScreenX: Int32Array = new Int32Array(4096);', '    static vertexScreenX: Int32Array = new Int32Array(0);'],
        ['    static vertexScreenY: Int32Array = new Int32Array(4096);', '    static vertexScreenY: Int32Array = new Int32Array(0);'],
        ['    static vertexScreenZ: Int32Array = new Int32Array(4096);', '    static vertexScreenZ: Int32Array = new Int32Array(0);'],
        ['    static vertexViewSpaceX: Int32Array = new Int32Array(4096);', '    static vertexViewSpaceX: Int32Array = new Int32Array(0);'],
        ['    static vertexViewSpaceY: Int32Array = new Int32Array(4096);', '    static vertexViewSpaceY: Int32Array = new Int32Array(0);'],
        ['    static vertexViewSpaceZ: Int32Array = new Int32Array(4096);', '    static vertexViewSpaceZ: Int32Array = new Int32Array(0);'],
        ['    static tmpDepthFaceCount: Int32Array = new Int32Array(1500);', '    static tmpDepthFaceCount: Int32Array = new Int32Array(0);'],
        ['    static tmpDepthFaces: Int32Array[] = new Int32Array2d(1500, 512);', '    static tmpDepthFaces: Int32Array[] = [];'],
        ['    static tmpPriorityFaceCount: Int32Array = new Int32Array(12);', '    static tmpPriorityFaceCount: Int32Array = new Int32Array(0);'],
        ['    static tmpPriorityFaces: Int32Array[] = new Int32Array2d(12, 2000);', '    static tmpPriorityFaces: Int32Array[] = [];'],
        ['    static tmpPriority10FaceDepth: Int32Array = new Int32Array(2000);', '    static tmpPriority10FaceDepth: Int32Array = new Int32Array(0);'],
        ['    static tmpPriority11FaceDepth: Int32Array = new Int32Array(2000);', '    static tmpPriority11FaceDepth: Int32Array = new Int32Array(0);'],
        ['    static tmpPriorityDepthSum: Int32Array = new Int32Array(12);', '    static tmpPriorityDepthSum: Int32Array = new Int32Array(0);'],
    ], 'Model.ts');
}

export function slimPix3dSource(src: string): string {
    return replaceOrKeep(src, [
        ['    static divTable: Int32Array = new Int32Array(512);', '    static divTable: Int32Array = new Int32Array(0);'],
        ['    static divTable2: Int32Array = new Int32Array(2048);', '    static divTable2: Int32Array = new Int32Array(0);'],
        ['    static sinTable: Int32Array = new Int32Array(2048);', '    static sinTable: Int32Array = new Int32Array(0);'],
        ['    static cosTable: Int32Array = new Int32Array(2048);', '    static cosTable: Int32Array = new Int32Array(0);'],
        ['    static colourTable: Int32Array = new Int32Array(65536);', '    static colourTable: Int32Array = new Int32Array(0);'],
        [
            '    static {\n        for (let i: number = 1; i < 512; i++) {',
            '    static {\n        for (let i: number = 1; i < this.divTable.length; i++) {',
        ],
        [
            '        for (let i: number = 1; i < 2048; i++) {',
            '        for (let i: number = 1; i < this.divTable2.length; i++) {',
        ],
        [
            '        for (let i: number = 0; i < 2048; i++) {',
            '        for (let i: number = 0; i < this.sinTable.length; i++) {',
        ],
    ], 'Pix3D.ts');
}

export function slimCacheSource(src: string): string {
    return replaceOrKeep(src, [
        ['    FloType.init(config);', '    // headless: FloType unused'],
        ['    IdkType.init(config);', '    // headless: IdkType unused'],
        ['    VarpType.init(config);', '    // headless: VarpType unused'],
    ], 'cache.ts');
}

export function slimIfTypeSource(src: string): string {
    return replaceOrKeep(src, [
        [
            `    animFrame: number = 0;
    animCycle: number = 0;
    id: number = -1;
    layerId: number = -1;
    type: number = -1;
    buttonType: number = -1;
    clientCode: number = 0;
    width: number = 0;
    height: number = 0;
    trans: number = 0;
    overLayerId: number = -1;
    x: number = 0;
    y: number = 0;
    scripts: (Uint16Array | null)[] | null = null;
    scriptComparator: Uint8Array | null = null;
    scriptOperand: Uint16Array | null = null;
    scrollHeight: number = 0;
    scrollPos: number = 0;
    hide: boolean = false;
    children: number[] | null = null;
    childX: number[] | null = null;
    childY: number[] | null = null;
    linkObjType: Int32Array | null = null;
    linkObjNumber: Int32Array | null = null;
    objSwap: boolean = false;
    objOps: boolean = false;
    objUse: boolean = false;
    objReplace: boolean = false;
    marginX: number = 0;
    marginY: number = 0;
    invBackgroundX: Int16Array | null = null;
    invBackgroundY: Int16Array | null = null;
    invBackground: (Pix32 | null)[] | null = null;
    iop: (string | null)[] | null = null;
    fill: boolean = false;
    centre: boolean = false;
    font: PixFont | null = null;
    shadow: boolean = false;
    text: string | null = null;
    text2: string | null = null;
    colour: number = 0;
    colour2: number = 0;
    colourOver: number = 0;
    colour2Over: number = 0;
    graphic: Pix32 | null = null;
    graphic2: Pix32 | null = null;
    model1Type: number = 0;
    model1Id: number = 0;
    model2Id: number = 0;
    model2Type: number = 0;
    modelAnim: number = 0;
    modelAnim2: number = 0;
    modelZoom: number = 0;
    modelXAn: number = 0;
    modelYAn: number = 0;
    targetVerb: string | null = null;
    targetBase: string | null = null;
    targetMask: number = 0;
    buttonText: string | null = null;`,
            `    declare animFrame: number;
    declare animCycle: number;
    declare id: number;
    declare layerId: number;
    declare type: number;
    declare buttonType: number;
    declare clientCode: number;
    declare width: number;
    declare height: number;
    declare trans: number;
    declare overLayerId: number;
    declare x: number;
    declare y: number;
    declare scripts: (Uint16Array | null)[] | null;
    declare scriptComparator: Uint8Array | null;
    declare scriptOperand: Uint16Array | null;
    declare scrollHeight: number;
    declare scrollPos: number;
    declare hide: boolean;
    declare children: number[] | null;
    declare childX: number[] | null;
    declare childY: number[] | null;
    declare linkObjType: Int32Array | null;
    declare linkObjNumber: Int32Array | null;
    declare objSwap: boolean;
    declare objOps: boolean;
    declare objUse: boolean;
    declare objReplace: boolean;
    declare marginX: number;
    declare marginY: number;
    declare invBackgroundX: Int16Array | null;
    declare invBackgroundY: Int16Array | null;
    declare invBackground: (Pix32 | null)[] | null;
    declare iop: (string | null)[] | null;
    declare fill: boolean;
    declare centre: boolean;
    declare font: PixFont | null;
    declare shadow: boolean;
    declare text: string | null;
    declare text2: string | null;
    declare colour: number;
    declare colour2: number;
    declare colourOver: number;
    declare colour2Over: number;
    declare graphic: Pix32 | null;
    declare graphic2: Pix32 | null;
    declare model1Type: number;
    declare model1Id: number;
    declare model2Id: number;
    declare model2Type: number;
    declare modelAnim: number;
    declare modelAnim2: number;
    declare modelZoom: number;
    declare modelXAn: number;
    declare modelYAn: number;
    declare targetVerb: string | null;
    declare targetBase: string | null;
    declare targetMask: number;
    declare buttonText: string | null;

    static {
        Object.assign(IfType.prototype, {
            animFrame: 0, animCycle: 0, id: -1, layerId: -1, type: -1, buttonType: -1,
            clientCode: 0, width: 0, height: 0, trans: 0, overLayerId: -1, x: 0, y: 0,
            scripts: null, scriptComparator: null, scriptOperand: null, scrollHeight: 0, scrollPos: 0,
            hide: false, children: null, childX: null, childY: null, linkObjType: null, linkObjNumber: null,
            objSwap: false, objOps: false, objUse: false, objReplace: false, marginX: 0, marginY: 0,
            invBackgroundX: null, invBackgroundY: null, invBackground: null, iop: null,
            fill: false, centre: false, font: null, shadow: false, text: null, text2: null,
            colour: 0, colour2: 0, colourOver: 0, colour2Over: 0, graphic: null, graphic2: null,
            model1Type: 0, model1Id: 0, model2Id: 0, model2Type: 0, modelAnim: 0, modelAnim2: 0,
            modelZoom: 0, modelXAn: 0, modelYAn: 0, targetVerb: null, targetBase: null, targetMask: 0, buttonText: null,
        });
    }`,
        ],
        [
            '        this.spriteCache = new LruCache(50000);',
            '        this.spriteCache = null;\n        const internMap = new Map<string, string>();\n        const internStr = (s: string): string => { if (s.length === 0) return ""; let hit = internMap.get(s); if (hit === undefined) { internMap.set(s, s); hit = s; } return hit; };',
        ],
        [
            `            com.type = data.g1();
            com.buttonType = data.g1();
            com.clientCode = data.g2();
            com.width = data.g2();
            com.height = data.g2();
            com.trans = data.g1b();

            com.overLayerId = data.g1();
            if (com.overLayerId === 0) {
                com.overLayerId = -1;
            } else {
                com.overLayerId = ((com.overLayerId - 1) << 8) + data.g1();
            }`,
            `            com.type = data.g1();
            const bt = data.g1();
            if (bt !== -1) com.buttonType = bt;
            const cc = data.g2();
            if (cc !== 0) com.clientCode = cc;
            const w = data.g2();
            if (w !== 0) com.width = w;
            const h = data.g2();
            if (h !== 0) com.height = h;
            data.pos += 1;
            if (data.g1() !== 0) data.pos += 1;`,
        ],
        [
            `            if (com.type === ComponentType.TYPE_LAYER) {
                com.scrollHeight = data.g2();
                com.hide = data.g1() === 1;

                const childCount: number = data.g2();
                com.children = new Array(childCount);
                com.childX = new Array(childCount);
                com.childY = new Array(childCount);

                for (let i: number = 0; i < childCount; i++) {
                    com.children[i] = data.g2();
                    com.childX[i] = data.g2b();
                    com.childY[i] = data.g2b();
                }
            }`,
            `            if (com.type === ComponentType.TYPE_LAYER) {
                const sh = data.g2();
                if (sh !== 0) com.scrollHeight = sh;
                if (data.g1() === 1) com.hide = true;

                const childCount: number = data.g2();
                com.children = new Array(childCount);
                for (let i: number = 0; i < childCount; i++) {
                    com.children[i] = data.g2();
                    data.pos += 4;
                }
            }`,
        ],
        [
            `                com.objSwap = data.g1() === 1;
                com.objOps = data.g1() === 1;
                com.objUse = data.g1() === 1;
                com.objReplace = data.g1() === 1;

                com.marginX = data.g1();
                com.marginY = data.g1();

                com.invBackgroundX = new Int16Array(20);
                com.invBackgroundY = new Int16Array(20);
                com.invBackground = new TypedArray1d(20, null);

                for (let i: number = 0; i < 20; i++) {
                    if (data.g1() === 1) {
                        com.invBackgroundX[i] = data.g2b();
                        com.invBackgroundY[i] = data.g2b();

                        const graphic: string = data.gjstr();
                        if (media && graphic.length > 0) {
                            const spriteIndex: number = graphic.lastIndexOf(',');
                            com.invBackground[i] = this.getSprite(media, graphic.substring(0, spriteIndex), parseInt(graphic.substring(spriteIndex + 1)));
                        }
                    }
                }`,
            `                data.pos += 6;
                for (let i: number = 0; i < 20; i++) {
                    if (data.g1() === 1) {
                        data.pos += 4;
                        data.gjstr();
                    }
                }`,
        ],
        [
            '                for (let i: number = 0; i < 5; i++) {\n                    com.iop[i] = data.gjstr();\n                    if (com.iop[i]!.length === 0) {\n                        com.iop[i] = null;\n                    }\n                }',
            '                for (let i: number = 0; i < 5; i++) {\n                    const op = data.gjstr();\n                    com.iop[i] = op.length === 0 ? null : internStr(op);\n                }',
        ],
        [
            `            if (com.type === ComponentType.TYPE_RECT) {
                com.fill = data.g1() === 1;
            }

            if (com.type === ComponentType.TYPE_TEXT || com.type === ComponentType.TYPE_UNUSED) {
                com.centre = data.g1() === 1;

                const font: number = data.g1();
                if (fonts) {
                    com.font = fonts[font];
                }

                com.shadow = data.g1() === 1;
            }

            if (com.type === ComponentType.TYPE_TEXT) {
                com.text = data.gjstr();
                com.text2 = data.gjstr();
            }

            if (com.type === ComponentType.TYPE_UNUSED || com.type === ComponentType.TYPE_RECT || com.type === ComponentType.TYPE_TEXT) {
                com.colour = data.g4();
            }

            if (com.type === ComponentType.TYPE_RECT || com.type === ComponentType.TYPE_TEXT) {
                com.colour2 = data.g4();
                com.colourOver = data.g4();
                com.colour2Over = data.g4();
            }

            if (com.type === ComponentType.TYPE_GRAPHIC) {
                const graphic: string = data.gjstr();
                if (media && graphic.length > 0) {
                    const index: number = graphic.lastIndexOf(',');
                    com.graphic = this.getSprite(media, graphic.substring(0, index), parseInt(graphic.substring(index + 1), 10));
                }

                const activeGraphic: string = data.gjstr();
                if (media && activeGraphic.length > 0) {
                    const index: number = activeGraphic.lastIndexOf(',');
                    com.graphic2 = this.getSprite(media, activeGraphic.substring(0, index), parseInt(activeGraphic.substring(index + 1), 10));
                }
            }

            if (com.type === ComponentType.TYPE_MODEL) {
                const model: number = data.g1();
                if (model !== 0) {
                    com.model1Type = 1;
                    com.model1Id = ((model - 1) << 8) + data.g1();
                }

                const activeModel: number = data.g1();
                if (activeModel !== 0) {
                    com.model2Type = 1;
                    com.model2Id = ((activeModel - 1) << 8) + data.g1();
                }

                com.modelAnim = data.g1();
                if (com.modelAnim === 0) {
                    com.modelAnim = -1;
                } else {
                    com.modelAnim = ((com.modelAnim - 1) << 8) + data.g1();
                }

                com.modelAnim2 = data.g1();
                if (com.modelAnim2 === 0) {
                    com.modelAnim2 = -1;
                } else {
                    com.modelAnim2 = ((com.modelAnim2 - 1) << 8) + data.g1();
                }

                com.modelZoom = data.g2();
                com.modelXAn = data.g2();
                com.modelYAn = data.g2();
            }

            if (com.type === ComponentType.TYPE_INV_TEXT) {
                com.linkObjType = new Int32Array(com.width * com.height);
                com.linkObjNumber = new Int32Array(com.width * com.height);

                com.centre = data.g1() === 1;

                const font: number = data.g1();
                if (fonts) {
                    com.font = fonts[font];
                }

                com.shadow = data.g1() === 1;
                com.colour = data.g4();
                com.marginX = data.g2b();
                com.marginY = data.g2b();

                com.objOps = data.g1() === 1;

                com.iop = new TypedArray1d(5, null);
                for (let i: number = 0; i < 5; i++) {
                    com.iop[i] = data.gjstr();
                    if (com.iop[i]!.length === 0) {
                        com.iop[i] = null;
                    }
                }
            }`,
            `            if (com.type === ComponentType.TYPE_RECT) {
                data.pos += 1;
            }

            if (com.type === ComponentType.TYPE_TEXT || com.type === ComponentType.TYPE_UNUSED) {
                data.pos += 3;
            }

            if (com.type === ComponentType.TYPE_TEXT) {
                com.text = internStr(data.gjstr());
                data.gjstr();
            }

            if (com.type === ComponentType.TYPE_UNUSED || com.type === ComponentType.TYPE_RECT || com.type === ComponentType.TYPE_TEXT) {
                const col = data.g4();
                if (col !== 0) com.colour = col;
            }

            if (com.type === ComponentType.TYPE_RECT || com.type === ComponentType.TYPE_TEXT) {
                data.pos += 12;
            }

            if (com.type === ComponentType.TYPE_GRAPHIC) {
                data.gjstr();
                data.gjstr();
            }

            if (com.type === ComponentType.TYPE_MODEL) {
                const model: number = data.g1();
                if (model !== 0) {
                    com.model1Type = 1;
                    com.model1Id = ((model - 1) << 8) + data.g1();
                }
                if (data.g1() !== 0) data.pos += 1;
                const anim: number = data.g1();
                com.modelAnim = anim === 0 ? -1 : ((anim - 1) << 8) + data.g1();
                const anim2: number = data.g1();
                com.modelAnim2 = anim2 === 0 ? -1 : ((anim2 - 1) << 8) + data.g1();
                data.pos += 6;
            }

            if (com.type === ComponentType.TYPE_INV_TEXT) {
                com.linkObjType = new Int32Array(com.width * com.height);
                com.linkObjNumber = new Int32Array(com.width * com.height);
                data.pos += 3;
                const col = data.g4();
                if (col !== 0) com.colour = col;
                data.pos += 5;
                com.iop = new TypedArray1d(5, null);
                for (let i: number = 0; i < 5; i++) {
                    const op = data.gjstr();
                    com.iop[i] = op.length === 0 ? null : internStr(op);
                }
            }`,
        ],
        [
            '            if (com.buttonType === ButtonType.BUTTON_TARGET || com.type === ComponentType.TYPE_INV) {\n                com.targetVerb = data.gjstr();\n                com.targetBase = data.gjstr();\n                com.targetMask = data.g2();\n            }',
            '            if (com.buttonType === ButtonType.BUTTON_TARGET || com.type === ComponentType.TYPE_INV) {\n                data.gjstr();\n                data.gjstr();\n                com.targetMask = data.g2();\n            }',
        ],
        [
            '                com.buttonText = data.gjstr();',
            '                com.buttonText = internStr(data.gjstr());',
        ],
        [
            '        this.spriteCache = null;\n    }',
            '        internMap.clear();\n        this.spriteCache = null;\n    }',
        ],
    ], 'IfType.ts');
}

export function slimSeqTypeSource(src: string): string {
    return replaceOrKeep(src, [
        [
            '    decode(dat: Packet): void {\n        while (true) {',
            '    decode(dat: Packet): void {\n        let hadWalkmerge = false;\n        while (true) {',
        ],
        [
            '                this.frames = new Int16Array(this.numFrames);\n                this.iframes = new Int16Array(this.numFrames);\n                this.delay = new Int16Array(this.numFrames);\n\n                for (let i: number = 0; i < this.numFrames; i++) {\n                    this.frames[i] = dat.g2();\n\n                    this.iframes[i] = dat.g2();\n                    if (this.iframes[i] === 65535) {\n                        this.iframes[i] = -1;\n                    }\n\n                    this.delay[i] = dat.g2();\n                }',
            '                this.delay = new Int16Array(this.numFrames);\n\n                for (let i: number = 0; i < this.numFrames; i++) {\n                    dat.pos += 4;\n                    this.delay[i] = dat.g2();\n                }',
        ],
        [
            '            } else if (code === 3) {\n                const count: number = dat.g1();\n                this.walkmerge = new Int32Array(count + 1);\n\n                for (let i: number = 0; i < count; i++) {\n                    this.walkmerge[i] = dat.g1();\n                }\n\n                this.walkmerge[count] = 9999999;',
            '            } else if (code === 3) {\n                const count: number = dat.g1();\n                dat.pos += count;\n                hadWalkmerge = true;',
        ],
        [
            '            this.iframes = new Int16Array(1);\n            this.iframes[0] = -1;',
            '            this.iframes = null;',
        ],
        [
            `        if (this.preanim_move === -1) {
            if (this.walkmerge === null) {
                this.preanim_move = PreanimMove.DELAYMOVE;
            } else {
                this.preanim_move = PreanimMove.MERGE;
            }
        }

        if (this.postanim_move === -1) {
            if (this.walkmerge === null) {
                this.postanim_move = PostanimMove.DELAYMOVE;
            } else {
                this.postanim_move = PostanimMove.MERGE;
            }
        }`,
            `        if (this.preanim_move === -1) {
            this.preanim_move = hadWalkmerge ? PreanimMove.MERGE : PreanimMove.DELAYMOVE;
        }

        if (this.postanim_move === -1) {
            this.postanim_move = hadWalkmerge ? PostanimMove.MERGE : PostanimMove.DELAYMOVE;
        }`,
        ],
    ], 'SeqType.ts');
}

export function slimSpotTypeSource(src: string): string {
    return replaceOrKeep(src, [
        [
            '    recol_s: Uint16Array = new Uint16Array(6);\n    recol_d: Uint16Array = new Uint16Array(6);',
            '    recol_s: Uint16Array | null = null;\n    recol_d: Uint16Array | null = null;',
        ],
        [
            '            } else if (code >= 40 && code < 50) {\n                this.recol_s[code - 40] = dat.g2();\n            } else if (code >= 50 && code < 60) {\n                this.recol_d[code - 50] = dat.g2();',
            '            } else if (code >= 40 && code < 50) {\n                dat.pos += 2;\n            } else if (code >= 50 && code < 60) {\n                dat.pos += 2;',
        ],
    ], 'SpotType.ts');
}

export function slimInterfacesSource(src: string): string {
    if (!src.includes('this.list = base.slice();') || !src.includes('export function captureBaseInterfaces()')) {
        console.warn(`HEADLESS_SLIM_MISS ${JSON.stringify({ label: 'interfaces.ts', step: 0, needle: 'captureBaseInterfaces/base.slice' })}`);
        lastMiss = 'step 0 needle captureBaseInterfaces/base.slice';
        return src;
    }
    return `import IfType from '#/config/IfType.js';

let liveList: IfType[] | null = null;
const savedBase = new Map<number, IfType>();
let activeTable: InterfaceTable | null = null;

export function captureBaseInterfaces(): void {
    if (!liveList) {
        liveList = IfType.list;
        savedBase.clear();
        activeTable = null;
    }
}

export function resetBaseInterfaces(): void {
    if (liveList && activeTable) {
        for (const id of activeTable.overrideKeys()) {
            const orig = savedBase.get(id);
            if (orig !== undefined) liveList[id] = orig;
        }
    }
    liveList = null;
    savedBase.clear();
    activeTable = null;
}

export class InterfaceTable {
    private readonly overrides = new Map<number, IfType>();

    constructor() {
        if (!liveList) {
            throw new Error('lite: InterfaceTable created before the interface archive was loaded (call loadCache first)');
        }
    }

    overrideKeys(): IterableIterator<number> {
        return this.overrides.keys();
    }

    get list(): IfType[] {
        this.activate();
        return liveList!;
    }

    activate(): void {
        if (!liveList) return;
        if (activeTable === this && IfType.list === liveList) return;
        if (activeTable) {
            for (const id of activeTable.overrides.keys()) {
                const orig = savedBase.get(id);
                if (orig !== undefined) liveList[id] = orig;
            }
        }
        for (const [id, com] of this.overrides) {
            liveList[id] = com;
        }
        activeTable = this;
        IfType.list = liveList;
    }

    mutable(id: number): IfType | undefined {
        const existing = this.overrides.get(id);
        if (existing) return existing;
        const shared = savedBase.get(id) ?? liveList?.[id];
        if (!shared) return undefined;
        if (!savedBase.has(id)) savedBase.set(id, shared);
        const copy: IfType = Object.assign(Object.create(IfType.prototype) as IfType, shared);
        if (shared.linkObjType) copy.linkObjType = shared.linkObjType.slice();
        if (shared.linkObjNumber) copy.linkObjNumber = shared.linkObjNumber.slice();
        this.overrides.set(id, copy);
        if (activeTable === this && liveList) liveList[id] = copy;
        return copy;
    }

    release(): void {
        if (activeTable === this && liveList) {
            for (const id of this.overrides.keys()) {
                const orig = savedBase.get(id);
                if (orig !== undefined) liveList[id] = orig;
            }
            activeTable = null;
        }
        this.overrides.clear();
    }

    get clonedCount(): number {
        return this.overrides.size;
    }

    owns(id: number): boolean {
        return this.overrides.has(id);
    }
}
`;
}

export function slimLiteClientSource(src: string): string {
    return replaceOrKeep(src, [
        [
            'export const MAX_PLAYER_COUNT = 2048;',
            'export const MAX_PLAYER_COUNT = 2048;\nconst SHARED_ENTITY_UPDATE_IDS = new Int32Array(MAX_PLAYER_COUNT);\nconst SHARED_ENTITY_REMOVAL_IDS = new Int32Array(MAX_PLAYER_COUNT);\nconst RESOLVED_PUMP_VOID: Promise<void> = Promise.resolve();\nconst _activeAnimEntities: ClientEntity[] = [];',
        ],
        [
            "import { handlePacket } from './protocol/incoming.js';",
            "import { drainPacketsSync, handlePacket, handlePacketSync } from './protocol/incoming.js';",
        ],
        [
            '    playerIds: Int32Array = new Int32Array(MAX_PLAYER_COUNT);',
            '    playerIds: Int32Array = new Int32Array(256);\n    invVersion = 0;\n    statVersion = 0;\n    varVersion = 0;\n    groundObjVersion = 0;',
        ],
        [
            '    npc: (ClientNpc | null)[] = new TypedArray1d(16384, null);\n    npcIds: Int32Array = new Int32Array(16384);',
            '    npc: (ClientNpc | null)[] = [];\n    npcIds: Int32Array = new Int32Array(512);',
        ],
        [
            '    groundObj: (LinkList<ClientObj> | null)[][][] = new TypedArray3d(BuildArea.LEVELS, BuildArea.SIZE, BuildArea.SIZE, null);',
            '    groundObj: (LinkList<ClientObj> | null)[][][] = [[], [], [], []];',
        ],
        [
            '    var: number[] = [];\n    varServ: number[] = [];',
            '    var: number[] = new Int32Array(2048) as unknown as number[];\n    varServ: number[] = new Int32Array(2048) as unknown as number[];',
        ],
        [
            '    entityUpdateIds: Int32Array = new Int32Array(MAX_PLAYER_COUNT);\n    entityRemovalIds: Int32Array = new Int32Array(MAX_PLAYER_COUNT);\n    playerAppearanceBuffer: (Packet | null)[] = new TypedArray1d(MAX_PLAYER_COUNT, null);',
            '    entityUpdateIds: Int32Array = SHARED_ENTITY_UPDATE_IDS;\n    entityRemovalIds: Int32Array = SHARED_ENTITY_REMOVAL_IDS;\n    playerAppearanceBuffer: (Packet | null)[] = [];',
        ],
        [
            '        for (let i = 0; i < 5000; i++) {\n            this.var[i] = 0;\n            this.varServ[i] = 0;\n        }',
            '        // Int32Array var/varServ are zero-initialized.',
        ],
        [
            `    async pumpPackets(): Promise<void> {
        let guard = 0;
        while (!this.loggedOut && (await handlePacket(this))) {
            if (++guard > 5000) {
                break;
            }
        }
        this.snapEntities();
    }`,
            `    pumpPackets(): Promise<void> {
        const stream = this.conn?.stream as { readBytesSync?: (dst: Uint8Array, off: number, len: number) => boolean; readByteSync?: () => number; available?: number } | undefined;
        if (stream && typeof stream.readByteSync === 'function') {
            const guard = drainPacketsSync(this, 5000);
            if (!this.loggedOut && guard <= 5000 && (stream.available ?? 0) > 0) {
                return this.pumpPacketsAsync(guard);
            }
            if (guard > 0) {
                this.snapEntities();
            }
            return RESOLVED_PUMP_VOID;
        }
        return this.pumpPacketsAsync(0);
    }

    private async pumpPacketsAsync(initialGuard: number): Promise<void> {
        const stream = this.conn?.stream as { readBytesSync?: (dst: Uint8Array, off: number, len: number) => boolean; available?: number } | undefined;
        let guard = initialGuard;
        if (guard === 0 && stream && typeof stream.readBytesSync === 'function') {
            while (!this.loggedOut && (stream.available ?? 0) > 0 && handlePacketSync(this)) {
                if (++guard > 5000) {
                    break;
                }
            }
        }
        if (!this.loggedOut && guard <= 5000) {
            while (!this.loggedOut && (await handlePacket(this))) {
                if (++guard > 5000) {
                    break;
                }
            }
        }
        if (guard > 0) {
            this.snapEntities();
        }
    }`,
        ],
        [
            `    private snapEntities(): void {
        const snap = (e: ClientPlayer | ClientNpc): void => {
            e.x = e.routeX[0] * 128 + e.size * 64;
            e.z = e.routeZ[0] * 128 + e.size * 64;
        };

        if (this.localPlayer) {
            snap(this.localPlayer);
        }
        for (let i = 0; i < this.playerCount; i++) {
            const p = this.players[this.playerIds[i]];
            if (p) {
                snap(p);
            }
        }
        for (let i = 0; i < this.npcCount; i++) {
            const n = this.npc[this.npcIds[i]];
            if (n) {
                snap(n);
            }
        }
    }`,
            `    private snapEntities(): void {
        const lp = this.localPlayer;
        if (lp) {
            const half = lp.size << 6;
            lp.x = (lp.routeX[0] << 7) + half;
            lp.z = (lp.routeZ[0] << 7) + half;
        }
        const playerCount = this.playerCount;
        if (playerCount > 0) {
            const players = this.players;
            const playerIds = this.playerIds;
            for (let i = 0; i < playerCount; i++) {
                const p = players[playerIds[i]];
                if (p) {
                    const half = p.size << 6;
                    p.x = (p.routeX[0] << 7) + half;
                    p.z = (p.routeZ[0] << 7) + half;
                }
            }
        }
        const npcCount = this.npcCount;
        if (npcCount > 0) {
            const npcs = this.npc;
            const npcIds = this.npcIds;
            for (let i = 0; i < npcCount; i++) {
                const n = npcs[npcIds[i]];
                if (n) {
                    const half = n.size << 6;
                    n.x = (n.routeX[0] << 7) + half;
                    n.z = (n.routeZ[0] << 7) + half;
                }
            }
        }
    }`,
        ],
        [
            `    tickCycle(): void {
        this.cycle.value++;
        this.ageAnims();
    }`,
            `    tickCycle(): void {
        this.cycle.value++;
        this.ageAnims();
    }

    tickCycles(count: number): void {
        if (count <= 0) return;
        let activeLen = 0;
        const lp = this.localPlayer;
        if (lp && (lp.spotanimId !== -1 || lp.primaryAnim !== -1 || lp.primaryAnimDelay > 0)) {
            _activeAnimEntities[activeLen++] = lp;
        }
        const pCount = this.playerCount;
        if (pCount > 0) {
            const players = this.players;
            const playerIds = this.playerIds;
            for (let i = 0; i < pCount; i++) {
                const p = players[playerIds[i]];
                if (p && (p.spotanimId !== -1 || p.primaryAnim !== -1 || p.primaryAnimDelay > 0)) {
                    _activeAnimEntities[activeLen++] = p;
                }
            }
        }
        const nCount = this.npcCount;
        if (nCount > 0) {
            const npcs = this.npc;
            const npcIds = this.npcIds;
            for (let i = 0; i < nCount; i++) {
                const n = npcs[npcIds[i]];
                if (n && (n.spotanimId !== -1 || n.primaryAnim !== -1 || n.primaryAnimDelay > 0)) {
                    _activeAnimEntities[activeLen++] = n;
                }
            }
        }
        if (activeLen === 0) {
            this.cycle.value += count;
            return;
        }
        const animSpeed = Math.ceil(this.tickSpeedMultiplier);
        const cycle = this.cycle;
        try {
            for (let k = 0; k < count; k++) {
                cycle.value++;
                for (let i = 0; i < activeLen; ) {
                    const e = _activeAnimEntities[i]!;
                    this.ageEntityAnimWithSpeed(e, animSpeed);
                    if (e.spotanimId === -1 && e.primaryAnim === -1 && e.primaryAnimDelay === 0) {
                        _activeAnimEntities[i] = _activeAnimEntities[--activeLen]!;
                    } else {
                        i++;
                    }
                }
                if (activeLen === 0) {
                    cycle.value += count - k - 1;
                    break;
                }
            }
        } finally {
            _activeAnimEntities.length = 0;
        }
    }`,
        ],
        [
            `    private ageEntityAnim(e: ClientEntity): void {
        const animSpeed = Math.ceil(this.tickSpeedMultiplier);`,
            `    private ageEntityAnim(e: ClientEntity): void {
        this.ageEntityAnimWithSpeed(e, Math.ceil(this.tickSpeedMultiplier));
    }

    private ageEntityAnimWithSpeed(e: ClientEntity, animSpeed: number): void {`,
        ],
        [
            `    notifyGameTick(): void {
        // Measure the real server tick interval off PLAYER_INFO (which arrives
        // exactly once per tick), same EMA and clamp as Client.ts ~8775, so
        // ageEntityAnim replays anims at the speed the browser client would.
        const now = performance.now();
        if (this.lastTickTime > 0) {
            const interval = now - this.lastTickTime;
            this.measuredTickInterval = this.measuredTickInterval * 0.8 + interval * 0.2;
            this.tickSpeedMultiplier = Math.max(1, 420 / this.measuredTickInterval);
        }
        this.lastTickTime = now;

        this.onGameTickCallback?.();
    }`,
            `    notifyGameTick(): void {
        if (!(this as { _fixedTickSpeed?: boolean })._fixedTickSpeed) {
            const now = performance.now();
            if (this.lastTickTime > 0) {
                const interval = now - this.lastTickTime;
                this.measuredTickInterval = this.measuredTickInterval * 0.8 + interval * 0.2;
                this.tickSpeedMultiplier = Math.max(1, 420 / this.measuredTickInterval);
            }
            this.lastTickTime = now;
        }

        this.onGameTickCallback?.();
    }`,
        ],
        [
            `for (const name of Object.getOwnPropertyNames(LiteClient.prototype)) {
    if (name === 'constructor' || name === 'activate') {
        continue;
    }`,
            `const NO_IF_ACTIVATE = new Set([
    'constructor', 'activate', 'pumpPackets', 'pumpPacketsAsync', 'snapEntities',
    'tickCycle', 'tickCycles', 'ageAnims', 'ageEntityAnim', 'ageEntityAnimWithSpeed',
    'notifyGameTick', 'flush', 'writeOpcode', 'isInGame', 'isLoggedOut', 'getClientCycle',
    'isModalOpen', 'getModalInterface', 'isViewportInterfaceOpen', 'getViewportInterface',
    'isDialogOpen', 'isWaitingForDialog', 'isChatBackInputOpen',
]);
for (const name of Object.getOwnPropertyNames(LiteClient.prototype)) {
    if (NO_IF_ACTIVATE.has(name)) {
        continue;
    }`,
        ],
        [
            `        const dialogOptions: Array<{ index: number; text: string; componentId?: number; buttonType?: number }> = [];
        const allDialogComponents: Array<{ id: number; type: number; buttonType: number; option: string; text: string }> = [];
        if (this.chatModalId !== -1) {
            for (const opt of this.getDialogOptions()) {
                dialogOptions.push({ index: opt.index, text: opt.text, componentId: opt.componentId, buttonType: opt.buttonType });
            }
            for (const comp of this.debugDialogComponents()) {
                allDialogComponents.push(comp);
            }
        }

        const interfaceOptions: Array<{ index: number; text: string; componentId: number; modelId?: number }> = [];
        if (this.isViewportInterfaceOpen()) {
            for (const opt of this.getInterfaceOptions()) {
                interfaceOptions.push(opt.modelId !== undefined
                    ? { index: opt.index, text: opt.text, componentId: opt.componentId, modelId: opt.modelId }
                    : { index: opt.index, text: opt.text, componentId: opt.componentId });
            }
        }

        return {
            ...baseState,
            dialog: {
                ...baseState.dialog,
                isOpen: this.isDialogOpen(),
                options: dialogOptions,
                isWaiting: this.isWaitingForDialog(),
                allComponents: allDialogComponents
            },
            interface: {
                ...baseState.interface,
                isOpen: this.isViewportInterfaceOpen(),
                interfaceId: this.getViewportInterface(),
                options: interfaceOptions,
                debugInfo: this.isViewportInterfaceOpen() ? this.getInterfaceDebugInfo(this.getViewportInterface()) : []
            },
            modalOpen: this.isModalOpen(),
            modalInterface: this.getModalInterface()
        };`,
            `        const out = baseState as BotWorldState;
        const modalOpen = this.isModalOpen();
        const modalInterface = this.getModalInterface();
        const dialogOpen = this.isDialogOpen();
        const dialogWaiting = this.isWaitingForDialog();
        const client = this;
        const baseDialogDesc = Object.getOwnPropertyDescriptor(baseState, 'dialog');
        let dialogMaterialized: BotWorldState['dialog'] | null = null;
        Object.defineProperty(out, 'dialog', {
            enumerable: true,
            configurable: true,
            get() {
                if (dialogMaterialized !== null) return dialogMaterialized;
                client.interfaces.activate();
                const d = baseDialogDesc?.get ? baseDialogDesc.get.call(out) : baseDialogDesc?.value;
                const dialogOptions: Array<{ index: number; text: string; componentId?: number; buttonType?: number }> = [];
                const allDialogComponents: Array<{ id: number; type: number; buttonType: number; option: string; text: string }> = [];
                if (dialogOpen) {
                    for (const opt of client.getDialogOptions()) {
                        dialogOptions.push({ index: opt.index, text: opt.text, componentId: opt.componentId, buttonType: opt.buttonType });
                    }
                    for (const comp of client.debugDialogComponents()) {
                        allDialogComponents.push(comp);
                    }
                }
                dialogMaterialized = {
                    ...d,
                    isOpen: dialogOpen,
                    options: dialogOptions,
                    isWaiting: dialogWaiting,
                    allComponents: allDialogComponents
                };
                Object.defineProperty(out, 'dialog', { value: dialogMaterialized, enumerable: true, writable: true, configurable: true });
                return dialogMaterialized;
            },
            set(value) {
                dialogMaterialized = value;
                Object.defineProperty(out, 'dialog', { value, enumerable: true, writable: true, configurable: true });
            }
        });
        const baseInterfaceDesc = Object.getOwnPropertyDescriptor(baseState, 'interface');
        let ifaceMaterialized: BotWorldState['interface'] | null = null;
        Object.defineProperty(out, 'interface', {
            enumerable: true,
            configurable: true,
            get() {
                if (ifaceMaterialized !== null) return ifaceMaterialized;
                client.interfaces.activate();
                const interfaceOptions: Array<{ index: number; text: string; componentId: number; modelId?: number }> = [];
                if (modalOpen) {
                    for (const opt of client.getInterfaceOptions()) {
                        interfaceOptions.push(opt.modelId !== undefined
                            ? { index: opt.index, text: opt.text, componentId: opt.componentId, modelId: opt.modelId }
                            : { index: opt.index, text: opt.text, componentId: opt.componentId });
                    }
                }
                ifaceMaterialized = {
                    ...(baseInterfaceDesc?.get ? baseInterfaceDesc.get.call(out) : baseInterfaceDesc?.value),
                    isOpen: modalOpen,
                    interfaceId: modalInterface,
                    options: interfaceOptions,
                    debugInfo: modalOpen ? client.getInterfaceDebugInfo(modalInterface) : []
                };
                Object.defineProperty(out, 'interface', { value: ifaceMaterialized, enumerable: true, writable: true, configurable: true });
                return ifaceMaterialized;
            },
            set(value) {
                ifaceMaterialized = value;
                Object.defineProperty(out, 'interface', { value, enumerable: true, writable: true, configurable: true });
            }
        });
        out.modalOpen = modalOpen;
        out.modalInterface = modalInterface;
        return out;`,
        ],
    ], 'LiteClient.ts');
}

/**
 * The trade side view (3322) opens before its first item list arrives. An offer in that tick would carry item id 0, and
 * the server refuses it without a message (InvButtonHandler), so the handover loses 2 ticks. The view shows the
 * inventory, slot by slot, so the id comes from there while the view is empty.
 */
export function slimActionsSource(src: string): string {
    return replaceOrKeep(src, [[
        '    const itemId = slotItemId(componentId, slot);\n\n    c.writeOpcode([ClientProt.INV_BUTTON1,',
        '    const itemId = slotItemId(componentId, slot) || (componentId === 3322 ? slotItemId(INVENTORY_INTERFACE_ID, slot) : 0);\n\n    c.writeOpcode([ClientProt.INV_BUTTON1,',
    ]], 'actions.ts');
}

export function slimReachSource(src: string): string {
    return replaceOrKeep(src, [
        [
            'const SIZE = BuildArea.SIZE;\nconst TILES = SIZE * SIZE;',
            'const SIZE = BuildArea.SIZE;\nconst TILES = SIZE * SIZE;\nconst SHARED_QUEUE = new Int32Array(TILES);',
        ],
        [
            '    private readonly stamp = new Int32Array(TILES);\n    private readonly queue = new Int32Array(TILES);\n    private generation = 0;',
            '    private stamp: Int32Array | null = null;\n    private generation = 0;\n    private fillStamp = 0;',
        ],
        [
            `    canReachEntity(routeX: number, routeZ: number, size: number): boolean {
        return this.canReach(entityRule(routeX, routeZ, size));
    }

    canReachTile(sceneX: number, sceneZ: number): boolean {
        return this.canReach(tileRule(sceneX, sceneZ));
    }

    /** Returns null when the loc's (shape, angle) can't be recovered from the scene. */
    canReachLoc(sceneX: number, sceneZ: number, locId: number): boolean | null {
        const info = this.client.locSceneInfo?.(sceneX, sceneZ, locId);
        if (!info) {
            return null;
        }
        return this.canReach(locRule(sceneX, sceneZ, locId, info.shape, info.angle));
    }`,
            `    prepareFill(): CollisionMap | null {
        return this.fill();
    }

    getFillStamp(): number {
        return this.fillStamp;
    }

    testEntityDirect(map: CollisionMap, routeX: number, routeZ: number, size: number): boolean {
        const n = size > 0 ? size : 1;
        return this.testCoords(map, routeX, routeZ, n, n, 0, 0, 0);
    }

    testLocShapeDirect(map: CollisionMap, sceneX: number, sceneZ: number, locId: number, shape: number, angle: number): boolean {
        if (shape === LocShape.CENTREPIECE_STRAIGHT || shape === LocShape.CENTREPIECE_DIAGONAL || shape === LocShape.GROUND_DECOR) {
            const loc = LocType.list(locId);
            const flat = angle === LocAngle.WEST || angle === LocAngle.EAST;
            const width = flat ? loc.width : loc.length;
            const length = flat ? loc.length : loc.width;
            let forceapproach = loc.forceapproach;
            if (angle !== 0) {
                forceapproach = ((forceapproach << angle) & 0xf) + (forceapproach >> (4 - angle));
            }
            return this.testCoords(map, sceneX, sceneZ, width, length, 0, 0, forceapproach);
        }
        return this.testCoords(map, sceneX, sceneZ, 0, 0, angle, shape + 1, 0);
    }

    canReachEntity(routeX: number, routeZ: number, size: number): boolean {
        const map = this.fill();
        if (!map) return false;
        const n = size > 0 ? size : 1;
        return this.testCoords(map, routeX, routeZ, n, n, 0, 0, 0);
    }

    canReachTile(sceneX: number, sceneZ: number): boolean {
        const map = this.fill();
        if (!map) return false;
        return this.testCoords(map, sceneX, sceneZ, 0, 0, 0, 0, 0);
    }

    /** Returns null when the loc's (shape, angle) can't be recovered from the scene. */
    canReachLoc(sceneX: number, sceneZ: number, locId: number): boolean | null {
        const info = this.client.locSceneInfo?.(sceneX, sceneZ, locId);
        if (!info) {
            return null;
        }
        return this.canReachLocShape(sceneX, sceneZ, locId, info.shape, info.angle);
    }

    canReachLocShape(sceneX: number, sceneZ: number, locId: number, shape: number, angle: number): boolean {
        const map = this.fill();
        if (!map) return false;
        if (shape === LocShape.CENTREPIECE_STRAIGHT || shape === LocShape.CENTREPIECE_DIAGONAL || shape === LocShape.GROUND_DECOR) {
            const loc = LocType.list(locId);
            const flat = angle === LocAngle.WEST || angle === LocAngle.EAST;
            const width = flat ? loc.width : loc.length;
            const length = flat ? loc.length : loc.width;
            let forceapproach = loc.forceapproach;
            if (angle !== 0) {
                forceapproach = ((forceapproach << angle) & 0xf) + (forceapproach >> (4 - angle));
            }
            return this.testCoords(map, sceneX, sceneZ, width, length, 0, 0, forceapproach);
        }
        return this.testCoords(map, sceneX, sceneZ, 0, 0, angle, shape + 1, 0);
    }`,
        ],
        [
            '        if (this.valid && version !== undefined && this.filledMap === map && this.filledVersion === version && this.filledX === srcX && this.filledZ === srcZ) {\n            return map;\n        }',
            '        if (this.valid && this.stamp !== null && version !== undefined && this.filledMap === map && this.filledVersion === version) {\n            if (this.filledX === srcX && this.filledZ === srcZ) {\n                return map;\n            }\n            const flags = map.flags;\n            if ((flags[this.filledX * SIZE + this.filledZ] & CollisionFlag.SQ_BLOCKED) === 0\n                && (flags[srcX * SIZE + srcZ] & CollisionFlag.SQ_BLOCKED) === 0\n                && this.stamp[srcX * SIZE + srcZ] === this.generation) {\n                this.filledX = srcX;\n                this.filledZ = srcZ;\n                return map;\n            }\n        }',
        ],
        [
            '        const stamp = this.stamp;\n        const queue = this.queue;\n        const flags = map.flags;\n        const gen = ++this.generation;',
            '        const stamp = (this.stamp ??= new Int32Array(TILES));\n        const queue = SHARED_QUEUE;\n        const flags = map.flags;\n        if (this.generation >= 0x7fffffff) { stamp.fill(0); this.generation = 0; }\n        const gen = ++this.generation;\n        this.fillStamp++;',
        ],
        [
            `    private test(map: CollisionMap, rule: ReachRule): boolean {
        const { dx, dz, locWidth, locLength, locAngle, locShape, forceapproach } = rule;
        const gen = this.generation;

        // A 0x0 footprint (ground items) still needs the destination tile itself
        // considered, which is what the \`sx === dx && sz === dz\` arm below does.
        const spanX = locWidth > 0 ? locWidth : 1;
        const spanZ = locLength > 0 ? locLength : 1;

        for (let sx = dx - 1; sx <= dx + spanX; sx++) {
            if (sx < 0 || sx >= SIZE) continue;

            for (let sz = dz - 1; sz <= dz + spanZ; sz++) {
                if (sz < 0 || sz >= SIZE) continue;
                if (this.stamp[CollisionMap.index(sx, sz)] !== gen) continue;`,
            `    private test(map: CollisionMap, rule: ReachRule): boolean {
        return this.testCoords(map, rule.dx, rule.dz, rule.locWidth, rule.locLength, rule.locAngle, rule.locShape, rule.forceapproach);
    }

    private testCoords(map: CollisionMap, dx: number, dz: number, locWidth: number, locLength: number, locAngle: number, locShape: number, forceapproach: number): boolean {
        const stamp = this.stamp;
        if (!stamp) return false;
        const gen = this.generation;
        const spanX = locWidth > 0 ? locWidth : 1;
        const spanZ = locLength > 0 ? locLength : 1;

        for (let sx = dx - 1; sx <= dx + spanX; sx++) {
            if (sx < 0 || sx >= SIZE) continue;
            const rowBase = sx * SIZE;

            for (let sz = dz - 1; sz <= dz + spanZ; sz++) {
                if (sz < 0 || sz >= SIZE) continue;
                if (stamp[rowBase + sz] !== gen) continue;`,
        ],
    ], 'reach.ts');
}

export function slimZoneSource(src: string): string {
    return replaceOrKeep(src, [
        [
            'opcode: number): void {',
            'opcode: number, enclosed = false): void {',
        ],
        [
            '            if (inArea) {\n                if (!c.groundObj[level][x][z]) {\n                    c.groundObj[level][x][z] = new LinkList();\n                }\n                c.groundObj[level][x][z]?.push(new ClientObj(type, count));\n            }',
            `            if (inArea) {
                const row = (c.groundObj[level][x] ??= new Array(BuildArea.SIZE).fill(null));
                if (!row[z]) row[z] = new LinkList();
                const obj = new ClientObj(type, count);
                row[z]!.push(obj);
                // Zone.addObj encloses public drops. A full zone replay sends both kinds as ordinary adds.
                if (enclosed || (c as any).replayedZone === (c.zoneUpdateX << 8 | c.zoneUpdateZ)) {
                    (obj as any).publicPile = true;
                    (c as any).onPublicGround?.(type, c.mapBuildBaseX + x, c.mapBuildBaseZ + z, level);
                }
                c.groundObjVersion = (c.groundObjVersion ?? 0) + 1;
            }`,
        ],
        [
            '            if (inArea) {\n                const objs = c.groundObj[level][x][z];\n                if (objs) {\n                    for (let obj = objs.head(); obj !== null; obj = objs.next()) {\n                        if (obj.id === (type & 0x7fff)) {\n                            obj.unlink();\n                            break;\n                        }\n                    }\n                    if (objs.head() === null) {\n                        c.groundObj[level][x][z] = null;\n                    }\n                }\n            }',
            '            if (inArea) {\n                const row = c.groundObj[level][x];\n                const objs = row?.[z];\n                if (objs) {\n                    for (let obj = objs.head(); obj !== null; obj = objs.next()) {\n                        if (obj.id === (type & 0x7fff)) {\n                            obj.unlink();\n                            break;\n                        }\n                    }\n                    if (objs.head() === null) {\n                        row![z] = null;\n                    }\n                    c.groundObjVersion = (c.groundObjVersion ?? 0) + 1;\n                }\n            }',
        ],
        [
            '            if (inArea) {\n                const objs = c.groundObj[level][x][z];',
            `            if (inArea) {
                c.groundObjVersion = (c.groundObjVersion ?? 0) + 1;
                const objs = c.groundObj[level][x]?.[z];
                // World.addObj can mark the owner's public pile SHARED_OWNER on a count-only merge.
                // The wire identifies a stack by its old count, so an equal-count collision is ambiguous.
                if (objs && (c as any).onPublicGround) {
                    for (let p = objs.head(); p !== null; p = objs.next()) {
                        if (p.id === (type & 0x7fff) && p.count === oldCount && (p as any).publicPile) {
                            (c as any).onPublicGround(p.id, c.mapBuildBaseX + x, c.mapBuildBaseZ + z, level);
                            break;
                        }
                    }
                }`,
        ],
        [
            '            if (inArea && pid !== c.selfSlot) {',
            `            if (inArea && pid === c.selfSlot) {
                (c as any).onPublicGround?.(id, c.mapBuildBaseX + x, c.mapBuildBaseZ + z, level, true);
                const objs = c.groundObj[level][x]?.[z];
                if (objs) for (let p = objs.head(); p !== null; p = objs.next()) {
                    if (p.id === id) (p as any).publicPile = true;
                }
            }
            if (inArea && pid !== c.selfSlot) {`,
        ],
        [
            '            if (inArea && pid !== c.selfSlot) {\n                if (!c.groundObj[level][x][z]) {\n                    c.groundObj[level][x][z] = new LinkList();\n                }\n                c.groundObj[level][x][z]?.push(new ClientObj(id, count));\n            }',
            '            if (inArea && pid !== c.selfSlot) {\n                const row = (c.groundObj[level][x] ??= new Array(BuildArea.SIZE).fill(null));\n                if (!row[z]) row[z] = new LinkList();\n                row[z]!.push(new ClientObj(id, count));\n                c.groundObjVersion = (c.groundObjVersion ?? 0) + 1;\n'
            // Another player's drop turned public here; the server keeps that player as its owner (ironman-ground-gate.ts).
            + '                const revealed = ((c as any).revealedGround ??= []) as { x: number; z: number; level: number; id: number; pid: number }[];\n'
            + '                revealed.push({ x: c.mapBuildBaseX + x, z: c.mapBuildBaseZ + z, level, id, pid });\n'
            + '                if (revealed.length > 256) revealed.splice(0, revealed.length - 256);\n'
            + '            }',
        ],
        [
            'export function zonePacket(',
            `(globalThis as any).${REVEAL_LEDGER_FLAG} = true;\nexport function zonePacket(`,
        ],
    ], 'zone.ts');
}

export function slimEntitiesSource(src: string): string {
    return replaceOrKeep(src, [
        [
            `function getNpcPosOldVis(c: LiteClient, buf: Packet): void {
    buf.gBitStart();

    const count = buf.gBit(8);
    if (count < c.npcCount) {
        for (let i = count; i < c.npcCount; i++) {
            c.entityRemovalIds[c.entityRemovalCount++] = c.npcIds[i];
        }
    }
    if (count > c.npcCount) {
        throw new Error('lite: NPC_INFO too many npcs');
    }

    c.npcCount = 0;
    for (let i = 0; i < count; i++) {
        const index = c.npcIds[i];
        const npc = c.npc[index];

        if (buf.gBit(1) === 0) {
            c.npcIds[c.npcCount++] = index;
            if (npc) {
                npc.cycle = c.cycle.value;
            }
            continue;
        }

        const op = buf.gBit(2);
        if (op === 0) {
            c.npcIds[c.npcCount++] = index;
            if (npc) {
                npc.cycle = c.cycle.value;
            }
            c.entityUpdateIds[c.entityUpdateCount++] = index;
        } else if (op === 1) {
            c.npcIds[c.npcCount++] = index;
            if (npc) {
                npc.cycle = c.cycle.value;
            }
            npc?.moveCode(false, buf.gBit(3));
            if (buf.gBit(1) === 1) {
                c.entityUpdateIds[c.entityUpdateCount++] = index;
            }
        } else if (op === 2) {
            c.npcIds[c.npcCount++] = index;
            if (npc) {
                npc.cycle = c.cycle.value;
            }
            npc?.moveCode(true, buf.gBit(3));
            npc?.moveCode(true, buf.gBit(3));
            if (buf.gBit(1) === 1) {
                c.entityUpdateIds[c.entityUpdateCount++] = index;
            }
        } else if (op === 3) {
            c.entityRemovalIds[c.entityRemovalCount++] = index;
        }
    }
}`,
            `function getNpcPosOldVis(c: LiteClient, buf: Packet): void {
    buf.gBitStart();

    const count = buf.gBit(8);
    const prevCount = c.npcCount;
    const npcIds = c.npcIds;
    if (count < prevCount) {
        const rem = c.entityRemovalIds;
        let remCount = c.entityRemovalCount;
        for (let i = count; i < prevCount; i++) {
            rem[remCount++] = npcIds[i];
        }
        c.entityRemovalCount = remCount;
    }
    if (count > prevCount) {
        throw new Error('lite: NPC_INFO too many npcs');
    }

    const data = buf.data;
    const npcs = c.npc;
    const cycle = c.cycle.value;
    const upd = c.entityUpdateIds;
    const rem = c.entityRemovalIds;
    let bitPos = buf.bitPos;
    let outCount = 0;
    let updCount = c.entityUpdateCount;
    let remCount = c.entityRemovalCount;

    for (let i = 0; i < count; i++) {
        const index = npcIds[i];
        const npc = npcs[index];

        const hasUpdate = (data[bitPos >>> 3] >>> (7 - (bitPos & 7))) & 1;
        bitPos++;
        if (hasUpdate === 0) {
            npcIds[outCount++] = index;
            if (npc) {
                npc.cycle = cycle;
            }
            continue;
        }

        buf.bitPos = bitPos;
        const op = buf.gBit(2);
        if (op === 0) {
            npcIds[outCount++] = index;
            if (npc) {
                npc.cycle = cycle;
            }
            upd[updCount++] = index;
        } else if (op === 1) {
            npcIds[outCount++] = index;
            if (npc) {
                npc.cycle = cycle;
            }
            npc?.moveCode(false, buf.gBit(3));
            if (buf.gBit(1) === 1) {
                upd[updCount++] = index;
            }
        } else if (op === 2) {
            npcIds[outCount++] = index;
            if (npc) {
                npc.cycle = cycle;
            }
            npc?.moveCode(true, buf.gBit(3));
            npc?.moveCode(true, buf.gBit(3));
            if (buf.gBit(1) === 1) {
                upd[updCount++] = index;
            }
        } else if (op === 3) {
            rem[remCount++] = index;
        }
        bitPos = buf.bitPos;
    }

    buf.bitPos = bitPos;
    c.npcCount = outCount;
    c.entityUpdateCount = updCount;
    c.entityRemovalCount = remCount;
}`,
        ],
    ], 'entities.ts');
}

export function slimIncomingSource(src: string): string {
    return replaceOrKeep(src, [
        ['export function dispatch(c: LiteClient, opcode: number, buf: Packet, psize: number): void {\n    c.activate();', `(globalThis as any).${PUBLIC_GROUND_DECODER_FLAG} = true;\nexport function dispatch(c: LiteClient, opcode: number, buf: Packet, psize: number): void {\n    c.activate();\n    dispatchBody(c, opcode, buf, psize);\n}\n\nfunction dispatchBody(c: LiteClient, opcode: number, buf: Packet, psize: number): void {`],
        // NetworkPlayer.updateZones visits each zone once per tick, with its full replay before partial updates.
        ['c.notifyGameTick();', '(c as any).replayedZone = undefined;\n            c.notifyGameTick();'],
        ['zonePacket(c, buf, buf.g1());', 'zonePacket(c, buf, buf.g1(), true);'],
        [
            'export async function handlePacket(c: LiteClient): Promise<boolean> {',
            `export function drainPacketsSync(c: LiteClient, limit: number): number {
    const conn = c.conn;
    const stream = conn.stream as typeof conn.stream & {
        readByteSync?: () => number;
        readU16Sync?: () => number;
        readBytesSync?: (dst: Uint8Array, off: number, len: number) => boolean;
    };
    if (typeof stream.readByteSync !== 'function' || typeof stream.readU16Sync !== 'function' || typeof stream.readBytesSync !== 'function') {
        return 0;
    }
    let available = stream.available;
    if (available === 0) {
        return 0;
    }
    const buf = conn.in;
    const bufData = buf.data;
    const randomIn = conn.randomIn;
    let count = 0;
    let customActivate = c.activate !== LiteClient.prototype.activate;
    if (!customActivate) {
        c.activate();
    }
    while (!c.loggedOut && available > 0) {
        if (c.ptype === -1) {
            const b = stream.readByteSync();
            if (b < 0) break;
            c.ptype = (b - randomIn.nextInt) & 0xff;
            c.psize = ServerProtSizes[c.ptype];
            available--;
        }
        if (c.psize === -1) {
            if (available <= 0) break;
            const sz = stream.readByteSync();
            if (sz < 0) break;
            c.psize = sz;
            available--;
        } else if (c.psize === -2) {
            if (available <= 1) break;
            const sz = stream.readU16Sync();
            if (sz < 0) break;
            c.psize = sz;
            available -= 2;
        }
        const psize = c.psize;
        if (available < psize) {
            break;
        }
        buf.pos = 0;
        if (psize > 0 && !stream.readBytesSync(bufData, 0, psize)) {
            break;
        }
        available -= psize;
        const opcode = c.ptype;
        c.ptype2 = c.ptype1;
        c.ptype1 = c.ptype0;
        c.ptype0 = opcode;
        c.ptype = -1;
        c.packetsReceived++;
        try {
            if (customActivate) {
                c.activate();
            }
            dispatchBody(c, opcode, buf, psize);
        } catch (err) {
            c.recordDispatchError(opcode, err);
        }
        if (opcode === ServerProt.PLAYER_INFO) {
            customActivate = c.activate !== LiteClient.prototype.activate;
            if (!customActivate) {
                c.activate();
            }
        }
        if (++count > limit) {
            break;
        }
        available = stream.available;
    }
    return count;
}

export function handlePacketSync(c: LiteClient): boolean {
    const stream = c.conn.stream as typeof c.conn.stream & {
        readByteSync?: () => number;
        readU16Sync?: () => number;
        readBytesSync?: (dst: Uint8Array, off: number, len: number) => boolean;
    };
    if (typeof stream.readBytesSync !== 'function') {
        return false;
    }
    let available = stream.available;
    if (available === 0) {
        return false;
    }
    if (c.ptype === -1) {
        if (typeof stream.readByteSync === 'function') {
            const b = stream.readByteSync();
            if (b < 0) return false;
            c.ptype = (b - c.conn.randomIn.nextInt) & 0xff;
        } else {
            if (!stream.readBytesSync(c.conn.in.data, 0, 1)) return false;
            c.ptype = (c.conn.in.data[0] & 0xff) - c.conn.randomIn.nextInt & 0xff;
        }
        c.psize = ServerProtSizes[c.ptype];
        available--;
    }
    if (c.psize === -1) {
        if (available <= 0) return false;
        if (typeof stream.readByteSync === 'function') {
            const sz = stream.readByteSync();
            if (sz < 0) return false;
            c.psize = sz;
        } else {
            if (!stream.readBytesSync(c.conn.in.data, 0, 1)) return false;
            c.psize = c.conn.in.data[0] & 0xff;
        }
        available--;
    }
    if (c.psize === -2) {
        if (available <= 1) return false;
        if (typeof stream.readU16Sync === 'function') {
            const sz = stream.readU16Sync();
            if (sz < 0) return false;
            c.psize = sz;
        } else {
            if (!stream.readBytesSync(c.conn.in.data, 0, 2)) return false;
            c.conn.in.pos = 0;
            c.psize = c.conn.in.g2();
        }
        available -= 2;
    }
    if (available < c.psize) {
        return false;
    }
    const buf = c.conn.in;
    buf.pos = 0;
    if (c.psize > 0 && !stream.readBytesSync(buf.data, 0, c.psize)) return false;
    c.ptype2 = c.ptype1;
    c.ptype1 = c.ptype0;
    c.ptype0 = c.ptype;
    const opcode = c.ptype;
    const psize = c.psize;
    c.ptype = -1;
    c.packetsReceived++;
    try {
        dispatch(c, opcode, buf, psize);
    } catch (err) {
        c.recordDispatchError(opcode, err);
    }
    return true;
}

export async function handlePacket(c: LiteClient): Promise<boolean> {`,
        ],
        [
            `        case ServerProt.UPDATE_INV_STOP_TRANSMIT: {
            const inv = c.ifMutable(buf.g2());
            if (inv?.linkObjType) {
                for (let i = 0; i < inv.linkObjType.length; i++) {
                    inv.linkObjType[i] = 0;
                }
            }
            return;
        }`,
            `        case ServerProt.UPDATE_INV_STOP_TRANSMIT: {
            const inv = c.ifMutable(buf.g2());
            if (inv?.linkObjType) {
                for (let i = 0; i < inv.linkObjType.length; i++) {
                    inv.linkObjType[i] = 0;
                }
            }
            c.invVersion = (c.invVersion ?? 0) + 1;
            return;
        }`,
        ],
        [
            `        case ServerProt.UPDATE_INV_FULL: {
            const inv = c.ifMutable(buf.g2());
            if (!inv?.linkObjType || !inv.linkObjNumber) {
                return;
            }
            const size = buf.g2(); // 289: g1 -> g2 (members bank > 255 slots)
            for (let i = 0; i < size; i++) {
                inv.linkObjType[i] = buf.g2();
                let count = buf.g1();
                if (count === 255) {
                    count = buf.g4();
                }
                inv.linkObjNumber[i] = count;
            }
            for (let i = size; i < inv.linkObjType.length; i++) {
                inv.linkObjType[i] = 0;
                inv.linkObjNumber[i] = 0;
            }
            return;
        }`,
            `        case ServerProt.UPDATE_INV_FULL: {
            const inv = c.ifMutable(buf.g2());
            if (!inv?.linkObjType || !inv.linkObjNumber) {
                return;
            }
            const size = buf.g2(); // 289: g1 -> g2 (members bank > 255 slots)
            for (let i = 0; i < size; i++) {
                inv.linkObjType[i] = buf.g2();
                let count = buf.g1();
                if (count === 255) {
                    count = buf.g4();
                }
                inv.linkObjNumber[i] = count;
            }
            for (let i = size; i < inv.linkObjType.length; i++) {
                inv.linkObjType[i] = 0;
                inv.linkObjNumber[i] = 0;
            }
            c.invVersion = (c.invVersion ?? 0) + 1;
            return;
        }`,
        ],
        [
            `        case ServerProt.UPDATE_INV_PARTIAL: {
            const inv = c.ifMutable(buf.g2());
            if (!inv?.linkObjType || !inv.linkObjNumber) {
                return;
            }
            while (buf.pos < psize) {
                const slot = buf.gsmart(); // 289: g1 -> gsmart
                const id = buf.g2();
                let count = buf.g1();
                if (count === 255) {
                    count = buf.g4();
                }
                if (slot >= 0 && slot < inv.linkObjType.length) {
                    inv.linkObjType[slot] = id;
                    inv.linkObjNumber[slot] = count;
                }
            }
            return;
        }`,
            `        case ServerProt.UPDATE_INV_PARTIAL: {
            const inv = c.ifMutable(buf.g2());
            if (!inv?.linkObjType || !inv.linkObjNumber) {
                return;
            }
            while (buf.pos < psize) {
                const slot = buf.gsmart(); // 289: g1 -> gsmart
                const id = buf.g2();
                let count = buf.g1();
                if (count === 255) {
                    count = buf.g4();
                }
                if (slot >= 0 && slot < inv.linkObjType.length) {
                    inv.linkObjType[slot] = id;
                    inv.linkObjNumber[slot] = count;
                }
            }
            c.invVersion = (c.invVersion ?? 0) + 1;
            return;
        }`,
        ],
        [
            `            for (let i = 0; i < 98; i++) {
                if (xp >= LiteClient.levelExperience[i]) {
                    c.statBaseLevel[stat] = i + 2;
                }
            }
            return;`,
            `            for (let i = 0; i < 98; i++) {
                if (xp >= LiteClient.levelExperience[i]) {
                    c.statBaseLevel[stat] = i + 2;
                } else {
                    break;
                }
            }
            c.statVersion = (c.statVersion ?? 0) + 1;
            return;`,
        ],
        [
            `        case ServerProt.RESET_ANIMS: {
            for (const p of c.players) {
                if (p) {
                    p.primaryAnim = -1;
                }
            }
            for (const n of c.npc) {
                if (n) {
                    n.primaryAnim = -1;
                }
            }
            return;
        }`,
            `        case ServerProt.RESET_ANIMS: {
            for (let i = 0, len = c.players.length; i < len; i++) {
                const p = c.players[i];
                if (p) {
                    p.primaryAnim = -1;
                }
            }
            for (let i = 0, len = c.npc.length; i < len; i++) {
                const n = c.npc[i];
                if (n) {
                    n.primaryAnim = -1;
                }
            }
            return;
        }`,
        ],
        [
            `        case ServerProt.VARP_SMALL: {
            const varpId = buf.g2();
            const value = buf.g1b();
            c.varServ[varpId] = value;
            c.var[varpId] = value;
            return;
        }
        case ServerProt.VARP_LARGE: {
            const varpId = buf.g2();
            const value = buf.g4();
            c.varServ[varpId] = value;
            c.var[varpId] = value;
            return;
        }
        case ServerProt.VARP_SYNC: {
            for (let i = 0; i < c.var.length; i++) {
                c.var[i] = c.varServ[i];
            }
            return;
        }`,
            `        case ServerProt.VARP_SMALL: {
            const varpId = buf.g2();
            const value = buf.g1b();
            c.varServ[varpId] = value;
            c.var[varpId] = value;
            c.varVersion = (c.varVersion ?? 0) + 1;
            return;
        }
        case ServerProt.VARP_LARGE: {
            const varpId = buf.g2();
            const value = buf.g4();
            c.varServ[varpId] = value;
            c.var[varpId] = value;
            c.varVersion = (c.varVersion ?? 0) + 1;
            return;
        }
        case ServerProt.VARP_SYNC: {
            for (let i = 0; i < c.var.length; i++) {
                c.var[i] = c.varServ[i];
            }
            c.varVersion = (c.varVersion ?? 0) + 1;
            return;
        }`,
        ],
        [
            '    for (let i = 0; i < 16384; i++) {\n        const npc: ClientNpc | null = c.npc[i];',
            '    for (let i = 0, nlen = c.npc.length; i < nlen; i++) {\n        const npc: ClientNpc | null = c.npc[i];',
        ],
        [
            '    for (let i = 0; i < MAX_PLAYER_COUNT; i++) {\n        const player: ClientPlayer | null = c.players[i];',
            '    for (let i = 0, plen = c.players.length; i < plen; i++) {\n        const player: ClientPlayer | null = c.players[i];',
        ],
        [
            '                    if (x >= 0 && z >= 0 && x < BuildArea.SIZE && z < BuildArea.SIZE) {\n                        c.groundObj[c.minusedlevel][x][z] = null;\n                    }',
            '                    if (x >= 0 && z >= 0 && x < BuildArea.SIZE && z < BuildArea.SIZE) {\n                        const row = c.groundObj[c.minusedlevel][x];\n                        if (row) row[z] = null;\n                    }',
        ],
        [
            '            c.world.clearZoneOverlay(c.minusedlevel, c.mapBuildBaseX + c.zoneUpdateX, c.mapBuildBaseZ + c.zoneUpdateZ);\n            return;',
            '            c.world.clearZoneOverlay(c.minusedlevel, c.mapBuildBaseX + c.zoneUpdateX, c.mapBuildBaseZ + c.zoneUpdateZ);\n            (c as any).replayedZone = c.zoneUpdateX << 8 | c.zoneUpdateZ;\n            c.groundObjVersion = (c.groundObjVersion ?? 0) + 1;\n            return;',
        ],
        [
            `    for (let x = startTileX; x !== endTileX; x += dirX) {
        for (let z = startTileZ; z !== endTileZ; z += dirZ) {
            const lastX = x + dx;
            const lastZ = z + dz;
            for (let level = 0; level < BuildArea.LEVELS; level++) {
                if (lastX >= 0 && lastZ >= 0 && lastX < BuildArea.SIZE && lastZ < BuildArea.SIZE) {
                    c.groundObj[level][x][z] = c.groundObj[level][lastX][lastZ];
                } else {
                    c.groundObj[level][x][z] = null;
                }
            }
        }
    }`,
            `    const nextGround: typeof c.groundObj = [[], [], [], []];
    for (let level = 0; level < BuildArea.LEVELS; level++) {
        const srcLevel = c.groundObj[level];
        if (!srcLevel) continue;
        for (let lastX = 0; lastX < srcLevel.length; lastX++) {
            const srcRow = srcLevel[lastX];
            if (!srcRow) continue;
            const x = lastX - dx;
            if (x < 0 || x >= BuildArea.SIZE) continue;
            for (let lastZ = 0; lastZ < srcRow.length; lastZ++) {
                const stack = srcRow[lastZ];
                if (!stack) continue;
                const z = lastZ - dz;
                if (z < 0 || z >= BuildArea.SIZE) continue;
                const dstRow = (nextGround[level][x] ??= new Array(BuildArea.SIZE).fill(null));
                dstRow[z] = stack;
            }
        }
    }
    c.groundObj = nextGround;
    c.groundObjVersion = (c.groundObjVersion ?? 0) + 1;`,
        ],
    ], 'incoming.ts');
}

export function slimCollisionBuilderSource(src: string): string {
    return replaceOrKeep(src, [
        [
            'export function buildCollision(index: LocIndex, baseX: number, baseZ: number, maps: (CollisionMap | null)[], overlay?: ReadonlyMap<number, number>): void {\n    for (let level = 0; level < BuildArea.LEVELS; level++) {\n        if (!maps[level]) {\n            maps[level] = new CollisionMap();\n        }\n        maps[level]!.reset();\n    }',
            `const LOC_LAYERS = [LocLayer.WALL, LocLayer.WALL_DECOR, LocLayer.GROUND, LocLayer.GROUND_DECOR] as const;
const STATIC_COLLISION_CACHE = new WeakMap<object, Map<string, { maps: CollisionMap[]; maxSpan: number }>>();
const SHARED_STATIC_MAPS = new WeakSet<CollisionMap>();
const EMPTY_COLLISION_FLAGS = new CollisionMap().flags;
const STATIC_COLLISION_MAX = 24;
const ALL_LEVELS_MASK = (1 << BuildArea.LEVELS) - 1;
const FLAGS_SECTION = 4;

function getStaticCollision(index: LocIndex, baseX: number, baseZ: number): { maps: CollisionMap[]; maxSpan: number } {
    let byOrigin = STATIC_COLLISION_CACHE.get(index as unknown as object);
    if (!byOrigin) {
        byOrigin = new Map();
        STATIC_COLLISION_CACHE.set(index as unknown as object, byOrigin);
    }
    const key = \`\${baseX},\${baseZ}\`;
    const hit = byOrigin.get(key);
    if (hit) {
        byOrigin.delete(key);
        byOrigin.set(key, hit);
        return hit;
    }
    const built: CollisionMap[] = [];
    const maxSpan = buildCollisionInto(index, baseX, baseZ, built, undefined, ALL_LEVELS_MASK);
    for (let level = 0; level < BuildArea.LEVELS; level++) {
        if (built[level]) SHARED_STATIC_MAPS.add(built[level]!);
    }
    const entry = { maps: built, maxSpan };
    byOrigin.set(key, entry);
    if (byOrigin.size > STATIC_COLLISION_MAX) {
        const oldest = byOrigin.keys().next().value;
        if (oldest !== undefined) byOrigin.delete(oldest);
    }
    return entry;
}

export function buildCollision(index: LocIndex, baseX: number, baseZ: number, maps: (CollisionMap | null)[], overlay?: ReadonlyMap<number, number>): void {
    const entry = getStaticCollision(index, baseX, baseZ);
    const shared = entry.maps;
    if (!overlay || overlay.size === 0) {
        for (let level = 0; level < BuildArea.LEVELS; level++) maps[level] = shared[level]!;
        return;
    }
    if (overlay.size <= 32) {
        let dirtyMask = 0;
        const boxMinX = [BuildArea.SIZE, BuildArea.SIZE, BuildArea.SIZE, BuildArea.SIZE];
        const boxMaxX = [-1, -1, -1, -1];
        const boxMinZ = [BuildArea.SIZE, BuildArea.SIZE, BuildArea.SIZE, BuildArea.SIZE];
        const boxMaxZ = [-1, -1, -1, -1];
        const adds: { tl: number; sx: number; sz: number; val: number }[] = [];
        for (const [key, rawVal] of overlay) {
            const layer = Math.floor(key / 0x40000000) & 0x3;
            const srcLevel = Math.floor(key / 0x10000000) & 0x3;
            const wx = Math.floor(key / 0x4000) & 0x3fff;
            const wz = key & 0x3fff;
            const sx = wx - baseX;
            const sz = wz - baseZ;
            if (sx < 1 || sz < 1 || sx >= BuildArea.SIZE - 1 || sz >= BuildArea.SIZE - 1) continue;
            let tl = srcLevel;
            if ((index.mapFlags(1, wx, wz) & MapFlag.LinkBelow) !== 0) tl--;
            if (tl < 0) continue;
            const staticVal = index.lookup(layer as LocLayer, srcLevel, wx, wz);
            const effVal = rawVal === -1 ? 0 : rawVal;
            dirtyMask |= 1 << tl;
            if (staticVal === effVal) continue;
            if (staticVal !== 0) {
                let loc: LocType | null = null;
                try { loc = LocType.list(valueLocId(staticVal)); } catch { loc = null; }
                if (loc && loc.blockwalk) {
                    const shape = valueShape(staticVal);
                    const angle = valueAngle(staticVal);
                    let x0 = sx, x1 = sx, z0 = sz, z1 = sz;
                    let blocks = false;
                    if (shape === LocShape.GROUND_DECOR) {
                        blocks = Boolean(loc.active);
                    } else if (shape === LocShape.CENTREPIECE_STRAIGHT || shape === LocShape.CENTREPIECE_DIAGONAL || shape >= LocShape.ROOF_STRAIGHT || shape === LocShape.WALL_DIAGONAL) {
                        const sw = (angle & 1) === 1 ? loc.length : loc.width;
                        const sh = (angle & 1) === 1 ? loc.width : loc.length;
                        x1 = Math.min(BuildArea.SIZE - 1, sx + sw - 1);
                        z1 = Math.min(BuildArea.SIZE - 1, sz + sh - 1);
                        blocks = true;
                    } else if (shape <= LocShape.WALL_SQUARE_CORNER) {
                        x0 = Math.max(0, sx - 1);
                        x1 = Math.min(BuildArea.SIZE - 1, sx + 1);
                        z0 = Math.max(0, sz - 1);
                        z1 = Math.min(BuildArea.SIZE - 1, sz + 1);
                        blocks = true;
                    }
                    if (blocks) {
                        if (x0 < boxMinX[tl]!) boxMinX[tl] = x0;
                        if (x1 > boxMaxX[tl]!) boxMaxX[tl] = x1;
                        if (z0 < boxMinZ[tl]!) boxMinZ[tl] = z0;
                        if (z1 > boxMaxZ[tl]!) boxMaxZ[tl] = z1;
                    }
                }
            }
            if (effVal !== 0) {
                adds.push({ tl, sx, sz, val: effVal });
            }
        }
        if (dirtyMask === 0) {
            for (let level = 0; level < BuildArea.LEVELS; level++) maps[level] = shared[level]!;
            return;
        }
        const maxSpan = entry.maxSpan;
        let canPatch = true;
        for (let l = 0; l < BuildArea.LEVELS; l++) {
            if (boxMaxX[l]! >= boxMinX[l]!) {
                const spanX = Math.min(BuildArea.SIZE - 2, boxMaxX[l]! + 1) - Math.max(1, boxMinX[l]! - maxSpan) + 1;
                const spanZ = Math.min(BuildArea.SIZE - 2, boxMaxZ[l]! + 1) - Math.max(1, boxMinZ[l]! - maxSpan) + 1;
                if (spanX * spanZ > 2500) { canPatch = false; break; }
            }
        }
        if (canPatch) {
            for (let l = 0; l < BuildArea.LEVELS; l++) {
                if ((dirtyMask & (1 << l)) === 0) {
                    maps[l] = shared[l]!;
                    continue;
                }
                if (!maps[l] || SHARED_STATIC_MAPS.has(maps[l]!)) {
                    maps[l] = new CollisionMap();
                }
                const m = maps[l]!;
                m.flags.set(shared[l]!.flags);
                m.version = (m.version + 1) | 0;
                const x0 = boxMinX[l]!, x1 = boxMaxX[l]!;
                if (x1 >= x0) {
                    const z0 = boxMinZ[l]!, z1 = boxMaxZ[l]!;
                    for (let x = x0; x <= x1; x++) {
                        const row = x * BuildArea.SIZE;
                        const wx = baseX + x;
                        for (let z = z0; z <= z1; z++) {
                            m.flags[row + z] = EMPTY_COLLISION_FLAGS[row + z]!;
                            const wz = baseZ + z;
                            const linkBelow = (index.mapFlags(1, wx, wz) & MapFlag.LinkBelow) !== 0;
                            if (!linkBelow) {
                                if ((index.mapFlags(l, wx, wz) & MapFlag.Block) !== 0) m.blockGround(x, z);
                            } else if (l + 1 < BuildArea.LEVELS) {
                                if ((index.mapFlags(l + 1, wx, wz) & MapFlag.Block) !== 0) m.blockGround(x, z);
                            }
                        }
                    }
                    const rx0 = Math.max(1, x0 - maxSpan);
                    const rx1 = Math.min(BuildArea.SIZE - 2, x1 + 1);
                    const rz0 = Math.max(1, z0 - maxSpan);
                    const rz1 = Math.min(BuildArea.SIZE - 2, z1 + 1);
                    const maxSrcL = Math.min(BuildArea.LEVELS - 1, l + 1);
                    for (let srcL = l; srcL <= maxSrcL; srcL++) {
                        for (let x = rx0; x <= rx1; x++) {
                            const wx = baseX + x;
                            for (let z = rz0; z <= rz1; z++) {
                                const wz = baseZ + z;
                                const tl = srcL - ((index.mapFlags(1, wx, wz) & MapFlag.LinkBelow) !== 0 ? 1 : 0);
                                if (tl !== l) continue;
                                for (let li = 0; li < LOC_LAYERS.length; li++) {
                                    const v = readLoc(index, overlay, LOC_LAYERS[li]!, srcL, wx, wz);
                                    if (v) applyLoc(m, x, z, valueLocId(v), valueShape(v), valueAngle(v));
                                }
                            }
                        }
                    }
                }
            }
            for (let i = 0; i < adds.length; i++) {
                const a = adds[i]!;
                const m = maps[a.tl];
                if (m) applyLoc(m, a.sx, a.sz, valueLocId(a.val), valueShape(a.val), valueAngle(a.val));
            }
            return;
        }
    }
    let dirtyMask = 0;
    for (const key of overlay.keys()) {
        let tl = Math.floor(key / 0x10000000) & 0x3;
        const wx = Math.floor(key / 0x4000) & 0x3fff;
        const wz = key & 0x3fff;
        if (wx < baseX || wz < baseZ || wx >= baseX + BuildArea.SIZE || wz >= baseZ + BuildArea.SIZE) continue;
        if ((index.mapFlags(1, wx, wz) & MapFlag.LinkBelow) !== 0) tl--;
        if (tl >= 0) dirtyMask |= 1 << tl;
    }
    if (dirtyMask === 0) {
        for (let level = 0; level < BuildArea.LEVELS; level++) maps[level] = shared[level]!;
        return;
    }
    for (let level = 0; level < BuildArea.LEVELS; level++) {
        if ((dirtyMask & (1 << level)) === 0) {
            maps[level] = shared[level]!;
        } else if (!maps[level] || SHARED_STATIC_MAPS.has(maps[level]!)) {
            maps[level] = new CollisionMap();
        }
    }
    buildCollisionInto(index, baseX, baseZ, maps, overlay, dirtyMask);
}

function buildCollisionInto(index: LocIndex, baseX: number, baseZ: number, maps: (CollisionMap | null)[], overlay: ReadonlyMap<number, number> | undefined, levelMask: number): number {
    let maxSpan = 1;
    for (let level = 0; level < BuildArea.LEVELS; level++) {
        if ((levelMask & (1 << level)) === 0) continue;
        if (!maps[level]) {
            maps[level] = new CollisionMap();
        }
        maps[level]!.reset();
    }
    const getChunkFn = typeof (index as { getChunk?: unknown }).getChunk === 'function'
        ? (sec: number, lvl: number, cx: number, cz: number) =>
            (index as { getChunk: (s: number, l: number, cx: number, cz: number) => Int32Array | null }).getChunk(sec, lvl, cx, cz)
        : null;
    if (getChunkFn) {
        const cx0 = (baseX >> 6) & 0xff;
        const cx1 = ((baseX + BuildArea.SIZE - 1) >> 6) & 0xff;
        const cz0 = (baseZ >> 6) & 0xff;
        const cz1 = ((baseZ + BuildArea.SIZE - 1) >> 6) & 0xff;
        const cxSpan = cx1 - cx0 + 1;
        const czSpan = cz1 - cz0 + 1;
        const loadGrid = (sec: number, lvl: number): { grids: (Int32Array | null)[]; any: boolean } => {
            const grids: (Int32Array | null)[] = new Array(cxSpan * czSpan);
            let any = false;
            for (let cx = 0; cx < cxSpan; cx++) {
                for (let cz = 0; cz < czSpan; cz++) {
                    const g = getChunkFn(sec, lvl, (cx0 + cx) & 0xff, (cz0 + cz) & 0xff);
                    grids[cx * czSpan + cz] = g;
                    if (g) any = true;
                }
            }
            return { grids, any };
        };
        const link1 = loadGrid(FLAGS_SECTION, 1);
        const linkGrids = link1.any ? link1.grids : null;
        for (let level = 0; level < BuildArea.LEVELS; level++) {
            if (((levelMask & (1 << level)) === 0) && (level === 0 || (levelMask & (1 << (level - 1))) === 0)) continue;
            const flagSet = level === 1 ? link1 : loadGrid(FLAGS_SECTION, level);
            if (!flagSet.any) continue;
            const fg = flagSet.grids;
            for (let x = 0; x < BuildArea.SIZE; x++) {
                const wx = baseX + x;
                const cxOff = ((wx >> 6) - cx0) * czSpan;
                const lxShift = (wx & 63) << 6;
                for (let z = 0; z < BuildArea.SIZE; z++) {
                    const wz = baseZ + z;
                    const cIdx = cxOff + ((wz >> 6) - cz0);
                    const g = fg[cIdx];
                    if (!g) continue;
                    const tileIdx = lxShift | (wz & 63);
                    if ((g[tileIdx]! & MapFlag.Block) === 0) continue;
                    let trueLevel = level;
                    if (linkGrids) {
                        const lg = linkGrids[cIdx];
                        if (lg && (lg[tileIdx]! & MapFlag.LinkBelow) !== 0) trueLevel--;
                    }
                    if (trueLevel >= 0 && (levelMask & (1 << trueLevel)) !== 0) {
                        maps[trueLevel]?.blockGround(x, z);
                    }
                }
            }
        }
        const hasOverlay = Boolean(overlay && overlay.size > 0);
        for (let level = 0; level < BuildArea.LEVELS; level++) {
            if (((levelMask & (1 << level)) === 0) && (level === 0 || (levelMask & (1 << (level - 1))) === 0)) continue;
            const layerGrids: ((Int32Array | null)[] | null)[] = [null, null, null, null];
            let anyLayer = hasOverlay;
            for (let li = 0; li < LOC_LAYERS.length; li++) {
                const loaded = loadGrid(LOC_LAYERS[li]!, level);
                if (loaded.any) {
                    layerGrids[li] = loaded.grids;
                    anyLayer = true;
                }
            }
            if (!anyLayer) continue;
            for (let li = 0; li < LOC_LAYERS.length; li++) {
                const layer = LOC_LAYERS[li]!;
                const lgArr = layerGrids[li];
                if (!lgArr && !hasOverlay) continue;
                const layerBase = (layer & 0x3) * 0x40000000 + (level & 0x3) * 0x10000000;
                for (let x = 1; x < BuildArea.SIZE - 1; x++) {
                    const wx = baseX + x;
                    const cxOff = ((wx >> 6) - cx0) * czSpan;
                    const lxShift = (wx & 63) << 6;
                    const ovX = layerBase + (wx & 0x3fff) * 0x4000;
                    for (let z = 1; z < BuildArea.SIZE - 1; z++) {
                        const wz = baseZ + z;
                        const cIdx = cxOff + ((wz >> 6) - cz0);
                        const tileIdx = lxShift | (wz & 63);
                        let value = 0;
                        if (hasOverlay) {
                            const ov = overlay!.get(ovX + (wz & 0x3fff));
                            if (ov !== undefined) value = ov === -1 ? 0 : ov;
                            else if (lgArr) {
                                const g = lgArr[cIdx];
                                if (g) value = g[tileIdx]!;
                            }
                        } else {
                            const g = lgArr![cIdx];
                            if (g) value = g[tileIdx]!;
                        }
                        if (!value) continue;
                        let trueLevel = level;
                        if (linkGrids) {
                            const linkG = linkGrids[cIdx];
                            if (linkG && (linkG[tileIdx]! & MapFlag.LinkBelow) !== 0) trueLevel--;
                        }
                        if (trueLevel < 0 || (levelMask & (1 << trueLevel)) === 0) continue;
                        const map = maps[trueLevel];
                        if (map) {
                            const locId = valueLocId(value);
                            const shape = valueShape(value);
                            const angle = valueAngle(value);
                            applyLoc(map, x, z, locId, shape, angle);
                            try {
                                const lt = LocType.list(locId);
                                if (lt.blockwalk) {
                                    if (lt.width > maxSpan) maxSpan = lt.width;
                                    if (lt.length > maxSpan) maxSpan = lt.length;
                                }
                            } catch { /* ignore */ }
                        }
                    }
                }
            }
        }
        return maxSpan;
    }`,
        ],
        [
            '                    if (map) {\n                        applyLoc(map, x, z, valueLocId(value), valueShape(value), valueAngle(value));\n                    }\n                }\n            }\n        }\n    }\n}',
            '                    if (map) {\n                        const locId = valueLocId(value);\n                        applyLoc(map, x, z, locId, valueShape(value), valueAngle(value));\n                        try {\n                            const lt = LocType.list(locId);\n                            if (lt.blockwalk) {\n                                if (lt.width > maxSpan) maxSpan = lt.width;\n                                if (lt.length > maxSpan) maxSpan = lt.length;\n                            }\n                        } catch { /* ignore */ }\n                    }\n                }\n            }\n        }\n    }\n    return maxSpan;\n}',
        ],
        [
            '    for (let level = 0; level < BuildArea.LEVELS; level++) {\n        for (let x = 0; x < BuildArea.SIZE; x++) {',
            '    for (let level = 0; level < BuildArea.LEVELS; level++) {\n        if (((levelMask & (1 << level)) === 0) && (level === 0 || (levelMask & (1 << (level - 1))) === 0)) continue;\n        for (let x = 0; x < BuildArea.SIZE; x++) {',
        ],
        [
            '                if (trueLevel >= 0) {\n                    maps[trueLevel]?.blockGround(x, z);\n                }',
            '                if (trueLevel >= 0 && (levelMask & (1 << trueLevel)) !== 0) {\n                    maps[trueLevel]?.blockGround(x, z);\n                }',
        ],
        [
            '    for (let level = 0; level < BuildArea.LEVELS; level++) {\n        for (let x = 1; x < BuildArea.SIZE - 1; x++) {',
            '    for (let level = 0; level < BuildArea.LEVELS; level++) {\n        if (((levelMask & (1 << level)) === 0) && (level === 0 || (levelMask & (1 << (level - 1))) === 0)) continue;\n        for (let x = 1; x < BuildArea.SIZE - 1; x++) {',
        ],
        [
            '                    if (trueLevel < 0) {\n                        continue;\n                    }',
            '                    if (trueLevel < 0 || (levelMask & (1 << trueLevel)) === 0) {\n                        continue;\n                    }',
        ],
        [
            'for (const layer of [LocLayer.WALL, LocLayer.WALL_DECOR, LocLayer.GROUND, LocLayer.GROUND_DECOR]) {',
            'for (let li = 0; li < LOC_LAYERS.length; li++) {\n                    const layer = LOC_LAYERS[li]!;',
        ],
    ], 'CollisionBuilder.ts');
}

export function slimLocIndexSource(src: string): string {
    return replaceOrKeep(src, [
        [
            '    lookup(layer: LocLayer, level: number, worldX: number, worldZ: number): number {\n        return this.lookupSection(layer, level, worldX, worldZ);\n    }',
            `    lookup(layer: LocLayer, level: number, worldX: number, worldZ: number): number {
        return this.lookupSection(layer, level, worldX, worldZ);
    }

    getChunk(layer: LocLayer, level: number, cx: number, cz: number): Int32Array | null | undefined {
        if (!this.lastChunkKey) return undefined;
        const l = level & 0x3;
        const cxi = cx & 0xff;
        const czi = cz & 0xff;
        const ck = (layer << 18) | (l << 16) | (cxi << 8) | czi;
        if (this.lastChunkKey[layer] === ck) {
            return this.lastChunk[layer]!;
        }
        const chunk = this.loadChunk(layer, l, cxi, czi, ck);
        this.lastChunkKey[layer] = ck;
        this.lastChunk[layer] = chunk;
        return chunk;
    }`,
        ],
    ], 'LocIndex.ts');
}

export function slimSceneLiteSource(src: string): string {
    return replaceOrKeep(src, [
        [
            '    collisionDirty = false;',
            '    collisionDirty = false;\n    version = 0;\n    baseVersion = 0;\n    colVersions = new Uint32Array(104);',
        ],
        [
            '    setBase(baseX: number, baseZ: number): void {\n        this.baseX = baseX;\n        this.baseZ = baseZ;',
            '    setBase(baseX: number, baseZ: number): void {\n        this.baseX = baseX;\n        this.baseZ = baseZ;\n        this.version = (this.version + 1) | 0;\n        this.baseVersion = (this.baseVersion + 1) | 0;',
        ],
        [
            '        return null;\n    }\n\n    // --------------------------------------------------------- zone mutations',
            `        return null;
    }

    rawAt(layer: LocLayer, level: number, sceneX: number, sceneZ: number): number {
        return this.valueAt(layer, level, sceneX, sceneZ);
    }

    hasChunks(): boolean {
        return Boolean(((this.index as any).lastChunkKey || (this.index as any)._hasChunks) && typeof (this.index as any).getChunk === 'function');
    }

    chunkAt(layer: LocLayer, level: number, cx: number, cz: number): Int32Array | null {
        return (this.index as any).getChunk(layer, level, cx, cz);
    }

    hasOverlay(): boolean {
        return this.overlay.size > 0;
    }

    overlayRawAt(layer: LocLayer, level: number, worldX: number, worldZ: number): number | undefined {
        return this.overlay.get(overlayKey(layer, level, worldX, worldZ));
    }

    // --------------------------------------------------------- zone mutations`,
        ],
        [
            '        this.overlay.set(overlayKey(layer, level, worldX, worldZ), (locId << 7) | ((shape & 0x1f) << 2) | (angle & 0x3));\n        this.collisionDirty = true;',
            '        this.overlay.set(overlayKey(layer, level, worldX, worldZ), (locId << 7) | ((shape & 0x1f) << 2) | (angle & 0x3));\n        this.collisionDirty = true;\n        this.version = (this.version + 1) | 0;\n        const _addTx = worldX - this.baseX;\n        if (_addTx >= 0 && _addTx < 104) this.colVersions[_addTx] = (this.colVersions[_addTx]! + 1) >>> 0;',
        ],
        [
            '        this.overlay.set(overlayKey(layerOf(shape), level, worldX, worldZ), DELETED);\n        this.collisionDirty = true;',
            '        this.overlay.set(overlayKey(layerOf(shape), level, worldX, worldZ), DELETED);\n        this.collisionDirty = true;\n        this.version = (this.version + 1) | 0;\n        const _delTx = worldX - this.baseX;\n        if (_delTx >= 0 && _delTx < 104) this.colVersions[_delTx] = (this.colVersions[_delTx]! + 1) >>> 0;',
        ],
        [
            '        if (removed) {\n            this.collisionDirty = true;\n        }',
            '        if (removed) {\n            this.collisionDirty = true;\n            this.version = (this.version + 1) | 0;\n            for (let _dx = 0; _dx < 8; _dx++) {\n                const _czTx = worldX + _dx - this.baseX;\n                if (_czTx >= 0 && _czTx < 104) this.colVersions[_czTx] = (this.colVersions[_czTx]! + 1) >>> 0;\n            }\n        }',
        ],
    ], 'SceneLite.ts');
}

export function slimStateCollectorSource(src: string): string {
    return replaceOrKeep(src, [
        [
            'export class BotStateCollector implements ScanProvider {',
            `import VarBitType from '#/config/VarBitType.js';
type CachedLocMeta = {
    name: string;
    rockName: string;
    optionsWithIndex: LocOption[];
    options: string[];
    nameJson: string;
    rockNameJson: string;
    opsJson: string;
};
type CachedObjMeta = { name: string; optionsWithIndex: InventoryItemOption[] };
type CachedNpcMeta = {
    name: string;
    combatLevel: number;
    size: number;
    optionsWithIndex: NpcOption[];
    options: string[];
    headJson: string;
    opsJson: string;
    fastSafe: boolean;
};
type CachedSceneLoc = {
    id: number;
    name: string;
    x: number;
    z: number;
    tx: number;
    tz: number;
    shape: number;
    angle: number;
    optionsWithIndex: LocOption[];
    options: string[];
    jsonPrefix: string;
    jsonCommaPrefix: string;
    jsonSufTrue: string;
    jsonSufFalse: string;
    jsonSufUndef: string;
    reachMap: unknown;
    reachMapVer: number;
    reachGen: number;
    reachVal: boolean;
    lastDr: number;
    lastCommaJson: string;
    drCache: (string | undefined)[] | null;
};
const LOC_META_CACHE = new WeakMap<object, CachedLocMeta | null>();
const OBJ_META_CACHE = new WeakMap<object, CachedObjMeta>();
const NPC_OP_CACHE = new WeakMap<object, CachedNpcMeta>();
const RAW_SCAN_LAYERS = [2, 0, 1, 3] as const;
const _SC_TOK_KEY = Symbol.for('rs-sdk-bot.stateCacheTokens');
const _SC_TOKS: WeakMap<object, number> =
    ((globalThis as Record<symbol, unknown>)[_SC_TOK_KEY] as WeakMap<object, number> | undefined) ??
    (((globalThis as Record<symbol, unknown>)[_SC_TOK_KEY] = new WeakMap<object, number>()) as WeakMap<object, number>);
const _SC_JSON_KEY = Symbol.for('rs-sdk-bot.stateFastJson');
const _SC_FAST_JSON: WeakMap<object, () => string> =
    ((globalThis as Record<symbol, unknown>)[_SC_JSON_KEY] as WeakMap<object, () => string> | undefined) ??
    (((globalThis as Record<symbol, unknown>)[_SC_JSON_KEY] = new WeakMap<object, () => string>()) as WeakMap<object, () => string>);
let _scTokSeq = 1;
const _tagSc = <T extends object>(v: T, tok: number): T => {
    _SC_TOKS.set(v, tok);
    return v;
};
const _tagFastJson = <T extends object>(v: T, fn: () => string): T => {
    _SC_FAST_JSON.set(v, fn);
    return v;
};

class _StandardSkillsArray extends Array<SkillState> {}
for (let _si = 0; _si < SKILL_NAMES.length; _si++) {
    const _sname = SKILL_NAMES[_si]!;
    if (_sname.startsWith('Stat')) continue;
    const _sidx = _si;
    Object.defineProperty(_StandardSkillsArray.prototype, _sname, {
        get(this: SkillState[]) { return this[_sidx]; },
        enumerable: false,
        configurable: true,
    });
}
function _cloneSkills(src: readonly SkillState[], directShim: boolean): SkillState[] {
    if (!directShim) return src.slice();
    const len = src.length;
    const out = new _StandardSkillsArray(len);
    for (let i = 0; i < len; i++) out[i] = src[i]!;
    return out;
}

const _SC_CTX = Symbol('scCtx');
const _SC_NORM_SYM = Symbol.for('rs-sdk-bot.slimNormalized');
const _SC_FAST_STATE_SYM = Symbol.for('rs-sdk-bot.fastStateRecord');
const _SC_STATE_KEYS: readonly string[] = [
    'tick', 'combatTargetTelemetryVersion', 'revision', 'player', 'skills', 'inventory', 'equipment',
    'combatStyle', 'nearbyNpcs', 'nearbyPlayers', 'nearbyLocs', 'groundItems', 'gameMessages',
    'recentDialogs', 'menuActions', 'shop', 'bank', 'trade', 'ge', 'inGame', 'combatEvents',
    'dialog', 'interface', 'modalOpen', 'modalInterface', 'prayers', 'isSkulled',
    'autoRetaliateEnabled', 'specialEnergy', 'specialActive', 'opFeedback',
];
type _LazyCtx = {
    col: any;
    c: any;
    cycle: number;
    statVer: unknown;
    invVer: unknown;
    varVer: unknown;
    mainModalId: number;
    prayerPts: number;
    prayerLvl: number;
    noteMode: boolean;
    rec: boolean;
    directShim: boolean;
    skillsSnap: SkillState[] | null;
    skillsTok: number;
    invSnap: InventoryItem[] | null;
    invTok: number;
    equipSnap: InventoryItem[] | null;
    equipTok: number;
    locSnap: NearbyLoc[] | null;
    locRefsSnap: CachedSceneLoc[] | null;
    locTok: number;
    groundSnap: GroundItem[] | null;
    groundTok: number;
    prayerSnap: PrayerState | null;
    prayerTok: number;
    npcSnap: NearbyNpc[] | null;
    npcMetaSnap: CachedNpcMeta[] | null;
    npcFastSafe: boolean;
    npcTok: number;
    dlgSnap: Array<{ text: string[]; tick: number; interfaceId: number; observationId?: number }> | null;
    dlgTok: number;
};
function _activateCtxIf(ctx: _LazyCtx): void {
    (ctx.c as { interfaces?: { activate?: () => void } }).interfaces?.activate?.();
}
function _makeLazyDesc(key: string, compute: (ctx: _LazyCtx, state: any) => unknown): PropertyDescriptor {
    return {
        enumerable: true,
        configurable: true,
        get(this: any) {
            const val = compute(this[_SC_CTX] as _LazyCtx, this);
            Object.defineProperty(this, key, { value: val, enumerable: true, writable: true, configurable: true });
            return val;
        },
        set(this: any, value: unknown) {
            Object.defineProperty(this, key, { value, enumerable: true, writable: true, configurable: true });
        },
    };
}
const _LAZY_SKILLS_DESC = _makeLazyDesc('skills', (ctx) => {
    const col = ctx.col;
    if (ctx.skillsSnap !== null) {
        const out = _cloneSkills(ctx.skillsSnap, ctx.directShim);
        return ctx.rec ? _tagSc(out, ctx.skillsTok) : out;
    }
    const res = col.collectSkills();
    if (ctx.statVer !== undefined) {
        col._skillsVer = ctx.statVer;
        col._skillsCache = res;
        col._skillsTok = ++_scTokSeq;
        const out = _cloneSkills(res, ctx.directShim);
        return ctx.rec ? _tagSc(out, col._skillsTok) : out;
    }
    return ctx.directShim ? _cloneSkills(res, true) : res;
});
const _LAZY_INV_DESC = _makeLazyDesc('inventory', (ctx) => {
    const col = ctx.col;
    if (ctx.invSnap !== null) return ctx.rec ? _tagSc(ctx.invSnap.slice(), ctx.invTok) : ctx.invSnap.slice();
    _activateCtxIf(ctx);
    const res = col.collectInventory(INVENTORY_INTERFACE_ID);
    if (ctx.invVer !== undefined) {
        col._invVer = ctx.invVer;
        col._invCache = res;
        col._invTok = ++_scTokSeq;
        const out = res.slice();
        return ctx.rec ? _tagSc(out, col._invTok) : out;
    }
    return res;
});
const _LAZY_EQUIP_DESC = _makeLazyDesc('equipment', (ctx) => {
    const col = ctx.col;
    if (ctx.equipSnap !== null) return ctx.rec ? _tagSc(ctx.equipSnap.slice(), ctx.equipTok) : ctx.equipSnap.slice();
    _activateCtxIf(ctx);
    const res = col.collectInventory(EQUIPMENT_INTERFACE_ID);
    if (ctx.invVer !== undefined) {
        col._equipVer = ctx.invVer;
        col._equipCache = res;
        col._equipTok = ++_scTokSeq;
        const out = res.slice();
        return ctx.rec ? _tagSc(out, col._equipTok) : out;
    }
    return res;
});
const _LAZY_STYLE_DESC = _makeLazyDesc('combatStyle', (ctx, st) => {
    _activateCtxIf(ctx);
    return ctx.col.collectCombatStyle(st.equipment);
});
const _LAZY_NPCS_DESC = _makeLazyDesc('nearbyNpcs', (ctx) => {
    if (ctx.npcSnap !== null) {
        const out = ctx.npcSnap.length === 0 ? [] : ctx.npcSnap.slice();
        if (ctx.rec) {
            _tagSc(out, ctx.npcTok);
            if (ctx.npcFastSafe && ctx.npcMetaSnap) {
                const pm = ctx.npcMetaSnap;
                const njc = ctx.col._npcJsonCache;
                _tagFastJson(out, () => serializeNearbyNpcs(out, pm, njc));
            }
        }
        return out;
    }
    const npcs = ctx.col.collectNearbyNpcs(ctx.cycle);
    return ctx.rec && npcs.length === 0 ? _tagSc(npcs, -1) : npcs;
});
const _LAZY_NPCS_EMPTY_DESC = _makeLazyDesc('nearbyNpcs', (ctx) => (ctx.rec ? _tagSc([], -1) : []));
const _LAZY_PLAYERS_DESC = _makeLazyDesc('nearbyPlayers', (ctx) => {
    const players = ctx.col.collectNearbyPlayers(ctx.cycle);
    return ctx.rec && players.length === 0 ? _tagSc(players, -1) : players;
});
const _LAZY_PLAYERS_EMPTY_DESC = _makeLazyDesc('nearbyPlayers', (ctx) => (ctx.rec ? _tagSc([], -1) : []));
const _LAZY_LOCS_DESC = _makeLazyDesc('nearbyLocs', (ctx) => {
    const col = ctx.col;
    if (ctx.locSnap !== null) {
        const arr = ctx.locSnap.slice();
        if (ctx.rec) {
            _tagSc(arr, ctx.locTok);
            const refs = ctx.locRefsSnap;
            if (refs) _tagFastJson(arr, () => serializeNearbyLocs(arr, refs));
        }
        return arr;
    }
    return col.collectNearbyLocs();
});
const _LAZY_GROUND_DESC = _makeLazyDesc('groundItems', (ctx) => {
    const col = ctx.col;
    if (ctx.groundSnap !== null) return ctx.rec ? _tagSc(ctx.groundSnap.slice(), ctx.groundTok) : ctx.groundSnap.slice();
    return col.collectGroundItems();
});
const _LAZY_GROUND_EMPTY_DESC = _makeLazyDesc('groundItems', (ctx) => (ctx.rec ? _tagSc([], -1) : []));
const _LAZY_DLG_HIT_DESC = _makeLazyDesc('recentDialogs', (ctx) => {
    const out = ctx.dlgSnap && ctx.dlgSnap.length > 0 ? ctx.dlgSnap.slice() : [];
    return ctx.rec ? _tagSc(out, ctx.dlgTok) : out;
});
const _LAZY_MENU_DESC = _makeLazyDesc('menuActions', (ctx) => {
    const actions = ctx.col.collectMenuActions();
    return ctx.rec && actions.length === 0 ? _tagSc(actions, -1) : actions;
});
const _LAZY_MENU_EMPTY_DESC = _makeLazyDesc('menuActions', (ctx) => (ctx.rec ? _tagSc([], -1) : []));
const _LAZY_SHOP_DESC = _makeLazyDesc('shop', (ctx) => {
    _activateCtxIf(ctx);
    const s = ctx.col.collectShopState();
    return ctx.rec && !s.isOpen ? _tagSc(s, -2) : s;
});
const _LAZY_SHOP_CLOSED_DESC = _makeLazyDesc('shop', (ctx) => {
    const s = { isOpen: false, title: '', shopItems: [], playerItems: [] };
    return ctx.rec ? _tagSc(s, -2) : s;
});
const _LAZY_BANK_DESC = _makeLazyDesc('bank', (ctx) => {
    _activateCtxIf(ctx);
    const b = ctx.col.collectBankState();
    return ctx.rec && !b.isOpen ? _tagSc(b, b.noteMode ? -3 : -4) : b;
});
const _LAZY_BANK_CLOSED_DESC = _makeLazyDesc('bank', (ctx) => {
    const b = { isOpen: false, items: [], noteMode: ctx.noteMode };
    return ctx.rec ? _tagSc(b, ctx.noteMode ? -3 : -4) : b;
});
const _LAZY_TRADE_DESC = _makeLazyDesc('trade', (ctx) => {
    _activateCtxIf(ctx);
    const tr = ctx.col.collectTradeState();
    return ctx.rec && !tr.isOpen ? _tagSc(tr, -5) : tr;
});
const _LAZY_TRADE_CLOSED_DESC = _makeLazyDesc('trade', (ctx) => {
    const tr = { isOpen: false, screen: null, partner: null, myOffer: [], theirOffer: [], myAccepted: false, partnerAccepted: false };
    return ctx.rec ? _tagSc(tr, -5) : tr;
});
const _LAZY_GE_DESC = _makeLazyDesc('ge', (ctx) => {
    _activateCtxIf(ctx);
    return collectGEState(IfType.list, ctx.mainModalId);
});
const _LAZY_COMBAT_EMPTY_DESC = _makeLazyDesc('combatEvents', (ctx) => (ctx.rec ? _tagSc([], -1) : []));
const _LAZY_DIALOG_DESC = _makeLazyDesc('dialog', (ctx) => {
    _activateCtxIf(ctx);
    const d = ctx.col.collectDialogState();
    ctx.col._dlgWasOpen = d.isOpen;
    return ctx.rec && !d.isOpen && !d.isWaiting && d.pageId == null && d.options.length === 0 ? _tagSc(d, -7) : d;
});
const _LAZY_DIALOG_CLOSED_DESC = _makeLazyDesc('dialog', (ctx) => {
    const d = { isOpen: false, options: [], isWaiting: false, pageId: undefined };
    return ctx.rec ? _tagSc(d, -7) : d;
});
const _LAZY_IFACE_DESC = _makeLazyDesc('interface', (ctx) => {
    _activateCtxIf(ctx);
    const iface = ctx.col.collectInterfaceState();
    return ctx.rec && !iface.isOpen && iface.interfaceId === -1 && iface.options.length === 0 ? _tagSc(iface, -6) : iface;
});
const _LAZY_IFACE_CLOSED_DESC = _makeLazyDesc('interface', (ctx) => {
    const iface = { isOpen: false, interfaceId: -1, options: [] };
    return ctx.rec ? _tagSc(iface, -6) : iface;
});
const _LAZY_PRAYERS_DESC = _makeLazyDesc('prayers', (ctx) => {
    const col = ctx.col;
    if (ctx.prayerSnap !== null) {
        const out = { activePrayers: ctx.prayerSnap.activePrayers.slice(), prayerPoints: ctx.prayerPts, prayerLevel: ctx.prayerLvl };
        return ctx.rec ? _tagSc(out, ctx.prayerTok) : out;
    }
    _activateCtxIf(ctx);
    const res = col.collectPrayerState();
    if (ctx.varVer !== undefined) {
        col._prayerVer = ctx.varVer;
        col._prayerPts = ctx.prayerPts;
        col._prayerLvl = ctx.prayerLvl;
        col._prayerCache = res;
        col._prayerTok = ++_scTokSeq;
        const out = { activePrayers: res.activePrayers.slice(), prayerPoints: res.prayerPoints, prayerLevel: res.prayerLevel };
        return ctx.rec ? _tagSc(out, col._prayerTok) : out;
    }
    return res;
});

const DIST_STR: string[] = Array.from({ length: 128 }, (_, i) => String(i));
const _LOC_JSON_PARTS: string[] = [];
const _NPC_JSON_PARTS: string[] = [];

type CachedNpcJson = {
    id: number;
    x: number;
    z: number;
    tileX: number;
    tileZ: number;
    size: number;
    headJson: string;
    pre: string;
    hp: number | null;
    maxHp: number | null;
    healthPercent: number | null;
    targetIndex: number;
    inCombat: boolean;
    lastCombatTick: number | null;
    animId: number;
    spotanimId: number;
    reachable: boolean | undefined;
    opsJson: string;
    suf: string;
    distance: number;
    json: string;
};

function serializeNearbyLocs(locs: NearbyLoc[], refs: CachedSceneLoc[]): string {
    const len = locs.length;
    if (len === 0) return '[]';
    if (len !== refs.length) return JSON.stringify(locs);
    const parts = _LOC_JSON_PARTS;
    parts.length = len + 2;
    parts[0] = '[';
    for (let i = 0; i < len; i++) {
        const loc = locs[i]!;
        const ref = refs[i]!;
        const d = loc.distance;
        const r = loc.reachable;
        const dr = (d << 2) | (r === undefined ? 0 : (r ? 1 : 2));
        let s: string | undefined;
        if (ref.lastDr === dr) {
            s = ref.lastCommaJson;
        } else if (ref.drCache !== null && dr < 64) {
            s = ref.drCache[dr];
        }
        if (!s) {
            const dStr = d >= 0 && d < 128 ? DIST_STR[d]! : String(d);
            s = ref.jsonCommaPrefix + dStr + (r === undefined ? ref.jsonSufUndef : (r ? ref.jsonSufTrue : ref.jsonSufFalse));
            if (ref.lastDr !== -1 && ref.drCache === null && dr < 64) {
                const dc: (string | undefined)[] = new Array(64);
                if (ref.lastDr < 64) dc[ref.lastDr] = ref.lastCommaJson;
                ref.drCache = dc;
            }
            if (ref.drCache !== null && dr < 64) ref.drCache[dr] = s;
            ref.lastDr = dr;
            ref.lastCommaJson = s;
        }
        parts[i + 1] = i === 0 ? s.slice(1) : s;
    }
    parts[len + 1] = ']';
    const out = parts.join('');
    parts.length = 0;
    return out;
}

function serializeNpcFields(
    cache: Map<number, CachedNpcJson>,
    id: number, index: number, x: number, z: number, tileX: number, tileZ: number, size: number, distance: number,
    hp: number | null, maxHp: number | null, healthPercent: number | null, targetIndex: number, inCombat: boolean,
    lastCombatTick: number | null, animId: number, spotanimId: number, reachable: boolean | undefined,
    headJson: string, opsJson: string,
): string {
    const hit = cache.get(index);
    if (hit !== undefined) {
        const preOk = hit.id === id
            && hit.x === x
            && hit.z === z
            && hit.tileX === tileX
            && hit.tileZ === tileZ
            && hit.size === size
            && hit.headJson === headJson;
        const sufOk = hit.hp === hp
            && hit.maxHp === maxHp
            && hit.healthPercent === healthPercent
            && hit.targetIndex === targetIndex
            && hit.inCombat === inCombat
            && hit.lastCombatTick === lastCombatTick
            && hit.animId === animId
            && hit.spotanimId === spotanimId
            && hit.reachable === reachable
            && hit.opsJson === opsJson;
        if (preOk && sufOk) {
            if (hit.distance === distance) return hit.json;
            const dStr = distance >= 0 && distance < 128 ? DIST_STR[distance]! : String(distance);
            hit.distance = distance;
            const json = hit.pre + dStr + hit.suf;
            hit.json = json;
            return json;
        }
        if (!preOk) {
            hit.id = id;
            hit.x = x;
            hit.z = z;
            hit.tileX = tileX;
            hit.tileZ = tileZ;
            hit.size = size;
            hit.headJson = headJson;
            hit.pre = '{"kind":"npc","id":' + id
                + ',"index":' + index
                + headJson
                + ',"x":' + x
                + ',"z":' + z
                + ',"tileX":' + tileX
                + ',"tileZ":' + tileZ
                + ',"size":' + size
                + ',"distance":';
        }
        if (!sufOk) {
            hit.hp = hp;
            hit.maxHp = maxHp;
            hit.healthPercent = healthPercent;
            hit.targetIndex = targetIndex;
            hit.inCombat = inCombat;
            hit.lastCombatTick = lastCombatTick;
            hit.animId = animId;
            hit.spotanimId = spotanimId;
            hit.reachable = reachable;
            hit.opsJson = opsJson;
            hit.suf = ',"hp":' + (hp === null ? 'null' : hp)
                + ',"maxHp":' + (maxHp === null ? 'null' : maxHp)
                + ',"healthPercent":' + (healthPercent === null ? 'null' : healthPercent)
                + ',"targetIndex":' + targetIndex
                + ',"inCombat":' + (inCombat ? 'true' : 'false')
                + ',"lastCombatTick":' + (lastCombatTick === null ? 'null' : lastCombatTick)
                + ',"animId":' + animId
                + ',"spotanimId":' + spotanimId
                + opsJson
                + (reachable === undefined ? '}' : (reachable ? ',"reachable":true}' : ',"reachable":false}'));
        }
        const dStr = distance >= 0 && distance < 128 ? DIST_STR[distance]! : String(distance);
        hit.distance = distance;
        const json = hit.pre + dStr + hit.suf;
        hit.json = json;
        return json;
    }
    const pre = '{"kind":"npc","id":' + id
        + ',"index":' + index
        + headJson
        + ',"x":' + x
        + ',"z":' + z
        + ',"tileX":' + tileX
        + ',"tileZ":' + tileZ
        + ',"size":' + size
        + ',"distance":';
    const suf = ',"hp":' + (hp === null ? 'null' : hp)
        + ',"maxHp":' + (maxHp === null ? 'null' : maxHp)
        + ',"healthPercent":' + (healthPercent === null ? 'null' : healthPercent)
        + ',"targetIndex":' + targetIndex
        + ',"inCombat":' + (inCombat ? 'true' : 'false')
        + ',"lastCombatTick":' + (lastCombatTick === null ? 'null' : lastCombatTick)
        + ',"animId":' + animId
        + ',"spotanimId":' + spotanimId
        + opsJson
        + (reachable === undefined ? '}' : (reachable ? ',"reachable":true}' : ',"reachable":false}'));
    const dStr = distance >= 0 && distance < 128 ? DIST_STR[distance]! : String(distance);
    const json = pre + dStr + suf;
    cache.set(index, {
        id, x, z, tileX, tileZ, size, headJson, pre,
        hp, maxHp, healthPercent, targetIndex, inCombat, lastCombatTick, animId, spotanimId,
        reachable, opsJson, suf, distance, json,
    });
    return json;
}

function serializeNearbyNpcs(npcs: NearbyNpc[], metas: CachedNpcMeta[], cache: Map<number, CachedNpcJson>): string {
    const len = npcs.length;
    if (len === 0) return '[]';
    if (len !== metas.length) return JSON.stringify(npcs);
    if (cache.size > 512) cache.clear();
    const parts = _NPC_JSON_PARTS;
    parts.length = len;
    for (let i = 0; i < len; i++) {
        const e = npcs[i]!;
        const m = metas[i]!;
        parts[i] = serializeNpcFields(
            cache, e.id, e.index, e.x, e.z, e.tileX, e.tileZ, e.size, e.distance,
            e.hp, e.maxHp, e.healthPercent, e.targetIndex, e.inCombat, e.lastCombatTick,
            e.animId, e.spotanimId, e.reachable, m.headJson, m.opsJson,
        );
    }
    const out = '[' + parts.join(',') + ']';
    parts.length = 0;
    return out;
}

function serializePlayerState(p: PlayerState, nameJson: string): string {
    if ((p as unknown as { index?: unknown }).index !== undefined) return JSON.stringify(p);
    const cb = p.combat;
    const d = (p as unknown as { delayed?: boolean }).delayed;
    return '{"name":' + nameJson
        + ',"combatLevel":' + p.combatLevel
        + ',"hp":' + p.hp
        + ',"maxHp":' + p.maxHp
        + ',"x":' + p.x
        + ',"z":' + p.z
        + ',"worldX":' + p.worldX
        + ',"worldZ":' + p.worldZ
        + ',"level":' + p.level
        + ',"runEnergy":' + p.runEnergy
        + ',"runWeight":' + p.runWeight
        + ',"animId":' + p.animId
        + ',"spotanimId":' + p.spotanimId
        + ',"combat":{"inCombat":' + (cb.inCombat ? 'true' : 'false')
        + ',"targetIndex":' + cb.targetIndex
        + ',"targetType":"' + cb.targetType
        + '","lastDamageTick":' + cb.lastDamageTick
        + '},"isDead":' + (p.isDead ? 'true' : 'false')
        + ',"lifeId":' + p.lifeId
        + ',"respawnCount":' + p.respawnCount
        + ',"lastDeathTick":' + (p.lastDeathTick === null ? 'null' : p.lastDeathTick)
        + (d === undefined ? '}' : (d ? ',"delayed":true}' : ',"delayed":false}'));
}

function getLocMeta(locType: any, locId: number): CachedLocMeta | null {
    let hit = LOC_META_CACHE.get(locType);
    if (hit !== undefined) return hit;
    if (!locType.name) {
        LOC_META_CACHE.set(locType, null);
        return null;
    }
    const optionsWithIndex: LocOption[] = [];
    const options: string[] = [];
    if (locType.op) {
        for (let i = 0; i < locType.op.length; i++) {
            const op = locType.op[i];
            if (op) {
                optionsWithIndex.push({ text: op, opIndex: i + 1 });
                options.push(op);
            }
        }
    }
    const oreType = ROCK_ID_TO_ORE[locId];
    const rockName = oreType ? \`Rocks \${oreType} ore\` : locType.name;
    const nameJson = JSON.stringify(locType.name);
    const rockNameJson = oreType ? JSON.stringify(rockName) : nameJson;
    const opsJson = ',"optionsWithIndex":' + JSON.stringify(optionsWithIndex) + ',"options":' + JSON.stringify(options);
    hit = { name: locType.name, rockName, optionsWithIndex, options, nameJson, rockNameJson, opsJson };
    LOC_META_CACHE.set(locType, hit);
    return hit;
}

function getObjMeta(obj: any): CachedObjMeta {
    let hit = OBJ_META_CACHE.get(obj);
    if (hit !== undefined) return hit;
    const optionsWithIndex: InventoryItemOption[] = [];
    if (obj.iop) {
        for (let opIdx = 0; opIdx < obj.iop.length; opIdx++) {
            const op = obj.iop[opIdx];
            if (op) optionsWithIndex.push({ text: op, opIndex: opIdx + 1 });
        }
    }
    hit = { name: obj.name || 'Unknown', optionsWithIndex };
    OBJ_META_CACHE.set(obj, hit);
    return hit;
}

function getNpcOpMeta(npcType: any): CachedNpcMeta {
    let hit = NPC_OP_CACHE.get(npcType);
    if (hit !== undefined) return hit;
    const optionsWithIndex: NpcOption[] = [];
    const options: string[] = [];
    if (npcType.op) {
        for (let opIdx = 0; opIdx < npcType.op.length; opIdx++) {
            const op = npcType.op[opIdx];
            if (op) {
                optionsWithIndex.push({ text: op, opIndex: opIdx + 1 });
                options.push(op);
            }
        }
    }
    const name = npcType.name || 'Unknown';
    const combatLevel = npcType.vislevel || 0;
    const size = (npcType.size as number | undefined) ?? 1;
    const headJson = ',"name":' + JSON.stringify(name) + ',"combatLevel":' + combatLevel;
    const opsJson = ',"optionsWithIndex":' + JSON.stringify(optionsWithIndex) + ',"options":' + JSON.stringify(options);
    const fastSafe = typeof npcType.id === 'number' && Number.isFinite(npcType.id) && Number.isFinite(combatLevel) && Number.isFinite(size);
    hit = { name, combatLevel, size, optionsWithIndex, options, headJson, opsJson, fastSafe };
    NPC_OP_CACHE.set(npcType, hit);
    return hit;
}

export class BotStateCollector implements ScanProvider {`,
        ],
        [
            '    private reachabilityEnabled = true;',
            `    private reachabilityEnabled = true;
    private _locCacheWorld: unknown = null;
    private _locCacheWorldVer = -1;
    private _locCacheVarVer: number | null = null;
    private _locCacheBaseX = 0;
    private _locCacheBaseZ = 0;
    private _locCacheLevel = -1;
    private _locCacheTileX = -1;
    private _locCacheTileZ = -1;
    private _locCacheProbeReady = false;
    private _locCacheMap: unknown = null;
    private _locCacheMapVer = -1;
    private _locCache: NearbyLoc[] | null = null;
    private _locTok = 0;
    private _chatSeq = -1;
    private _chatOwn = '';
    private _chatPub = false;
    private _chatMsgs: GameMessage[] = [];
    private _chatTok = 0;
    private _dlgLen = -1;
    private _dlgLast: unknown = null;
    private _dlgPub = false;
    private _dlgCache: Array<{ text: string[]; tick: number; interfaceId: number; observationId?: number }> = [];
    private _dlgTok = 0;
    private _styleTab = -999;
    private _styleWeapon = '';
    private _styleRaw = -999;
    private _styleCache: CombatStyleState | null = null;
    private _styleTok = 0;
    private _skillsVer = -1;
    private _skillsCache: SkillState[] | null = null;
    private _skillsTok = 0;
    private _invVer = -1;
    private _invCache: InventoryItem[] | null = null;
    private _invTok = 0;
    private _equipVer = -1;
    private _equipCache: InventoryItem[] | null = null;
    private _equipTok = 0;
    private _prayerVer = -1;
    private _prayerPts = -1;
    private _prayerLvl = -1;
    private _prayerCache: PrayerState | null = null;
    private _prayerTok = 0;
    private _groundVer = -1;
    private _groundLevel = -1;
    private _groundTileX = -1;
    private _groundTileZ = -1;
    private _groundBaseX = -1;
    private _groundBaseZ = -1;
    private _groundProbe = false;
    private _groundMap: unknown = null;
    private _groundMapVer: unknown = undefined;
    private _groundCache: GroundItem[] | null = null;
    private _groundTok = 0;
    private _opFbCount = -1;
    private _opFbUnsetTick = -2;
    private _opFbRejCount = -1;
    private _opFbRejTick = -2;
    private _opFbTok = 0;
    private _styleInvVer = -1;
    private _colWorld: unknown = null;
    private _colWorldVer = -1;
    private _colBaseVer = -1;
    private _colBaseX = 0;
    private _colBaseZ = 0;
    private _colLevel = -1;
    private _cols: (CachedSceneLoc[] | null)[] = new Array(104).fill(null);
    private _colSeenVer = new Uint32Array(104);
    private _colHasMulti = new Uint8Array(104);
    private _colVarVer = new Int32Array(104);
    private _colVarKnown = new Uint8Array(104);
    private _locBuckets: NearbyLoc[][] = Array.from({ length: 33 }, () => []);
    private _locRefBuckets: CachedSceneLoc[][] = Array.from({ length: 33 }, () => []);
    private _locStrBuckets: string[][] = Array.from({ length: 33 }, () => []);
    private _locRefsCache: CachedSceneLoc[] | null = null;
    private _locDirectWorld: unknown = null;
    private _locDirectWorldVer = -1;
    private _locDirectVarVer: unknown = null;
    private _locDirectBaseX = 0;
    private _locDirectBaseZ = 0;
    private _locDirectLevel = -1;
    private _locDirectTileX = -1;
    private _locDirectTileZ = -1;
    private _locDirectProbeReady = false;
    private _locDirectMap: unknown = null;
    private _locDirectMapVer = -1;
    private _locDirectTok = 0;
    private _npcCache: NearbyNpc[] | null = null;
    private _npcMetaCache: CachedNpcMeta[] | null = null;
    private _npcJsonCache: Map<number, CachedNpcJson> = new Map();
    private _npcTok = 0;
    private _npcFastSafe = false;
    private _npcBuckets: NearbyNpc[][] = Array.from({ length: 33 }, () => []);
    private _npcMetaBuckets: CachedNpcMeta[][] = Array.from({ length: 33 }, () => []);
    private _npcStrBuckets: string[][] = Array.from({ length: 33 }, () => []);
    private _lastClientCycle = 0;
    private _chatJsons: string[] | null = null;
    private _pName = '';
    private _pNameJson = '""';
    private _pLast: PlayerState | null = null;
    private _pTok = 0;
    private _dlgWasOpen = false;
    private _npcReachMap: unknown = null;
    private _npcReachMapVer = -1;
    private _npcReachFillStamp = -1;
    private _npcReachGen = 0;
    private _npcReachSeen = new Uint16Array(104 * 128);
    private _npcReachVal = new Uint8Array(104 * 128);
    private _npcSnapReady = false;
    private _npcSnapCount = -1;
    private _npcSnapPx = 0;
    private _npcSnapPz = 0;
    private _npcSnapBaseX = 0;
    private _npcSnapBaseZ = 0;
    private _npcSnapMap: unknown = null;
    private _npcSnapMapVer = -1;
    private _npcSnapFillStamp = -1;
    private _npcSnapReachOn = false;
    private _npcSnapHasMulti = false;
    private _npcSnapVarVer: unknown = undefined;
    private _npcSnapIds = new Int32Array(64);
    private _npcSnapObjs: unknown[] = [];
    private _npcSnapTypes: unknown[] = [];
    private _npcSnapInt = new Int32Array(64 * 12);
    private _lastTrustedState: BotState | null = null;
    private _tickTokens = new Int32Array(31);
    private _fastRecord = {
        keys: _SC_STATE_KEYS,
        tokens: this._tickTokens,
        isCurrent: (st: object): boolean => this._lastTrustedState === st && (this.client as { _scTrustedRecord?: boolean })._scTrustedRecord === true,
        serialize: (index: number): string | undefined => {
            if (index === 10) return this._serializeNearbyLocsDirect();
            if (index === 8) return this._serializeNearbyNpcsDirect();
            return undefined;
        },
    };

    private _ensureLocCol(
        world: any, c: any, currentLevel: number, baseX: number, baseZ: number, tileX: number,
        hasColVer: boolean, curColVer: number, hasVarVer: boolean, curVarVer: number,
        hasChunks: boolean, hasOv: boolean, cz0Full: number, chunkSpanZ: number,
    ): { col: CachedSceneLoc[]; hasMulti: boolean } {
        const cols = this._cols;
        const colSeenVer = this._colSeenVer;
        const colHasMulti = this._colHasMulti;
        const colVarVer = this._colVarVer;
        const colVarKnown = this._colVarKnown;
        let col = cols[tileX];
        if (col !== null
            && (!hasColVer || colSeenVer[tileX] === curColVer)
            && (colHasMulti[tileX] === 0 || (colVarKnown[tileX] !== 0 && hasVarVer && colVarVer[tileX] === curVarVer))) {
            return { col, hasMulti: colHasMulti[tileX] !== 0 };
        }
        col = [];
        let colHasMultiFlag = false;
        const visibleMeta = (id: number): CachedLocMeta | null => {
            const loc = LocType.list(id);
            if (!loc.multiloc) return getLocMeta(loc, id);
            colHasMultiFlag = true;
            let index = c.var?.[loc.multivarp];
            if (loc.multivarbit !== -1) {
                const bit = VarBitType.list[loc.multivarbit];
                if (!bit || c.var?.[bit.basevar] === undefined) return null;
                index = (c.var[bit.basevar] >>> bit.startbit) & (2 ** (bit.endbit - bit.startbit + 1) - 1);
            }
            const child = loc.multiloc[index];
            return child >= 0 ? getLocMeta(LocType.list(child), child) : null;
        };
        const wx = baseX + tileX;
        if (hasChunks && chunkSpanZ <= 2) {
            const cx = wx >> 6;
            const xCell = (wx & 63) << 6;
            const czMid = cz0Full + 1;
            const cz1Full = cz0Full + chunkSpanZ;
            const activeLayers: number[] = [];
            const ch0: (Int32Array | null)[] = [];
            const ch1: (Int32Array | null)[] = [];
            const ch2: (Int32Array | null)[] = [];
            for (let li = 0; li < 4; li++) {
                const layer = RAW_SCAN_LAYERS[li]!;
                const a0 = world.chunkAt(layer, currentLevel, cx, cz0Full);
                const a1 = chunkSpanZ >= 1 ? world.chunkAt(layer, currentLevel, cx, czMid) : a0;
                const a2 = chunkSpanZ >= 2 ? world.chunkAt(layer, currentLevel, cx, cz1Full) : a1;
                if (hasOv || a0 || a1 || a2) {
                    activeLayers.push(layer);
                    ch0.push(a0);
                    ch1.push(a1);
                    ch2.push(a2);
                }
            }
            const nActive = activeLayers.length;
            if (nActive > 0) {
                for (let tileZ = 0; tileZ < 104; tileZ++) {
                    const wz = baseZ + tileZ;
                    const zOff = (wz >> 6) - cz0Full;
                    const cell = xCell | (wz & 63);
                    for (let ai = 0; ai < nActive; ai++) {
                        const layer = activeLayers[ai]!;
                        let val: number;
                        if (hasOv) {
                            const ov = world.overlayRawAt(layer, currentLevel, wx, wz);
                            if (ov !== undefined) {
                                val = ov === -1 ? 0 : ov;
                            } else {
                                const ch = zOff === 0 ? ch0[ai] : (zOff === 1 ? ch1[ai] : ch2[ai]);
                                val = ch ? ch[cell]! : 0;
                            }
                        } else {
                            const ch = zOff === 0 ? ch0[ai] : (zOff === 1 ? ch1[ai] : ch2[ai]);
                            val = ch ? ch[cell]! : 0;
                        }
                        if (val <= 0) continue;
                        const locId = val >>> 7;
                        try {
                            const meta = visibleMeta(locId);
                            if (!meta) continue;
                            const isGround = layer === 2;
                            const name = isGround ? meta.rockName : meta.name;
                            const nameJson = isGround ? meta.rockNameJson : meta.nameJson;
                            const jsonPrefix = '{"id":' + locId + ',"name":' + nameJson + ',"x":' + wx + ',"z":' + wz + ',"level":' + currentLevel + ',"distance":';
                            col.push({
                                id: locId, name, x: wx, z: wz, tx: tileX, tz: tileZ,
                                shape: (val >>> 2) & 0x1f, angle: val & 0x3,
                                optionsWithIndex: meta.optionsWithIndex, options: meta.options,
                                jsonPrefix, jsonCommaPrefix: ',' + jsonPrefix,
                                jsonSufTrue: meta.opsJson + ',"reachable":true}',
                                jsonSufFalse: meta.opsJson + ',"reachable":false}',
                                jsonSufUndef: meta.opsJson + '}',
                                reachMap: null, reachMapVer: -1, reachGen: -1, reachVal: false,
                                lastDr: -1, lastCommaJson: '', drCache: null,
                            });
                        } catch { /* ignore errors */ }
                    }
                }
            }
        } else {
            for (let tileZ = 0; tileZ < 104; tileZ++) {
                const wz = baseZ + tileZ;
                for (let li = 0; li < 4; li++) {
                    const layer = RAW_SCAN_LAYERS[li]!;
                    const val = world.rawAt(layer, currentLevel, tileX, tileZ);
                    if (val <= 0) continue;
                    const locId = val >>> 7;
                    try {
                        const meta = visibleMeta(locId);
                        if (!meta) continue;
                        const isGround = layer === 2;
                        const name = isGround ? meta.rockName : meta.name;
                        const nameJson = isGround ? meta.rockNameJson : meta.nameJson;
                        const jsonPrefix = '{"id":' + locId + ',"name":' + nameJson + ',"x":' + wx + ',"z":' + wz + ',"level":' + currentLevel + ',"distance":';
                        col.push({
                            id: locId, name, x: wx, z: wz, tx: tileX, tz: tileZ,
                            shape: (val >>> 2) & 0x1f, angle: val & 0x3,
                            optionsWithIndex: meta.optionsWithIndex, options: meta.options,
                            jsonPrefix, jsonCommaPrefix: ',' + jsonPrefix,
                            jsonSufTrue: meta.opsJson + ',"reachable":true}',
                            jsonSufFalse: meta.opsJson + ',"reachable":false}',
                            jsonSufUndef: meta.opsJson + '}',
                            reachMap: null, reachMapVer: -1, reachGen: -1, reachVal: false,
                            lastDr: -1, lastCommaJson: '', drCache: null,
                        });
                    } catch { /* ignore errors */ }
                }
            }
        }
        cols[tileX] = col;
        if (hasColVer) colSeenVer[tileX] = curColVer;
        colHasMulti[tileX] = colHasMultiFlag ? 1 : 0;
        colVarVer[tileX] = curVarVer;
        colVarKnown[tileX] = hasVarVer ? 1 : 0;
        return { col, hasMulti: colHasMultiFlag };
    }

    private _serializeNearbyLocsDirect(): string | undefined {
        const c = this.client as any;
        const player = c.localPlayer;
        const world = c.world;
        if (!player || !world) return '[]';
        if (typeof world.rawAt !== 'function') return undefined;
        const currentLevel = c.minusedlevel || 0;
        const playerTileX = (player.x || 0) >> 7;
        const playerTileZ = (player.z || 0) >> 7;
        const baseX = c.mapBuildBaseX || 0;
        const baseZ = c.mapBuildBaseZ || 0;
        const scanRadius = 15;
        const minX = Math.max(0, playerTileX - scanRadius);
        const maxX = Math.min(103, playerTileX + scanRadius);
        const minZ = Math.max(0, playerTileZ - scanRadius);
        const maxZ = Math.min(103, playerTileZ + scanRadius);
        if (minX > maxX || minZ > maxZ) return '[]';
        const reachWanted = this.reachabilityEnabled;
        const probe: any = this.reachProbe;
        const reachMap = reachWanted
            ? (typeof probe.prepareFill === 'function' ? probe.prepareFill() : (this.reachProbeReady() ? (c.collision?.[currentLevel] ?? true) : null))
            : null;
        const activeMap = (reachMap && typeof reachMap === 'object' ? reachMap : c.collision?.[currentLevel]) ?? null;
        const activeMapVer = activeMap?.version ?? -1;
        if (typeof world.version !== 'number' || (reachWanted && typeof activeMap?.version !== 'number')) return undefined;
        const hasDirectTest = reachMap !== null && typeof probe.testLocShapeDirect === 'function';
        const hasDirectReach = reachMap !== null && typeof probe.canReachLocShape === 'function';
        const reachGen: number = reachMap !== null && typeof probe.getFillStamp === 'function' ? probe.getFillStamp() : -1;
        const canCacheReach = reachMap !== null && typeof activeMap?.version === 'number' && reachGen > 0;
        const worldColVer: Uint32Array | null = world.colVersions instanceof Uint32Array ? world.colVersions : null;
        const hasColVer = worldColVer !== null && typeof world.baseVersion === 'number';
        if (this._colWorld !== world
            || (hasColVer ? this._colBaseVer !== world.baseVersion : this._colWorldVer !== world.version)
            || this._colBaseX !== baseX
            || this._colBaseZ !== baseZ
            || this._colLevel !== currentLevel) {
            this._colWorld = world;
            this._colWorldVer = world.version;
            this._colBaseVer = hasColVer ? world.baseVersion : -1;
            this._colBaseX = baseX;
            this._colBaseZ = baseZ;
            this._colLevel = currentLevel;
            this._cols.fill(null);
            this._colHasMulti.fill(0);
            this._colVarKnown.fill(0);
        } else {
            this._colWorldVer = world.version;
        }
        const hasVarVer = typeof c.varVersion === 'number';
        const curVarVer: number = hasVarVer ? c.varVersion : 0;
        const hasChunks = typeof world.hasChunks === 'function' && world.hasChunks();
        const hasOv: boolean = hasChunks && typeof world.hasOverlay === 'function' ? world.hasOverlay() : false;
        const cz0Full = baseZ >> 6;
        const chunkSpanZ = ((baseZ + 103) >> 6) - cz0Full;
        const strBuckets = this._locStrBuckets;
        let hasMultiLoc = false;
        let maxD = -1;
        let total = 0;

        for (let tileX = minX; tileX <= maxX; tileX++) {
            const curColVer = hasColVer ? worldColVer![tileX]! : 0;
            const ensured = this._ensureLocCol(
                world, c, currentLevel, baseX, baseZ, tileX,
                hasColVer, curColVer, hasVarVer, curVarVer,
                hasChunks, hasOv, cz0Full, chunkSpanZ,
            );
            if (ensured.hasMulti) hasMultiLoc = true;
            const col = ensured.col;
            const clen = col.length;
            if (clen === 0) continue;
            let ci = 0;
            if (clen > 8 && col[0]!.tz < minZ) {
                let lo = 0, hi = clen;
                while (lo < hi) {
                    const mid = (lo + hi) >>> 1;
                    if (col[mid]!.tz < minZ) lo = mid + 1;
                    else hi = mid;
                }
                ci = lo;
            }
            const absDx = tileX >= playerTileX ? tileX - playerTileX : playerTileX - tileX;
            for (; ci < clen; ci++) {
                const e = col[ci]!;
                const tz = e.tz;
                if (tz < minZ) continue;
                if (tz > maxZ) break;
                const absDz = tz >= playerTileZ ? tz - playerTileZ : playerTileZ - tz;
                const distance = absDx >= absDz ? absDx : absDz;
                let reachable: boolean | undefined;
                if (reachMap === null) {
                    reachable = undefined;
                } else if (canCacheReach && e.reachMap === reachMap && e.reachMapVer === activeMapVer && e.reachGen === reachGen) {
                    reachable = e.reachVal;
                } else {
                    const val = hasDirectTest
                        ? probe.testLocShapeDirect(reachMap, e.tx, tz, e.id, e.shape, e.angle)
                        : hasDirectReach
                            ? probe.canReachLocShape(e.tx, tz, e.id, e.shape, e.angle)
                            : (this.reachProbe.canReachLoc(e.tx, tz, e.id) ?? undefined);
                    reachable = val;
                    if (canCacheReach && typeof val === 'boolean') {
                        e.reachMap = reachMap;
                        e.reachMapVer = activeMapVer;
                        e.reachGen = reachGen;
                        e.reachVal = val;
                    }
                }
                const dr = (distance << 2) | (reachable === undefined ? 0 : (reachable ? 1 : 2));
                let s: string | undefined;
                if (e.lastDr === dr) {
                    s = e.lastCommaJson;
                } else if (e.drCache !== null && dr < 64) {
                    s = e.drCache[dr];
                }
                if (!s) {
                    const dStr = distance >= 0 && distance < 128 ? DIST_STR[distance]! : String(distance);
                    s = e.jsonCommaPrefix + dStr + (reachable === undefined ? e.jsonSufUndef : (reachable ? e.jsonSufTrue : e.jsonSufFalse));
                    if (e.lastDr !== -1 && e.drCache === null && dr < 64) {
                        const dc: (string | undefined)[] = new Array(64);
                        if (e.lastDr < 64) dc[e.lastDr] = e.lastCommaJson;
                        e.drCache = dc;
                    }
                    if (e.drCache !== null && dr < 64) e.drCache[dr] = s;
                    e.lastDr = dr;
                    e.lastCommaJson = s;
                }
                strBuckets[distance]!.push(s);
                if (distance > maxD) maxD = distance;
                total++;
            }
        }
        let out: string;
        if (total === 0) {
            out = '[]';
        } else {
            const parts = _LOC_JSON_PARTS;
            parts.length = total + 2;
            parts[0] = '[';
            let wi = 1;
            for (let d = 0; d <= maxD; d++) {
                const b = strBuckets[d]!;
                const blen = b.length;
                if (blen === 0) continue;
                let j = 0;
                if (wi === 1) {
                    parts[1] = b[0]!.slice(1);
                    wi = 2;
                    j = 1;
                }
                for (; j < blen; j++) parts[wi++] = b[j]!;
                b.length = 0;
            }
            parts[total + 1] = ']';
            out = parts.join('');
            parts.length = 0;
        }
        const canMemoAfter = typeof world.version === 'number'
            && (!reachWanted || (typeof activeMap?.version === 'number' && !world.collisionDirty));
        if (canMemoAfter && (!hasMultiLoc || typeof c.varVersion === 'number')) {
            this._locDirectWorld = world;
            this._locDirectWorldVer = world.version;
            this._locDirectVarVer = hasMultiLoc ? c.varVersion : null;
            this._locDirectBaseX = baseX;
            this._locDirectBaseZ = baseZ;
            this._locDirectLevel = currentLevel;
            this._locDirectTileX = playerTileX;
            this._locDirectTileZ = playerTileZ;
            this._locDirectProbeReady = reachWanted;
            this._locDirectMap = activeMap;
            this._locDirectMapVer = activeMapVer;
            this._locDirectTok = ++_scTokSeq;
            this._tickTokens[10] = this._locDirectTok;
        }
        return out;
    }

    private _serializeNearbyNpcsDirect(): string | undefined {
        const c = this.client as any;
        const player = c.localPlayer;
        const npcCount = c.npcCount || 0;
        if (!player || npcCount === 0) {
            this._tickTokens[8] = -1;
            return '[]';
        }
        const clientCycle = this._lastClientCycle;
        const npcArray = c.npc || [];
        const npcIds = c.npcIds || [];
        const baseX = c.mapBuildBaseX || 0;
        const baseZ = c.mapBuildBaseZ || 0;
        const px = player.x || 0;
        const pz = player.z || 0;
        const _npcProbe: any = this.reachProbe;
        const _npcReachMap = this.reachabilityEnabled
            ? (typeof _npcProbe.prepareFill === 'function' ? _npcProbe.prepareFill() : (this.reachProbeReady() ? true : null))
            : null;
        const _npcDirectReach = _npcReachMap !== null && typeof _npcProbe.testEntityDirect === 'function';
        let _npcReachCacheOn = false;
        let _npcReachGen = 0;
        let _nrSnapVer = -1;
        let _nrSnapStamp = -1;
        const _npcReachSeen = this._npcReachSeen;
        const _npcReachVal = this._npcReachVal;
        if (_npcDirectReach) {
            const _nrVer = (_npcReachMap as { version?: number }).version;
            const _nrFillStamp = typeof _npcProbe.getFillStamp === 'function' ? _npcProbe.getFillStamp() : -1;
            if (typeof _nrVer === 'number' && _nrFillStamp > 0) {
                _npcReachCacheOn = true;
                _nrSnapVer = _nrVer;
                _nrSnapStamp = _nrFillStamp;
                if (this._npcReachMap !== _npcReachMap || this._npcReachMapVer !== _nrVer || this._npcReachFillStamp !== _nrFillStamp) {
                    this._npcReachMap = _npcReachMap;
                    this._npcReachMapVer = _nrVer;
                    this._npcReachFillStamp = _nrFillStamp;
                    if (++this._npcReachGen >= 0xffff) {
                        _npcReachSeen.fill(0);
                        this._npcReachGen = 1;
                    }
                }
                _npcReachGen = this._npcReachGen;
            }
        }
        const cache = this._npcJsonCache;
        if (cache.size > 512) cache.clear();
        const strBuckets = this._npcStrBuckets;
        const maxLocalCoord = 104 * 128;
        const hasCombatTicks = this.lastNpcCombatTicks.size > 0;
        let maxD = -1;
        let total = 0;

        for (let i = 0; i < npcCount; i++) {
            const npcIndex = npcIds[i];
            const npc = npcArray[npcIndex];
            if (!npc || !npc.type) continue;
            const npcX = npc.x || 0;
            const npcZ = npc.z || 0;
            if (npcX < 0 || npcX > maxLocalCoord || npcZ < 0 || npcZ > maxLocalCoord) continue;
            const npcType = npc.type.multinpc ? npc.type.getVisible(c.var ?? []) : npc.type;
            if (!npcType) continue;
            const npcOpMeta = getNpcOpMeta(npcType);
            const dx = npcX - px;
            const dz = npcZ - pz;
            const adx = dx < 0 ? -dx : dx;
            const adz = dz < 0 ? -dz : dz;
            const distance = (adx >= adz ? adx : adz) >> 7;
            if (!npcOpMeta.fastSafe || distance < 0 || distance > 32) {
                for (let d = 0; d <= maxD; d++) strBuckets[d]!.length = 0;
                return undefined;
            }
            const targetId = npc.faceEntity ?? -1;
            const combatCycle = npc.combatCycle ?? -1000;
            const inCombat = targetId !== -1 || combatCycle > clientCycle;
            const healthKnown = combatCycle > clientCycle && (npc.totalHealth ?? 0) > 0;
            const hp = healthKnown ? (npc.health ?? 0) : null;
            const maxHp = healthKnown ? npc.totalHealth : null;
            const healthPercent = hp !== null && maxHp !== null && maxHp > 0 ? Math.round((hp / maxHp) * 100) : null;
            const npcWorldX = baseX + (npcX >> 7);
            const npcWorldZ = baseZ + (npcZ >> 7);
            const tileSceneX = npc.routeX?.[0] ?? (npcX >> 7);
            const tileSceneZ = npc.routeZ?.[0] ?? (npcZ >> 7);
            const size = npcOpMeta.size;
            let reachable: boolean | undefined;
            if (_npcReachMap !== null) {
                if (_npcDirectReach) {
                    if (_npcReachCacheOn && size === 1 && tileSceneX >= 0 && tileSceneX < 104 && tileSceneZ >= 0 && tileSceneZ < 104) {
                        const _rk = (tileSceneX << 7) | tileSceneZ;
                        if (_npcReachSeen[_rk] === _npcReachGen) {
                            reachable = _npcReachVal[_rk] === 1;
                        } else {
                            reachable = _npcProbe.testEntityDirect(_npcReachMap, tileSceneX, tileSceneZ, 1);
                            _npcReachSeen[_rk] = _npcReachGen;
                            _npcReachVal[_rk] = reachable ? 1 : 0;
                        }
                    } else {
                        reachable = _npcProbe.testEntityDirect(_npcReachMap, tileSceneX, tileSceneZ, size);
                    }
                } else {
                    reachable = this.reachProbe.canReachEntity(tileSceneX, tileSceneZ, size);
                }
            }
            const json = serializeNpcFields(
                cache, npcType.id, npcIndex, npcWorldX, npcWorldZ, baseX + tileSceneX, baseZ + tileSceneZ,
                size, distance, hp, maxHp, healthPercent, targetId, inCombat,
                hasCombatTicks ? (this.lastNpcCombatTicks.get(npcIndex) ?? null) : null,
                npc.primaryAnim ?? -1, npc.spotanimId ?? -1, reachable,
                npcOpMeta.headJson, npcOpMeta.opsJson,
            );
            strBuckets[distance]!.push(json);
            if (distance > maxD) maxD = distance;
            total++;
        }
        let out: string;
        if (total === 0) {
            out = '[]';
        } else {
            const parts = _NPC_JSON_PARTS;
            parts.length = total;
            let wi = 0;
            for (let d = 0; d <= maxD; d++) {
                const b = strBuckets[d]!;
                const blen = b.length;
                if (blen === 0) continue;
                for (let j = 0; j < blen; j++) parts[wi++] = b[j]!;
                b.length = 0;
            }
            out = '[' + parts.join(',') + ']';
            parts.length = 0;
        }
        this._npcCache = null;
        this._npcMetaCache = null;
        this._npcFastSafe = false;
        this._npcTok = total === 0 ? -1 : ++_scTokSeq;
        this._tickTokens[8] = this._npcTok;
        const _canSnap = !this.reachabilityEnabled || (_npcDirectReach && _npcReachCacheOn);
        if (_canSnap) this._saveNpcSnapshot(clientCycle, baseX, baseZ, c.varVersion, this.reachabilityEnabled, _npcReachMap, _nrSnapVer, _nrSnapStamp);
        else this._npcSnapReady = false;
        return out;
    }

    private _checkNpcsUnchanged(clientCycle: number, baseX: number, baseZ: number, varVer: unknown): boolean {
        if (!this._npcSnapReady) return false;
        const c = this.client as any;
        const lp = c.localPlayer;
        if (!lp) return false;
        const npcCount = c.npcCount || 0;
        if (npcCount !== this._npcSnapCount || npcCount === 0) return false;
        if ((lp.x || 0) !== this._npcSnapPx || (lp.z || 0) !== this._npcSnapPz
            || baseX !== this._npcSnapBaseX || baseZ !== this._npcSnapBaseZ) return false;
        if (this._npcSnapHasMulti && (varVer === undefined || varVer !== this._npcSnapVarVer)) return false;
        if (this.reachabilityEnabled) {
            if (!this._npcSnapReachOn) return false;
            const probe: any = this.reachProbe;
            if (typeof probe.prepareFill !== 'function' || typeof probe.testEntityDirect !== 'function' || typeof probe.getFillStamp !== 'function') return false;
            const rMap = probe.prepareFill();
            const rVer = rMap?.version;
            const rStamp = probe.getFillStamp();
            if (rMap !== this._npcSnapMap || typeof rVer !== 'number' || rVer !== this._npcSnapMapVer || rStamp <= 0 || rStamp !== this._npcSnapFillStamp) return false;
        } else if (this._npcSnapReachOn) {
            return false;
        }
        const npcIds = c.npcIds || [];
        const npcArray = c.npc || [];
        const snapIds = this._npcSnapIds;
        const snapObjs = this._npcSnapObjs;
        const snapTypes = this._npcSnapTypes;
        const snapInt = this._npcSnapInt;
        const hasCombatTicks = this.lastNpcCombatTicks.size > 0;
        for (let i = 0; i < npcCount; i++) {
            const idx = npcIds[i];
            if (idx !== snapIds[i]) return false;
            const npc = npcArray[idx];
            if (npc !== snapObjs[i]) return false;
            if (!npc) continue;
            const ntype = npc.type;
            if (ntype !== snapTypes[i]) return false;
            if (!ntype) continue;
            const o = i * 12;
            const nx = npc.x || 0;
            const nz = npc.z || 0;
            if (nx !== snapInt[o] || nz !== snapInt[o + 1] || (ntype.id ?? -1) !== snapInt[o + 2]) return false;
            const rx = npc.routeX?.[0] ?? (nx >> 7);
            const rz = npc.routeZ?.[0] ?? (nz >> 7);
            if (rx !== snapInt[o + 3] || rz !== snapInt[o + 4]) return false;
            const targetId = npc.faceEntity ?? -1;
            const combatWin = (npc.combatCycle ?? -1000) > clientCycle ? 1 : 0;
            if (targetId !== snapInt[o + 5] || combatWin !== snapInt[o + 6]) return false;
            const hpRaw = combatWin ? (npc.health ?? 0) : -1;
            const maxHpRaw = combatWin ? (npc.totalHealth ?? 0) : -1;
            if (hpRaw !== snapInt[o + 7] || maxHpRaw !== snapInt[o + 8]) return false;
            if ((npc.primaryAnim ?? -1) !== snapInt[o + 9] || (npc.spotanimId ?? -1) !== snapInt[o + 10]) return false;
            const lct = hasCombatTicks ? (this.lastNpcCombatTicks.get(idx) ?? -1) : -1;
            if (lct !== snapInt[o + 11]) return false;
        }
        return true;
    }

    private _saveNpcSnapshot(clientCycle: number, baseX: number, baseZ: number, varVer: unknown, reachOn: boolean, rMap: unknown, rVer: number, rStamp: number): void {
        const c = this.client as any;
        const lp = c.localPlayer;
        const npcCount = c.npcCount || 0;
        if (!lp || npcCount <= 0) { this._npcSnapReady = false; return; }
        if (this._npcSnapIds.length < npcCount) {
            const cap = Math.max(npcCount, this._npcSnapIds.length * 2);
            this._npcSnapIds = new Int32Array(cap);
            this._npcSnapInt = new Int32Array(cap * 12);
        }
        const npcIds = c.npcIds || [];
        const npcArray = c.npc || [];
        const snapIds = this._npcSnapIds;
        const snapObjs = this._npcSnapObjs;
        const snapTypes = this._npcSnapTypes;
        const snapInt = this._npcSnapInt;
        const hasCombatTicks = this.lastNpcCombatTicks.size > 0;
        let hasMulti = false;
        for (let i = 0; i < npcCount; i++) {
            const idx = npcIds[i];
            snapIds[i] = idx;
            const npc = npcArray[idx];
            snapObjs[i] = npc ?? null;
            if (!npc) { snapTypes[i] = null; continue; }
            const ntype = npc.type;
            snapTypes[i] = ntype ?? null;
            if (!ntype) continue;
            if (ntype.multinpc) hasMulti = true;
            const o = i * 12;
            const nx = npc.x || 0;
            const nz = npc.z || 0;
            snapInt[o] = nx;
            snapInt[o + 1] = nz;
            snapInt[o + 2] = ntype.id ?? -1;
            snapInt[o + 3] = npc.routeX?.[0] ?? (nx >> 7);
            snapInt[o + 4] = npc.routeZ?.[0] ?? (nz >> 7);
            snapInt[o + 5] = npc.faceEntity ?? -1;
            const combatWin = (npc.combatCycle ?? -1000) > clientCycle ? 1 : 0;
            snapInt[o + 6] = combatWin;
            snapInt[o + 7] = combatWin ? (npc.health ?? 0) : -1;
            snapInt[o + 8] = combatWin ? (npc.totalHealth ?? 0) : -1;
            snapInt[o + 9] = npc.primaryAnim ?? -1;
            snapInt[o + 10] = npc.spotanimId ?? -1;
            snapInt[o + 11] = hasCombatTicks ? (this.lastNpcCombatTicks.get(idx) ?? -1) : -1;
        }
        this._npcSnapCount = npcCount;
        this._npcSnapPx = lp.x || 0;
        this._npcSnapPz = lp.z || 0;
        this._npcSnapBaseX = baseX;
        this._npcSnapBaseZ = baseZ;
        this._npcSnapReachOn = reachOn;
        this._npcSnapMap = rMap;
        this._npcSnapMapVer = rVer;
        this._npcSnapFillStamp = rStamp;
        this._npcSnapHasMulti = hasMulti;
        this._npcSnapVarVer = varVer;
        this._npcSnapReady = !hasMulti || varVer !== undefined;
    }`,
        ],
        [
            `        const equipment = this.collectInventory(EQUIPMENT_INTERFACE_ID);

        return {
            tick: currentTick,
            combatTargetTelemetryVersion: 2,
            revision: this.publicationRevision,
            player: this.collectPlayerState(currentTick, clientCycle),
            skills: this.collectSkills(),
            inventory: this.collectInventory(INVENTORY_INTERFACE_ID),
            equipment,
            combatStyle: this.collectCombatStyle(equipment),
            nearbyNpcs: this.collectNearbyNpcs(clientCycle),
            nearbyPlayers: this.collectNearbyPlayers(clientCycle),
            nearbyLocs: this.collectNearbyLocs(),
            groundItems: this.collectGroundItems(),
            gameMessages: this.collectGameMessages(currentTick, publish),
            recentDialogs: this.collectRecentDialogs(currentTick, publish),
            menuActions: this.collectMenuActions(),
            shop: this.collectShopState(),
            bank: this.collectBankState(),
            trade: this.collectTradeState(),
            ge: collectGEState(IfType.list, c.mainModalId ?? -1),
            inGame: c.ingame || false,
            combatEvents: [...this.combatEvents], // Return copy of events
            dialog: this.collectDialogState(),
            interface: this.collectInterfaceState(),
            modalOpen: (c.mainModalId ?? -1) !== -1,
            modalInterface: c.mainModalId ?? -1,
            prayers: this.collectPrayerState(),
            // These policy-critical settings are ordinary server varps. Keep
            // them explicit rather than making controllers infer state from a
            // head icon or blindly click a control that might already be set.
            isSkulled: (c.var?.[78] ?? 0) > 0,
            autoRetaliateEnabled: (c.var?.[172] ?? 1) === 0,
            specialEnergy: specialEnergyPercent(c.var),
            specialActive: specialAttackActive(c.var),
            opFeedback: this.collectOpFeedback(currentTick)
        };`,
            `        if ((c.chatModalId ?? -1) !== -1 && typeof this.client.captureDialogToHistory === 'function') {
            this.client.captureDialogToHistory();
        }
        const _rec = c._scNoRecord !== true;
        const _trustedRec = _rec && c._scTrustedRecord === true;
        const _lazyCached = !_rec || _trustedRec;
        const _directShim = c._scDirectShim === true;
        const mainModalId: number = c.mainModalId ?? -1;
        const chatModalId: number = c.chatModalId ?? -1;
        if (chatModalId !== -1) {
            this._dlgWasOpen = true;
        } else if (this._dlgWasOpen) {
            this._dlgWasOpen = false;
            getDialogPageId(c);
        }
        const playerState = this.collectPlayerState(currentTick, clientCycle);
        let _pTokForTick = 0;
        if (_rec) {
            if (playerState) {
                if ((playerState as unknown as { index?: unknown }).index === undefined) {
                    const prevP = this._pLast;
                    const pCb = playerState.combat;
                    const pDel = (playerState as unknown as { delayed?: boolean }).delayed;
                    if (prevP !== null
                        && prevP.name === playerState.name
                        && prevP.combatLevel === playerState.combatLevel
                        && prevP.hp === playerState.hp
                        && prevP.maxHp === playerState.maxHp
                        && prevP.x === playerState.x
                        && prevP.z === playerState.z
                        && prevP.worldX === playerState.worldX
                        && prevP.worldZ === playerState.worldZ
                        && prevP.level === playerState.level
                        && prevP.runEnergy === playerState.runEnergy
                        && prevP.runWeight === playerState.runWeight
                        && prevP.animId === playerState.animId
                        && prevP.spotanimId === playerState.spotanimId
                        && prevP.combat.inCombat === pCb.inCombat
                        && prevP.combat.targetIndex === pCb.targetIndex
                        && prevP.combat.targetType === pCb.targetType
                        && prevP.combat.lastDamageTick === pCb.lastDamageTick
                        && prevP.isDead === playerState.isDead
                        && prevP.lifeId === playerState.lifeId
                        && prevP.respawnCount === playerState.respawnCount
                        && prevP.lastDeathTick === playerState.lastDeathTick
                        && (prevP as unknown as { delayed?: boolean }).delayed === pDel) {
                        _pTokForTick = this._pTok;
                        if (!_trustedRec) {
                            const pnj = this._pNameJson;
                            _tagFastJson(playerState, () => serializePlayerState(playerState, pnj));
                            _tagSc(playerState, this._pTok);
                        }
                    } else {
                        if (playerState.name !== this._pName) {
                            this._pName = playerState.name;
                            this._pNameJson = JSON.stringify(playerState.name);
                        }
                        const pnj = this._pNameJson;
                        _tagFastJson(playerState, () => serializePlayerState(playerState, pnj));
                        this._pLast = playerState;
                        this._pTok = ++_scTokSeq;
                        _pTokForTick = this._pTok;
                        if (!_trustedRec) _tagSc(playerState, this._pTok);
                    }
                } else {
                    if (playerState.name !== this._pName) {
                        this._pName = playerState.name;
                        this._pNameJson = JSON.stringify(playerState.name);
                    }
                    const pnj = this._pNameJson;
                    _tagFastJson(playerState, () => serializePlayerState(playerState, pnj));
                    this._pLast = null;
                }
            } else {
                this._pLast = null;
            }
        }
        const statVer = c.statVersion;
        const invVer = c.invVersion;
        const varVer = c.varVersion;
        const lp = c.localPlayer;
        const world = c.world;
        const curLevel = c.minusedlevel || 0;
        const curMap = c.collision?.[curLevel] ?? null;
        const curMapVer = curMap?.version ?? -1;
        const reachWanted = this.reachabilityEnabled;
        const collisionDirty = Boolean(reachWanted && world?.collisionDirty);
        const baseX = c.mapBuildBaseX || 0;
        const baseZ = c.mapBuildBaseZ || 0;
        const playerTileX = lp ? ((lp.x || 0) >> 7) : -1;
        const playerTileZ = lp ? ((lp.z || 0) >> 7) : -1;

        const skillsHit = statVer !== undefined && this._skillsVer === statVer && this._skillsCache !== null;
        const invHit = invVer !== undefined && this._invVer === invVer && this._invCache !== null;
        const equipHit = invVer !== undefined && this._equipVer === invVer && this._equipCache !== null;
        const styleRawVal = c.var?.[BotStateCollector.VARP_COM_MODE];
        const styleRawKey = typeof styleRawVal === 'number' && styleRawVal >= 0 ? styleRawVal : 0;
        const styleHit = this._styleCache !== null
            && invVer !== undefined
            && this._styleInvVer === invVer
            && this._styleTab === (c.sideIcon?.[0] ?? -1)
            && this._styleRaw === styleRawKey;
        const npcsEmpty = !lp || (c.npcCount || 0) === 0;
        const npcsSnapHit = !npcsEmpty && _trustedRec && this._checkNpcsUnchanged(clientCycle, baseX, baseZ, varVer);
        const npcsHit = npcsSnapHit && this._npcCache !== null;
        const playersEmpty = !lp || (c.playerCount || 0) === 0 || (c.playerCount === 1 && c.players?.[c.playerIds?.[0]] === lp);
        const locCacheHit = Boolean(lp && world)
            && !collisionDirty
            && typeof world.version === 'number'
            && (!reachWanted || typeof curMap?.version === 'number')
            && this._locCache !== null
            && this._locCacheWorld === world
            && this._locCacheWorldVer === world.version
            && (this._locCacheVarVer === null || this._locCacheVarVer === varVer)
            && this._locCacheBaseX === baseX
            && this._locCacheBaseZ === baseZ
            && this._locCacheLevel === curLevel
            && this._locCacheTileX === playerTileX
            && this._locCacheTileZ === playerTileZ
            && this._locCacheProbeReady === reachWanted
            && this._locCacheMap === curMap
            && this._locCacheMapVer === curMapVer;
        const locDirectHit = !locCacheHit
            && _trustedRec
            && Boolean(lp && world)
            && !collisionDirty
            && typeof world.version === 'number'
            && (!reachWanted || typeof curMap?.version === 'number')
            && this._locDirectWorld === world
            && this._locDirectWorldVer === world.version
            && (this._locDirectVarVer === null || this._locDirectVarVer === varVer)
            && this._locDirectBaseX === baseX
            && this._locDirectBaseZ === baseZ
            && this._locDirectLevel === curLevel
            && this._locDirectTileX === playerTileX
            && this._locDirectTileZ === playerTileZ
            && this._locDirectProbeReady === reachWanted
            && this._locDirectMap === curMap
            && this._locDirectMapVer === curMapVer;
        const groundLevelRows = c.groundObj?.[curLevel];
        const groundEmpty = !lp || !c.groundObj || !groundLevelRows || groundLevelRows.length === 0;
        const groundCacheHit = !groundEmpty
            && !collisionDirty
            && c.groundObjVersion !== undefined
            && (!reachWanted || typeof curMap?.version === 'number')
            && this._groundCache !== null
            && this._groundVer === c.groundObjVersion
            && this._groundLevel === curLevel
            && this._groundTileX === playerTileX
            && this._groundTileZ === playerTileZ
            && this._groundBaseX === baseX
            && this._groundBaseZ === baseZ
            && this._groundProbe === reachWanted
            && this._groundMap === curMap
            && this._groundMapVer === curMap?.version;
        const dlgRawHistory = typeof this.client.getDialogHistory === 'function' ? this.client.getDialogHistory() : null;
        const dlgRawLen = dlgRawHistory ? dlgRawHistory.length : 0;
        const dlgRawLast = dlgRawLen > 0 ? dlgRawHistory![dlgRawLen - 1] : null;
        const dlgHit = dlgRawHistory !== null && dlgRawLen === this._dlgLen && dlgRawLast === this._dlgLast && (!publish || this._dlgPub);
        const hasChatSeq = typeof c.nextMessageSequence === 'number';
        const chatHit = hasChatSeq
            && (c.nextMessageSequence as number) === this._chatSeq
            && String(lp?.name ?? '') === this._chatOwn
            && (!publish || this._chatPub)
            && (!_rec || this._chatJsons !== null);
        const menuEmpty = !(c.menuNumEntries > 0);
        const shopClosed = mainModalId === -1 && (typeof c.isShopOpen !== 'function' || !c.isShopOpen());
        const bankClosed = mainModalId === -1;
        const tradeClosed = mainModalId !== TRADE_MAIN_ID && mainModalId !== TRADE_CONFIRM_ID;
        const geClosed = mainModalId < 0;
        const dialogClosed = chatModalId === -1 && !c.resumedPauseButton;
        const ifaceClosed = mainModalId === -1;
        const prayerPts = c.statEffectiveLevel?.[5] ?? 0;
        const prayerLvl = c.statBaseLevel?.[5] ?? 0;
        const prayerHit = varVer !== undefined && this._prayerVer === varVer && this._prayerPts === prayerPts && this._prayerLvl === prayerLvl && this._prayerCache !== null;

        let locHitVal: NearbyLoc[] = null as unknown as NearbyLoc[];
        if (!_lazyCached && locCacheHit) {
            const arr = _tagSc(this._locCache!.slice(), this._locTok);
            const refs = this._locRefsCache;
            if (refs) _tagFastJson(arr, () => serializeNearbyLocs(arr, refs));
            locHitVal = arr;
        }
        const noteMode = (c.var?.[115] ?? 0) === 1;
        const fb = this.collectOpFeedback(currentTick);
        if (_rec) {
            if (fb.mapFlagUnsetCount !== this._opFbCount || fb.lastMapFlagUnsetTick !== this._opFbUnsetTick || fb.opRejectedCount !== this._opFbRejCount || fb.lastOpRejectedTick !== this._opFbRejTick) {
                this._opFbCount = fb.mapFlagUnsetCount;
                this._opFbUnsetTick = fb.lastMapFlagUnsetTick;
                this._opFbRejCount = fb.opRejectedCount;
                this._opFbRejTick = fb.lastOpRejectedTick;
                this._opFbTok = ++_scTokSeq;
            }
            if (!_trustedRec) _tagSc(fb, this._opFbTok);
        }
        const eagerSkills = !_lazyCached && skillsHit;
        const eagerInv = !_lazyCached && invHit;
        const eagerEquip = !_lazyCached && equipHit;
        const eagerLocs = !_lazyCached && locCacheHit;
        const eagerGround = !_lazyCached && groundCacheHit;
        const eagerPrayer = !_lazyCached && prayerHit;
        const eagerEmpty = !_lazyCached;
        const combatEmpty = this.combatEvents.length === 0;
        const state: BotState = {
            tick: currentTick,
            combatTargetTelemetryVersion: 2,
            revision: this.publicationRevision,
            player: playerState,
            skills: eagerSkills ? _tagSc(_cloneSkills(this._skillsCache!, _directShim), this._skillsTok) : (null as unknown as SkillState[]),
            inventory: eagerInv ? _tagSc(this._invCache!.slice(), this._invTok) : (null as unknown as InventoryItem[]),
            equipment: eagerEquip ? _tagSc(this._equipCache!.slice(), this._equipTok) : (null as unknown as InventoryItem[]),
            combatStyle: styleHit ? this._styleCache! : undefined,
            nearbyNpcs: eagerEmpty && npcsEmpty ? _tagSc([], -1) : (null as unknown as NearbyNpc[]),
            nearbyPlayers: eagerEmpty && playersEmpty ? _tagSc([], -1) : (null as unknown as NearbyPlayer[]),
            nearbyLocs: locHitVal,
            groundItems: eagerEmpty && groundEmpty ? _tagSc([], -1) : (eagerGround ? _tagSc(this._groundCache!.slice(), this._groundTok) : (null as unknown as GroundItem[])),
            gameMessages: this.collectGameMessages(currentTick, publish),
            recentDialogs: (_lazyCached && dlgHit) ? (null as unknown as Array<{ text: string[]; tick: number; interfaceId: number; observationId?: number }>) : this.collectRecentDialogs(currentTick, publish),
            menuActions: eagerEmpty && menuEmpty ? _tagSc([], -1) : (null as unknown as MenuAction[]),
            shop: eagerEmpty && shopClosed ? _tagSc({ isOpen: false, title: '', shopItems: [], playerItems: [] }, -2) : (null as unknown as ShopState),
            bank: eagerEmpty && bankClosed ? _tagSc({ isOpen: false, items: [], noteMode }, noteMode ? -3 : -4) : (null as unknown as BankState),
            trade: eagerEmpty && tradeClosed ? _tagSc({ isOpen: false, screen: null, partner: null, myOffer: [], theirOffer: [], myAccepted: false, partnerAccepted: false }, -5) : undefined,
            ge: geClosed ? null : undefined,
            inGame: c.ingame || false,
            combatEvents: combatEmpty ? (eagerEmpty ? _tagSc([], -1) : (null as unknown as CombatEvent[])) : [...this.combatEvents],
            dialog: eagerEmpty && dialogClosed ? _tagSc({ isOpen: false, options: [], isWaiting: false, pageId: undefined }, -7) : (null as unknown as DialogState),
            interface: eagerEmpty && ifaceClosed ? _tagSc({ isOpen: false, interfaceId: -1, options: [] }, -6) : (null as unknown as InterfaceState),
            modalOpen: mainModalId !== -1,
            modalInterface: mainModalId,
            prayers: eagerPrayer ? _tagSc({ activePrayers: this._prayerCache!.activePrayers.slice(), prayerPoints: prayerPts, prayerLevel: prayerLvl }, this._prayerTok) : (null as unknown as PrayerState),
            isSkulled: (c.var?.[78] ?? 0) > 0,
            autoRetaliateEnabled: (c.var?.[172] ?? 1) === 0,
            specialEnergy: specialEnergyPercent(c.var),
            specialActive: specialAttackActive(c.var),
            opFeedback: fb
        };
        (state as unknown as Record<symbol, _LazyCtx>)[_SC_CTX] = {
            col: this, c, cycle: clientCycle, statVer, invVer, varVer, mainModalId, prayerPts, prayerLvl, noteMode,
            rec: _rec, directShim: _directShim,
            skillsSnap: skillsHit ? this._skillsCache : null, skillsTok: this._skillsTok,
            invSnap: invHit ? this._invCache : null, invTok: this._invTok,
            equipSnap: equipHit ? this._equipCache : null, equipTok: this._equipTok,
            locSnap: locCacheHit ? this._locCache : null, locRefsSnap: locCacheHit ? this._locRefsCache : null, locTok: this._locTok,
            groundSnap: groundCacheHit ? this._groundCache : null, groundTok: this._groundTok,
            prayerSnap: prayerHit ? this._prayerCache : null, prayerTok: this._prayerTok,
            npcSnap: npcsHit ? this._npcCache : null, npcMetaSnap: npcsHit ? this._npcMetaCache : null, npcFastSafe: npcsHit ? this._npcFastSafe : false, npcTok: this._npcTok,
            dlgSnap: dlgHit ? this._dlgCache : null, dlgTok: this._dlgTok,
        };
        if (_directShim) (state as unknown as Record<symbol, boolean>)[_SC_NORM_SYM] = true;
        if (!eagerSkills) Object.defineProperty(state, 'skills', _LAZY_SKILLS_DESC);
        if (!eagerInv) Object.defineProperty(state, 'inventory', _LAZY_INV_DESC);
        if (!eagerEquip) Object.defineProperty(state, 'equipment', _LAZY_EQUIP_DESC);
        if (!styleHit) Object.defineProperty(state, 'combatStyle', _LAZY_STYLE_DESC);
        if (!npcsEmpty) Object.defineProperty(state, 'nearbyNpcs', _LAZY_NPCS_DESC);
        else if (!eagerEmpty) Object.defineProperty(state, 'nearbyNpcs', _LAZY_NPCS_EMPTY_DESC);
        if (!playersEmpty) Object.defineProperty(state, 'nearbyPlayers', _LAZY_PLAYERS_DESC);
        else if (!eagerEmpty) Object.defineProperty(state, 'nearbyPlayers', _LAZY_PLAYERS_EMPTY_DESC);
        if (!eagerLocs) Object.defineProperty(state, 'nearbyLocs', _LAZY_LOCS_DESC);
        if (!groundEmpty && !eagerGround) Object.defineProperty(state, 'groundItems', _LAZY_GROUND_DESC);
        else if (groundEmpty && !eagerEmpty) Object.defineProperty(state, 'groundItems', _LAZY_GROUND_EMPTY_DESC);
        if (_lazyCached && dlgHit) Object.defineProperty(state, 'recentDialogs', _LAZY_DLG_HIT_DESC);
        if (!menuEmpty) Object.defineProperty(state, 'menuActions', _LAZY_MENU_DESC);
        else if (!eagerEmpty) Object.defineProperty(state, 'menuActions', _LAZY_MENU_EMPTY_DESC);
        if (!shopClosed) Object.defineProperty(state, 'shop', _LAZY_SHOP_DESC);
        else if (!eagerEmpty) Object.defineProperty(state, 'shop', _LAZY_SHOP_CLOSED_DESC);
        if (!bankClosed) Object.defineProperty(state, 'bank', _LAZY_BANK_DESC);
        else if (!eagerEmpty) Object.defineProperty(state, 'bank', _LAZY_BANK_CLOSED_DESC);
        if (!tradeClosed) Object.defineProperty(state, 'trade', _LAZY_TRADE_DESC);
        else if (!eagerEmpty) Object.defineProperty(state, 'trade', _LAZY_TRADE_CLOSED_DESC);
        if (!geClosed) Object.defineProperty(state, 'ge', _LAZY_GE_DESC);
        if (combatEmpty && !eagerEmpty) Object.defineProperty(state, 'combatEvents', _LAZY_COMBAT_EMPTY_DESC);
        if (!dialogClosed) Object.defineProperty(state, 'dialog', _LAZY_DIALOG_DESC);
        else if (!eagerEmpty) Object.defineProperty(state, 'dialog', _LAZY_DIALOG_CLOSED_DESC);
        if (!ifaceClosed) Object.defineProperty(state, 'interface', _LAZY_IFACE_DESC);
        else if (!eagerEmpty) Object.defineProperty(state, 'interface', _LAZY_IFACE_CLOSED_DESC);
        if (!eagerPrayer) Object.defineProperty(state, 'prayers', _LAZY_PRAYERS_DESC);
        if (_trustedRec) {
            const toks = this._tickTokens;
            toks[0] = 0; toks[1] = 0; toks[2] = 0;
            toks[3] = _pTokForTick;
            toks[4] = skillsHit ? this._skillsTok : 0;
            toks[5] = invHit ? this._invTok : 0;
            toks[6] = equipHit ? this._equipTok : 0;
            toks[7] = styleHit ? this._styleTok : 0;
            toks[8] = npcsEmpty ? -1 : (npcsSnapHit ? this._npcTok : 0);
            toks[9] = playersEmpty ? -1 : 0;
            toks[10] = locCacheHit ? this._locTok : (locDirectHit ? this._locDirectTok : 0);
            toks[11] = groundEmpty ? -1 : (groundCacheHit ? this._groundTok : 0);
            toks[12] = chatHit ? this._chatTok : 0;
            toks[13] = dlgHit ? this._dlgTok : 0;
            toks[14] = menuEmpty ? -1 : 0;
            toks[15] = shopClosed ? -2 : 0;
            toks[16] = bankClosed ? (noteMode ? -3 : -4) : 0;
            toks[17] = tradeClosed ? -5 : 0;
            toks[18] = 0; toks[19] = 0;
            toks[20] = combatEmpty ? -1 : 0;
            toks[21] = dialogClosed ? -7 : 0;
            toks[22] = ifaceClosed ? -6 : 0;
            toks[23] = 0; toks[24] = 0;
            toks[25] = prayerHit ? this._prayerTok : 0;
            toks[26] = 0; toks[27] = 0; toks[28] = 0; toks[29] = 0;
            toks[30] = this._opFbTok;
            this._lastClientCycle = clientCycle;
            this._lastTrustedState = state;
            (state as unknown as Record<symbol, unknown>)[_SC_FAST_STATE_SYM] = this._fastRecord;
        }
        return state;`,
        ],
        [
            "            // Get prayer skill info (Prayer is skill index 5)\n            const prayerSkillIndex = SKILL_NAMES.indexOf('Prayer');",
            '            const prayerSkillIndex = 5;',
        ],
        [
            `    private collectRecentDialogs(currentTick: number, publish: boolean): Array<{ text: string[]; tick: number; interfaceId: number; observationId?: number }> {
        if (typeof this.client.getDialogHistory !== 'function') return [];

        const activeKeys = new Set<string>();
        const dialogs = this.client.getDialogHistory().map(entry => {`,
            `    private collectRecentDialogs(currentTick: number, publish: boolean): Array<{ text: string[]; tick: number; interfaceId: number; observationId?: number }> {
        if (typeof this.client.getDialogHistory !== 'function') return [];
        const rawHistory = this.client.getDialogHistory();
        const rawLen = rawHistory.length;
        const rawLast = rawLen > 0 ? rawHistory[rawLen - 1] : null;
        if (rawLen === this._dlgLen && rawLast === this._dlgLast && (!publish || this._dlgPub)) {
            const out = rawLen === 0 ? [] : this._dlgCache.slice();
            return (this.client as { _scNoRecord?: boolean })._scNoRecord === true ? out : _tagSc(out, this._dlgTok);
        }
        const activeKeys = new Set<string>();
        const dialogs = rawHistory.map(entry => {`,
        ],
        [
            `        for (const key of this.dialogObservations.keys()) {
            if (!activeKeys.has(key)) this.dialogObservations.delete(key);
        }
        return dialogs;`,
            `        for (const key of this.dialogObservations.keys()) {
            if (!activeKeys.has(key)) this.dialogObservations.delete(key);
        }
        this._dlgLen = rawLen;
        this._dlgLast = rawLast;
        this._dlgPub = publish;
        this._dlgCache = dialogs;
        this._dlgTok = ++_scTokSeq;
        if ((this.client as { _scNoRecord?: boolean })._scNoRecord === true) {
            return dialogs.length === 0 ? [] : dialogs.slice();
        }
        return _tagSc(dialogs.slice(), this._dlgTok);`,
        ],
        [
            `        // Prune old events
        this.combatEvents = this.combatEvents.filter(
            e => currentTick - e.tick < BotStateCollector.EVENT_EXPIRY_TICKS
        );`,
            `        if (this.combatEvents.length > 0) {
            this.combatEvents = this.combatEvents.filter(
                e => currentTick - e.tick < BotStateCollector.EVENT_EXPIRY_TICKS
            );
        }`,
        ],
        [
            `            // Get or create tracking for this NPC
            let lastCycles = this.lastNpcDamageCycles.get(npcIndex);
            if (!lastCycles) {
                lastCycles = new Int32Array(4);
                this.lastNpcDamageCycles.set(npcIndex, lastCycles);
            }`,
            `            const dc = npc.damageCycles;
            let lastCycles = this.lastNpcDamageCycles.get(npcIndex);
            if (!lastCycles) {
                if ((dc[0] || 0) <= 0 && (dc[1] || 0) <= 0 && (dc[2] || 0) <= 0 && (dc[3] || 0) <= 0) continue;
                lastCycles = new Int32Array(4);
                this.lastNpcDamageCycles.set(npcIndex, lastCycles);
            }`,
        ],
        [
            `            let lastCycles = this.lastOtherPlayerDamageCycles.get(otherIndex);
            if (!lastCycles) {
                lastCycles = new Int32Array(4);
                this.lastOtherPlayerDamageCycles.set(otherIndex, lastCycles);
            }`,
            `            const odc = other.damageCycles;
            let lastCycles = this.lastOtherPlayerDamageCycles.get(otherIndex);
            if (!lastCycles) {
                if ((odc[0] || 0) <= 0 && (odc[1] || 0) <= 0 && (odc[2] || 0) <= 0 && (odc[3] || 0) <= 0) continue;
                lastCycles = new Int32Array(4);
                this.lastOtherPlayerDamageCycles.set(otherIndex, lastCycles);
            }`,
        ],
        [
            `        // Clean up tracking for NPCs no longer nearby
        const activeNpcIndices = new Set<number>();
        for (let i = 0; i < npcCount; i++) {
            activeNpcIndices.add(npcIds[i]);
        }
        for (const npcIndex of this.lastNpcDamageCycles.keys()) {
            if (!activeNpcIndices.has(npcIndex)) {
                this.lastNpcDamageCycles.delete(npcIndex);
                this.lastNpcCombatTicks.delete(npcIndex);
            }
        }

        // ...and for players who left the scene
        const activePlayerIndices = new Set<number>();
        for (let i = 0; i < playerCount; i++) {
            activePlayerIndices.add(playerIds[i]);
        }
        for (const otherIndex of this.lastOtherPlayerDamageCycles.keys()) {
            if (!activePlayerIndices.has(otherIndex)) {
                this.lastOtherPlayerDamageCycles.delete(otherIndex);
            }
        }`,
            `        if (this.lastNpcDamageCycles.size > 0) {
            const activeNpcIndices = new Set<number>();
            for (let i = 0; i < npcCount; i++) {
                activeNpcIndices.add(npcIds[i]);
            }
            for (const npcIndex of this.lastNpcDamageCycles.keys()) {
                if (!activeNpcIndices.has(npcIndex)) {
                    this.lastNpcDamageCycles.delete(npcIndex);
                    this.lastNpcCombatTicks.delete(npcIndex);
                }
            }
        }

        if (this.lastOtherPlayerDamageCycles.size > 0) {
            const activePlayerIndices = new Set<number>();
            for (let i = 0; i < playerCount; i++) {
                activePlayerIndices.add(playerIds[i]);
            }
            for (const otherIndex of this.lastOtherPlayerDamageCycles.keys()) {
                if (!activePlayerIndices.has(otherIndex)) {
                    this.lastOtherPlayerDamageCycles.delete(otherIndex);
                }
            }
        }`,
        ],
        [
            `            const equipment = collectedEquipment ?? this.collectInventory(EQUIPMENT_INTERFACE_ID);
            const weapon = equipment.find(item => item.slot === 3); // Slot 3 is right hand (weapon)
            const weaponName = weapon?.name || 'Unarmed';

            let styles: CombatStyleOption[];`,
            `            const equipment = collectedEquipment ?? this.collectInventory(EQUIPMENT_INTERFACE_ID);
            const weapon = equipment.find(item => item.slot === 3);
            const weaponName = weapon?.name || 'Unarmed';
            const _styleVarps = c.var ?? [];
            const rawStyleVal = _styleVarps[BotStateCollector.VARP_COM_MODE];
            const rawStyleKey = typeof rawStyleVal === 'number' && rawStyleVal >= 0 ? rawStyleVal : 0;
            if (table && this._styleCache && this._styleTab === tabInterfaceId && this._styleWeapon === weaponName && this._styleRaw === rawStyleKey) {
                return this._styleCache;
            }

            let styles: CombatStyleOption[];`,
        ],
        [
            `            return {
                currentStyle,
                weaponName,
                styles,
                tabInterfaceId,
                known: Boolean(table)
            };`,
            `            const result: CombatStyleState = {
                currentStyle,
                weaponName,
                styles,
                tabInterfaceId,
                known: Boolean(table)
            };
            if (table) {
                this._styleTab = tabInterfaceId;
                this._styleWeapon = weaponName;
                this._styleRaw = rawStyleKey;
                this._styleInvVer = typeof c.invVersion === 'number' ? c.invVersion : -1;
                this._styleTok = ++_scTokSeq;
                this._styleCache = _tagSc(result, this._styleTok);
            }
            return result;`,
        ],
        [
            `                if (objId > 0) {
                    let name = 'Unknown';
                    const optionsWithIndex: InventoryItemOption[] = [];

                    try {
                        const obj = ObjType.list(objId - 1);
                        name = obj.name || 'Unknown';

                        // Get inventory options (iop) from the object type
                        if (obj.iop) {
                            for (let opIdx = 0; opIdx < obj.iop.length; opIdx++) {
                                const op = obj.iop[opIdx];
                                if (op) {
                                    optionsWithIndex.push({ text: op, opIndex: opIdx + 1 }); // opIndex is 1-based
                                }
                            }
                        }
                    } catch { /* ignore */ }

                    items.push({
                        slot,
                        id: objId - 1,
                        name,
                        count,
                        optionsWithIndex
                    });
                }`,
            `                if (objId > 0) {
                    let name = 'Unknown';
                    let optionsWithIndex: InventoryItemOption[] = [];

                    try {
                        const meta = getObjMeta(ObjType.list(objId - 1));
                        name = meta.name;
                        optionsWithIndex = meta.optionsWithIndex;
                    } catch { /* ignore */ }

                    items.push({
                        slot,
                        id: objId - 1,
                        name,
                        count,
                        optionsWithIndex
                    });
                }`,
        ],
        [
            '        const baseZ = c.mapBuildBaseZ || 0;\n        const probeReady = this.reachProbeReady();',
            `        const baseZ = c.mapBuildBaseZ || 0;
        const _npcSnapWasSame = npcCount > 0 && this._checkNpcsUnchanged(clientCycle, baseX, baseZ, c.varVersion);
        if (_npcSnapWasSame && this._npcCache !== null) {
            const cached = this._npcCache;
            const out = cached.length === 0 ? [] : cached.slice();
            if (c._scNoRecord === true) return out;
            _tagSc(out, this._npcTok);
            const pm = this._npcMetaCache;
            const njc = this._npcJsonCache;
            if (this._npcFastSafe && pm) _tagFastJson(out, () => serializeNearbyNpcs(out, pm, njc));
            return out;
        }
        const _npcProbe: any = this.reachProbe;
        const _npcReachMap = (npcCount > 0 && this.reachabilityEnabled)
            ? (typeof _npcProbe.prepareFill === 'function' ? _npcProbe.prepareFill() : (this.reachProbeReady() ? true : null))
            : null;
        const _npcDirectReach = _npcReachMap !== null && typeof _npcProbe.testEntityDirect === 'function';
        let _npcReachCacheOn = false;
        let _npcReachGen = 0;
        let _nrSnapVer = -1;
        let _nrSnapStamp = -1;
        const _npcReachSeen = this._npcReachSeen;
        const _npcReachVal = this._npcReachVal;
        if (_npcDirectReach) {
            const _nrVer = (_npcReachMap as { version?: number }).version;
            const _nrFillStamp = typeof _npcProbe.getFillStamp === 'function' ? _npcProbe.getFillStamp() : -1;
            if (typeof _nrVer === 'number' && _nrFillStamp > 0) {
                _npcReachCacheOn = true;
                _nrSnapVer = _nrVer;
                _nrSnapStamp = _nrFillStamp;
                if (this._npcReachMap !== _npcReachMap || this._npcReachMapVer !== _nrVer || this._npcReachFillStamp !== _nrFillStamp) {
                    this._npcReachMap = _npcReachMap;
                    this._npcReachMapVer = _nrVer;
                    this._npcReachFillStamp = _nrFillStamp;
                    if (++this._npcReachGen >= 0xffff) {
                        _npcReachSeen.fill(0);
                        this._npcReachGen = 1;
                    }
                }
                _npcReachGen = this._npcReachGen;
            }
        }
        const _npcBuckets = this._npcBuckets;
        const _npcMetaBuckets = this._npcMetaBuckets;
        let _npcMaxD = -1;
        let _npcOverflow = false;
        let _npcAllFast = true;
        let _npcOverflowMetas: CachedNpcMeta[] | null = null;`,
        ],
        [
            `            const size = (npcType.size as number | undefined) ?? 1;
            const reachable = probeReady
                ? this.reachProbe.canReachEntity(tileSceneX, tileSceneZ, size)
                : undefined;

            npcs.push({
                kind: 'npc',
                id: npcType.id,
                index: npcIndex,
                name: npcType.name || 'Unknown',
                combatLevel: npcType.vislevel || 0,
                x: npcWorldX,
                z: npcWorldZ,
                tileX: baseX + tileSceneX,
                tileZ: baseZ + tileSceneZ,
                size,
                distance,
                hp,
                maxHp,
                healthPercent,
                targetIndex: targetId,
                inCombat,
                lastCombatTick: this.lastNpcCombatTicks.get(npcIndex) ?? null,
                animId: npc.primaryAnim ?? -1,
                spotanimId: npc.spotanimId ?? -1,
                optionsWithIndex,
                options: optionsWithIndex.map(o => o.text),
                reachable
            });`,
            `            const size = npcOpMeta.size;
            let reachable: boolean | undefined;
            if (_npcReachMap !== null) {
                if (_npcDirectReach) {
                    if (_npcReachCacheOn && size === 1 && tileSceneX >= 0 && tileSceneX < 104 && tileSceneZ >= 0 && tileSceneZ < 104) {
                        const _rk = (tileSceneX << 7) | tileSceneZ;
                        if (_npcReachSeen[_rk] === _npcReachGen) {
                            reachable = _npcReachVal[_rk] === 1;
                        } else {
                            reachable = _npcProbe.testEntityDirect(_npcReachMap, tileSceneX, tileSceneZ, 1);
                            _npcReachSeen[_rk] = _npcReachGen;
                            _npcReachVal[_rk] = reachable ? 1 : 0;
                        }
                    } else {
                        reachable = _npcProbe.testEntityDirect(_npcReachMap, tileSceneX, tileSceneZ, size);
                    }
                } else {
                    reachable = this.reachProbe.canReachEntity(tileSceneX, tileSceneZ, size);
                }
            }
            const entry: NearbyNpc = {
                kind: 'npc',
                id: npcType.id,
                index: npcIndex,
                name: npcOpMeta.name,
                combatLevel: npcOpMeta.combatLevel,
                x: npcWorldX,
                z: npcWorldZ,
                tileX: baseX + tileSceneX,
                tileZ: baseZ + tileSceneZ,
                size,
                distance,
                hp,
                maxHp,
                healthPercent,
                targetIndex: targetId,
                inCombat,
                lastCombatTick: this.lastNpcCombatTicks.get(npcIndex) ?? null,
                animId: npc.primaryAnim ?? -1,
                spotanimId: npc.spotanimId ?? -1,
                optionsWithIndex,
                options: npcOpMeta.options,
                reachable
            };
            if (!npcOpMeta.fastSafe) _npcAllFast = false;
            if (!_npcOverflow && distance >= 0 && distance <= 32) {
                _npcBuckets[distance]!.push(entry);
                _npcMetaBuckets[distance]!.push(npcOpMeta);
                if (distance > _npcMaxD) _npcMaxD = distance;
            } else {
                if (!_npcOverflow) {
                    _npcOverflow = true;
                    _npcOverflowMetas = [];
                    for (let d = 0; d <= _npcMaxD; d++) {
                        const b = _npcBuckets[d]!;
                        const mb = _npcMetaBuckets[d]!;
                        for (let j = 0; j < b.length; j++) {
                            npcs.push(b[j]!);
                            _npcOverflowMetas.push(mb[j]!);
                        }
                        b.length = 0;
                        mb.length = 0;
                    }
                    _npcMaxD = -1;
                }
                npcs.push(entry);
                _npcOverflowMetas!.push(npcOpMeta);
            }`,
        ],
        [
            `        // Sort by distance
        npcs.sort((a, b) => a.distance - b.distance);
        return npcs;`,
            `        let _npcMetas: CachedNpcMeta[];
        if (_npcOverflow) {
            const pairs = npcs.map((n, idx) => ({ n, m: _npcOverflowMetas![idx]! }));
            pairs.sort((a, b) => a.n.distance - b.n.distance);
            npcs.length = 0;
            _npcMetas = new Array(pairs.length);
            for (let j = 0; j < pairs.length; j++) {
                npcs.push(pairs[j]!.n);
                _npcMetas[j] = pairs[j]!.m;
            }
        } else {
            _npcMetas = [];
            for (let d = 0; d <= _npcMaxD; d++) {
                const b = _npcBuckets[d]!;
                const mb = _npcMetaBuckets[d]!;
                const blen = b.length;
                if (blen === 0) continue;
                for (let j = 0; j < blen; j++) {
                    npcs.push(b[j]!);
                    _npcMetas.push(mb[j]!);
                }
                b.length = 0;
                mb.length = 0;
            }
        }
        const nLen = npcs.length;
        const _canSnap = !this.reachabilityEnabled || (_npcDirectReach && _npcReachCacheOn);
        if (c._scNoRecord === true) {
            this._npcCache = npcs;
            this._npcMetaCache = _npcMetas;
            this._npcFastSafe = _npcAllFast;
            this._npcTok = nLen === 0 ? -1 : ++_scTokSeq;
            if (_canSnap) this._saveNpcSnapshot(clientCycle, baseX, baseZ, c.varVersion, this.reachabilityEnabled, _npcReachMap, _nrSnapVer, _nrSnapStamp);
            else this._npcSnapReady = false;
            return nLen === 0 ? [] : npcs.slice();
        }
        if (nLen === 0) {
            this._npcCache = npcs;
            this._npcMetaCache = null;
            this._npcFastSafe = false;
            this._npcTok = -1;
            if (_canSnap) this._saveNpcSnapshot(clientCycle, baseX, baseZ, c.varVersion, this.reachabilityEnabled, _npcReachMap, _nrSnapVer, _nrSnapStamp);
            else this._npcSnapReady = false;
            return _tagSc(npcs, -1);
        }
        const prevNpcs = this._npcCache;
        if (prevNpcs !== null && prevNpcs.length === nLen) {
            let same = true;
            for (let j = 0; j < nLen; j++) {
                const a = npcs[j]!;
                const b = prevNpcs[j]!;
                if (a.id !== b.id || a.index !== b.index || a.x !== b.x || a.z !== b.z
                    || a.tileX !== b.tileX || a.tileZ !== b.tileZ || a.distance !== b.distance
                    || a.hp !== b.hp || a.maxHp !== b.maxHp || a.healthPercent !== b.healthPercent
                    || a.targetIndex !== b.targetIndex || a.inCombat !== b.inCombat
                    || a.lastCombatTick !== b.lastCombatTick || a.animId !== b.animId
                    || a.spotanimId !== b.spotanimId || a.reachable !== b.reachable
                    || a.name !== b.name || a.combatLevel !== b.combatLevel || a.size !== b.size
                    || a.optionsWithIndex !== b.optionsWithIndex) {
                    same = false;
                    break;
                }
            }
            if (same) {
                if (_canSnap) this._saveNpcSnapshot(clientCycle, baseX, baseZ, c.varVersion, this.reachabilityEnabled, _npcReachMap, _nrSnapVer, _nrSnapStamp);
                else this._npcSnapReady = false;
                const out = _tagSc(prevNpcs.slice(), this._npcTok);
                const pm = this._npcMetaCache;
                const njc = this._npcJsonCache;
                if (this._npcFastSafe && pm) _tagFastJson(out, () => serializeNearbyNpcs(out, pm, njc));
                return out;
            }
        }
        this._npcCache = npcs;
        this._npcMetaCache = _npcMetas;
        this._npcFastSafe = _npcAllFast;
        if (!_npcSnapWasSame || this._npcTok <= 0) this._npcTok = ++_scTokSeq;
        if (_canSnap) this._saveNpcSnapshot(clientCycle, baseX, baseZ, c.varVersion, this.reachabilityEnabled, _npcReachMap, _nrSnapVer, _nrSnapStamp);
        else this._npcSnapReady = false;
        const out = _tagSc(npcs.slice(), this._npcTok);
        const njc = this._npcJsonCache;
        if (_npcAllFast) _tagFastJson(out, () => serializeNearbyNpcs(out, _npcMetas, njc));
        return out;`,
        ],
        [
            '        const probeReadyPlayers = this.reachProbeReady();',
            `        const _plProbe: any = this.reachProbe;
        const _plReachMap = (playerCount > 0 && this.reachabilityEnabled)
            ? (typeof _plProbe.prepareFill === 'function' ? _plProbe.prepareFill() : (this.reachProbeReady() ? true : null))
            : null;
        const _plDirectReach = _plReachMap !== null && typeof _plProbe.testEntityDirect === 'function';`,
        ],
        [
            `            players.push({
                kind: 'player',
                index: playerIndex,
                name: player.name,
                combatLevel: player.combatLevel || 0,
                x: playerWorldX,
                z: playerWorldZ,
                distance,
                combatTargetType: target.type,
                combatTargetIndex: target.index,
                inCombat: corroborated,
                animId: player.primaryAnim ?? -1,
                spotanimId: player.spotanimId ?? -1,
                weaponId: (player.appearance?.[3] ?? 0) >= 512 ? player.appearance[3]! - 512 : null,
                weaponName: (player.appearance?.[3] ?? 0) >= 512 ? ObjType.list(player.appearance[3]! - 512).name ?? 'Unknown' : 'Unarmed',
                headicons: player.headicons ?? 0,
                hp: corroborated && player.totalHealth > 0 ? player.health : null,
                maxHp: corroborated && player.totalHealth > 0 ? player.totalHealth : null,
                reachable: probeReadyPlayers
                    ? this.reachProbe.canReachEntity(player.routeX?.[0] ?? (player.x || 0) >> 7, player.routeZ?.[0] ?? (player.z || 0) >> 7, 1)
                    : undefined
            });`,
            `            const pRouteX = player.routeX?.[0] ?? (player.x || 0) >> 7;
            const pRouteZ = player.routeZ?.[0] ?? (player.z || 0) >> 7;
            const pReachable = _plReachMap !== null
                ? (_plDirectReach ? _plProbe.testEntityDirect(_plReachMap, pRouteX, pRouteZ, 1) : this.reachProbe.canReachEntity(pRouteX, pRouteZ, 1))
                : undefined;
            players.push(c._scDirectShim === true ? {
                kind: 'player',
                index: playerIndex,
                name: player.name,
                combatLevel: player.combatLevel || 0,
                x: playerWorldX,
                z: playerWorldZ,
                worldX: playerWorldX,
                worldZ: playerWorldZ,
                distance,
                combatTargetType: target.type,
                combatTargetIndex: target.index,
                inCombat: corroborated,
                animId: player.primaryAnim ?? -1,
                spotanimId: player.spotanimId ?? -1,
                weaponId: (player.appearance?.[3] ?? 0) >= 512 ? player.appearance[3]! - 512 : null,
                weaponName: (player.appearance?.[3] ?? 0) >= 512 ? ObjType.list(player.appearance[3]! - 512).name ?? 'Unknown' : 'Unarmed',
                headicons: player.headicons ?? 0,
                hp: corroborated && player.totalHealth > 0 ? player.health : null,
                maxHp: corroborated && player.totalHealth > 0 ? player.totalHealth : null,
                reachable: pReachable
            } as unknown as NearbyPlayer : {
                kind: 'player',
                index: playerIndex,
                name: player.name,
                combatLevel: player.combatLevel || 0,
                x: playerWorldX,
                z: playerWorldZ,
                distance,
                combatTargetType: target.type,
                combatTargetIndex: target.index,
                inCombat: corroborated,
                animId: player.primaryAnim ?? -1,
                spotanimId: player.spotanimId ?? -1,
                weaponId: (player.appearance?.[3] ?? 0) >= 512 ? player.appearance[3]! - 512 : null,
                weaponName: (player.appearance?.[3] ?? 0) >= 512 ? ObjType.list(player.appearance[3]! - 512).name ?? 'Unknown' : 'Unarmed',
                headicons: player.headicons ?? 0,
                hp: corroborated && player.totalHealth > 0 ? player.health : null,
                maxHp: corroborated && player.totalHealth > 0 ? player.totalHealth : null,
                reachable: pReachable
            });`,
        ],
        [
            `            const optionsWithIndex: NpcOption[] = [];
            if (npcType.op) {
                for (let opIdx = 0; opIdx < npcType.op.length; opIdx++) {
                    const op = npcType.op[opIdx];
                    if (op) {
                        optionsWithIndex.push({ text: op, opIndex: opIdx + 1 }); // opIndex is 1-based
                    }
                }
            }`,
            '            const npcOpMeta = getNpcOpMeta(npcType);\n            const optionsWithIndex = npcOpMeta.optionsWithIndex;',
        ],
        [
            `    scanNearbyLocs(radius?: number): NearbyLoc[] {
        // Standalone call - the player may have moved since the last snapshot.
        // collectState goes through the private form so one fill serves it all.
        this.reachProbe.invalidate();
        return this.collectNearbyLocs(radius);
    }`,
            `    scanNearbyLocs(radius?: number): NearbyLoc[] {
        this.reachProbe.invalidate();
        this._locCacheWorld = null;
        this._locDirectWorld = null;
        this._colWorld = null;
        return this.collectNearbyLocs(radius);
    }`,
        ],
        [
            '        if (!player || !world) return locs;\n\n        const probeReady = this.reachProbeReady();',
            '        if (!player || !world) return locs;',
        ],
        [
            `        // Scan nearby tiles (default 15 tile radius)
        const scanRadius = radius ?? 15;`,
            `        const scanRadius = radius ?? 15;
        const curMap = c.collision?.[currentLevel] ?? null;
        const curMapVer = curMap?.version ?? -1;
        const reachWanted = this.reachabilityEnabled;
        const collisionDirty = Boolean(reachWanted && world.collisionDirty);
        const canMemo = radius === undefined && !collisionDirty && typeof world.version === 'number' && (!reachWanted || typeof curMap?.version === 'number');
        if (canMemo
            && this._locCache !== null
            && this._locCacheWorld === world
            && this._locCacheWorldVer === world.version
            && (this._locCacheVarVer === null || this._locCacheVarVer === c.varVersion)
            && this._locCacheBaseX === baseX
            && this._locCacheBaseZ === baseZ
            && this._locCacheLevel === currentLevel
            && this._locCacheTileX === playerTileX
            && this._locCacheTileZ === playerTileZ
            && this._locCacheProbeReady === reachWanted
            && this._locCacheMap === curMap
            && this._locCacheMapVer === curMapVer) {
            const out = _tagSc(this._locCache.slice(), this._locTok);
            const refs = this._locRefsCache;
            if (refs) _tagFastJson(out, () => serializeNearbyLocs(out, refs));
            return out;
        }
        if (typeof world.rawAt === 'function') {
            // The scene ID is the target of OpLoc. Only the name and menu use the
            // child selected by opcode 77 (varbit or, on newer caches, whole varp).
            let hasMultiLoc = false;
            const visibleMeta = (id: number): CachedLocMeta | null => {
                const loc = LocType.list(id);
                if (!loc.multiloc) return getLocMeta(loc, id);
                hasMultiLoc = true;
                let index = c.var?.[loc.multivarp];
                if (loc.multivarbit !== -1) {
                    const bit = VarBitType.list[loc.multivarbit];
                    if (!bit || c.var?.[bit.basevar] === undefined) return null;
                    index = (c.var[bit.basevar] >>> bit.startbit) & (2 ** (bit.endbit - bit.startbit + 1) - 1);
                }
                const child = loc.multiloc[index];
                return child >= 0 ? getLocMeta(LocType.list(child), child) : null;
            };
            const probe: any = this.reachProbe;
            const reachMap = reachWanted
                ? (typeof probe.prepareFill === 'function' ? probe.prepareFill() : (this.reachProbeReady() ? (c.collision?.[currentLevel] ?? true) : null))
                : null;
            // Re-read after prepareFill()/reachProbeReady() because ensureCollision() -> buildCollision() may replace
            // c.collision[currentLevel] or bump its version when clearing world.collisionDirty.
            const activeMap = (reachMap && typeof reachMap === 'object' ? reachMap : c.collision?.[currentLevel]) ?? null;
            const activeMapVer = activeMap?.version ?? -1;
            const hasDirectTest = reachMap !== null && typeof probe.testLocShapeDirect === 'function';
            const hasDirectReach = reachMap !== null && typeof probe.canReachLocShape === 'function';
            const reachGen: number = reachMap !== null && typeof probe.getFillStamp === 'function' ? probe.getFillStamp() : -1;
            const canCacheReach = reachMap !== null && typeof activeMap?.version === 'number' && reachGen > 0;
            const useBuckets = scanRadius <= 32;
            const minX = Math.max(0, playerTileX - scanRadius);
            const maxX = Math.min(103, playerTileX + scanRadius);
            const minZ = Math.max(0, playerTileZ - scanRadius);
            const maxZ = Math.min(103, playerTileZ + scanRadius);
            const canUseColCache = minX <= maxX && minZ <= maxZ && typeof world.version === 'number' && (!reachWanted || typeof activeMap?.version === 'number');
            let locRefs: CachedSceneLoc[] | null = null;

            if (canUseColCache) {
                const worldColVer: Uint32Array | null = world.colVersions instanceof Uint32Array ? world.colVersions : null;
                const hasColVer = worldColVer !== null && typeof world.baseVersion === 'number';
                if (this._colWorld !== world
                    || (hasColVer ? this._colBaseVer !== world.baseVersion : this._colWorldVer !== world.version)
                    || this._colBaseX !== baseX
                    || this._colBaseZ !== baseZ
                    || this._colLevel !== currentLevel) {
                    this._colWorld = world;
                    this._colWorldVer = world.version;
                    this._colBaseVer = hasColVer ? world.baseVersion : -1;
                    this._colBaseX = baseX;
                    this._colBaseZ = baseZ;
                    this._colLevel = currentLevel;
                    this._cols.fill(null);
                    this._colHasMulti.fill(0);
                    this._colVarKnown.fill(0);
                } else {
                    this._colWorldVer = world.version;
                }
                const hasVarVer = typeof c.varVersion === 'number';
                const curVarVer: number = hasVarVer ? c.varVersion : 0;
                const hasChunks = typeof world.hasChunks === 'function' && world.hasChunks();
                const hasOv: boolean = hasChunks && typeof world.hasOverlay === 'function' ? world.hasOverlay() : false;
                const cz0Full = baseZ >> 6;
                const cz1Full = (baseZ + 103) >> 6;
                const chunkSpanZ = cz1Full - cz0Full;
                const buckets = useBuckets ? this._locBuckets : null;
                const refBuckets = useBuckets ? this._locRefBuckets : null;
                locRefs = [];
                let maxD = -1;

                for (let tileX = minX; tileX <= maxX; tileX++) {
                    const curColVer = hasColVer ? worldColVer![tileX]! : 0;
                    const ensured = this._ensureLocCol(
                        world, c, currentLevel, baseX, baseZ, tileX,
                        hasColVer, curColVer, hasVarVer, curVarVer,
                        hasChunks, hasOv, cz0Full, chunkSpanZ,
                    );
                    if (ensured.hasMulti) hasMultiLoc = true;
                    const col = ensured.col;
                    const clen = col.length;
                    if (clen === 0) continue;
                    let ci = 0;
                    if (clen > 8 && col[0]!.tz < minZ) {
                        let lo = 0, hi = clen;
                        while (lo < hi) {
                            const mid = (lo + hi) >>> 1;
                            if (col[mid]!.tz < minZ) lo = mid + 1;
                            else hi = mid;
                        }
                        ci = lo;
                    }
                    const absDx = tileX >= playerTileX ? tileX - playerTileX : playerTileX - tileX;
                    for (; ci < clen; ci++) {
                        const e = col[ci]!;
                        const tz = e.tz;
                        if (tz < minZ) continue;
                        if (tz > maxZ) break;
                        const absDz = tz >= playerTileZ ? tz - playerTileZ : playerTileZ - tz;
                        const distance = absDx >= absDz ? absDx : absDz;
                        let reachable: boolean | undefined;
                        if (reachMap === null) {
                            reachable = undefined;
                        } else if (canCacheReach && e.reachMap === reachMap && e.reachMapVer === activeMapVer && e.reachGen === reachGen) {
                            reachable = e.reachVal;
                        } else {
                            const val = hasDirectTest
                                ? probe.testLocShapeDirect(reachMap, e.tx, tz, e.id, e.shape, e.angle)
                                : hasDirectReach
                                    ? probe.canReachLocShape(e.tx, tz, e.id, e.shape, e.angle)
                                    : (this.reachProbe.canReachLoc(e.tx, tz, e.id) ?? undefined);
                            reachable = val;
                            if (canCacheReach && typeof val === 'boolean') {
                                e.reachMap = reachMap;
                                e.reachMapVer = activeMapVer;
                                e.reachGen = reachGen;
                                e.reachVal = val;
                            }
                        }
                        const locObj: NearbyLoc = {
                            id: e.id,
                            name: e.name,
                            x: e.x,
                            z: e.z,
                            level: currentLevel,
                            distance,
                            optionsWithIndex: e.optionsWithIndex,
                            options: e.options,
                            reachable,
                        };
                        if (buckets) {
                            buckets[distance]!.push(locObj);
                            refBuckets![distance]!.push(e);
                            if (distance > maxD) maxD = distance;
                        } else {
                            locs.push(locObj);
                            locRefs.push(e);
                        }
                    }
                }
                if (buckets) {
                    for (let d = 0; d <= maxD; d++) {
                        const b = buckets[d]!;
                        const rb = refBuckets![d]!;
                        const blen = b.length;
                        if (blen === 0) continue;
                        for (let j = 0; j < blen; j++) {
                            locs.push(b[j]!);
                            locRefs.push(rb[j]!);
                        }
                        b.length = 0;
                        rb.length = 0;
                    }
                } else {
                    const pairs = locs.map((l, idx) => ({ l, r: locRefs![idx]! }));
                    pairs.sort((a, b) => a.l.distance - b.l.distance);
                    locs.length = 0;
                    locRefs.length = 0;
                    for (let j = 0; j < pairs.length; j++) {
                        locs.push(pairs[j]!.l);
                        locRefs.push(pairs[j]!.r);
                    }
                }
            } else {
                const buckets = useBuckets ? this._locBuckets : null;
                let maxD = -1;
                const pushPlainLoc = (dstArr: NearbyLoc[], locId: number, name: string, x: number, z: number, tx: number, tz: number, distance: number, optionsWithIndex: LocOption[], options: string[], shape: number, angle: number) => {
                    const reachable = reachMap === null
                        ? undefined
                        : hasDirectTest
                            ? probe.testLocShapeDirect(reachMap, tx, tz, locId, shape, angle)
                            : hasDirectReach
                                ? probe.canReachLocShape(tx, tz, locId, shape, angle)
                                : (this.reachProbe.canReachLoc(tx, tz, locId) ?? undefined);
                    dstArr.push({
                        id: locId,
                        name,
                        x,
                        z,
                        level: currentLevel,
                        distance,
                        optionsWithIndex,
                        options,
                        reachable,
                    });
                };
                const wMinX = baseX + minX;
                const wMaxX = baseX + maxX;
                const wMinZ = baseZ + minZ;
                const wMaxZ = baseZ + maxZ;
                const cx0 = wMinX >> 6;
                const cx1 = wMaxX >> 6;
                const cz0 = wMinZ >> 6;
                const cz1 = wMaxZ >> 6;
                const useChunks = minX <= maxX && minZ <= maxZ && typeof world.hasChunks === 'function' && world.hasChunks() && (cx1 - cx0) <= 1 && (cz1 - cz0) <= 1;
                if (useChunks) {
                    const hasOv: boolean = typeof world.hasOverlay === 'function' ? world.hasOverlay() : false;
                    const activeCountLayers: number[] = [];
                    const c00: (Int32Array | null)[] = [];
                    const c01: (Int32Array | null)[] = [];
                    const c10: (Int32Array | null)[] = [];
                    const c11: (Int32Array | null)[] = [];
                    for (let li = 0; li < 4; li++) {
                        const layer = RAW_SCAN_LAYERS[li]!;
                        const a00 = world.chunkAt(layer, currentLevel, cx0, cz0);
                        const a01 = cz1 !== cz0 ? world.chunkAt(layer, currentLevel, cx0, cz1) : a00;
                        const a10 = cx1 !== cx0 ? world.chunkAt(layer, currentLevel, cx1, cz0) : a00;
                        const a11 = (cx1 !== cx0 || cz1 !== cz0) ? world.chunkAt(layer, currentLevel, cx1, cz1) : a00;
                        if (hasOv || a00 || a01 || a10 || a11) {
                            activeCountLayers.push(layer);
                            c00.push(a00);
                            c01.push(a01);
                            c10.push(a10);
                            c11.push(a11);
                        }
                    }
                    const nActive = activeCountLayers.length;
                    if (nActive > 0) {
                        const rowCh0: (Int32Array | null)[] = new Array(nActive);
                        const rowCh1: (Int32Array | null)[] = new Array(nActive);
                        for (let tileX = minX; tileX <= maxX; tileX++) {
                            const wx = baseX + tileX;
                            const xHi = (wx >> 6) !== cx0;
                            const xCell = (wx & 63) << 6;
                            const absDx = tileX >= playerTileX ? tileX - playerTileX : playerTileX - tileX;
                            for (let ai = 0; ai < nActive; ai++) {
                                rowCh0[ai] = xHi ? c10[ai]! : c00[ai]!;
                                rowCh1[ai] = xHi ? c11[ai]! : c01[ai]!;
                            }
                            for (let tileZ = minZ; tileZ <= maxZ; tileZ++) {
                                const wz = baseZ + tileZ;
                                const zHi = (wz >> 6) !== cz0;
                                const cell = xCell | (wz & 63);
                                const absDz = tileZ >= playerTileZ ? tileZ - playerTileZ : playerTileZ - tileZ;
                                const distance = absDx >= absDz ? absDx : absDz;
                                const dst = buckets ? buckets[distance]! : locs;
                                if (buckets && distance > maxD) maxD = distance;
                                for (let ai = 0; ai < nActive; ai++) {
                                    const layer = activeCountLayers[ai]!;
                                    let val: number;
                                    if (hasOv) {
                                        const ov = world.overlayRawAt(layer, currentLevel, wx, wz);
                                        if (ov !== undefined) {
                                            val = ov === -1 ? 0 : ov;
                                        } else {
                                            const ch = zHi ? rowCh1[ai] : rowCh0[ai];
                                            val = ch ? ch[cell]! : 0;
                                        }
                                    } else {
                                        const ch = zHi ? rowCh1[ai] : rowCh0[ai];
                                        val = ch ? ch[cell]! : 0;
                                    }
                                    if (val <= 0) continue;
                                    const locId = val >>> 7;
                                    try {
                                        const meta = visibleMeta(locId);
                                        if (!meta) continue;
                                        pushPlainLoc(dst, locId, layer === 2 ? meta.rockName : meta.name, wx, wz, tileX, tileZ, distance, meta.optionsWithIndex, meta.options, (val >>> 2) & 0x1f, val & 0x3);
                                    } catch { /* ignore errors */ }
                                }
                            }
                        }
                    }
                } else {
                    for (let tileX = minX; tileX <= maxX; tileX++) {
                        const absDx = Math.abs(tileX - playerTileX);
                        for (let tileZ = minZ; tileZ <= maxZ; tileZ++) {
                            const absDz = Math.abs(tileZ - playerTileZ);
                            const distance = absDx >= absDz ? absDx : absDz;
                            const dst = buckets ? buckets[distance]! : locs;
                            if (buckets && distance > maxD) maxD = distance;
                            for (let li = 0; li < 4; li++) {
                                const layer = RAW_SCAN_LAYERS[li]!;
                                const val = world.rawAt(layer, currentLevel, tileX, tileZ);
                                if (val <= 0) continue;
                                const locId = val >>> 7;
                                try {
                                    const meta = visibleMeta(locId);
                                    if (!meta) continue;
                                    pushPlainLoc(dst, locId, layer === 2 ? meta.rockName : meta.name, baseX + tileX, baseZ + tileZ, tileX, tileZ, distance, meta.optionsWithIndex, meta.options, (val >>> 2) & 0x1f, val & 0x3);
                                } catch { /* ignore errors */ }
                            }
                        }
                    }
                }
                if (buckets) {
                    for (let d = 0; d <= maxD; d++) {
                        const b = buckets[d]!;
                        for (let j = 0; j < b.length; j++) locs.push(b[j]!);
                        b.length = 0;
                    }
                } else {
                    locs.sort((a, b) => a.distance - b.distance);
                }
            }
            const canMemoAfter = radius === undefined
                && typeof world.version === 'number'
                && (!reachWanted || (typeof activeMap?.version === 'number' && !world.collisionDirty));
            if (canMemoAfter && (!hasMultiLoc || typeof c.varVersion === 'number')) {
                this._locCacheWorld = world;
                this._locCacheWorldVer = world.version;
                this._locCacheVarVer = hasMultiLoc ? c.varVersion : null;
                this._locCacheBaseX = baseX;
                this._locCacheBaseZ = baseZ;
                this._locCacheLevel = currentLevel;
                this._locCacheTileX = playerTileX;
                this._locCacheTileZ = playerTileZ;
                this._locCacheProbeReady = reachWanted;
                this._locCacheMap = activeMap;
                this._locCacheMapVer = activeMapVer;
                this._locCache = locs;
                this._locRefsCache = locRefs;
                const directSame = this._locDirectTok > 0
                    && this._locDirectWorld === world
                    && this._locDirectWorldVer === world.version
                    && this._locDirectVarVer === (hasMultiLoc ? c.varVersion : null)
                    && this._locDirectBaseX === baseX
                    && this._locDirectBaseZ === baseZ
                    && this._locDirectLevel === currentLevel
                    && this._locDirectTileX === playerTileX
                    && this._locDirectTileZ === playerTileZ
                    && this._locDirectProbeReady === reachWanted
                    && this._locDirectMap === activeMap
                    && this._locDirectMapVer === activeMapVer;
                this._locTok = directSame ? this._locDirectTok : ++_scTokSeq;
                const out = _tagSc(locs.slice(), this._locTok);
                if (locRefs) _tagFastJson(out, () => serializeNearbyLocs(out, locRefs!));
                return out;
            }
            if (locRefs) _tagFastJson(locs, () => serializeNearbyLocs(locs, locRefs!));
            return locs;
        }
        const probeReady = this.reachProbeReady();`,
        ],
        [
            `        const probeReady = this.reachProbeReady();

        const currentLevel = c.minusedlevel || 0;
        const playerTileX = (player.x || 0) >> 7;
        const playerTileZ = (player.z || 0) >> 7;
        const baseX = c.mapBuildBaseX || 0;
        const baseZ = c.mapBuildBaseZ || 0;

        // Scan nearby tiles (default 15 tile radius)
        const scanRadius = radius ?? 15;
        for (let dx = -scanRadius; dx <= scanRadius; dx++) {
            for (let dz = -scanRadius; dz <= scanRadius; dz++) {
                const tileX = playerTileX + dx;
                const tileZ = playerTileZ + dz;

                if (tileX < 0 || tileX >= 104 || tileZ < 0 || tileZ >= 104) continue;

                const stack = objStacks[currentLevel]?.[tileX]?.[tileZ] as LinkList<ClientObj> | null;
                if (!stack) continue;

                // OPOBJ routes to the item's own tile (0x0 footprint), so one
                // answer covers the whole stack.
                const reachable = probeReady ? this.reachProbe.canReachTile(tileX, tileZ) : undefined;

                // Iterate through the link list
                let obj = stack.head();
                while (obj) {
                    const clientObj = obj as ClientObj;
                    if (clientObj.id !== undefined) {
                        let name = 'Unknown';
                        try {
                            const objType = ObjType.list(clientObj.id);
                            name = objType.name || 'Unknown';
                        } catch { /* ignore */ }

                        const distance = Math.max(Math.abs(dx), Math.abs(dz));`,
            `        const currentLevel = c.minusedlevel || 0;
        const playerTileX = (player.x || 0) >> 7;
        const playerTileZ = (player.z || 0) >> 7;
        const baseX = c.mapBuildBaseX || 0;
        const baseZ = c.mapBuildBaseZ || 0;
        const gVer = c.groundObjVersion;
        const curMap = c.collision?.[currentLevel] ?? null;
        const curMapVer = (curMap as { version?: number } | null)?.version;
        const collisionDirty = Boolean(this.reachabilityEnabled && c.world?.collisionDirty);
        const canMemoGround = radius === undefined && !collisionDirty && gVer !== undefined && (!this.reachabilityEnabled || curMapVer !== undefined);
        if (canMemoGround
            && this._groundCache !== null
            && this._groundVer === gVer
            && this._groundLevel === currentLevel
            && this._groundTileX === playerTileX
            && this._groundTileZ === playerTileZ
            && this._groundBaseX === baseX
            && this._groundBaseZ === baseZ
            && this._groundProbe === this.reachabilityEnabled
            && this._groundMap === curMap
            && this._groundMapVer === curMapVer) {
            return _tagSc(this._groundCache.slice(), this._groundTok);
        }
        const levelRows = objStacks[currentLevel];
        if (!levelRows || levelRows.length === 0) return _tagSc(items, -1);

        const scanRadius = radius ?? 15;
        const minX = Math.max(0, playerTileX - scanRadius);
        const maxX = Math.min(levelRows.length - 1, Math.min(103, playerTileX + scanRadius));
        const minZ = Math.max(0, playerTileZ - scanRadius);
        const maxZ = Math.min(103, playerTileZ + scanRadius);
        let probeChecked = false;
        let probeReady = false;

        for (let tileX = minX; tileX <= maxX; tileX++) {
            const row = levelRows[tileX];
            if (!row) continue;
            const dx = tileX - playerTileX;
            const zEnd = Math.min(row.length - 1, maxZ);
            for (let tileZ = minZ; tileZ <= zEnd; tileZ++) {
                const stack = row[tileZ] as LinkList<ClientObj> | null;
                if (!stack) continue;
                if (!probeChecked) {
                    probeChecked = true;
                    probeReady = this.reachProbeReady();
                }

                const reachable = probeReady ? this.reachProbe.canReachTile(tileX, tileZ) : undefined;
                const dz = tileZ - playerTileZ;

                let obj = stack.head();
                while (obj) {
                    const clientObj = obj as ClientObj;
                    if (clientObj.id !== undefined) {
                        let name = 'Unknown';
                        try {
                            name = getObjMeta(ObjType.list(clientObj.id)).name;
                        } catch { /* ignore */ }

                        const distance = Math.max(Math.abs(dx), Math.abs(dz));`,
        ],
        [
            `    private collectGameMessages(currentTick: number, publish: boolean): GameMessage[] {
        const c = this.client as any;

        const messageText = c.chatText || [];`,
            `    private collectGameMessages(currentTick: number, publish: boolean): GameMessage[] {
        const c = this.client as any;
        const hasChatSeq = typeof c.nextMessageSequence === 'number';
        const chatSeq = hasChatSeq ? (c.nextMessageSequence as number) : -1;
        const ownRaw = String(c.localPlayer?.name ?? '');
        const _recChat = c._scNoRecord !== true;
        if (hasChatSeq && chatSeq === this._chatSeq && ownRaw === this._chatOwn && (!publish || this._chatPub)
            && (!_recChat || this._chatJsons !== null)) {
            const out = this._chatMsgs.length === 0 ? [] : this._chatMsgs.slice();
            if (!_recChat || c._scTrustedRecord === true) return out;
            _tagSc(out, this._chatTok);
            const cj = this._chatJsons!;
            _tagFastJson(out, () => '[' + cj.join(',') + ']');
            return out;
        }
        const _msgJsons: string[] = [];

        const messageText = c.chatText || [];`,
        ],
        [
            `        const ownName = String(c.localPlayer?.name ?? '').replace(/@\\w+@/g, '').toLowerCase();

        // The client's chat ring is newest-first (index 0 is the most recent) and
        // 100 deep, interleaving player chat with system spam. We keep up to 50 of
        // the most recent so a partner's message isn't evicted by level-up/combat
        // lines within a few ticks (the old 5-deep window was the main reason
        // bot<->bot handoffs silently failed). Type-filtering is left to the SDK
        // (sdk.getChat) so system messages stay available here too.
        const messages: GameMessage[] = [];
        const activeKeys = new Set<string>();
        const fallbackOccurrences = new Map<string, number>();
        for (let i = 0; i < messageText.length && messages.length < BotStateCollector.MAX_GAME_MESSAGES; i++) {
            const text = messageText[i];
            if (!text) continue;

            const type = messageType[i] || 0;
            // Strip @cr1@/@whi@ crown+colour codes so sender filtering is reliable.
            const sender = String(messageSender[i] || '').replace(/@\\w+@/g, '');
            const fromSelf = type === 6 || (sender !== '' && sender.toLowerCase() === ownName);
            const rawTick = messageTick[i] || 0;
            const baseKey = \`\${rawTick}|\${type}|\${sender}|\${text}\`;
            const occurrence = fallbackOccurrences.get(baseKey) ?? 0;
            fallbackOccurrences.set(baseKey, occurrence + 1);
            const sequence = messageSequence[i] || 0;
            const key = sequence > 0 ? \`seq:\${sequence}\` : \`\${baseKey}|occ:\${occurrence}\`;`,
            `        const ownName = (ownRaw.indexOf('@') !== -1 ? ownRaw.replace(/@\\w+@/g, '') : ownRaw).toLowerCase();
        const messages: GameMessage[] = [];
        const activeKeys = new Set<string>();
        let fallbackOccurrences: Map<string, number> | null = null;
        for (let i = 0; i < messageText.length && messages.length < BotStateCollector.MAX_GAME_MESSAGES; i++) {
            const text = messageText[i];
            if (!text) continue;

            const type = messageType[i] || 0;
            const rawSender = messageSender[i];
            const senderStr = rawSender ? String(rawSender) : '';
            const sender = senderStr.length > 0 && senderStr.indexOf('@') !== -1 ? senderStr.replace(/@\\w+@/g, '') : senderStr;
            const fromSelf = type === 6 || (sender !== '' && sender.toLowerCase() === ownName);
            const sequence = messageSequence[i] || 0;
            let key: string;
            if (sequence > 0) {
                key = 'seq:' + sequence;
            } else {
                const rawTick = messageTick[i] || 0;
                const baseKey = rawTick + '|' + type + '|' + sender + '|' + text;
                if (!fallbackOccurrences) fallbackOccurrences = new Map<string, number>();
                const occurrence = fallbackOccurrences.get(baseKey) ?? 0;
                fallbackOccurrences.set(baseKey, occurrence + 1);
                key = baseKey + '|occ:' + occurrence;
            }`,
        ],
        [
            `            messages.push({
                type,
                text,
                sender,
                tick: observation.tick,
                observationId: observation.observationId || undefined,
                fromSelf
            });`,
            `            const obsId = observation.observationId || undefined;
            if (_recChat) {
                const obsAny = observation as { tick: number; observationId: number; json?: string; jType?: number; jText?: string; jSender?: string; jTick?: number; jObsId?: number; jFromSelf?: boolean };
                let mJson = obsAny.json;
                if (mJson === undefined
                    || obsAny.jType !== type
                    || obsAny.jText !== text
                    || obsAny.jSender !== sender
                    || obsAny.jTick !== observation.tick
                    || obsAny.jObsId !== obsId
                    || obsAny.jFromSelf !== fromSelf) {
                    mJson = '{"type":' + type
                        + ',"text":' + JSON.stringify(text)
                        + ',"sender":' + JSON.stringify(sender)
                        + ',"tick":' + observation.tick
                        + (obsId === undefined ? '' : ',"observationId":' + obsId)
                        + ',"fromSelf":' + (fromSelf ? 'true}' : 'false}');
                    obsAny.json = mJson;
                    obsAny.jType = type;
                    obsAny.jText = text;
                    obsAny.jSender = sender;
                    obsAny.jTick = observation.tick;
                    obsAny.jObsId = obsId;
                    obsAny.jFromSelf = fromSelf;
                }
                _msgJsons.push(mJson);
            }
            messages.push({
                type,
                text,
                sender,
                tick: observation.tick,
                observationId: obsId,
                fromSelf
            });`,
        ],
        [
            `        // Return in chronological order (oldest first, newest last) so .slice(-N)
        // callers and the formatter pick up the MOST RECENT messages.
        messages.reverse();
        return messages;`,
            `        messages.reverse();
        if (_recChat) _msgJsons.reverse();
        if (hasChatSeq) {
            this._chatSeq = chatSeq;
            this._chatOwn = ownRaw;
            this._chatPub = publish;
            this._chatMsgs = messages;
            this._chatTok = ++_scTokSeq;
            if (!_recChat) {
                this._chatJsons = null;
                return messages.length === 0 ? [] : messages.slice();
            }
            this._chatJsons = _msgJsons;
            const out = _tagSc(messages.slice(), this._chatTok);
            _tagFastJson(out, () => '[' + _msgJsons.join(',') + ']');
            return out;
        }
        if (_recChat) _tagFastJson(messages, () => '[' + _msgJsons.join(',') + ']');
        return messages;`,
        ],
        [
            `        // Sort by distance
        items.sort((a, b) => a.distance - b.distance);
        return items;`,
            `        items.sort((a, b) => a.distance - b.distance);
        if (radius === undefined
            && c.groundObjVersion !== undefined
            && (!this.reachabilityEnabled || (!c.world?.collisionDirty && (c.collision?.[c.minusedlevel || 0] as { version?: number } | null)?.version !== undefined))) {
            this._groundVer = c.groundObjVersion;
            this._groundLevel = c.minusedlevel || 0;
            this._groundTileX = (player.x || 0) >> 7;
            this._groundTileZ = (player.z || 0) >> 7;
            this._groundBaseX = c.mapBuildBaseX || 0;
            this._groundBaseZ = c.mapBuildBaseZ || 0;
            this._groundProbe = this.reachabilityEnabled;
            this._groundMap = c.collision?.[this._groundLevel] ?? null;
            this._groundMapVer = (this._groundMap as { version?: number } | null)?.version;
            this._groundCache = items;
            this._groundTok = ++_scTokSeq;
            return _tagSc(items.slice(), this._groundTok);
        }
        return items;`,
        ],
        [
            `    private collectTradeItems(interfaceId: number): TradeItem[] {
        return this.collectInventoryItems(interfaceId).map(item => ({
            slot: item.slot,
            id: item.id,
            name: item.name,
            count: item.count
        }));
    }`,
            `    private collectTradeItems(interfaceId: number): TradeItem[] {
        const directShim = (this.client as { _scDirectShim?: boolean })._scDirectShim === true;
        return this.collectInventoryItems(interfaceId).map(item => (directShim ? {
            slot: item.slot,
            id: item.id,
            name: item.name,
            count: item.count,
            amount: item.count
        } as unknown as TradeItem : {
            slot: item.slot,
            id: item.id,
            name: item.name,
            count: item.count
        }));
    }`,
        ],
    ], 'StateCollector.ts');
}

export const SLIM_TRANSFORMS: readonly [RegExp, (src: string) => string][] = [
    [/[\\/]webclient[\\/]src[\\/]io[\\/]ClientStream\.ts(?:\?.*)?$/, slimClientStreamSource],
    [/[\\/]webclient[\\/]src[\\/]io[\\/]Packet\.ts(?:\?.*)?$/, slimPacketSource],
    [/[\\/]webclient[\\/]src[\\/]dash3d[\\/]ClientEntity\.ts(?:\?.*)?$/, slimClientEntitySource],
    [/[\\/]webclient[\\/]src[\\/]datastruct[\\/]LruCache\.ts(?:\?.*)?$/, slimLruCacheSource],
    [/[\\/]webclient[\\/]src[\\/]dash3d[\\/]Model\.ts(?:\?.*)?$/, slimModelSource],
    [/[\\/]webclient[\\/]src[\\/]dash3d[\\/]Pix3D\.ts(?:\?.*)?$/, slimPix3dSource],
    [/[\\/]webclient[\\/]src[\\/]lite[\\/]cache\.ts(?:\?.*)?$/, slimCacheSource],
    [/[\\/]webclient[\\/]src[\\/]config[\\/]IfType\.ts(?:\?.*)?$/, slimIfTypeSource],
    [/[\\/]webclient[\\/]src[\\/]config[\\/]SeqType\.ts(?:\?.*)?$/, slimSeqTypeSource],
    [/[\\/]webclient[\\/]src[\\/]config[\\/]SpotType\.ts(?:\?.*)?$/, slimSpotTypeSource],
    [/[\\/]webclient[\\/]src[\\/]lite[\\/]interfaces\.ts(?:\?.*)?$/, slimInterfacesSource],
    [/[\\/]webclient[\\/]src[\\/]lite[\\/]LiteClient\.ts(?:\?.*)?$/, slimLiteClientSource],
    [/[\\/]webclient[\\/]src[\\/]bot[\\/]reach\.ts(?:\?.*)?$/, slimReachSource],
    [/[\\/]webclient[\\/]src[\\/]lite[\\/]actions\.ts(?:\?.*)?$/, slimActionsSource],
    [/[\\/]webclient[\\/]src[\\/]bot[\\/]StateCollector\.ts(?:\?.*)?$/, slimStateCollectorSource],
    [/[\\/]webclient[\\/]src[\\/]lite[\\/]world[\\/]LocIndex\.ts(?:\?.*)?$/, slimLocIndexSource],
    [/[\\/]webclient[\\/]src[\\/]lite[\\/]world[\\/]SceneLite\.ts(?:\?.*)?$/, slimSceneLiteSource],
    [/[\\/]webclient[\\/]src[\\/]lite[\\/]protocol[\\/]zone\.ts(?:\?.*)?$/, slimZoneSource],
    [/[\\/]webclient[\\/]src[\\/]lite[\\/]protocol[\\/]entities\.ts(?:\?.*)?$/, slimEntitiesSource],
    [/[\\/]webclient[\\/]src[\\/]lite[\\/]protocol[\\/]incoming\.ts(?:\?.*)?$/, slimIncomingSource],
    [/[\\/]webclient[\\/]src[\\/]lite[\\/]world[\\/]CollisionBuilder\.ts(?:\?.*)?$/, slimCollisionBuilderSource],
];

// One onLoad of a slim transform. A vendor file the transform leaves unchanged, or a fault, serves the vendor file and
// records a rewrite miss, which refuses a later live login (vendor-rewrite.ts).
export function slimLoad(path: string, transform: (src: string) => string): { contents: string; loader: 'ts' } | undefined {
    const file = path.split('?')[0]!;
    try {
        const normalized = readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
        lastMiss = undefined;
        const contents = transform(normalized);
        if (contents === normalized) {
            console.warn(`HEADLESS_SLIM_NOOP ${JSON.stringify({ file })}`);
            recordVendorRewriteMiss({ file, rewrite: 'headless-slim', detail: lastMiss ?? 'source unchanged' });
        }
        return { contents, loader: 'ts' };
    } catch (err) {
        console.warn(`HEADLESS_SLIM_ERROR ${JSON.stringify({ path, error: String(err) })}`);
        recordVendorRewriteMiss({ file, rewrite: 'headless-slim', detail: String(err) });
        return undefined;
    }
}

// Install synchronous onLoad transforms before session.ts loads webclient modules.
// Uses readFileSync (never Bun.file().text()) so loading never wakes Bun's async IO threadpool on Windows.
export function installHeadlessClientSlim(): void {
    if (slimPluginInstalled) return;
    slimPluginInstalled = true;
    plugin({
        name: 'rs-headless-client-slim',
        setup(build) {
            for (const [filter, transform] of SLIM_TRANSFORMS) {
                build.onLoad({ filter }, args => slimLoad(args.path, transform));
            }
        },
    });
}

// Fallback runtime trim for cases where vendor modules were imported before installHeadlessClientSlim ran.
export async function trimHeadlessClientCaches(): Promise<void> {
    if (typeof globalThis.document === 'undefined') return;
    try {
        const [ifMod, modelMod, pixMod, floMod, idkMod, varpMod, seqMod, spotMod] = await Promise.all([
            import(vendor('server/webclient/src/config/IfType.ts')),
            import(vendor('server/webclient/src/dash3d/Model.ts')),
            import(vendor('server/webclient/src/dash3d/Pix3D.ts')),
            import(vendor('server/webclient/src/config/FloType.ts')),
            import(vendor('server/webclient/src/config/IdkType.ts')),
            import(vendor('server/webclient/src/config/VarpType.ts')),
            import(vendor('server/webclient/src/config/SeqType.ts')),
            import(vendor('server/webclient/src/config/SpotType.ts')),
        ]);
        const IfType = ifMod.default as { list?: any[]; spriteCache?: unknown } | undefined;
        const Model = modelMod.default as Record<string, any> | undefined;
        const Pix3D = pixMod.default as Record<string, any> | undefined;
        if (Model) {
            if (Model.tmpDepthFaces?.length) Model.tmpDepthFaces = [];
            if (Model.tmpPriorityFaces?.length) Model.tmpPriorityFaces = [];
            if (Model.faceClippedX?.length) Model.faceClippedX = [];
            if (Model.faceNearClipped?.length) Model.faceNearClipped = [];
            for (const key of ['vertexScreenX', 'vertexScreenY', 'vertexScreenZ', 'vertexViewSpaceX', 'vertexViewSpaceY', 'vertexViewSpaceZ', 'tmpVertexX', 'tmpVertexY', 'tmpVertexZ', 'tmpDepthFaceCount', 'tmpPriorityFaceCount', 'tmpPriority10FaceDepth', 'tmpPriority11FaceDepth', 'tmpPriorityDepthSum', 'tempFTran']) {
                if (Model[key]?.length) Model[key] = new Int32Array(0);
            }
        }
        if (Pix3D) {
            for (const key of ['colourTable', 'divTable', 'divTable2', 'sinTable', 'cosTable']) {
                if (Pix3D[key]?.length) Pix3D[key] = new Int32Array(0);
            }
        }
        const FloType = floMod.default as { list?: unknown[] } | undefined;
        const IdkType = idkMod.default as { list?: unknown[] } | undefined;
        const VarpType = varpMod.default as { list?: unknown[] } | undefined;
        if (FloType?.list?.length) FloType.list = [];
        if (IdkType?.list?.length) IdkType.list = [];
        if (VarpType?.list?.length) VarpType.list = [];
        const SeqType = seqMod.default as { list?: any[] } | undefined;
        if (Array.isArray(SeqType?.list)) {
            for (let i = 0; i < SeqType.list.length; i++) {
                const seq = SeqType.list[i];
                if (!seq) continue;
                seq.frames = null;
                seq.iframes = null;
                seq.walkmerge = null;
            }
        }
        const SpotType = spotMod.default as { list?: any[] } | undefined;
        if (Array.isArray(SpotType?.list)) {
            for (let i = 0; i < SpotType.list.length; i++) {
                const sp = SpotType.list[i];
                if (!sp) continue;
                sp.recol_s = null;
                sp.recol_d = null;
            }
        }
        if (IfType) {
            IfType.spriteCache = null;
            const list = IfType.list;
            if (Array.isArray(list) && !trimmedIfLists.has(list)) {
                trimmedIfLists.add(list);
                const internMap = new Map<string, string>();
                const internStr = (s: unknown): unknown => {
                    if (typeof s !== 'string') return s;
                    if (s.length === 0) return '';
                    let hit = internMap.get(s);
                    if (hit === undefined) { internMap.set(s, s); hit = s; }
                    return hit;
                };
                for (let i = 0; i < list.length; i++) {
                    const com = list[i];
                    if (!com) continue;
                    com.childX = null;
                    com.childY = null;
                    com.invBackgroundX = null;
                    com.invBackgroundY = null;
                    com.invBackground = null;
                    if ('text2' in com) com.text2 = null;
                    if ('targetBase' in com) com.targetBase = null;
                    if ('targetVerb' in com) com.targetVerb = null;
                    if (typeof com.text === 'string') com.text = internStr(com.text);
                    if (typeof com.buttonText === 'string') com.buttonText = internStr(com.buttonText);
                    if (Array.isArray(com.iop)) {
                        for (let j = 0; j < com.iop.length; j++) com.iop[j] = internStr(com.iop[j]);
                    }
                }
                internMap.clear();
            }
        }
    } catch { /* optional memory trim when vendor modules are absent in unit doubles */ }
}

// Release heavy per-session LiteClient arrays after session stop while preserving fields status/settle still read
// (`ingame`, `varServ`, `membersAccount`, `mainOverlayId`, `interfaces`).
export function releaseSessionClient(client: unknown): void {
    const c = client as Record<string, any> | null | undefined;
    if (!c || typeof c !== 'object') return;
    if (Array.isArray(c.groundObj)) c.groundObj = [[], [], [], []];
    if (Array.isArray(c.collision)) c.collision.fill(null);
    if (Array.isArray(c.npc)) c.npc.length = 0;
    if (Array.isArray(c.players)) c.players.length = 0;
    if (Array.isArray(c.playerAppearanceBuffer)) c.playerAppearanceBuffer.length = 0;
    if (Array.isArray(c.dialogHistory)) c.dialogHistory.length = 0;
    if ('collector' in c) c.collector = null;
    if ('executor' in c) c.executor = null;
}
