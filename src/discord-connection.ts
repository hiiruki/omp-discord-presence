import { CLIENT_ID } from "./discord-app.ts";
import { connectDiscordIpc, type Activity, type DiscordIpcClient } from "./discord-ipc.ts";
import { IS_WSL, startWslBridge, type WslBridge } from "./wsl-bridge.ts";

const RECONNECT_DELAY_MS = 15_000;
const UPDATE_DEBOUNCE_MS = 750;
// Discord accepts at most 5 activity updates per 20 s; more are acknowledged but may never render,
// which can leave a stale "using tool" on screen. Space updates out and always send the latest state.
const MIN_UPDATE_INTERVAL_MS = 4_000;

/** Keeps Discord showing the latest activity: connects, reconnects, and spaces the updates out. */
export class DiscordConnection {
	/** The last activity sent, and when anything was sent last. */
	lastActivity: Activity | undefined;
	lastSentAt = 0;

	readonly #nextActivity: () => Promise<Activity | undefined>;
	#wanted = false;
	#client: DiscordIpcClient | undefined;
	#connecting: Promise<void> | undefined;
	#bridge: WslBridge | undefined;
	#updateTimer: NodeJS.Timeout | undefined;
	#reconnectTimer: NodeJS.Timeout | undefined;

	/** `nextActivity` is asked right before sending; undefined shows nothing. */
	constructor(nextActivity: () => Promise<Activity | undefined>) {
		this.#nextActivity = nextActivity;
	}

	get connected(): boolean {
		return this.#client !== undefined;
	}

	/** How the connection reaches Discord, for the status report. */
	get transport(): string {
		if (!IS_WSL) return "direct IPC";
		return this.#bridge ? "WSL bridge started by this session" : "WSL, shared socket from another omp session or a relay";
	}

	/** Connects, and reconnects whenever Discord restarts, until `disconnect`. */
	connect(): void {
		this.#wanted = true;
		void this.#open();
	}

	/** Sends the latest activity soon, within Discord's rate limit. */
	update(): void {
		if (this.#updateTimer || !this.#client) return; // connecting sends the latest activity anyway
		const delay = Math.max(UPDATE_DEBOUNCE_MS, this.lastSentAt + MIN_UPDATE_INTERVAL_MS - Date.now());
		this.#updateTimer = setTimeout(() => void this.#send(), delay);
		this.#updateTimer.unref();
	}

	/** Removes the activity from Discord and closes the connection. */
	async disconnect(): Promise<void> {
		this.#wanted = false;
		clearTimeout(this.#reconnectTimer);
		this.#reconnectTimer = undefined;
		this.#clearUpdateTimer();
		const client = this.#client;
		this.#client = undefined;
		try {
			await client?.setActivity(undefined);
		} catch {
			// Discord may already be closed; ignore cleanup errors.
		}
		client?.close();
	}

	/** Disconnects, and leaves the WSL socket for another session to serve. */
	async shutdown(): Promise<void> {
		await this.disconnect();
		this.#bridge?.close();
		this.#bridge = undefined;
	}

	/** One attempt at a time: a second connection would keep showing its activity after the first is cleared. */
	#open(): Promise<void> {
		return (this.#connecting ??= this.#attempt().finally(() => {
			this.#connecting = undefined;
		}));
	}

	async #attempt(): Promise<void> {
		if (!this.#wanted || this.#client) return;
		try {
			// Re-checked on every attempt: if the session that owned the bridge exits, this one takes over.
			this.#bridge ??= await startWslBridge();
			const client = await connectDiscordIpc(CLIENT_ID, () => this.#drop(client));
			if (!this.#wanted) return client.close(); // turned off or shut down during the handshake
			this.#client = client;
			void this.#send();
		} catch {
			this.#scheduleReconnect();
		}
	}

	async #send(): Promise<void> {
		this.#clearUpdateTimer();
		let client: DiscordIpcClient | undefined;
		try {
			const activity = await this.#nextActivity();
			client = this.#client;
			if (!client) return;
			this.lastSentAt = Date.now();
			await client.setActivity(activity);
			if (activity) this.lastActivity = activity;
		} catch {
			if (!client) return;
			// Discord stopped answering: drop this connection rather than leave its socket open next to the new one.
			client.close();
			this.#drop(client);
		}
	}

	#drop(client: DiscordIpcClient): void {
		if (this.#client !== client) return; // already replaced
		this.#client = undefined;
		this.#scheduleReconnect();
	}

	#scheduleReconnect(): void {
		if (!this.#wanted || this.#reconnectTimer) return;
		this.#reconnectTimer = setTimeout(() => {
			this.#reconnectTimer = undefined;
			void this.#open();
		}, RECONNECT_DELAY_MS);
		this.#reconnectTimer.unref();
	}

	#clearUpdateTimer(): void {
		clearTimeout(this.#updateTimer);
		this.#updateTimer = undefined;
	}
}
