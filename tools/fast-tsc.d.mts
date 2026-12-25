export declare const COLLISION_DATA_DTS: string;

export interface TypecheckResult {
    /** 0, or 2 for a type error and for a compiler that did not run. */
    exitCode: number;
    diagnosticsText: string;
    files: string[];
}

export declare function collisionStub(root: string): string;
export declare function withCollisionStub<T>(root: string, run: () => T): T;
export declare function runNative(opts: {
    root: string;
    project: { compilerOptions?: Record<string, unknown>; [key: string]: unknown };
    modulesDir: string;
    pretty?: boolean;
    listFiles?: boolean;
}): Promise<TypecheckResult>;
export declare function runTypecheck(opts: {
    tsconfigPath: string;
    modulesDir?: string;
    pretty?: boolean;
    buildInfoFile?: string;
}): Promise<TypecheckResult>;
