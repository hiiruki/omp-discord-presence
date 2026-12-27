import type { PresenceStatus } from "./agent-activity.ts";

type IdleLimits = { awayMinutes: number; clearMinutes: number };

const minutesFrom = (start: number, minutes: number) => Math.max(0, start + minutes * 60_000 - Date.now());

/** Times a quiet stretch: first the session turns "away", then its activity is cleared from Discord. */
export class IdleClock {
	/** Start of the current idle stretch; undefined while active. */
	since: number | undefined;
	/** Idle past the clear time: Discord shows nothing until the next prompt. */
	cleared = false;

	readonly #onAway: () => void;
	readonly #onClear: () => void;
	#awayTimer: NodeJS.Timeout | undefined;
	#clearTimer: NodeJS.Timeout | undefined;

	constructor(onAway: () => void, onClear: () => void) {
		this.#onAway = onAway;
		this.#onClear = onClear;
	}

	/** Any status change restarts the clock; only a quiet "idle" turns into "away", and then gets cleared. */
	statusChanged(status: PresenceStatus, limits: IdleLimits): void {
		if (status !== "away") {
			this.since = status === "idle" ? Date.now() : undefined;
			this.cleared = false;
		}
		this.arm(status, limits);
	}

	/** Sets the timers from `since`, so a changed limit applies to the current idle stretch. */
	arm(status: PresenceStatus, { awayMinutes, clearMinutes }: IdleLimits): void {
		this.stop();
		if (this.since === undefined) return;
		if (status === "idle" && awayMinutes > 0) {
			this.#awayTimer = setTimeout(this.#onAway, minutesFrom(this.since, awayMinutes));
			this.#awayTimer.unref(); // never keep omp (e.g. print mode) alive just to flip to "away"
		}
		if (clearMinutes > 0 && !this.cleared) {
			this.#clearTimer = setTimeout(() => {
				this.cleared = true;
				this.#onClear();
			}, minutesFrom(this.since, clearMinutes));
			this.#clearTimer.unref();
		}
	}

	stop(): void {
		clearTimeout(this.#awayTimer);
		clearTimeout(this.#clearTimer);
	}
}
