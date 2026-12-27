// WSL: Discord runs on Windows and only exposes a named pipe, so serve the Unix socket the IPC client looks for
// and relay each connection through the bundled npiperelay.exe.
import { spawn } from "node:child_process";
import { chmodSync, rmSync } from "node:fs";
import { createConnection, createServer } from "node:net";
import { release } from "node:os";
import { fileURLToPath } from "node:url";
import { discordIpcPath } from "./discord-ipc.ts";

export const IS_WSL = process.platform === "linux" && (!!process.env.WSL_DISTRO_NAME || /microsoft/i.test(release()));
const SOCKET_PATH = discordIpcPath(0);
const NPIPERELAY_PATH = fileURLToPath(new URL("../bin/npiperelay.exe", import.meta.url));
// shortcut: only Discord's first pipe (stable client); add -1..-9 fallbacks if PTB/Canary users need it.
const WINDOWS_DISCORD_PIPE = "//./pipe/discord-ipc-0";

export type WslBridge = { close: () => void };

const canConnect = (path: string): Promise<boolean> => {
	const { promise, resolve } = Promise.withResolvers<boolean>();
	const probe = createConnection(path);
	probe.once("connect", () => {
		probe.destroy();
		resolve(true);
	});
	probe.once("error", () => resolve(false));
	return promise;
};

/** Starts the WSL relay unless something (native Discord, a user's socat relay, another session) already serves the socket. */
export const startWslBridge = async (): Promise<WslBridge | undefined> => {
	if (!IS_WSL || (await canConnect(SOCKET_PATH))) return undefined;

	rmSync(SOCKET_PATH, { force: true }); // stale socket left by a crashed session
	try {
		chmodSync(NPIPERELAY_PATH, 0o755); // package managers may drop the exec bit; WSL interop needs it
	} catch {
		// Missing binary surfaces as a spawn error below.
	}

	const server = createServer((socket) => {
		// -ei: exit when omp's end closes (even if omp crashed), so Discord drops the activity instead of keeping a stale one.
		const relay = spawn(NPIPERELAY_PATH, ["-ep", "-ei", "-s", WINDOWS_DISCORD_PIPE], { stdio: ["pipe", "pipe", "ignore"] });
		// Every stream gets an error handler: an unhandled 'error' event would crash the whole omp session.
		relay.on("error", () => socket.destroy());
		relay.on("exit", () => socket.destroy());
		relay.stdin.on("error", () => socket.destroy());
		socket.on("error", () => relay.kill());
		socket.on("close", () => relay.kill());
		socket.pipe(relay.stdin);
		relay.stdout.pipe(socket);
	});
	server.unref();

	const bridge: WslBridge = {
		close: () => {
			server.close();
			rmSync(SOCKET_PATH, { force: true });
		},
	};
	const { promise, resolve } = Promise.withResolvers<WslBridge | undefined>();
	server.once("listening", () => resolve(bridge));
	server.once("error", () => resolve(undefined)); // e.g. another session won the race; its socket works too
	server.listen(SOCKET_PATH);
	return promise;
};
