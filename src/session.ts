import type { ExtensionAPI, ExtensionContext } from "@oh-my-pi/pi-coding-agent";
import type { FSWatcher } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { buildActivity, formatModes, projectName, type Model } from "./activity.ts";
import { AgentActivity, type StatusDetail } from "./agent-activity.ts";
import { cacheAppInfo, fetchAppInfo, readCachedAppInfo, type AppInfo } from "./discord-app.ts";
import { DiscordConnection } from "./discord-connection.ts";
import type { Activity } from "./discord-ipc.ts";
import { IdleClock } from "./idle-clock.ts";
import { OpenSessions } from "./open-sessions.ts";
import { Project } from "./project.ts";
import {
	aliasFor,
	displaySettingsFor,
	isProjectHidden,
	readSettings,
	watchSettings,
	withAlias,
	withoutHidden,
	writeSettings,
	type DisplaySettings,
	type Settings,
} from "./settings.ts";
import { onSubagentsChanged, subagentCount } from "./subagents.ts";

const LARGE_IMAGE_KEY = process.env.OMP_DISCORD_LARGE_IMAGE_KEY;
const POLL_MS = 3_000;

type PresenceState = StatusDetail & {
	model?: Model;
	contextPercent?: number;
	/** Start of the latest prompt, or of the session before the first one. */
	startedAt: number;
};

export const contextPercent = (ctx: ExtensionContext): number | undefined => {
	const percent = ctx.getContextUsage()?.percent;
	return percent !== undefined && Number.isFinite(percent) ? Math.round(percent) : undefined;
};

/** The presence of omp's main session: gathers what it is doing and keeps Discord up to date. */
export class PresenceSession {
	settings: Settings;
	project: Project;
	app: AppInfo;
	modes: string;
	readonly agent = new AgentActivity();
	readonly openSessions = new OpenSessions();
	readonly idle = new IdleClock(
		() => this.update({ status: "away" }),
		() => this.connection.update(),
	);
	readonly connection = new DiscordConnection(async () => {
		await this.project.checked;
		return this.idle.cleared ? undefined : this.activity();
	});

	readonly #pi: ExtensionAPI;
	readonly #startedAt = Date.now();
	readonly #settingsWatcher: FSWatcher | undefined;
	readonly #stopFollowingSubagents: () => void;
	#presence: PresenceState;

	constructor(pi: ExtensionAPI, ctx: ExtensionContext) {
		this.#pi = pi;
		this.settings = readSettings();
		this.#settingsWatcher = watchSettings((settings) => void this.applySettings(settings));
		this.project = this.#openProject(ctx.cwd);
		// Discord hides the small (brand) image without a large one: start from the cached app icon, then refresh it.
		this.app = readCachedAppInfo();
		void this.#refreshApp();
		this.modes = formatModes(ctx.sessionModes?.getState()); // TUI only; mode_changed covers the rest
		this.#presence = {
			status: "idle",
			detail: undefined,
			model: ctx.model,
			contextPercent: contextPercent(ctx),
			startedAt: this.#startedAt,
		};
		this.idle.statusChanged("idle", this.settings);
		this.openSessions.register(() => this.connection.update());
		this.#stopFollowingSubagents = onSubagentsChanged(() => this.connection.update());
		this.#poll(ctx);
		if (this.settings.enabled) this.connection.connect();
	}

	/** Display settings in force: the global values with this project's overrides applied. */
	get display(): DisplaySettings {
		return displaySettingsFor(this.settings, this.project.cwd);
	}

	/** The user's own name for the project, shown whether or not it is hidden. */
	get alias(): string | undefined {
		return aliasFor(this.settings, this.project.cwd);
	}

	/** Why the project is hidden without the user asking for it; undefined when it isn't. */
	get autoHideReason(): string | undefined {
		const { repo } = this.project;
		if ("url" in repo) return undefined;
		const { autoHide } = this.settings;
		return autoHide === "strict" || (autoHide === "private" && repo.mayBePrivate) ? repo.reason : undefined;
	}

	get hidden(): boolean {
		return isProjectHidden(this.project.cwd, this.settings.hiddenProjects) || this.autoHideReason !== undefined;
	}

	get status(): StatusDetail["status"] {
		return this.#presence.status;
	}

	activity(): Activity {
		const { project } = this;
		return buildActivity({
			...this.#presence,
			project: {
				name: projectName(project.cwd),
				alias: this.alias,
				hidden: this.hidden,
				branch: project.branch,
				url: "url" in project.repo ? project.repo.url : undefined,
			},
			display: this.display,
			effort: this.#pi.getThinkingLevel(),
			modes: this.modes,
			startedAt: this.settings.timer === "session" ? this.#startedAt : this.#presence.startedAt,
			largeImage: LARGE_IMAGE_KEY ?? this.app.iconUrl,
			openSessions: this.openSessions.count,
			subagents: subagentCount(),
		});
	}

	update(patch: Partial<PresenceState>): void {
		this.#presence = { ...this.#presence, ...patch };
		if (patch.status) this.idle.statusChanged(patch.status, this.settings);
		this.connection.update();
	}

	/** `/move` and `/resume` can change the project of a running session, without an event of their own. */
	followProject(cwd: string): void {
		if (cwd === this.project.cwd) return;
		this.project.close();
		this.project = this.#openProject(cwd);
	}

	/** Takes over the settings on disk; most calls find nothing changed. Resolves once a turned-off presence is gone. */
	async applySettings(next: Settings): Promise<void> {
		const { settings: previous, display, hidden, alias } = this;
		this.settings = next;

		if (this.display.showBranch !== display.showBranch) void this.project.followBranch(this.display.showBranch);
		if (previous.awayMinutes !== next.awayMinutes || previous.clearMinutes !== next.clearMinutes) {
			// A longer (or no) clear time brings a cleared activity back; arming re-clears it if still due.
			if (this.idle.cleared) this.connection.update();
			this.idle.cleared = false;
			this.idle.arm(this.status, next);
		}
		if (
			this.hidden !== hidden ||
			this.alias !== alias ||
			previous.timer !== next.timer ||
			!isDeepStrictEqual(this.display, display)
		) {
			this.connection.update();
		}

		if (previous.enabled === next.enabled) return;
		if (!next.enabled) return this.connection.disconnect();
		this.update({ status: "idle", detail: undefined, startedAt: Date.now() });
		this.connection.connect();
	}

	/** Saves a change for every session and applies it to this one. */
	changeSettings(patch: Partial<Settings>): Promise<void> {
		return this.applySettings(writeSettings(patch));
	}

	async setProjectHidden(cwd: string, hide: boolean): Promise<void> {
		const { hiddenProjects } = readSettings();
		if (hide === isProjectHidden(cwd, hiddenProjects)) return;
		await this.changeSettings({ hiddenProjects: hide ? [...hiddenProjects, cwd] : withoutHidden(cwd, hiddenProjects) });
	}

	/** Shows the project at cwd under another name, or under its own again (`undefined`). */
	setAlias(cwd: string, alias: string | undefined): Promise<void> {
		return this.changeSettings({ aliases: withAlias(readSettings().aliases, cwd, alias) });
	}

	async shutdown(): Promise<void> {
		this.#stopFollowingSubagents();
		this.idle.stop();
		this.#settingsWatcher?.close();
		this.openSessions.unregister();
		this.project.close();
		await this.connection.shutdown();
	}

	#openProject(cwd: string): Project {
		const { showBranch } = displaySettingsFor(this.settings, cwd);
		return new Project(cwd, showBranch, () => this.connection.update());
	}

	async #refreshApp(): Promise<void> {
		const info = await fetchAppInfo();
		if (!info.name || isDeepStrictEqual(info, this.app)) return; // unreachable: keep the cached copy
		this.app = info;
		cacheAppInfo(info);
		this.connection.update();
	}

	/** Catches what omp has no event for, or the settings watcher missed. */
	#poll(ctx: ExtensionContext): void {
		let effort = this.#pi.getThinkingLevel();
		ctx.setInterval(() => {
			// macOS drops queued file events when this process opens or closes another watcher, and a missed `hide` would
			// keep sending the project's name.
			void this.applySettings(readSettings());
			this.followProject(ctx.sessionManager.getCwd()); // unlike ctx.cwd, not a snapshot
			// A model or effort switch shows without a prompt.
			const { model } = ctx;
			const shown = this.#presence.model;
			const nextEffort = this.#pi.getThinkingLevel();
			if (model?.provider === shown?.provider && model?.id === shown?.id && nextEffort === effort) return;
			effort = nextEffort;
			this.update({ model });
		}, POLL_MS);
	}
}
