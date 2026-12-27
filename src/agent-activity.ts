export type PresenceStatus = "idle" | "away" | "working" | "tool" | "waiting" | "compacting" | "retrying";

/** A status and what is shown after its label: the tool name, or the retry attempt. */
export type StatusDetail = { status: PresenceStatus; detail: string | undefined };

/** What the agent is doing, put together from omp's events. */
export class AgentActivity {
	running = false;
	planReviewOpen = false;
	readonly tools = new Map<string, string>(); // toolCallId -> toolName; tools can run in parallel
	readonly approvals = new Map<string, string>(); // toolCallId -> toolName awaiting the user's approval

	/** A run starts or ends: whatever was still open belongs to the previous one. */
	reset(running: boolean): void {
		this.running = running;
		this.tools.clear();
		this.approvals.clear();
	}

	/** The status everything returns to: waiting on the user beats a running tool, which beats thinking/idle. */
	current(): StatusDetail {
		const approval = [...this.approvals.values()].at(-1);
		if (approval) return { status: "waiting", detail: `approval · ${approval}` };
		const tools = [...this.tools.values()];
		// The ask tool blocks on the user's answer rather than doing work.
		if (tools.includes("ask")) return { status: "waiting", detail: "your answer" };
		if (this.planReviewOpen) return { status: "waiting", detail: "plan review" };
		const tool = tools.at(-1);
		if (tool) return { status: "tool", detail: tool };
		return { status: this.running ? "working" : "idle", detail: undefined };
	}
}
