// Whether a project's GitHub repo is public, which decides if its name and link may be shown.
import { getAgentDir } from "@oh-my-pi/pi-utils";
import { join } from "node:path";
import { readJsonObject, writeJsonAtomic } from "./files.ts";
import { readOrigin } from "./git.ts";

const API_TIMEOUT_MS = 5_000;

// Captures owner/repo from https, ssh (ssh.github.com too) and scp-style remotes; credentials before the host are
// never captured. A GitHub remote it misses would skip the private check, so it accepts every form git does.
export const GITHUB_REMOTE = /(?:^|[/@])(?:www\.|ssh\.)?github\.com(?::\d+)?[:/]\/?([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/i;

/**
 * `mayBePrivate`: origin is on GitHub but not publicly visible: a 404 (private, or deleted) or an
 * unverifiable answer (offline, rate limit). Auto-hide fails closed on both so a private name never leaks.
 */
export type RepoLookup = { url: string } | { reason: string; mayBePrivate?: true };

/** Until the check is done the repo may be private, so the project's name is hidden. */
export const CHECKING: RepoLookup = { reason: "checking GitHub", mayBePrivate: true };

// Last definitive visibility per repo (true = public). A known-public repo stays public through a GitHub outage or
// rate limit (otherwise auto-hide would fail closed), and sessions don't wait on the network. Revalidated on every
// lookup; only a definitive answer (200 or 404) replaces it.
const VISIBILITY_CACHE_FILE = join(getAgentDir(), "discord-presence-github.json");

const readVisibilityCache = (): Record<string, unknown> => {
	try {
		return readJsonObject(VISIBILITY_CACHE_FILE);
	} catch {
		return {};
	}
};

const cacheVisibility = (slug: string, isPublic: boolean) => {
	try {
		const cache = readVisibilityCache();
		if (cache[slug] === isPublic) return;
		cache[slug] = isPublic;
		writeJsonAtomic(VISIBILITY_CACHE_FILE, cache);
	} catch {
		// A cache we can't write only costs the next session a network round trip.
	}
};

/** Asks GitHub anonymously; a non-definitive answer comes back as a reason. Never rejects. */
const fetchVisibility = async (slug: string): Promise<{ isPublic: boolean } | { reason: string }> => {
	try {
		// Only link public repos: a private repo's URL would leak its owner/name to everyone viewing the profile.
		const response = await fetch(`https://api.github.com/repos/${slug}`, {
			headers: { "User-Agent": "omp-discord-presence" },
			signal: AbortSignal.timeout(API_TIMEOUT_MS),
		});
		if (response.ok) return { isPublic: true };
		if (response.status === 404) return { isPublic: false };
		return { reason: `GitHub API HTTP ${response.status}, visibility unknown` };
	} catch {
		return { reason: "GitHub API unreachable, visibility unknown" };
	}
};

const toLookup = (slug: string, isPublic: boolean): RepoLookup =>
	isPublic ? { url: `https://github.com/${slug}` } : { reason: "private GitHub repo", mayBePrivate: true };

/**
 * The public GitHub URL of cwd's `origin` remote, or why there is none. With a cached answer, `lookup` is that answer
 * (no network wait) and `revalidated` resolves to a changed definitive answer, or undefined when nothing changed.
 */
export const findPublicGithubRepo = async (
	cwd: string,
): Promise<{ lookup: RepoLookup; revalidated?: Promise<RepoLookup | undefined> }> => {
	const origin = await readOrigin(cwd);
	if (origin === "none") return { lookup: { reason: "no git origin remote" } };
	if (origin === "unknown") return { lookup: { reason: "git could not read the repo", mayBePrivate: true } };
	// shortcut: ssh host aliases (git@github-work:owner/repo) aren't recognized; resolve them via `ssh -G` if users need it.
	const slug = GITHUB_REMOTE.exec(origin.url)?.[1];
	if (!slug) return { lookup: { reason: "origin is not on GitHub" } };

	const cached = readVisibilityCache()[slug];
	const live = fetchVisibility(slug).then((result) => {
		if ("isPublic" in result) cacheVisibility(slug, result.isPublic);
		return result;
	});
	if (typeof cached !== "boolean") {
		const result = await live;
		return { lookup: "isPublic" in result ? toLookup(slug, result.isPublic) : { reason: result.reason, mayBePrivate: true } };
	}
	return {
		lookup: toLookup(slug, cached),
		revalidated: live.then((result) =>
			"isPublic" in result && result.isPublic !== cached ? toLookup(slug, result.isPublic) : undefined,
		),
	};
};
