// Installs the fleet watchdog as a Windows scheduled task for the current user every 5 minutes and at logon.
// Usage: bun packages/fleet/src/watchdog-install.ts [--remove]
// Registering a task does not start it: the new definition applies from the next start of the task.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { LEAN_BUN_ENV } from '../../core/src/lean-bun-env';

const root = resolve(import.meta.dir, '../../..');
const TASKS = ['rs-sdk-coordinator-watchdog', 'rs-sdk-coordinator-watchdog-logon'] as const;

// Task Scheduler starts the action process with the task priority, and each child process of the watchdog (swarm,
// live runners, route service, dashboard publisher) inherits it. schtasks /Create sets the default, 7:
// BELOW_NORMAL_PRIORITY_CLASS, IoPriorityLow and MEMORY_PRIORITY_LOW. Only 0-4 give a normal memory priority;
// 5 gives MEMORY_PRIORITY_BELOW_NORMAL and 6 MEMORY_PRIORITY_MEDIUM. 4 gives NORMAL_PRIORITY_CLASS, IoPriorityNormal
// and MEMORY_PRIORITY_NORMAL (https://learn.microsoft.com/en-us/windows/win32/taskschd/taskschedulerschema-priority-settingstype-element).
// schtasks has no priority argument, so the task is registered from XML.
export const WATCHDOG_TASK_PRIORITY = 4;

export function launcherScript(bun: string, repo: string, entry = join('packages', 'fleet', 'src', 'watchdog.ts')): string {
    const q = (s: string) => s.replace(/"/g, '""');
    const envLines = Object.entries(LEAN_BUN_ENV).map(
        ([k, v]) => `env("${q(k)}") = "${q(v)}"`,
    );
    return [
        'Set shell = CreateObject("WScript.Shell")',
        'Set env = shell.Environment("PROCESS")',
        ...envLines,
        `shell.CurrentDirectory = "${q(repo)}"`,
        `shell.Run """${q(bun)}"" --smol ""${q(join(repo, entry))}""", 0, False`,
        '',
    ].join('\r\n');
}

const xmlText = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const localBoundary = (d: Date) => {
    const p = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:00`;
};

export type TaskTrigger = 'every-5-minutes' | 'logon';

/**
 * The task definition that `schtasks /Create /SC MINUTE /MO 5` or `/SC ONLOGON` with `/TR "wscript.exe <vbs>"` makes,
 * with the watchdog priority added. user is DOMAIN\name; it runs only while that user is logged on.
 */
export function taskXml(opts: { vbs: string; user: string; trigger: TaskTrigger; start: Date; priority?: number }): string {
    const at = localBoundary(opts.start);
    const trigger = opts.trigger === 'logon'
        ? `    <LogonTrigger>\n      <StartBoundary>${at}</StartBoundary>\n    </LogonTrigger>`
        : `    <TimeTrigger>\n      <StartBoundary>${at}</StartBoundary>\n      <Repetition>\n        <Interval>PT5M</Interval>\n      </Repetition>\n    </TimeTrigger>`;
    return [
        '<?xml version="1.0" encoding="UTF-16"?>',
        '<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">',
        '  <Principals>',
        '    <Principal id="Author">',
        `      <UserId>${xmlText(opts.user)}</UserId>`,
        '      <LogonType>InteractiveToken</LogonType>',
        '    </Principal>',
        '  </Principals>',
        '  <Settings>',
        '    <DisallowStartIfOnBatteries>true</DisallowStartIfOnBatteries>',
        '    <StopIfGoingOnBatteries>true</StopIfGoingOnBatteries>',
        '    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>',
        `    <Priority>${opts.priority ?? WATCHDOG_TASK_PRIORITY}</Priority>`,
        '  </Settings>',
        '  <Triggers>',
        trigger,
        '  </Triggers>',
        '  <Actions Context="Author">',
        '    <Exec>',
        '      <Command>wscript.exe</Command>',
        `      <Arguments>"${xmlText(opts.vbs)}"</Arguments>`,
        '    </Exec>',
        '  </Actions>',
        '</Task>',
        '',
    ].join('\r\n');
}

/** schtasks /XML reads a file in the encoding that its XML declaration names: UTF-16 LE with a byte order mark. */
export function utf16File(text: string): Buffer {
    return Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]);
}

function schtasks(args: string[]) {
    const r = Bun.spawnSync(['schtasks', ...args], { windowsHide: true, stdout: 'pipe', stderr: 'pipe' });
    return { code: r.exitCode, out: (r.stdout.toString() + r.stderr.toString()).trim() };
}

if (import.meta.main) {
    if (process.argv.includes('--remove')) {
        for (const t of TASKS) console.log(t, schtasks(['/Delete', '/TN', t, '/F']).out);
        process.exit(0);
    }
    const bun = process.execPath, dir = join(root, '.practice', 'fleet'), vbs = join(dir, 'watchdog.vbs');
    const user = `${process.env.USERDOMAIN ?? ''}\\${process.env.USERNAME ?? ''}`;
    mkdirSync(dir, { recursive: true });
    writeFileSync(vbs, launcherScript(bun, root));
    for (const [task, trigger] of [[TASKS[0], 'every-5-minutes'], [TASKS[1], 'logon']] as const) {
        const xml = join(dir, `${task}.xml`);
        writeFileSync(xml, utf16File(taskXml({ vbs, user, trigger, start: new Date() })));
        const r = schtasks(['/Create', '/TN', task, '/XML', xml, '/F']);
        console.log(task, r.code === 0 ? 'installed' : trigger === 'logon' ? 'skipped (needs admin rights)' : 'FAILED', r.out);
    }
}
