// Subagent sessions run in this process with rebound copies of the extension factory, so they share this module.
// Each one reports while its agent loop runs (nested subagents included); the main session displays the total.

let running = 0;
// Subagents started since the count was last zero: the party's max, so "(2 of 4)" reads as 2 still working of 4.
let batch = 0;
const listeners = new Set<() => void>();

export const subagentCount = (): { running: number; batch: number } => ({ running, batch });

/** Calls back on every change of the count, until the returned function is called. */
export const onSubagentsChanged = (listener: () => void): (() => void) => {
	listeners.add(listener);
	return () => void listeners.delete(listener);
};

/** For one subagent session: reports whether its agent loop runs. Repeating a report changes nothing. */
export const createSubagentReporter = (): ((isRunning: boolean) => void) => {
	let reported = false;
	return (isRunning) => {
		if (reported === isRunning) return;
		reported = isRunning;
		running += isRunning ? 1 : -1;
		if (isRunning) batch++;
		if (running === 0) batch = 0;
		for (const listener of listeners) listener();
	};
};
