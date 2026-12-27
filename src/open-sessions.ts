// How many omp sessions are open: one marker file per running main session, named "<pid>-<n>", across all processes.
import { getAgentDir } from "@oh-my-pi/pi-utils";
import { mkdirSync, readdirSync, rmSync, writeFileSync, type FSWatcher } from "node:fs";
import { join } from "node:path";
import { watchDirectory } from "./files.ts";

const SESSIONS_DIR = join(getAgentDir(), "discord-presence-sessions");
let markerSeq = 0;

const isProcessAlive = (pid: number): boolean => {
	try {
		process.kill(pid, 0); // signal 0 only checks that the process exists
		return true;
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === "EPERM"; // exists, owned by someone else
	}
};

/** Counts the markers, and removes those left by crashed processes. */
const countMarkers = (): number => {
	let count = 0;
	for (const name of readdirSync(SESSIONS_DIR)) {
		const pid = Number(name.split("-")[0]);
		if (Number.isInteger(pid) && pid > 0 && isProcessAlive(pid)) count++;
		else rmSync(join(SESSIONS_DIR, name), { force: true });
	}
	return count;
};

export class OpenSessions {
	count = 1;
	#marker: string | undefined;
	#watcher: FSWatcher | undefined;

	/** Adds this session's marker and follows the others. */
	register(onChange: () => void): void {
		const refresh = () => {
			try {
				const count = countMarkers();
				if (count === this.count) return;
				this.count = count;
				onChange();
			} catch {
				// The directory can't be used: the count, which only the hover text shows, stays as it is.
			}
		};
		try {
			mkdirSync(SESSIONS_DIR, { recursive: true });
			this.#marker = join(SESSIONS_DIR, `${process.pid}-${++markerSeq}`);
			writeFileSync(this.#marker, "");
		} catch {
			return; // e.g. a read-only agent dir
		}
		refresh();
		this.#watcher = watchDirectory(SESSIONS_DIR, refresh);
	}

	unregister(): void {
		this.#watcher?.close();
		if (this.#marker) rmSync(this.#marker, { force: true });
	}
}
