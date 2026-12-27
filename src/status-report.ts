import type { ExtensionContext } from "@oh-my-pi/pi-coding-agent";
import { projectName } from "./activity.ts";
import { CLIENT_ID, fetchAppInfo, fetchUploadedAssets } from "./discord-app.ts";
import { contextPercent, type PresenceSession } from "./session.ts";
import {
	DISPLAY_SETTINGS,
	isProjectHidden,
	isSettingsFileValid,
	projectOverridesFor,
	SETTINGS_FILE,
	type DisplaySetting,
} from "./settings.ts";

export const DISPLAY_LABELS: Record<DisplaySetting, [label: string, description: string]> = {
	showModel: ["Model, effort & logo", "e.g. anthropic/claude-opus · effort: high"],
	showButton: ["GitHub button", "View on GitHub, public repos only"],
	showBranch: ["Git branch", "e.g. my-project @ main"],
	showContext: ["Context usage", "e.g. context 42%"],
};

export const formatDuration = (ms: number): string => {
	const seconds = Math.round(ms / 1000); // round once so "14m 60s" can't happen
	if (seconds < 60) return `${seconds}s`;
	if (seconds < 3600) return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
	return `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`;
};

const describeLogo = async (session: PresenceSession, iconKey: string | undefined): Promise<string> => {
	if (!session.display.showModel) return "hidden (model hidden in settings)";
	if (!iconKey) return "none (no lobe-icons rule matches this model)";
	const uploaded = await fetchUploadedAssets();
	if (!uploaded) return `${iconKey} (could not check Art Assets)`;
	return `${iconKey} ${uploaded.has(iconKey) ? "✓ uploaded" : "✗ not uploaded as an Art Asset"}`;
};

const describeButton = ({ display, hidden, project: { repo } }: PresenceSession): string => {
	if (!display.showButton) return "none (turned off in settings)";
	if (hidden) return "none (project hidden)";
	return "url" in repo ? `View on GitHub → ${repo.url}` : `none (${repo.reason})`;
};

const describeVisibility = ({ settings, alias, autoHideReason, project: { cwd } }: PresenceSession): string => {
	const shownAs = alias ? `, shown as "${alias}"` : "";
	if (isProjectHidden(cwd, settings.hiddenProjects)) return `hidden${shownAs}`;
	return `${autoHideReason ? `hidden automatically (${autoHideReason})` : "visible"}${shownAs}`;
};

const describeIdle = ({ idle, status, settings: { awayMinutes, clearMinutes } }: PresenceSession): string => {
	const { since } = idle;
	if (since === undefined) return "active";
	const due = (minutes: number) =>
		minutes > 0 ? `in ${formatDuration(Math.max(0, since + minutes * 60_000 - Date.now()))}` : "never";
	const idleFor = formatDuration(Date.now() - since);
	return [
		...(status === "away" ? [`away (idle ${idleFor})`] : [`idle ${idleFor}`, `away ${due(awayMinutes)}`]),
		idle.cleared ? "cleared from Discord until the next prompt" : `cleared ${due(clearMinutes)}`,
	].join(", ");
};

/** Multi-line report for `/discord-presence status`: what Discord receives and why parts may be missing. */
export const describeSession = async (session: PresenceSession, ctx: ExtensionContext): Promise<string> => {
	const { settings, display, project, connection, openSessions } = session;
	if (!session.app.name) session.app = await fetchAppInfo(); // the startup fetch may have failed (offline, rate limit)
	const sent = connection.lastActivity;
	const activity = sent ?? session.activity();
	const context = contextPercent(ctx);
	const overrides = projectOverridesFor(settings, project.cwd);

	return [
		`Discord presence: ${settings.enabled ? "enabled" : "disabled"} · ${connection.connected ? `connected (${connection.transport})` : "not connected"}`,
		`App: ${session.app.name ?? "?"} (${CLIENT_ID})`,
		"",
		sent ? "Sent to Discord:" : "Would send (not connected yet):",
		`  ${activity.details}`,
		`  ${activity.state}${activity.party ? ` (${activity.party.size[0]} of ${activity.party.size[1]} agents)` : ""}`,
		`  logo: ${await describeLogo(session, activity.assets?.small_image)}`,
		`  button: ${describeButton(session)}`,
		...(sent ? [`  last update ${formatDuration(Date.now() - connection.lastSentAt)} ago`] : []),
		"",
		`Project: ${projectName(project.cwd)} · ${describeVisibility(session)} · branch ${display.showBranch ? (project.branch ?? "none (not a git repo)") : "hidden"}`,
		`Context: ${display.showContext ? "shown" : "hidden"}${context === undefined ? "" : ` (now ${context}%)`} · ${describeIdle(session)}`,
		`Timer: since ${settings.timer === "session" ? "the session started" : "the latest prompt"} · ${openSessions.count} omp session${openSessions.count === 1 ? "" : "s"} open`,
		`Project overrides: ${
			DISPLAY_SETTINGS.filter((setting) => overrides[setting] !== undefined)
				.map((setting) => `${DISPLAY_LABELS[setting][0]} ${overrides[setting] ? "shown" : "hidden"}`)
				.join(", ") || "none"
		}`,
		`Settings: ${SETTINGS_FILE}${isSettingsFileValid() ? "" : " (not valid JSON; using the last valid settings)"}`,
	].join("\n");
};
