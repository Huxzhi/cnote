/**
 * Plugin configuration: the schemastery `Config` form projected by DSH's
 * settings UI, plus a normalized, immutable runtime snapshot.
 *
 * Every field is `volatile`, so the settings form can commit it without
 * remounting the plugin; the service listens for `loader/volatile-update`.
 * @module dsh-vault-index/config
 */
import type { Volatile } from '@deepseek-ai/cordis';
import z from '@deepseek-ai/schemastery';
export type WatchMode = 'auto' | 'directories' | 'poll' | 'off';
export interface Config {
    vaultPath: Volatile<string>;
    exclude: Volatile<string[]>;
    blockedPaths: Volatile<string[]>;
    watchMode: Volatile<WatchMode>;
    debounceMs: Volatile<number>;
    pollIntervalMs: Volatile<number>;
    maxFiles: Volatile<number>;
    maxNoteBytes: Volatile<number>;
    maxDirectoryWatchers: Volatile<number>;
    parseImageDimensions: Volatile<boolean>;
}
export declare const DEFAULT_EXCLUDE: string[];
export declare const DEFAULT_BLOCKED: string[];
export declare const Config: z<Schemastery.ObjectS<NoInfer<{
    vaultPath: z<string, string, "volatile-defined">;
    exclude: z<NoInfer<string[]>, NoInfer<string[]>, "volatile-defined">;
    blockedPaths: z<NoInfer<string[]>, NoInfer<string[]>, "volatile-defined">;
    watchMode: z<"auto" | "directories" | "poll" | "off", "auto" | "directories" | "poll" | "off", "volatile-defined">;
    debounceMs: z<number, number, "volatile-defined">;
    pollIntervalMs: z<number, number, "volatile-defined">;
    maxFiles: z<number, number, "volatile-defined">;
    maxNoteBytes: z<number, number, "volatile-defined">;
    maxDirectoryWatchers: z<number, number, "volatile-defined">;
    parseImageDimensions: z<boolean, boolean, "volatile-defined">;
}>>, Schemastery.ObjectT<NoInfer<{
    vaultPath: z<string, string, "volatile-defined">;
    exclude: z<NoInfer<string[]>, NoInfer<string[]>, "volatile-defined">;
    blockedPaths: z<NoInfer<string[]>, NoInfer<string[]>, "volatile-defined">;
    watchMode: z<"auto" | "directories" | "poll" | "off", "auto" | "directories" | "poll" | "off", "volatile-defined">;
    debounceMs: z<number, number, "volatile-defined">;
    pollIntervalMs: z<number, number, "volatile-defined">;
    maxFiles: z<number, number, "volatile-defined">;
    maxNoteBytes: z<number, number, "volatile-defined">;
    maxDirectoryWatchers: z<number, number, "volatile-defined">;
    parseImageDimensions: z<boolean, boolean, "volatile-defined">;
}>>, "plain">;
/** Immutable, validated configuration used for one operation. */
export interface VaultConfigSnapshot {
    /** Absolute path, or `''` when unconfigured. */
    vaultPath: string;
    /** Set when the configured path is syntactically unusable. */
    pathError: string | null;
    exclude: readonly string[];
    blockedPaths: readonly string[];
    watchMode: WatchMode;
    debounceMs: number;
    pollIntervalMs: number;
    maxFiles: number;
    maxNoteBytes: number;
    maxDirectoryWatchers: number;
    parseImageDimensions: boolean;
}
export declare function readConfig(config: Config): VaultConfigSnapshot;
/** Expand `~` and resolve a user-configured Vault path. */
export declare function resolveConfiguredPath(raw: string): {
    path: string;
    error: string | null;
};
export declare function expandHome(input: string): string;
/** Drop patterns that could escape the Vault or silently disable indexing. */
export declare function sanitizeExclude(patterns: readonly string[]): string[];
