// The settings file, shared by every omp session: what is in it, and which project a setting applies to.
import { getAgentDir } from "@oh-my-pi/pi-utils";
import { mkdirSync, type FSWatcher } from "node:fs";
import { basename, dirname, join, sep } from "node:path";
import { isRecord, readJsonObject, watchDirectory, writeJsonAtomic } from "./files.ts";

// omp's agent dir: ~/.omp/agent by default, the profile's dir under `omp --profile`, or PI_CODING_AGENT_DIR.
export const SETTINGS_FILE = join(getAgentDir(), "discord-presence-state.json");

/** Settings a project can override; anything else is global only. */
export const DISPLAY_SETTINGS = ["showModel", "showButton", "showBranch", "showContext"] as const;
export type DisplaySetting = (typeof DISPLAY_SETTINGS)[number];
export type DisplaySettings = Record<DisplaySetting, boolean>;
export type ProjectOverrides = Partial<DisplaySettings>;

/**
 * Which projects show as "private project" without being hidden by hand: private (or unverifiable) GitHub repos,
 * everything that isn't a public GitHub repo, or none.
 */
export const AUTO_HIDE_MODES = ["private", "strict", "off"] as const;
export type AutoHide = (typeof AUTO_HIDE_MODES)[number];

export type Settings = {
	enabled: boolean;
	/** Absolute project paths whose name is never sent to Discord (subdirectories included). */
	hiddenProjects: string[];
	/** Opt-in: append context-window usage to the status. */
	showContext: boolean;
	/** Show the model, its effort and its logo. */
	showModel: boolean;
	/** Show the "View on GitHub" button for public repos. */
	showButton: boolean;
	/** Minutes idle before the status turns "away"; 0 never. */
	awayMinutes: number;
	/** Minutes idle before the activity is removed from Discord until the next prompt; 0 never. */
	clearMinutes: number;
	/** What the elapsed timer counts from: the latest prompt, or the session start. */
	timer: "prompt" | "session";
	autoHide: AutoHide;
	/** Opt-in: append the current git branch to the project name. */
	showBranch: boolean;
	/** Per-project overrides of the display settings, keyed by absolute path (subdirectories included). */
	projects: Record<string, ProjectOverrides>;
	/** Names shown instead of a project's own, hidden or not, keyed by absolute path (subdirectories included). */
	aliases: Record<string, string>;
};

export const DEFAULT_SETTINGS: Settings = {
	enabled: true,
	hiddenProjects: [],
	showContext: false,
	showModel: true,
	showButton: true,
	awayMinutes: 15,
	clearMinutes: 0,
	timer: "prompt",
	autoHide: "private",
	showBranch: false,
	projects: {},
	aliases: {},
};

// On macOS and Windows, names that differ only in case (on macOS also in Unicode form) are the same folder, and omp
// keeps a path as it was typed (`omp --cwd`, `/move`). Compared as is, a hidden project's name would leak.
const foldPath = (path: string) =>
	process.platform === "darwin" || process.platform === "win32" ? path.normalize("NFC").toLowerCase() : path;

const coversPath = (cwd: string, project: string) => {
	const dir = foldPath(cwd);
	const root = foldPath(project);
	return dir === root || dir.startsWith(root.endsWith(sep) ? root : root + sep);
};

export const isProjectHidden = (cwd: string, hiddenProjects: string[]): boolean =>
	hiddenProjects.some((project) => coversPath(cwd, project));

/** The hidden list without any entry that covers cwd, a hidden parent directory included. */
export const withoutHidden = (cwd: string, hiddenProjects: string[]): string[] =>
	hiddenProjects.filter((project) => !coversPath(cwd, project));

/** The entry for cwd in settings keyed by project: the deepest project path that covers it. */
export const projectKeyFor = (cwd: string, projects: Record<string, unknown>): string | undefined =>
	Object.keys(projects)
		.filter((project) => coversPath(cwd, project))
		.sort((a, b) => b.length - a.length)[0];

export const aliasFor = ({ aliases }: Settings, cwd: string): string | undefined => {
	const key = projectKeyFor(cwd, aliases);
	return key && aliases[key];
};

/** `aliases` with cwd's project renamed, or without a name for it (`undefined`), one from a parent directory included. */
export const withAlias = (aliases: Settings["aliases"], cwd: string, alias: string | undefined): Settings["aliases"] => {
	const key = projectKeyFor(cwd, aliases) ?? cwd;
	const others = Object.fromEntries(Object.entries(aliases).filter(([project]) => !coversPath(cwd, project)));
	return alias === undefined ? others : { ...others, [key]: alias };
};

export const projectOverridesFor = (settings: Settings, cwd: string): ProjectOverrides => {
	const key = projectKeyFor(cwd, settings.projects);
	return (key && settings.projects[key]) || {};
};

/** Display settings in force for cwd: the global value unless the project overrides it. */
export const displaySettingsFor = (settings: Settings, cwd: string): DisplaySettings => {
	const { showModel, showButton, showBranch, showContext } = settings;
	return { showModel, showButton, showBranch, showContext, ...projectOverridesFor(settings, cwd) };
};

/** `projects` with one override set or cleared (`undefined`); a project without overrides is dropped. */
export const withOverride = (
	projects: Settings["projects"],
	key: string,
	setting: DisplaySetting,
	value: boolean | undefined,
): Settings["projects"] => {
	const { [key]: current, ...others } = projects;
	const { [setting]: _replaced, ...overrides } = current ?? {};
	const next: ProjectOverrides = value === undefined ? overrides : { ...overrides, [setting]: value };
	return Object.keys(next).length > 0 ? { ...others, [key]: next } : others;
};

const parseProjects = (value: unknown): Settings["projects"] => {
	if (!isRecord(value)) return {};
	const projects: Settings["projects"] = {};
	for (const [path, raw] of Object.entries(value)) {
		if (!isRecord(raw)) continue;
		const overrides: ProjectOverrides = {};
		for (const setting of DISPLAY_SETTINGS) {
			const flag = raw[setting];
			if (typeof flag === "boolean") overrides[setting] = flag;
		}
		if (Object.keys(overrides).length > 0) projects[path] = overrides;
	}
	return projects;
};

const parseAliases = (value: unknown): Settings["aliases"] =>
	isRecord(value)
		? Object.fromEntries(
				Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === "string" && entry[1].trim() !== ""),
			)
		: {};

const parseAutoHide = ({ autoHide, autoHidePrivate }: Record<string, unknown>): AutoHide => {
	// Before 0.6.0 this was the boolean autoHidePrivate.
	if (autoHide === undefined) return autoHidePrivate === false ? "off" : "private";
	return AUTO_HIDE_MODES.find((mode) => mode === autoHide) ?? "strict"; // a typo must not reveal anything
};

const parseMinutes = (value: unknown, fallback: number) =>
	typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : fallback;

/** The settings in the file, the defaults without one, or undefined when it can't be read or isn't valid. */
const readSettingsFile = (): Settings | undefined => {
	try {
		const parsed = readJsonObject(SETTINGS_FILE);
		return {
			enabled: parsed.enabled !== false,
			hiddenProjects: Array.isArray(parsed.hiddenProjects)
				? parsed.hiddenProjects.filter((project): project is string => typeof project === "string")
				: [],
			showContext: parsed.showContext === true,
			showModel: parsed.showModel !== false,
			showButton: parsed.showButton !== false,
			autoHide: parseAutoHide(parsed),
			showBranch: parsed.showBranch === true,
			projects: parseProjects(parsed.projects),
			aliases: parseAliases(parsed.aliases),
			timer: parsed.timer === "session" ? "session" : "prompt",
			awayMinutes: parseMinutes(parsed.awayMinutes, DEFAULT_SETTINGS.awayMinutes),
			clearMinutes: parseMinutes(parsed.clearMinutes, DEFAULT_SETTINGS.clearMinutes),
		};
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === "ENOENT" ? { ...DEFAULT_SETTINGS } : undefined;
	}
};

export const isSettingsFileValid = (): boolean => readSettingsFile() !== undefined;

let lastValid: Settings | undefined;
/**
 * The settings in force. A file broken by a typo must not reveal the projects it hides, so the last valid settings
 * stay, and without any the presence is off.
 */
export const readSettings = (): Settings =>
	(lastValid = readSettingsFile() ?? lastValid ?? { ...DEFAULT_SETTINGS, enabled: false });

/** Saves a change for every session. */
export const writeSettings = (patch: Partial<Settings>): Settings => {
	const current = readSettingsFile();
	// Writing now would replace every setting in it, hidden projects included. omp shows this error to the user.
	if (!current) throw new Error(`${SETTINGS_FILE} is not valid JSON; fix or delete it, then try again.`);
	const next = { ...current, ...patch };
	writeJsonAtomic(SETTINGS_FILE, next);
	return (lastValid = next);
};

/** Calls back when any session changes the settings. */
export const watchSettings = (onChange: (settings: Settings) => void): FSWatcher | undefined => {
	const dir = dirname(SETTINGS_FILE);
	mkdirSync(dir, { recursive: true });
	// Watch the directory: atomic renames replace the file inode, which would silence a file watcher.
	return watchDirectory(dir, (filename) => {
		if (filename === basename(SETTINGS_FILE)) onChange(readSettings());
	});
};
