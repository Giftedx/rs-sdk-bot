// Zero-header Windows x64 event-loop watchdog thread compiled via bun:ffi cc().
// Avoids committing a full second JSC Worker VM (~26-31 MB Private per process) while
// monitoring the main event loop's heartbeat timestamp from a dedicated 64 KiB OS thread.

typedef unsigned char uint8_t;
typedef unsigned short uint16_t;
typedef unsigned int uint32_t;
typedef unsigned long long uint64_t;
typedef int int32_t;
typedef void* HANDLE;

#define INVALID_HANDLE_VALUE ((HANDLE)(long long)-1)
#define GENERIC_WRITE 0x40000000u
#define FILE_SHARE_READ 1u
#define CREATE_ALWAYS 2u
#define FILE_ATTRIBUTE_NORMAL 0x80u
#define CREATE_NO_WINDOW 0x08000000u
#define STARTF_USESTDHANDLES 0x00000100u
#define HANDLE_FLAG_INHERIT 1u
#define STD_INPUT_HANDLE ((uint32_t)-10)
#define STD_OUTPUT_HANDLE ((uint32_t)-11)
#define STD_ERROR_HANDLE ((uint32_t)-12)

extern void Sleep(uint32_t ms);
extern uint64_t GetTickCount64(void);
extern HANDLE CreateThread(void* sec, uint64_t stack, uint32_t (*fn)(void*), void* arg, uint32_t flags, uint32_t* tid);
extern uint32_t WaitForSingleObject(HANDLE h, uint32_t ms);
extern int32_t CloseHandle(HANDLE h);
extern int32_t SetHandleInformation(HANDLE h, uint32_t mask, uint32_t flags);
extern HANDLE CreateFileA(const char* name, uint32_t access, uint32_t share, void* sec, uint32_t disp, uint32_t flags, HANDLE tmpl);
extern int32_t WriteFile(HANDLE h, const void* buf, uint32_t len, uint32_t* written, void* ov);
extern HANDLE GetStdHandle(uint32_t which);
extern HANDLE GetCurrentProcess(void);
extern int32_t TerminateProcess(HANDLE proc, uint32_t code);
extern int32_t CreateProcessA(
    const char* app,
    char* cmd,
    void* procAttr,
    void* threadAttr,
    int32_t inheritHandles,
    uint32_t flags,
    void* env,
    const char* cwd,
    void* startupInfo,
    void* procInfo
);

typedef struct {
    uint32_t cb;
    uint32_t _pad0;
    void* lpReserved;
    void* lpDesktop;
    void* lpTitle;
    uint32_t dwX;
    uint32_t dwY;
    uint32_t dwXSize;
    uint32_t dwYSize;
    uint32_t dwXCountChars;
    uint32_t dwYCountChars;
    uint32_t dwFillAttribute;
    uint32_t dwFlags;
    uint16_t wShowWindow;
    uint16_t cbReserved2;
    uint32_t _pad1;
    void* lpReserved2;
    HANDLE hStdInput;
    HANDLE hStdOutput;
    HANDLE hStdError;
} StartupInfoA;

typedef struct {
    HANDLE hProcess;
    HANDLE hThread;
    uint32_t dwProcessId;
    uint32_t dwThreadId;
} ProcInfo;

// Byte offsets must match loop-watchdog.ts WatchdogState layout exactly.
typedef struct {
    volatile uint64_t beat_ms;     // 0
    volatile uint32_t stop;        // 8
    volatile uint32_t reported;    // 12
    uint32_t stall_ms;             // 16
    uint32_t poll_ms;              // 20
    uint32_t pid;                  // 24
    uint32_t exit_on_stall;        // 28
    volatile uint32_t seq;         // 32
    volatile uint32_t phase_len;   // 36
    volatile uint32_t files_len;   // 40
    uint32_t _pad;                 // 44
    char phase[1024];              // 48
    char files[8192];              // 1072
    char cmd[4096];                // 9264
    char dump_path[1024];          // 13360
} WatchdogState;

static uint32_t u64_to_dec(uint64_t v, char* out) {
    char tmp[24];
    uint32_t n = 0;
    if (v == 0) {
        out[0] = '0';
        return 1;
    }
    while (v > 0 && n < 24) {
        tmp[n++] = (char)('0' + (v % 10));
        v /= 10;
    }
    for (uint32_t i = 0; i < n; i++) {
        out[i] = tmp[n - 1 - i];
    }
    return n;
}

static void write_all(HANDLE h, const char* buf, uint32_t len) {
    uint32_t done = 0;
    while (done < len) {
        uint32_t n = 0;
        if (!WriteFile(h, buf + done, len - done, &n, (void*)0) || n == 0) break;
        done += n;
    }
}

static char g_phase_copy[1024];
static char g_files_copy[8192];
static char g_cmd_copy[4096];

static void report_stall(WatchdogState* s, uint64_t blocked_ms) {
    uint32_t plen = 0;
    uint32_t flen = 0;

    // Seqlock read with bounded retries so a stall inside beat() never blocks the reporter.
    for (uint32_t tries = 0; tries < 8; tries++) {
        uint32_t s1 = s->seq;
        if (s1 & 1u) {
            Sleep(1);
            continue;
        }
        plen = s->phase_len;
        if (plen > 1024) plen = 1024;
        for (uint32_t i = 0; i < plen; i++) g_phase_copy[i] = s->phase[i];
        flen = s->files_len;
        if (flen > 8192) flen = 8192;
        for (uint32_t i = 0; i < flen; i++) g_files_copy[i] = s->files[i];
        if (s->seq == s1) break;
    }

    // Write stall snapshot file: "<pid> <blockedMs> <phaseLen>\n<phase>\n<files>"
    HANDLE fh = CreateFileA(s->dump_path, GENERIC_WRITE, FILE_SHARE_READ, (void*)0, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, (HANDLE)0);
    int32_t wrote = 0;
    if (fh != INVALID_HANDLE_VALUE) {
        char hdr[96];
        uint32_t p = 0;
        p += u64_to_dec((uint64_t)s->pid, hdr + p);
        hdr[p++] = ' ';
        p += u64_to_dec(blocked_ms, hdr + p);
        hdr[p++] = ' ';
        p += u64_to_dec((uint64_t)plen, hdr + p);
        hdr[p++] = '\n';
        write_all(fh, hdr, p);
        if (plen > 0) write_all(fh, g_phase_copy, plen);
        write_all(fh, "\n", 1);
        if (flen > 0) write_all(fh, g_files_copy, flen);
        CloseHandle(fh);
        wrote = 1;
    }

    int32_t spawned = 0;
    if (wrote) {
        for (uint32_t i = 0; i < 4095; i++) {
            g_cmd_copy[i] = s->cmd[i];
            if (g_cmd_copy[i] == 0) break;
        }
        g_cmd_copy[4095] = 0;

        StartupInfoA si;
        uint8_t* si_bytes = (uint8_t*)&si;
        for (uint32_t i = 0; i < (uint32_t)sizeof(si); i++) si_bytes[i] = 0;
        HANDLE h_in = GetStdHandle(STD_INPUT_HANDLE);
        HANDLE h_out = GetStdHandle(STD_OUTPUT_HANDLE);
        HANDLE h_err = GetStdHandle(STD_ERROR_HANDLE);
        if (h_out && h_out != INVALID_HANDLE_VALUE) SetHandleInformation(h_out, HANDLE_FLAG_INHERIT, HANDLE_FLAG_INHERIT);
        if (h_err && h_err != INVALID_HANDLE_VALUE) SetHandleInformation(h_err, HANDLE_FLAG_INHERIT, HANDLE_FLAG_INHERIT);
        si.cb = (uint32_t)sizeof(si);
        si.dwFlags = STARTF_USESTDHANDLES;
        si.hStdInput = h_in;
        si.hStdOutput = h_out;
        si.hStdError = h_err;

        ProcInfo pi;
        pi.hProcess = (HANDLE)0;
        pi.hThread = (HANDLE)0;
        pi.dwProcessId = 0;
        pi.dwThreadId = 0;

        if (CreateProcessA((const char*)0, g_cmd_copy, (void*)0, (void*)0, 1, CREATE_NO_WINDOW, (void*)0, (const char*)0, &si, &pi)) {
            WaitForSingleObject(pi.hProcess, 8000);
            CloseHandle(pi.hProcess);
            CloseHandle(pi.hThread);
            spawned = 1;
        }
    }

    if (!spawned) {
        HANDLE out = GetStdHandle(STD_OUTPUT_HANDLE);
        if (out != (HANDLE)0 && out != INVALID_HANDLE_VALUE) {
            const char fallback[] = "RESULT fail stalled: event loop blocked\n";
            write_all(out, fallback, (uint32_t)(sizeof(fallback) - 1));
        }
    }

    if (s->exit_on_stall) {
        TerminateProcess(GetCurrentProcess(), 1);
    }
}

static uint32_t watch_thread(void* arg) {
    WatchdogState* s = (WatchdogState*)arg;
    uint32_t poll = s->poll_ms;
    if (poll < 50) poll = 50;
    if (poll > 1000) poll = 1000;

    while (!s->stop) {
        uint32_t slept = 0;
        while (slept < poll && !s->stop) {
            uint32_t step = poll - slept;
            if (step > 100) step = 100;
            Sleep(step);
            slept += step;
        }
        if (s->stop) break;
        if (s->reported) continue;
        uint64_t now = GetTickCount64();
        uint64_t beat = s->beat_ms;
        if (now >= beat && (now - beat) >= (uint64_t)s->stall_ms) {
            s->reported = 1;
            report_stall(s, now - beat);
            break;
        }
    }
    return 0;
}

uint64_t wd_now_ms(void) {
    return GetTickCount64();
}

void* wd_start(void* state_ptr) {
    return CreateThread((void*)0, 65536, watch_thread, state_ptr, 0, (uint32_t*)0);
}

void wd_stop(void* handle, void* state_ptr) {
    WatchdogState* s = (WatchdogState*)state_ptr;
    if (s) s->stop = 1;
    if (handle) {
        WaitForSingleObject((HANDLE)handle, 2000);
        CloseHandle((HANDLE)handle);
    }
}
