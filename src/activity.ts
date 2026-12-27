// What Discord gets to see. Everything private is decided here: a hidden project's name, branch, link and MCP servers.
import type { SessionModeState } from "@oh-my-pi/pi-coding-agent";
// Resolved by omp's loader to the running host, so this is the installed omp's version.
import { VERSION } from "@oh-my-pi/pi-utils";
import type { PresenceStatus, StatusDetail } from "./agent-activity.ts";
import type { Activity } from "./discord-ipc.ts";
import { modelIconKey } from "./model-icons.ts";
import type { DisplaySettings } from "./settings.ts";

const TEXT_LIMIT = 128;
export const PRIVATE_PROJECT_LABEL = "private project";

const STATUS_LABELS: Record<PresenceStatus, string> = {
	idle: "idle",
	working: "thinking",
	tool: "using tool",
	compacting: "compacting context",
	retrying: "retrying",
	away: "away",
	waiting: "waiting for",
};

export type Model = { provider: string; id: string };

export type ActivityInput = StatusDetail & {
	/** `alias` is the user's own name for the project, made to be shown even when it is hidden. */
	project: { name: string; alias?: string; hidden: boolean; branch?: string; url?: string };
	display: DisplaySettings;
	model?: Model;
	effort?: string;
	/** Context-window usage in whole percent. */
	contextPercent?: number;
	/** Active omp modes, see `formatModes`. */
	modes: string;
	/** What the elapsed timer counts from. */
	startedAt: number;
	largeImage?: string;
	openSessions: number;
	subagents: { running: number; batch: number };
};

const truncate = (text: string): string => (text.length <= TEXT_LIMIT ? text : `${text.slice(0, TEXT_LIMIT - 1)}…`);

export const projectName = (cwd: string): string => cwd.split(/[\\/]/).filter(Boolean).at(-1) ?? "omp session";

/** "plan mode + goal mode (paused)"; the goal objective and plan path stay private. */
export const formatModes = (state: SessionModeState | undefined): string =>
	state
		? (["plan", "goal", "loop", "vibe"] as const)
				.filter((mode) => state[mode].status !== "inactive")
				.map((mode) => `${mode} mode${state[mode].status === "paused" ? " (paused)" : ""}`)
				.join(" + ")
		: "";

/** An AWS ARN carries the account id, and a local model's path the user name: keep only their last segment. */
const publicModelId = (id: string): string => (/^(?:arn:|[/\\~]|[a-z]:[/\\])/i.test(id) ? (id.split(/[/\\]/).at(-1) ?? id) : id);

/** "anthropic/claude-opus-5-5 · effort: high" */
const describeModel = (model: Model, effort: string | undefined): string => {
	const id = publicModelId(model.id);
	// Gateway providers already prefix the id ("amanai" + "amanai/claude-haiku-4.5"); don't repeat it.
	const name = id.startsWith(`${model.provider}/`) ? id : `${model.provider}/${id}`;
	return effort && effort !== "inherit" ? `${name} · effort: ${effort}` : name;
};

const describeStatus = ({ status, detail }: StatusDetail, hidden: boolean): string => {
	if (!detail) return STATUS_LABELS[status];
	// An MCP tool is named after its server (mcp__acme_crm_search), which can reveal what a hidden project is.
	const shown = hidden ? detail.replace(/\bmcp__\S+/, "MCP tool") : detail;
	// "waiting for approval · bash" reads as one phrase; other details are separate segments.
	return `${STATUS_LABELS[status]}${status === "waiting" ? " " : " · "}${shown}`;
};

export const buildActivity = (input: ActivityInput): Activity => {
	const { project, display, model, largeImage, openSessions, subagents } = input;
	const modelInfo = display.showModel && model ? describeModel(model, input.effort) : undefined;
	// The logo names the model's maker, so it follows the model setting.
	const smallImage = display.showModel && model ? modelIconKey(model) : undefined;
	const context =
		display.showContext && input.contextPercent !== undefined ? `context ${input.contextPercent}%` : undefined;
	const name = project.alias ?? (project.hidden ? PRIVATE_PROJECT_LABEL : project.name);
	// A branch name can reveal what a hidden project is, so it goes with the project name.
	const branch = display.showBranch && project.branch && !project.hidden ? ` @ ${project.branch}` : "";
	const join = (...parts: (string | undefined)[]) => truncate(parts.filter(Boolean).join(" · "));

	return {
		details: join(`omp v${VERSION}`, `${name}${branch}`, input.modes),
		state: join(describeStatus(input, project.hidden), modelInfo, context),
		timestamps: { start: input.startedAt },
		...((largeImage || smallImage) && {
			assets: {
				large_image: largeImage,
				large_text: largeImage
					? `oh-my-pi v${VERSION} · ${openSessions} session${openSessions === 1 ? "" : "s"} open`
					: undefined,
				small_image: smallImage,
				small_text: smallImage && modelInfo ? truncate(modelInfo) : undefined,
			},
		}),
		// Discord never shows your own buttons to you; other people see them on your profile.
		buttons:
			display.showButton && project.url && !project.hidden ? [{ label: "View on GitHub", url: project.url }] : undefined,
		// Discord appends "(size of max)" to the state line. The party counts agents: the main one plus subagents.
		...(subagents.running > 0 && { party: { size: [subagents.running + 1, subagents.batch + 1] } }),
		instance: false,
	};
};
