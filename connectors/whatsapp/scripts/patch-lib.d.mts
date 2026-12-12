export declare const PATCHES: Array<{ id: string; file: string; from: string; to: string; all?: boolean }>;
export declare function applyPatches(libDir: string): { applied: number; already: number; missed: string[] };
