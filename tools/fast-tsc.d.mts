export declare const COLLISION_DATA_SUFFIX: string;
export declare const COLLISION_DATA_STUB: string;

export interface FastTypecheckOptions {
    tsconfigPath: string;
    targetFiles?: readonly string[];
    modulesDir?: string;
    pretty?: boolean;
    buildInfoFile?: string;
}

export interface FastTypecheckResult {
    exitCode: number;
    diagnosticsText: string;
    diagnosticCount: number;
    loadedFiles: string[];
    totalFiles: number;
}

export declare function runTypecheck(opts: FastTypecheckOptions): FastTypecheckResult;
