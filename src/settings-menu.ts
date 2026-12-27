import type { ExtensionContext } from "@oh-my-pi/pi-coding-agent";
import { PRIVATE_PROJECT_LABEL, projectName } from "./activity.ts";
import type { PresenceSession } from "./session.ts";
import {
	DEFAULT_SETTINGS,
	DISPLAY_SETTINGS,
	isProjectHidden,
	projectKeyFor,
	readSettings,
	withOverride,
	type Settings,
} from "./settings.ts";
import { DISPLAY_LABELS } from "./status-report.ts";

export const SHOW_PRIVATE_HINT =
	"this project is hidden because its GitHub repo is private (or its visibility can't be checked); turn off \"Auto-hide private repos\" in /discord-presence settings to show it.";

const AWAY_CHOICES = [5, 10, 15, 30, 60, 0];
const describeAway = (minutes: number) => (minutes > 0 ? `${minutes} min` : "never");
const CLEAR_CHOICES = [60, 120, 240, 480, 0];
const describeClear = (minutes: number) => (minutes > 0 ? `${minutes / 60} h idle` : "never");

type MenuItem = { label: string; description?: string; run?: () => Promise<void> | void };

const shown = (on: boolean) => (on ? "shown" : "hidden");
const onOff = (on: boolean) => (on ? "on" : "off");

/** Lets the user pick one of `choices`; undefined on Esc. */
const pickMinutes = async (
	ctx: ExtensionContext,
	title: string,
	choices: number[],
	describe: (minutes: number) => string,
	{ current, fallback }: { current: number; fallback: number },
): Promise<number | undefined> => {
	const labels = choices.map((minutes) => describe(minutes) + (minutes === fallback ? " (default)" : ""));
	const picked = await ctx.ui.select(title, labels, { initialIndex: Math.max(0, choices.indexOf(current)) });
	return choices[labels.indexOf(picked ?? "")];
};

const globalItems = (session: PresenceSession, ctx: ExtensionContext, settings: Settings): MenuItem[] => [
	{
		label: `Presence: ${onOff(settings.enabled)}`,
		description: "Show omp activity on Discord (all sessions)",
		run: () => session.changeSettings({ enabled: !settings.enabled }),
	},
	{
		label: `Auto-hide private repos: ${onOff(settings.autoHidePrivate)}`,
		description: `"${PRIVATE_PROJECT_LABEL}" when origin is a private GitHub repo`,
		run: () => session.changeSettings({ autoHidePrivate: !settings.autoHidePrivate }),
	},
	...DISPLAY_SETTINGS.map((setting) => ({
		label: `${DISPLAY_LABELS[setting][0]}: ${shown(settings[setting])}`,
		description: DISPLAY_LABELS[setting][1],
		run: () => session.changeSettings({ [setting]: !settings[setting] }),
	})),
	{
		label: `Timer: since ${settings.timer === "session" ? "session start" : "latest prompt"}`,
		description: "What the elapsed time on Discord counts from",
		run: () => session.changeSettings({ timer: settings.timer === "session" ? "prompt" : "session" }),
	},
	{
		label: `Away after: ${describeAway(settings.awayMinutes)}`,
		description: "Idle time before the status turns away",
		run: async () => {
			const minutes = await pickMinutes(ctx, "Away after", AWAY_CHOICES, describeAway, {
				current: settings.awayMinutes,
				fallback: DEFAULT_SETTINGS.awayMinutes,
			});
			if (minutes !== undefined) await session.changeSettings({ awayMinutes: minutes });
		},
	},
	{
		label: `Clear after: ${describeClear(settings.clearMinutes)}`,
		description: "Idle time before omp disappears from Discord, until the next prompt",
		run: async () => {
			const minutes = await pickMinutes(ctx, "Clear after", CLEAR_CHOICES, describeClear, {
				current: settings.clearMinutes,
				fallback: DEFAULT_SETTINGS.clearMinutes,
			});
			if (minutes !== undefined) await session.changeSettings({ clearMinutes: minutes });
		},
	},
];

const projectItems = (session: PresenceSession, ctx: ExtensionContext, settings: Settings): MenuItem[] => {
	// Overrides are written under the entry that already covers cwd, else under cwd itself.
	const key = projectKeyFor(ctx.cwd, settings.projects) ?? ctx.cwd;
	const overrides = settings.projects[key];
	const items: MenuItem[] = DISPLAY_SETTINGS.map((setting) => {
		const [label, description] = DISPLAY_LABELS[setting];
		const own = overrides?.[setting];
		return {
			label: `${label}: ${shown(own ?? settings[setting])} · ${own === undefined ? "global" : "this project"}`,
			description,
			// Two states: follow the global value, or override it with the opposite.
			run: () =>
				session.changeSettings({
					projects: withOverride(settings.projects, key, setting, own === undefined ? !settings[setting] : undefined),
				}),
		};
	});
	if (overrides) {
		items.push({
			label: "Reset this project to the global settings",
			run: () => {
				const { [key]: _removed, ...projects } = settings.projects;
				return session.changeSettings({ projects });
			},
		});
	}
	return items;
};

/**
 * Interactive settings menu; every change is saved and applied live to all sessions. The first row switches
 * between editing the global defaults and overriding them for this project (and its subdirectories).
 */
export const openSettingsMenu = async (session: PresenceSession, ctx: ExtensionContext): Promise<void> => {
	const name = projectName(ctx.cwd);
	let projectScope = false;
	let index = 0;
	for (;;) {
		const settings = readSettings();
		const hidden = isProjectHidden(ctx.cwd, settings.hiddenProjects);
		const items: MenuItem[] = [
			{
				label: `Editing: ${projectScope ? `this project (${name})` : "all projects"}`,
				description: "Enter switches between global defaults and this project's overrides",
				run: () => {
					projectScope = !projectScope;
				},
			},
			{
				label: `This project: ${hidden ? "hidden" : session.autoHidden ? "hidden (private repo)" : "visible"}`,
				description: `Show "${name}" or "${PRIVATE_PROJECT_LABEL}"`,
				run: () => {
					if (!hidden && session.autoHidden) return ctx.ui.notify(SHOW_PRIVATE_HINT, "warning");
					return session.setProjectHidden(ctx.cwd, !hidden);
				},
			},
			...(projectScope ? projectItems : globalItems)(session, ctx, settings),
			{ label: "Done" },
		];

		const choice = await ctx.ui.select("Discord presence settings", items, {
			initialIndex: Math.min(index, items.length - 1),
			helpText: projectScope
				? "Enter overrides a setting for this project, or returns it to the global value · Esc closes"
				: "Enter changes the setting · Esc closes",
		});
		const picked = items.find((item) => item.label === choice);
		if (!picked?.run) return; // Esc or Done
		index = items.indexOf(picked);
		await picked.run();
	}
};
