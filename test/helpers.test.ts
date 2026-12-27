import { afterEach, describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { readHeadBranch } from "../src/git.ts";
import { GITHUB_REMOTE } from "../src/github.ts";
import { modelIconKey } from "../src/model-icons.ts";
import { aliasFor, DEFAULT_SETTINGS, displaySettingsFor, isProjectHidden, type Settings, withAlias } from "../src/settings.ts";
import { formatDuration } from "../src/status-report.ts";
import { removeDir, tempDir } from "./support.ts";

describe("GitHub origin parsing", () => {
	test.each([
		["https://github.com/acme/app.git", "acme/app"],
		["https://github.com/acme/app", "acme/app"],
		["https://github.com/acme/app/", "acme/app"],
		["git@github.com:acme/app.git", "acme/app"],
		["ssh://git@github.com/acme/app.git", "acme/app"],
		["https://github.com/acme/my.repo.js.git", "acme/my.repo.js"],
		["https://GitHub.com/acme/app.git", "acme/app"],
		["https://www.github.com/acme/app", "acme/app"],
		["git@github.com:/acme/app.git", "acme/app"],
		["ssh://git@github.com:22/acme/app.git", "acme/app"],
		["ssh://git@ssh.github.com:443/acme/app.git", "acme/app"], // GitHub's SSH over the HTTPS port
	])("%s -> %s", (remote, slug) => {
		expect(GITHUB_REMOTE.exec(remote)?.[1]).toBe(slug);
	});

	test("credentials in the remote never end up in the slug", () => {
		expect(GITHUB_REMOTE.exec("https://user:ghp_secret@github.com/acme/app.git")?.[1]).toBe("acme/app");
	});

	test.each([
		"https://gitlab.com/acme/app.git",
		"git@github-work:acme/app.git",
		"https://notgithub.com/acme/app.git",
	])("%s is not GitHub", (remote) => {
		expect(GITHUB_REMOTE.exec(remote)).toBeNull();
	});
});

describe("model logo", () => {
	test.each([
		[{ provider: "anthropic", id: "claude-opus-5-5" }, "claude"],
		[{ provider: "github-copilot", id: "claude-sonnet-4.5" }, "claude"],
		[{ provider: "openrouter", id: "anthropic/claude-sonnet-4.5" }, "claude"],
		[{ provider: "openai", id: "gpt-5.1" }, "openai"],
		[{ provider: "openai", id: "o3-mini" }, "openai"],
		[{ provider: "google", id: "gemini-3-pro" }, "gemini"],
		[{ provider: "deepseek", id: "deepseek-chat" }, "deepseek"],
		[{ provider: "groq", id: "llama-3.3-70b" }, "meta"],
	])("%o -> %s (model id wins over the provider)", (model, key) => {
		expect(modelIconKey(model)).toBe(key);
	});

	test("falls back to the provider when no model rule matches", () => {
		expect(modelIconKey({ provider: "deepinfra", id: "some-unknown-model" })).toBe("deepinfra");
	});

	test("unknown model and provider get no logo", () => {
		expect(modelIconKey({ provider: "acme-local", id: "space-bunny" })).toBeUndefined();
	});
});

describe("per-project settings", () => {
	const state: Settings = {
		...DEFAULT_SETTINGS,
		showBranch: false,
		projects: {
			[resolve("/work/client")]: { showButton: false, showBranch: true },
			[resolve("/work/client/packages/api")]: { showModel: false },
		},
	};

	test("a project overrides only the settings it lists", () => {
		expect(displaySettingsFor(state, resolve("/work/client"))).toEqual({
			showModel: true,
			showButton: false,
			showBranch: true,
			showContext: false,
		});
	});

	test("the closest project wins; it does not inherit its parent's overrides", () => {
		expect(displaySettingsFor(state, resolve("/work/client/packages/api/src"))).toEqual({
			showModel: false,
			showButton: true,
			showBranch: false,
			showContext: false,
		});
	});

	test("a sibling folder sharing a name prefix is not covered", () => {
		expect(displaySettingsFor(state, resolve("/work/client-old"))).toEqual({
			showModel: true,
			showButton: true,
			showBranch: false,
			showContext: false,
		});
	});
});

describe("project aliases", () => {
	const client = resolve("/work/client");
	const api = resolve("/work/client/api");
	const aliasOf = (aliases: Settings["aliases"], cwd: string) => aliasFor({ ...DEFAULT_SETTINGS, aliases }, cwd);

	test("a subdirectory uses and renames its project's alias, siblings don't", () => {
		const named = withAlias({}, client, "client work");
		expect(aliasOf(named, api)).toBe("client work");
		expect(aliasOf(named, resolve("/work/client-old"))).toBeUndefined();
		expect(withAlias(named, api, "side quest")).toEqual({ [client]: "side quest" });
	});

	test("clearing leaves no alias from a parent directory behind", () => {
		const nested = { [client]: "client work", [api]: "the api", [resolve("/other")]: "other" };
		expect(withAlias(nested, api, undefined)).toEqual({ [resolve("/other")]: "other" });
	});
});

describe("hidden project typed in another case", () => {
	const realPlatform = process.platform;
	afterEach(() => {
		Object.defineProperty(process, "platform", { value: realPlatform });
	});

	test.each([
		["win32", true],
		["darwin", true],
		["linux", false], // a different folder there
	])("%s -> hidden: %p", (platform, hidden) => {
		Object.defineProperty(process, "platform", { value: platform });
		const project = resolve("/Work/Secret");
		expect(isProjectHidden(resolve("/work/secret"), [project])).toBe(hidden);
		expect(isProjectHidden(resolve("/work/secret/src"), [project])).toBe(hidden);
		expect(isProjectHidden(resolve("/work/secret-old"), [project])).toBe(false);
	});
});

describe("branch in HEAD", () => {
	test.each([
		["ref: refs/heads/feature/x", "feature/x"],
		["0123456789abcdef0123456789abcdef01234567", "0123456"], // detached
		["ref: refs/heads/.invalid", undefined], // reftable repos keep the real one elsewhere
	])("%s -> %p", (head, branch) => {
		const gitDir = tempDir("odp-head-");
		writeFileSync(join(gitDir, "HEAD"), `${head}\n`);
		expect(readHeadBranch(gitDir)).toBe(branch);
		removeDir(gitDir);
	});
});

describe("durations", () => {
	test.each([
		[0, "0s"],
		[59_400, "59s"],
		[59_600, "1m 0s"],
		[899_700, "15m 0s"],
		[125_400, "2m 5s"],
		[3_599_600, "1h 0m"],
		[5_430_000, "1h 30m"],
		[7_200_000, "2h 0m"],
	])("%d ms -> %s", (ms, text) => {
		expect(formatDuration(ms)).toBe(text);
	});
});
