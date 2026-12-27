// The Discord application the activity belongs to: its public name, icon and Art Assets.
import { getAgentDir } from "@oh-my-pi/pi-utils";
import { join } from "node:path";
import { readJsonObject, writeJsonAtomic } from "./files.ts";

export const CLIENT_ID = process.env.OMP_DISCORD_CLIENT_ID || "1566329796068384808";
const API_TIMEOUT_MS = 5_000;

export type AppInfo = { name?: string; iconUrl?: string };

/** Public application info (no auth): the name Discord shows as the activity title, and its icon. */
export const fetchAppInfo = async (): Promise<AppInfo> => {
	try {
		const response = await fetch(`https://discord.com/api/v10/applications/${CLIENT_ID}/rpc`, {
			signal: AbortSignal.timeout(API_TIMEOUT_MS),
		});
		const app = (await response.json()) as { name?: string; icon?: string | null };
		return {
			name: app.name,
			iconUrl: app.icon ? `https://cdn.discordapp.com/app-icons/${CLIENT_ID}/${app.icon}.png?size=512` : undefined,
		};
	} catch {
		return {};
	}
};

// The last fetched app info, so the first update of a session already carries the large image (Discord drops the
// model logo without one) and a Discord API outage doesn't strip it. Refreshed in the background every session.
const APP_CACHE_FILE = join(getAgentDir(), "discord-presence-app.json");

export const readCachedAppInfo = (): AppInfo => {
	try {
		const cached = readJsonObject(APP_CACHE_FILE);
		if (cached.clientId !== CLIENT_ID) return {};
		return {
			name: typeof cached.name === "string" ? cached.name : undefined,
			iconUrl: typeof cached.iconUrl === "string" ? cached.iconUrl : undefined,
		};
	} catch {
		return {};
	}
};

export const cacheAppInfo = (info: AppInfo): void => {
	try {
		writeJsonAtomic(APP_CACHE_FILE, { clientId: CLIENT_ID, ...info });
	} catch {
		// Only costs the next session's first update its large image.
	}
};

/** Asset keys uploaded to the Discord application; undefined when Discord can't be reached. */
export const fetchUploadedAssets = async (): Promise<Set<string> | undefined> => {
	try {
		const response = await fetch(`https://discord.com/api/v10/oauth2/applications/${CLIENT_ID}/assets`, {
			signal: AbortSignal.timeout(API_TIMEOUT_MS),
		});
		if (!response.ok) return undefined;
		return new Set(((await response.json()) as { name: string }[]).map((asset) => asset.name));
	} catch {
		return undefined;
	}
};
