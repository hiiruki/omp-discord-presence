import type { ExtensionContext } from "@oh-my-pi/pi-coding-agent";
import { PRIVATE_PROJECT_LABEL, projectName } from "./activity.ts";
import type { PresenceSession } from "./session.ts";
import {
	AUTO_HIDE_MODES,
	DEFAULT_SETTINGS,
	DISPLAY_SETTINGS,
	isProjectHidden,
	projectKeyFor,
	readSettings,
	withOverride,
	type AutoHide,
	type Settings,
} from "./settings.ts";
import { DISPLAY_LABELS } from "./status-report.ts";

/** The name Discord shows for the project now, and whether its GitHub button still gives it away. */
export const describeShownName = (session: PresenceSession): string => {
	const { alias, hidden, project } = session;
	const shown = alias ?? (hidden ? PRIVATE_PROJECT_LABEL : projectName(project.cwd));
	const link =
		alias && session.activity().buttons ? " The GitHub button still links to its repo; /discord-presence hide removes it." : "";
	return `this project shows as "${shown}" on discord.${link}`;
};

export const autoHideHint = (reason: string): string =>
	`this project is hidden automatically (${reason}); change "Auto-hide" in /discord-presence settings to show it.`;

const AUTO_HIDE_LABELS: Record<AutoHide, string> = {
	private: "private GitHub repos",
	strict: "all but public GitHub repos",
	off: "nothing",
};
const AWAY_CHOICES = [5, 10, 15, 30, 60, 0];
const describeAway = (minutes: number) => (minutes > 0 ? `${minutes} min` : "never");
const CLEAR_CHOICES = [60, 120, 240, 480, 0];
const describeClear = (minutes: number) => (minutes > 0 ? `${minutes / 60} h idle` : "never");

type MenuItem = { label: string; description?: string; run?: () => Promise<void> | void };

const shown = (on: boolean) => (on ? "shown" : "hidden");
const onOff = (on: boolean) => (on ? "on" : "off");

/** Lets the user pick one of `choices`; undefined on Esc. */
const pick = async <T>(
	ctx: ExtensionContext,
	title: string,
	choices: readonly T[],
	describe: (choice: T) => string,
	{ current, fallback }: { current: T; fallback: T },
): Promise<T | undefined> => {
	const labels = choices.map((choice) => describe(choice) + (choice === fallback ? " (default)" : ""));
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
		label: `Auto-hide: ${AUTO_HIDE_LABELS[settings.autoHide]}`,
		description: `Projects shown as "${PRIVATE_PROJECT_LABEL}" without hiding them yourself`,
		run: async () => {
			const autoHide = await pick(ctx, "Auto-hide", AUTO_HIDE_MODES, (mode) => AUTO_HIDE_LABELS[mode], {
				current: settings.autoHide,
				fallback: DEFAULT_SETTINGS.autoHide,
			});
			if (autoHide) await session.changeSettings({ autoHide });
		},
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
			const minutes = await pick(ctx, "Away after", AWAY_CHOICES, describeAway, {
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
			const minutes = await pick(ctx, "Clear after", CLEAR_CHOICES, describeClear, {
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

const aliasItems = (session: PresenceSession, ctx: ExtensionContext): MenuItem[] => {
	const { alias } = session;
	const items: MenuItem[] = [
		{
			label: `Name on Discord: ${alias ? `"${alias}"` : "its own"}`,
			description: "Another name for this project, shown even while it is hidden",
			run: async () => {
				// An empty name changes nothing: clearing the alias by accident could reveal the real name.
				const name = (await ctx.ui.input("Name on Discord, e.g. client work (empty: no change)"))?.trim();
				if (name) await session.setAlias(ctx.cwd, name);
			},
		},
	];
	if (alias) items.push({ label: `Stop showing "${alias}"`, run: () => session.setAlias(ctx.cwd, undefined) });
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
				label: `This project: ${hidden ? "hidden" : session.autoHideReason ? "hidden (auto-hide)" : "visible"}`,
				description: `Show "${name}" or "${PRIVATE_PROJECT_LABEL}"`,
				run: () => {
					if (!hidden && session.autoHideReason) return ctx.ui.notify(autoHideHint(session.autoHideReason), "warning");
					return session.setProjectHidden(ctx.cwd, !hidden);
				},
			},
			...aliasItems(session, ctx),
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
