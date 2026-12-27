import type { DiffLine } from "./src/types";

export declare const EDITS: Set<string>;
export declare function splitQuery(input: string, engine: string): string[];
export declare function isModification(engine: string, args: string[]): boolean;
export declare function diffLines(before: string, after: string): DiffLine[];
