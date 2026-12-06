export declare const DAEMON_PROTOCOL_VERSION: number;
export declare function daemonScriptHash(): string;

export interface WarmTypecheckSessionOptions {
    root: string;
    tsconfigPath?: string;
    modulesDir?: string;
}

export interface WarmTypecheckRequest {
    targetFiles?: readonly string[];
    allFiles?: readonly string[];
    pretty?: boolean;
}

export interface WarmTypecheckResult {
    exitCode: number;
    diagnosticCount: number;
    diagnosticsText: string;
    loadedFiles: string[];
    totalFiles: number;
    reloaded: boolean;
}

export interface WarmTypecheckSession {
    check(req?: WarmTypecheckRequest): WarmTypecheckResult;
    dispose(): void;
}

export declare function createWarmTypecheckSession(opts: WarmTypecheckSessionOptions): WarmTypecheckSession;
