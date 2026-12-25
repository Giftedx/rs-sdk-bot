import { expect, test } from 'bun:test';
import { WATCHDOG_TASK_PRIORITY, taskXml, utf16File } from '../src/watchdog-install';

const start = new Date(2026, 11, 17, 9, 5, 42);
const vbs = 'F:\\repo & co\\.practice\\fleet\\watchdog.vbs';

test('the watchdog task starts at priority 4: normal CPU class, I/O priority and memory priority', () => {
    expect(WATCHDOG_TASK_PRIORITY).toBe(4);
    for (const trigger of ['every-5-minutes', 'logon'] as const) {
        const xml = taskXml({ vbs, user: 'PC\\owner', trigger, start });
        expect(xml.match(/<Priority>(\d+)<\/Priority>/g)).toEqual(['<Priority>4</Priority>']);
        expect(xml).toContain('<LogonType>InteractiveToken</LogonType>');
        expect(xml).toContain('<UserId>PC\\owner</UserId>');
        expect(xml).toContain('<MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>');
        expect(xml).toContain('<Command>wscript.exe</Command>');
        expect(xml).toContain('<Arguments>"F:\\repo &amp; co\\.practice\\fleet\\watchdog.vbs"</Arguments>');
    }
});

test('the two triggers match schtasks /SC MINUTE /MO 5 and /SC ONLOGON', () => {
    const every = taskXml({ vbs, user: 'PC\\owner', trigger: 'every-5-minutes', start });
    expect(every).toContain('<TimeTrigger>');
    expect(every).toContain('<StartBoundary>2026-12-17T09:05:00</StartBoundary>');
    expect(every).toContain('<Interval>PT5M</Interval>');
    expect(every).not.toContain('<LogonTrigger>');
    const logon = taskXml({ vbs, user: 'PC\\owner', trigger: 'logon', start });
    expect(logon).toContain('<LogonTrigger>');
    expect(logon).not.toContain('<TimeTrigger>');
    expect(logon).not.toContain('<Repetition>');
});

test('the XML file is UTF-16 LE with a byte order mark, as its declaration says', () => {
    const xml = taskXml({ vbs, user: 'PC\\owner', trigger: 'logon', start });
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-16"?>')).toBe(true);
    const file = utf16File(xml);
    expect([...file.subarray(0, 4)]).toEqual([0xff, 0xfe, 0x3c, 0x00]);
    expect(file.subarray(2).toString('utf16le')).toBe(xml);
});
