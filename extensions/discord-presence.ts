import type { ExtensionAPI } from "@oh-my-pi/pi-coding-agent";
import { formatModes } from "../src/activity.ts";
import type { AgentActivity } from "../src/agent-activity.ts";
import { registerPresenceCommand } from "../src/command.ts";
import { contextPercent, PresenceSession } from "../src/session.ts";
import { createSubagentReporter } from "../src/subagents.ts";

/** The omp extension: turns omp's events into the presence. omp runs this once per session, subagents included. */
export default function discordPresence(pi: ExtensionAPI) {
	// Only the main session owns the Discord connection; in a subagent this stays undefined.
	let session: PresenceSession | undefined;
	const reportSubagent = createSubagentReporter();

	/** Applies an event to what the agent is doing, and shows the resulting status. */
	const track = (change: (agent: AgentActivity) => void) => {
		if (!session) return;
		change(session.agent);
		session.update(session.agent.current());
	};

	registerPresenceCommand(pi, () => session);

	pi.on("session_start", async (_event, ctx) => {
		if (ctx.agent.kind === "main") session ??= new PresenceSession(pi, ctx);
	});

	pi.on("agent_start", async (_event, ctx) => {
		if (!session) return reportSubagent(true);
		session.followProject(ctx.cwd);
		session.agent.reset(true);
		session.update({ ...session.agent.current(), model: ctx.model, startedAt: Date.now() });
	});

	pi.on("agent_end", async (_event, ctx) => {
		if (!session) return reportSubagent(false);
		session.agent.reset(false);
		// A plan review opened at the end of a planning turn keeps the status on "waiting".
		session.update({ ...session.agent.current(), contextPercent: contextPercent(ctx) });
	});

	pi.on("tool_execution_start", async ({ toolCallId, toolName }) => track(({ tools }) => tools.set(toolCallId, toolName)));

	pi.on("tool_execution_end", async ({ toolCallId }) =>
		track(({ tools, approvals }) => {
			tools.delete(toolCallId);
			approvals.delete(toolCallId);
		}),
	);

	// Fired only when omp's approval mode prompts for a tool call; the reason is not shown (it can quote the command).
	pi.on("tool_approval_requested", async ({ toolCallId, toolName }) =>
		track(({ approvals }) => approvals.set(toolCallId, toolName)),
	);

	pi.on("tool_approval_resolved", async ({ toolCallId }) => track(({ approvals }) => approvals.delete(toolCallId)));

	pi.on("plan_review_requested", async () =>
		track((agent) => {
			agent.planReviewOpen = true;
		}),
	);

	pi.on("plan_review_resolved", async () =>
		track((agent) => {
			agent.planReviewOpen = false;
		}),
	);

	pi.on("auto_compaction_start", async () => session?.update({ status: "compacting", detail: undefined }));

	pi.on("auto_compaction_end", async (_event, ctx) =>
		session?.update({ ...session.agent.current(), contextPercent: contextPercent(ctx) }),
	);

	// The error message is not shown: it can contain request details.
	pi.on("auto_retry_start", async ({ attempt, maxAttempts }) =>
		session?.update({ status: "retrying", detail: `attempt ${attempt}/${maxAttempts}` }),
	);

	pi.on("auto_retry_end", async () => session?.update(session.agent.current()));

	// Context grows every turn; no status change, so the away clock is untouched.
	pi.on("turn_end", async (_event, ctx) => {
		session?.update({ contextPercent: contextPercent(ctx) });
		session?.project.refreshBranch();
	});

	pi.on("mode_changed", async ({ state }) => {
		if (!session) return;
		session.modes = formatModes(state);
		session.connection.update();
	});

	pi.on("session_shutdown", async () => {
		if (!session) return reportSubagent(false); // a subagent aborted mid-run never sends agent_end
		await session.shutdown();
		session = undefined;
	});
}
