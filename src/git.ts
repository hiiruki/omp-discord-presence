import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";

const GIT_TIMEOUT_MS = 5_000;
const execFileAsync = promisify(execFile);

const git = async (cwd: string, ...args: string[]): Promise<string> => {
	const { stdout } = await execFileAsync("git", ["-C", cwd, ...args], {
		timeout: GIT_TIMEOUT_MS,
		env: { ...process.env, LC_ALL: "C" }, // readOrigin tells git's messages apart, which are translated otherwise
	});
	return stdout.trim();
};

/** The url of the `origin` remote, `none` without one, or `unknown` when git can't tell. */
export const readOrigin = async (cwd: string): Promise<{ url: string } | "none" | "unknown"> => {
	try {
		return { url: await git(cwd, "remote", "get-url", "origin") };
	} catch (error) {
		// Anything else (timeout, unreadable config, "dubious ownership", no git) says nothing about the repo.
		const message = error instanceof Error && "stderr" in error ? String(error.stderr) : "";
		return /not a git repository|No such remote/.test(message) ? "none" : "unknown";
	}
};

/** The repository's git directory (worktree-aware); one git call per project instead of one per branch check. */
export const resolveGitDir = (cwd: string): Promise<string | undefined> =>
	git(cwd, "rev-parse", "--absolute-git-dir")
		.then((dir) => dir || undefined)
		.catch(() => undefined);

/** The checked-out branch read from HEAD, or the short commit on a detached HEAD; no git process. */
export const readHeadBranch = (gitDir: string): string | undefined => {
	try {
		const head = readFileSync(join(gitDir, "HEAD"), "utf8").trim();
		// shortcut: reftable repos keep a placeholder in HEAD, so they show no branch; ask git if users need it.
		if (head === "ref: refs/heads/.invalid") return undefined;
		const ref = /^ref: refs\/heads\/(.+)$/.exec(head);
		if (ref) return ref[1];
		return /^[0-9a-f]{40,64}$/.test(head) ? head.slice(0, 7) : undefined;
	} catch {
		return undefined;
	}
};
