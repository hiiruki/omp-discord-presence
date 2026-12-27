import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { once } from "node:events";
import { createServer, type Server, type Socket } from "node:net";
import { connectDiscordIpc, discordIpcPath } from "../extensions/discord-ipc.ts";
import { fakeDiscord, frame, removeDir, tempDir } from "./support.ts";

// A Discord that misbehaves in the ways the real one may: split and merged frames, pings, refusals, drops.
// Each test gets its own socket dir. Windows has a single pipe name instead, so the fake Discord that the presence
// tests share steps aside, and every server is fully closed before the next one listens.
const realRuntimeDir = process.env.XDG_RUNTIME_DIR;
let runtimeDir: string;
let server: Server | undefined;

beforeAll(async () => {
	await once(fakeDiscord.close(), "close");
});
afterAll(() => {
	fakeDiscord.listen(discordIpcPath(0)).unref();
});
beforeEach(() => {
	runtimeDir = tempDir("odp-ipc-");
	process.env.XDG_RUNTIME_DIR = runtimeDir;
});
afterEach(async () => {
	if (server) await once(server.close(), "close");
	server = undefined;
	process.env.XDG_RUNTIME_DIR = realRuntimeDir;
	removeDir(runtimeDir);
});

const READY = frame(1, { cmd: "DISPATCH", evt: "READY", data: { v: 1 } });

/** Serves `discord-ipc-0`, calling `onFrame` for every complete frame the client sends. */
const serve = (
	onFrame: (socket: Socket, op: number, data: { cmd?: string; nonce?: string } | string) => void,
	dir = runtimeDir,
) => {
	server = createServer((socket) => {
		let buffer = Buffer.alloc(0);
		socket.on("error", () => {});
		socket.on("data", (chunk: Buffer) => {
			buffer = Buffer.concat([buffer, chunk]);
			while (buffer.length >= 8 && buffer.length >= 8 + buffer.readInt32LE(4)) {
				const end = 8 + buffer.readInt32LE(4);
				onFrame(socket, buffer.readInt32LE(0), JSON.parse(buffer.subarray(8, end).toString()));
				buffer = buffer.subarray(end);
			}
		});
	});
	server.listen(discordIpcPath(0, dir));
};

test("frames split across reads or merged into one are decoded, and pings are answered", async () => {
	const pongs: unknown[] = [];
	serve((socket, op, data) => {
		if (op === 0) {
			// READY in two pieces, the second glued to a ping.
			socket.write(READY.subarray(0, 5));
			setTimeout(() => socket.write(Buffer.concat([READY.subarray(5), frame(3, "ping-1")])), 20);
		} else if (op === 4) pongs.push(data);
		else if (op === 1 && typeof data === "object") {
			// An unrelated event and the answer, merged into one write.
			const event = frame(1, { cmd: "DISPATCH", evt: "ACTIVITY_JOIN", data: {} });
			socket.write(Buffer.concat([event, frame(1, { cmd: data.cmd, nonce: data.nonce, evt: null, data: null })]));
		}
	});

	const client = await connectDiscordIpc("123", () => {});
	await client.setActivity({ details: "hello" });
	expect(pongs).toEqual(["ping-1"]);
	client.close();
});

test("a frame that isn't an object is ignored, and one too big to be Discord's drops the connection", async () => {
	const sockets: Socket[] = [];
	serve((socket, op) => {
		if (op !== 0) return;
		sockets.push(socket);
		socket.write(Buffer.concat([frame(1, null), READY]));
	});

	const { promise: dropped, resolve: onClose } = Promise.withResolvers<void>();
	await connectDiscordIpc("123", onClose);
	const header = Buffer.alloc(8);
	header.writeInt32LE(1, 0);
	header.writeInt32LE(1 << 30, 4);
	sockets[0]!.write(header);
	await dropped; // instead of buffering up to 1 GiB
});

test("an error answer rejects the request", async () => {
	serve((socket, op, data) => {
		if (op === 0) socket.write(READY);
		else if (op === 1 && typeof data === "object") {
			socket.write(frame(1, { cmd: data.cmd, nonce: data.nonce, evt: "ERROR", data: { code: 4000, message: "bad activity" } }));
		}
	});
	const client = await connectDiscordIpc("123", () => {});
	await expect(client.setActivity({ details: "x" })).rejects.toThrow("bad activity");
	client.close();
});

test("connecting fails when Discord isn't running or refuses the handshake", async () => {
	await expect(connectDiscordIpc("123", () => {}, async () => undefined)).rejects.toThrow("not running");

	serve((socket, op) => {
		if (op === 0) socket.write(frame(2, { code: 4000, message: "Invalid Client ID" }));
	});
	await expect(connectDiscordIpc("123", () => {})).rejects.toThrow();
});

test("Discord is found in the fallback dir when the shell's environment points elsewhere", async () => {
	const discordDir = tempDir("odp-mac-");
	serve((socket, op) => {
		if (op === 0) socket.write(READY);
	}, discordDir);
	const client = await connectDiscordIpc("123", () => {}, async () => discordDir);
	client.close();
	removeDir(discordDir);
});

test("a dropped connection is reported once, but closing it ourselves is not", async () => {
	const sockets: Socket[] = [];
	serve((socket, op) => {
		if (op === 0) {
			sockets.push(socket);
			socket.write(READY);
		}
	});

	let drops = 0;
	await connectDiscordIpc("123", () => drops++);
	sockets[0]!.destroy(); // Discord quits
	const own = await connectDiscordIpc("123", () => drops++);
	own.close();
	await Bun.sleep(100);
	expect(drops).toBe(1);
	// Requests on a closed connection fail instead of hanging.
	await expect(own.setActivity(undefined)).rejects.toThrow("connection closed");
});
