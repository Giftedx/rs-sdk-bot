// A Windows scheduled task with the default priority (7) starts its process below normal on three axes: CPU class
// BELOW_NORMAL, memory priority 2 (MEMORY_PRIORITY_LOW) and I/O priority 1 (IoPriorityLow). Every process of the fleet
// watchdog task tree (rs-sdk-coordinator-watchdog) inherits them, the live runner too. Windows trims the working set of
// a low memory priority process first, repurposes its standby pages first, and queues its page reads behind normal I/O.
// A live runner with 470 MB private bytes in a 93 MB working set showed a burst of 389-526 page faults in the same
// second as each severe LOOP_LAG (2.4-2.8 s); the guarded sdk.findPath that the 3-tick fisher calls took 0.1 ms warm
// and 30-41 ms cold in a normal priority process. A live session process restores normal priority on all three axes
// for itself, so its pages are not the first to go. It never lowers a priority.
import { getPriority, setPriority } from 'node:os';

export const MEMORY_PRIORITY_NORMAL = 5;
export const IO_PRIORITY_NORMAL = 2;
// os.getPriority: 0 is normal, a positive value is a lower priority (BELOW_NORMAL is 10 on Windows).
export const CPU_PRIORITY_NORMAL = 0;
// A child process of Windows inherits only the idle and below-normal classes. A step that the live runner starts in its
// own process (the knights of thieve-knights) ran at normal under an above-normal runner, and a full CPU froze it for
// up to 8.3 s (live HaggisBTW LOOP_LAG: 38 and 17 ticks with no action). So an Ironman stage process raises itself.
export const CPU_PRIORITY_ABOVE_NORMAL = -7;
export const liveCpuPriority = (env: Readonly<Record<string, string | undefined>>): number =>
    env.IRONMAN_LIVE_STAGE === '1' ? CPU_PRIORITY_ABOVE_NORMAL : CPU_PRIORITY_NORMAL;

export type PriorityAccess = {
    memory(): number | null;
    setMemory(value: number): boolean;
    io(): number | null;
    setIo(value: number): boolean;
    cpu(): number | null;
    setCpu(value: number): boolean;
};

export type PriorityAxis = { before: number | null; after: number | null; raised: boolean };
export type PriorityResult = { memory: PriorityAxis; io: PriorityAxis; cpu: PriorityAxis };

function raiseAxis(read: () => number | null, write: (v: number) => boolean, normal: number, lower: (v: number) => boolean): PriorityAxis {
    const before = read();
    if (before === null || !lower(before)) return { before, after: before, raised: false };
    const raised = write(normal);
    return { before, after: read(), raised };
}

/** Raises memory and I/O priority of this process to normal, and CPU priority to `cpu`, where they are lower; never lowers one. */
export function raiseToNormalPriority(access: PriorityAccess, cpu: number = CPU_PRIORITY_NORMAL): PriorityResult {
    return {
        memory: raiseAxis(access.memory, access.setMemory, MEMORY_PRIORITY_NORMAL, v => v < MEMORY_PRIORITY_NORMAL),
        io: raiseAxis(access.io, access.setIo, IO_PRIORITY_NORMAL, v => v < IO_PRIORITY_NORMAL),
        cpu: raiseAxis(access.cpu, access.setCpu, cpu, v => v > cpu),
    };
}

const PROCESS_MEMORY_PRIORITY_CLASS = 0; // ProcessMemoryPriority (PROCESS_INFORMATION_CLASS)
const PROCESS_IO_PRIORITY_CLASS = 33; // ProcessIoPriority (PROCESSINFOCLASS)

let windowsAccess: PriorityAccess | null | undefined;
/** The priority calls of the current process on Windows x64 (bun:ffi), or null elsewhere or when they cannot load. */
export function windowsPriorityAccess(): PriorityAccess | null {
    if (windowsAccess !== undefined) return windowsAccess;
    if (process.platform !== 'win32') return (windowsAccess = null);
    try {
        const { dlopen, FFIType, ptr } = require('bun:ffi') as typeof import('bun:ffi');
        const k32 = dlopen('kernel32.dll', {
            GetCurrentProcess: { args: [], returns: FFIType.ptr },
            GetProcessInformation: { args: [FFIType.ptr, FFIType.i32, FFIType.ptr, FFIType.u32], returns: FFIType.i32 },
            SetProcessInformation: { args: [FFIType.ptr, FFIType.i32, FFIType.ptr, FFIType.u32], returns: FFIType.i32 },
        });
        const nt = dlopen('ntdll.dll', {
            NtQueryInformationProcess: { args: [FFIType.ptr, FFIType.i32, FFIType.ptr, FFIType.u32, FFIType.ptr], returns: FFIType.i32 },
            NtSetInformationProcess: { args: [FFIType.ptr, FFIType.i32, FFIType.ptr, FFIType.u32], returns: FFIType.i32 },
        });
        const self = k32.symbols.GetCurrentProcess();
        const cell = new Uint32Array(1), ret = new Uint32Array(1);
        const cpu = () => { try { return getPriority(); } catch { return null; } };
        windowsAccess = {
            memory: () => { try { return k32.symbols.GetProcessInformation(self, PROCESS_MEMORY_PRIORITY_CLASS, ptr(cell), 4) ? cell[0]! : null; } catch { return null; } },
            setMemory: v => { try { cell[0] = v; return k32.symbols.SetProcessInformation(self, PROCESS_MEMORY_PRIORITY_CLASS, ptr(cell), 4) !== 0; } catch { return false; } },
            io: () => { try { return nt.symbols.NtQueryInformationProcess(self, PROCESS_IO_PRIORITY_CLASS, ptr(cell), 4, ptr(ret)) === 0 ? cell[0]! : null; } catch { return null; } },
            setIo: v => { try { cell[0] = v; return nt.symbols.NtSetInformationProcess(self, PROCESS_IO_PRIORITY_CLASS, ptr(cell), 4) === 0; } catch { return false; } },
            cpu,
            setCpu: v => { try { setPriority(v); return true; } catch { return false; } },
        };
    } catch {
        windowsAccess = null;
    }
    return windowsAccess;
}

let done: PriorityResult | null = null;
/** Once per process: a live session process restores its memory, I/O and CPU priority (Windows only). */
export function ensureLiveProcessPriority(
    log: (line: string) => void = l => console.log(l),
    access: PriorityAccess | null = windowsPriorityAccess(),
): PriorityResult | null {
    if (done) return done;
    if (!access) return null;
    try {
        done = raiseToNormalPriority(access, liveCpuPriority(process.env));
    } catch {
        return null;
    }
    if (done.memory.raised || done.io.raised || done.cpu.raised) log(`PROCESS_PRIORITY ${JSON.stringify(done)}`);
    return done;
}
