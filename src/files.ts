import { mkdirSync, readFileSync, renameSync, watch, writeFileSync, type FSWatcher } from "node:fs";
import { dirname } from "node:path";

export const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

/** The object in a JSON file, its fields unchecked. Throws when the file can't be read or holds something else. */
export const readJsonObject = (file: string): Record<string, unknown> => {
	const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
	if (!isRecord(parsed)) throw new Error(`${file} is not a JSON object`);
	return parsed;
};

/** Write-then-rename, so a concurrent reader never sees a half-written file. */
export const writeJsonAtomic = (file: string, data: unknown): void => {
	mkdirSync(dirname(file), { recursive: true });
	const tmp = `${file}.${process.pid}.tmp`;
	// Only for the user: these files name hidden projects and private repos.
	writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
	renameSync(tmp, file);
};

/**
 * Watches a directory. Every caller has another way to catch up, so a directory that can't be watched (out of inotify
 * watches, some network filesystems) or stops being watchable is not an error; an unhandled 'error' would crash omp.
 */
export const watchDirectory = (dir: string, onChange: (filename: string | null) => void): FSWatcher | undefined => {
	try {
		return watch(dir, { persistent: false }, (_event, filename) => onChange(filename)).on("error", () => {});
	} catch {
		return undefined;
	}
};
