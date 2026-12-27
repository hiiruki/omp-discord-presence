import type { FSWatcher } from "node:fs";
import { watchDirectory } from "./files.ts";
import { readHeadBranch, resolveGitDir } from "./git.ts";
import { CHECKING, findPublicGithubRepo, type RepoLookup } from "./github.ts";

/** The project a session works in: whether its repo is public and, while followed, its branch. */
export class Project {
	readonly cwd: string;
	repo: RepoLookup = CHECKING;
	branch: string | undefined;
	/** Settles once the repo is checked, so a private repo's name is never sent before it is known to be private. */
	readonly checked: Promise<void>;

	readonly #onChange: () => void;
	#gitDir: string | undefined;
	#headWatcher: FSWatcher | undefined;
	#followsBranch = false;
	#closed = false;

	constructor(cwd: string, followBranch: boolean, onChange: () => void) {
		this.cwd = cwd;
		this.#onChange = () => {
			if (!this.#closed) onChange();
		};
		this.checked = Promise.all([this.#checkRepo(), this.followBranch(followBranch)])
			.then(this.#onChange)
			.catch(() => {}); // the repo stays CHECKING, so hidden
	}

	async #checkRepo(): Promise<void> {
		const { lookup, revalidated } = await findPublicGithubRepo(this.cwd);
		this.repo = lookup;
		// A cached answer was used; apply GitHub's fresh one if the repo changed visibility since.
		revalidated
			?.then((fresh) => {
				if (!fresh) return;
				this.repo = fresh;
				this.#onChange();
			})
			.catch(() => {});
	}

	/**
	 * Follows HEAD while the branch is shown: git switches branch by renaming HEAD.lock over HEAD, so watch the git
	 * directory and re-read HEAD (a small file) on its events; no git process per check.
	 */
	async followBranch(follow: boolean): Promise<void> {
		this.#followsBranch = follow;
		if (!follow) return this.#stopWatching();
		if (this.#headWatcher) return;
		this.#gitDir ??= await resolveGitDir(this.cwd);
		this.refreshBranch();
		if (!this.#gitDir || this.#headWatcher || !this.#followsBranch || this.#closed) return;
		this.#headWatcher = watchDirectory(this.#gitDir, (filename) => {
			if (!filename || filename === "HEAD") this.refreshBranch();
		});
	}

	/** Re-reads HEAD; also called after every turn, in case the watcher misses a change. */
	refreshBranch(): void {
		if (!this.#followsBranch) return;
		const branch = this.#gitDir ? readHeadBranch(this.#gitDir) : undefined;
		if (branch === this.branch) return;
		this.branch = branch;
		this.#onChange();
	}

	close(): void {
		this.#closed = true;
		this.#stopWatching();
	}

	#stopWatching(): void {
		this.#headWatcher?.close();
		this.#headWatcher = undefined;
	}
}
