import type { ExtensionAPI } from "@oh-my-pi/pi-coding-agent";
import { PRIVATE_PROJECT_LABEL, projectName } from "./activity.ts";
import type { PresenceSession } from "./session.ts";
import { autoHideHint, openSettingsMenu } from "./settings-menu.ts";
import { readSettings } from "./settings.ts";
import { describeSession } from "./status-report.ts";

// Subcommands offered by Tab completion; the aliases (private, public) still work but aren't listed.
const SUBCOMMANDS: [value: string, description: string][] = [
	["settings", "Open the settings menu"],
	["status", "What Discord receives, and why parts may be missing"],
	["hide", "Show \"private project\" instead of this project's name"],
	["show", "Show this project's name again"],
	["on", "Turn the presence on in every session"],
	["off", "Turn the presence off in every session"],
	["refresh", "Send the current status to Discord again"],
	["context on", "Show context-window usage"],
	["context off", "Hide context-window usage"],
];
const USAGE = `usage: /discord-presence [${SUBCOMMANDS.map(([value]) => value).join("|")}]`;

/** Registers `/discord-presence`. `getSession` is undefined outside omp's main session. */
export const registerPresenceCommand = (pi: ExtensionAPI, getSession: () => PresenceSession | undefined): void => {
	pi.registerCommand("discord-presence", {
		description: `toggle Discord Rich Presence for all omp sessions, or hide/show this project's name. ${USAGE}`,
		// omp replaces the whole argument text with the chosen value, so "context o" completes to "context on".
		getArgumentCompletions: (argumentPrefix) => {
			const typed = argumentPrefix.trimStart().toLowerCase();
			const items = SUBCOMMANDS.filter(([value]) => value.startsWith(typed)).map(([value, description]) => ({
				value,
				label: value,
				description,
			}));
			return items.length > 0 ? items : null;
		},
		handler: async (args, ctx) => {
			const session = getSession();
			if (!session) return;
			session.followProject(ctx.cwd);
			await session.applySettings(readSettings());
			const [verb = "", arg] = args.trim().toLowerCase().split(/\s+/);
			const action = verb || (session.settings.enabled ? "off" : "on");

			switch (action) {
				case "off":
				case "on":
					await session.changeSettings({ enabled: action === "on" });
					ctx.ui.notify(`discord rich presence ${action === "on" ? "enabled" : "disabled"} globally.`, "info");
					return;
				case "hide":
				case "private":
					await session.setProjectHidden(ctx.cwd, true);
					ctx.ui.notify(`project name hidden on discord; showing "${PRIVATE_PROJECT_LABEL}" instead.`, "info");
					return;
				case "show":
				case "public":
					await session.setProjectHidden(ctx.cwd, false);
					if (session.autoHideReason) ctx.ui.notify(autoHideHint(session.autoHideReason), "warning");
					else ctx.ui.notify(`project name "${projectName(ctx.cwd)}" visible on discord.`, "info");
					return;
				case "settings":
					if (ctx.hasUI) await openSettingsMenu(session, ctx);
					else ctx.ui.notify("settings needs the interactive TUI; edit the settings file shown by /discord-presence status.", "warning");
					return;
				case "refresh":
					session.connection.update();
					ctx.ui.notify("discord rich presence refreshes within a few seconds.", "info");
					return;
				case "context":
					if (arg !== "on" && arg !== "off") {
						ctx.ui.notify("usage: /discord-presence context on|off", "warning");
						return;
					}
					await session.changeSettings({ showContext: arg === "on" });
					ctx.ui.notify(`context usage ${arg === "on" ? "shown" : "hidden"} on discord.`, "info");
					return;
				case "status":
					ctx.ui.notify(await describeSession(session, ctx), session.connection.connected ? "info" : "warning");
					return;
				default:
					ctx.ui.notify(USAGE, "warning");
			}
		},
	});
};
