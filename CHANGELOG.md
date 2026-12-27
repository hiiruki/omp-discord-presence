# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.7.0] - 2026-12-27

### Added

- **Project aliases:** `/discord-presence alias client work` shows this project under another name, also while it is hidden, instead of `private project`. It covers subdirectories, applies to every session, and can be set in `/discord-presence settings` too. `alias clear` removes it. The GitHub button isn't affected; hide the project to drop it.

## [0.6.0] - 2026-12-27

### Added

- **Strict auto-hide:** set **Auto-hide** in `/discord-presence settings` to *all but public GitHub repos*, and every other project shows as `private project`: repos on GitLab, Bitbucket or GitHub Enterprise, SSH host aliases, and folders without git.

### Changed

- **Auto-hide private repos** is now **Auto-hide**, with three choices: private GitHub repos (default, as before), all but public GitHub repos, or nothing. Your current choice is kept. Restart every open omp session after updating: one still on an older version drops the new choice when it saves a setting.

## [0.5.4] - 2026-12-27

### Security

- **Private repo names** could reach Discord in three cases, all hidden now:
  - after `/move` or `/resume` into the repo, once a `/discord-presence` command ran;
  - when its origin is written as `GitHub.com`, `ssh.github.com:443`, `github.com:22` or `git@github.com:/…`;
  - when git couldn't read the repo, e.g. because of a broken config or "dubious ownership".
- **A typo in the settings file** revealed hidden projects, and the next settings change erased the whole list. The last valid settings now stay in force, the file is never overwritten, and `/discord-presence status` says what's wrong.
- **Model ids** no longer send the AWS account id of a Bedrock ARN, or the path of a local model.
- **Hidden projects** no longer show the names of MCP tools, which contain the server's name.
- The settings and cache files, which name hidden projects and private repos, are readable only by you.

### Fixed

- After `/move` or `/resume` into another project, Discord kept showing the first one. It now follows within 3 seconds.
- A message Discord never sends, from another program serving its socket, could crash omp or make it use up memory.
- Turning the presence off and on while Discord was slow to answer opened a second connection, and `off` no longer cleared it.
- Changing several settings in a row went over Discord's rate limit, so the last change, such as a hide, might not show.
- `/discord-presence status` could hang while Discord's API didn't answer.
- **Linux:** the presence never started when the system was out of file watchers.
- Repos using git's reftable format showed the branch `.invalid`. They now show none.

## [0.5.3] - 2026-12-27

### Fixed

- **Windows:** a hidden project's name was sent to Discord when omp opened the folder with different upper or lower case, e.g. `c:\work\secret` for `C:\Work\Secret`. Per-project settings were skipped the same way. This is the 0.5.2 macOS fix, now on Windows too.
- **macOS:** an open omp session could miss a settings change made in another session, including `hide`, and keep showing the old status. Sessions now also check the settings every 3 seconds.

## [0.5.2] - 2026-12-27

### Fixed

- **macOS:** omp never connected to Discord when the shell sets `XDG_RUNTIME_DIR`, or changes or drops `TMPDIR` (nix-shell, for example). The plugin now also looks in the folder macOS gives Discord.
- **macOS:** a hidden project's name was sent to Discord when omp opened the folder with different upper or lower case, e.g. `omp --cwd ~/work/secret` for `~/Work/Secret`. Per-project settings were skipped the same way.

## [0.5.1] - 2026-11-02

### Fixed

- `/discord-presence status` showed long idle times in minutes (`cleared in 120m 0s`); they now read in hours (`2h 0m`).

## [0.5.0] - 2026-11-02

### Added

- **Clear after** setting in `/discord-presence settings`: after 1, 2, 4 or 8 hours idle, the session disappears from Discord until the next prompt, so an unattended omp no longer shows for hours. Off by default.

## [0.4.3] - 2026-11-02

### Changed

- **No dependencies:** the plugin now talks to the Discord app itself instead of through `discord-rpc`, so installing it no longer pulls in 6 extra packages (about 0.7 MB: `discord-rpc`, `node-fetch`, `ws` and their dependencies).

### Fixed

- When the Discord app stopped responding, an update, or the clear when a session ends, could wait forever. They now give up after 5 seconds, and the plugin reconnects.

## [0.4.2] - 2026-11-02

### Changed

- **Instant branch updates:** with Git branch on, a branch switch shows up right away instead of within 15 seconds, and the plugin no longer runs git every 15 seconds to check.
- **Icon from the first update:** the omp icon, and the model logo Discord shows next to it, no longer go missing for the first update of a session or while Discord's API is unreachable. The app's name and icon are cached.

## [0.4.1] - 2026-11-02

### Changed

- **Faster start, fewer requests:** GitHub repo visibility is cached per repo. A session in a known repo uses the cached answer right away and rechecks in the background.
- **Smaller package:** the npm package is about 60% smaller (1.9 MB → 0.8 MB). The logo images are no longer shipped; the README's logo tables load them from GitHub.

### Fixed

- When GitHub was unreachable or rate-limited, a known-public repo was hidden as `private project` and lost its GitHub button.

## [0.4.0] - 2026-11-02

### Added

- **Timer** setting in `/discord-presence settings`: the elapsed time on Discord counts from the latest prompt (default, as before) or from when the omp session started.
- Hovering the large omp icon now shows how many omp sessions are open, across all omp processes, e.g. `oh-my-pi v18.15.0 · 2 sessions open`. Sessions left behind by a crashed omp aren't counted.
- `/discord-presence status` shows the timer setting and the open session count.

## [0.3.0] - 2026-11-02

### Added

- Automated tests (`pnpm test`, bun:test). They cover:
  - GitHub remote parsing, model-logo matching and per-project setting precedence;
  - the generated logo assets;
  - behaviour end to end against a fake Discord: status flow, approval waiting, private-repo hiding, GitHub button and `hide`, live per-project overrides, the subagent party, presence off, and Tab completion.
- CI on every push and pull request: typecheck, lint, tests and an `npm pack` dry run.
- Release workflow: pushing a `vX.Y.Z` tag checks that it matches `package.json` and `CHANGELOG.md`, publishes to npm through trusted publishing (OIDC, with provenance), and creates the GitHub release from the changelog.

### Changed

- The settings file now lives in omp's active agent directory instead of always `~/.omp/agent`. Each `omp --profile` gets its own settings, and `PI_CODING_AGENT_DIR` is respected. The default profile's path is unchanged.

### Fixed

- Closing the Discord connection before it had opened (a session that exits right after starting, or a login that times out) could raise an unhandled rejection, which omp treats as fatal. Found by the new CI run.

## [0.2.0] - 2026-11-02

### Added

- Tab completion for `/discord-presence` subcommands. Type `/discord-presence ` to list `settings`, `status`, `hide`, `show`, `on`, `off`, `refresh`, `context on` and `context off`, each with a short description. `context o` narrows the list to the two context options.

### Changed

- npm package metadata: description, keywords, homepage, repository and issue links. The changelog now ships with the package.

## [0.1.0] - 2026-11-02

First release on npm, ported from the pi `pi-discord-presence` extension to omp (oh-my-pi).

### Added

- **Status:**
  - idle, thinking, using a tool, waiting for you (tool approval, the `ask` tool, plan review), compacting context, retrying, and away after a configurable idle time;
  - parallel tools are tracked until the last one ends;
  - updates are spaced 4 s apart to stay within Discord's rate limit.
- **Session details:** installed omp version, project name, active omp modes (plan, goal, loop, vibe), and the live model and effort. A switch shows within 3 s, without a prompt.
- **Model logos:** 156 logos from lobe-icons, matched with lobe's model and provider rules. `pnpm sync-icons` regenerates them and reports which Discord Art Assets to upload or delete.
- **GitHub button:** **View on GitHub** for public repos.
- **Subagents:** running subagents show as a Discord party, `(running of batch)`.
- **Optional extras:** git branch (`project @ main`) and context-window usage, both off by default.
- **Privacy:**
  - `/discord-presence hide` / `show`;
  - private GitHub repos are hidden automatically and fail closed;
  - the model, button and branch can each be turned off;
  - goal objectives, plan paths, approval reasons and retry errors are never sent.
- **`/discord-presence settings`:** interactive TUI menu with per-project overrides, applied live to all sessions.
- **`/discord-presence status`:** what Discord receives, the connection path, and why a logo or button is missing.
- **WSL:** a bundled `npiperelay.exe` bridge, so no `socat` relay is needed. Sessions share one bridge, and another session takes it over when its owner exits.

[Unreleased]: https://github.com/hiiruki/omp-discord-presence/compare/v0.7.0...HEAD
[0.7.0]: https://github.com/hiiruki/omp-discord-presence/compare/v0.6.0...v0.7.0
[0.6.0]: https://github.com/hiiruki/omp-discord-presence/compare/v0.5.4...v0.6.0
[0.5.4]: https://github.com/hiiruki/omp-discord-presence/compare/v0.5.3...v0.5.4
[0.5.3]: https://github.com/hiiruki/omp-discord-presence/compare/v0.5.2...v0.5.3
[0.5.2]: https://github.com/hiiruki/omp-discord-presence/compare/v0.5.1...v0.5.2
[0.5.1]: https://github.com/hiiruki/omp-discord-presence/compare/v0.5.0...v0.5.1
[0.5.0]: https://github.com/hiiruki/omp-discord-presence/compare/v0.4.3...v0.5.0
[0.4.3]: https://github.com/hiiruki/omp-discord-presence/compare/v0.4.2...v0.4.3
[0.4.2]: https://github.com/hiiruki/omp-discord-presence/compare/v0.4.1...v0.4.2
[0.4.1]: https://github.com/hiiruki/omp-discord-presence/compare/v0.4.0...v0.4.1
[0.4.0]: https://github.com/hiiruki/omp-discord-presence/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/hiiruki/omp-discord-presence/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/hiiruki/omp-discord-presence/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/hiiruki/omp-discord-presence/releases/tag/v0.1.0
