/** The provider's stream: plans the first request of a turn, then handles tool results. */
import {
	type Api,
	type AssistantMessage,
	type AssistantMessageEventStream,
	calculateCost,
	createAssistantMessageEventStream,
	getCurrentSystemMessage,
	getCurrentTools,
	type Message,
	type Model,
	type SimpleStreamOptions,
	type ToolCall,
	type TranscriptContext,
} from "@earendil-works/pi-ai";
import { contextScope, type InstinctConfig, loadConfig, requestTimeoutMs } from "./config.ts";
import { buildFields, type Call, contextText, formatCall, isFailure, resultText, summarize } from "./engine.ts";
import { encodePlan, type Plan } from "./plan.ts";
import { type Done, type Engine, planMessage, planNext } from "./planner.ts";
import type { TestHooks } from "./test-hooks.ts";
import { type Attempt, afterToolResults, attempts, previousCalls, readPlan, retryable, turnMessages, userText } from "./turn.ts";

const MAX_ATTEMPTS = 2;
/** Rounds of tool calls in one turn, retries included. */
const MAX_ROUNDS = 6;

export type StreamDeps = { getCwd: () => string; readOnlyTools: () => Set<string>; hooks: TestHooks };

/** Writes the assistant message and its events. */
class Output {
	readonly stream = createAssistantMessageEventStream();
	readonly message: AssistantMessage;
	private readonly model: Model<Api>;

	constructor(model: Model<Api>) {
		this.model = model;
		this.message = {
			role: "assistant",
			content: [],
			api: model.api,
			provider: model.provider,
			model: model.id,
			usage: {
				input: 0,
				output: 0,
				cacheRead: 0,
				cacheWrite: 0,
				totalTokens: 0,
				cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
			},
			stopReason: "pending",
			timestamp: Date.now(),
		};
	}

	start() {
		this.stream.push({ type: "start", partial: this.message });
	}

	text(text: string) {
		const block = { type: "text" as const, text: "" };
		this.message.content.push(block);
		const contentIndex = this.message.content.length - 1;
		this.stream.push({ type: "text_start", contentIndex, partial: this.message });
		block.text = text;
		this.stream.push({ type: "text_delta", contentIndex, delta: text, partial: this.message });
		this.stream.push({ type: "text_end", contentIndex, content: text, partial: this.message });
	}

	savePlan(plan: Plan) {
		this.message.content.push({ type: "thinking", thinking: encodePlan(plan) });
	}

	calls(calls: Call[], tag: string) {
		calls.forEach((call, n) => {
			const toolCall: ToolCall = { type: "toolCall", id: `instinct_${tag}_${n}`, name: call.name, arguments: call.args };
			this.message.content.push({ ...toolCall, arguments: {} });
			const contentIndex = this.message.content.length - 1;
			this.stream.push({ type: "toolcall_start", contentIndex, partial: this.message });
			this.message.content[contentIndex] = toolCall;
			this.stream.push({ type: "toolcall_delta", contentIndex, delta: JSON.stringify(call.args), partial: this.message });
			this.stream.push({ type: "toolcall_end", contentIndex, toolCall, partial: this.message });
		});
	}

	finish(reason: "stop" | "toolUse", usage = 0) {
		this.message.usage.input = usage;
		this.message.usage.totalTokens = usage;
		calculateCost(this.model, this.message.usage);
		this.message.stopReason = reason;
		this.stream.push({ type: "done", reason, message: this.message });
		this.stream.end();
	}

	fail(error: unknown, aborted: boolean) {
		this.message.stopReason = aborted ? "aborted" : "error";
		this.message.errorMessage = error instanceof Error ? error.message : String(error);
		this.stream.push({ type: "error", reason: this.message.stopReason, error: this.message });
		this.stream.end();
	}
}

type Request = {
	model: Model<Api>;
	options?: SimpleStreamOptions;
	messages: Message[];
	config: InstinctConfig;
	out: Output;
	tag: string;
	deps: StreamDeps;
};

function makeEngine(req: Request): Engine & { usable: ReturnType<typeof buildFields>["usable"] } {
	const tools = getCurrentTools(req.messages).filter((t) => req.config.tools.includes(t.name));
	const { fields, args, usable } = buildFields(tools);
	const { model, options, config } = req;
	return {
		readOnly: req.deps.readOnlyTools(),
		model,
		options,
		config,
		fields,
		args,
		usable,
		usage: { input: 0 },
		timeoutMs: requestTimeoutMs(),
		context: config.contextFiles
			? contextText(getCurrentSystemMessage(req.messages)?.sections?.project_context, contextScope(req.deps.getCwd()))
			: "",
	};
}

// ---------------------------------------------------------------------------------------------
// Later requests of a turn: retry failures once, send the next ordered call, act on results, or report
// ---------------------------------------------------------------------------------------------

type TurnState = { plan: Plan; turn: Message[]; latest: Map<string, Attempt[]>; lastBatch: Attempt[] };

function turnState(messages: Message[]): TurnState {
	const turn = turnMessages(messages);
	const all = attempts(turn);
	const latest = new Map<string, Attempt[]>();
	for (const attempt of all) latest.set(formatCall(attempt.call), [...(latest.get(formatCall(attempt.call)) ?? []), attempt]);
	const lastAssistant = turn.findLast((m) => m.role === "assistant");
	const lastIds = new Set((lastAssistant?.content ?? []).flatMap((block) => (block.type === "toolCall" ? [block.id] : [])));
	const plan = readPlan(turn) ?? { pending: [], ordered: false, skipped: [] };
	return { plan, turn, latest, lastBatch: all.filter((a) => lastIds.has(a.id)) };
}

/** Retry calls that reported a failure, once. True when it sent them. */
function sendRetries(req: Request, state: TurnState): boolean {
	const tries = (a: Attempt) => state.latest.get(formatCall(a.call))?.length ?? 0;
	const retry = state.lastBatch.filter((a) => a.result && retryable(a.result) && tries(a) < MAX_ATTEMPTS).map((a) => a.call);
	if (!retry.length) return false;
	req.out.text(`Retrying: ${retry.map(formatCall).join(", ")}`);
	req.out.calls(retry, `${req.tag}r`);
	req.out.finish("toolUse");
	return true;
}

/** Send the planned calls still pending, unless an ordered step failed. True when it sent them. */
function sendPending(req: Request, { plan }: TurnState, stillFailed: boolean): boolean {
	if (!plan.pending.length || (plan.ordered && stillFailed)) return false;
	const next = plan.ordered ? plan.pending.slice(0, 1) : plan.pending;
	req.out.savePlan({ ...plan, pending: plan.ordered ? plan.pending.slice(1) : [] });
	req.out.calls(next, req.tag);
	req.out.finish("toolUse");
	return true;
}

/** Results may call for more: a read decides an action, or the request needs another step. True when it sent calls. */
async function sendNext(req: Request, state: TurnState): Promise<boolean> {
	const rounds = state.turn.filter((m) => m.role === "assistant" && m.content.some((block) => block.type === "toolCall")).length;
	if (rounds >= MAX_ROUNDS || !req.config.tools.length) return false;
	const engine = makeEngine(req);
	const done: Done[] = [...state.latest.values()].flatMap((tries) => {
		const last = tries[tries.length - 1];
		return last.result ? [{ call: last.call, result: last.result }] : [];
	});
	const next = await planNext(engine, userText(req.messages), done);
	req.out.message.usage.input = engine.usage.input;
	if (!next.length) return false;
	req.out.savePlan(state.plan);
	req.out.calls(next, `${req.tag}n`);
	req.out.finish("toolUse", engine.usage.input);
	return true;
}

/** Report: one line per distinct call, using its last attempt. */
function report(req: Request, { plan, latest }: TurnState, stillFailed: boolean) {
	const readOnly = req.deps.readOnlyTools();
	const lines = [...latest.values()].map((tries) => {
		const last = tries[tries.length - 1];
		let line = summarize([last.result ?? { toolName: last.call.name, content: "no result", isError: true }]);
		// A read answers a question: show what it read, not just "ok".
		if (readOnly.has(last.call.name) && last.result && !isFailure(last.result)) line = `${last.call.name}: ${resultText(last.result, 600)}`;
		return tries.length > 1 ? `${line} (after ${tries.length} tries)` : line;
	});
	if (plan.ordered && stillFailed && plan.pending.length)
		lines.push(...plan.pending.map((c) => `– ${formatCall(c)}: skipped, an earlier step failed`));
	lines.push(...plan.skipped.map((n) => `⚠ ${n}`));
	req.out.text(lines.join("\n"));
	req.out.finish("stop", req.out.message.usage.input);
}

async function handleToolResults(req: Request): Promise<void> {
	const state = turnState(req.messages);
	if (sendRetries(req, state)) return;
	const stillFailed = state.lastBatch.some((a) => a.result && isFailure(a.result));
	if (sendPending(req, state, stillFailed)) return;
	if (!stillFailed && (await sendNext(req, state))) return;
	report(req, state, stillFailed);
}

// ---------------------------------------------------------------------------------------------
// First request of a turn
// ---------------------------------------------------------------------------------------------

async function planFirstTurn(req: Request): Promise<void> {
	const { out, config } = req;
	if (config.tools.length === 0) {
		out.text("No tools are enabled for the instinct engine. Run /instinct to choose them.");
		return out.finish("stop");
	}
	const engine = makeEngine(req);
	if (engine.usable.length === 0) {
		out.text(
			`None of the enabled tools (${config.tools.join(", ")}) is active with arguments the engine can fill. Run /instinct to check them.`,
		);
		return out.finish("stop");
	}
	const previous = req.deps.hooks.previous ?? previousCalls(req.messages);
	const plan = await planMessage(engine, userText(req.messages), previous);
	const debug = config.debug ? `\n\n${JSON.stringify(plan.answers)}` : "";
	if (plan.calls.length === 0) {
		const tools = engine.usable.map((t) => t.name).join(", ");
		out.text((plan.notes.length ? `${plan.notes.join("\n")}. Please say it.` : `No tool matches this request. Tools: ${tools}.`) + debug);
		return out.finish("stop", engine.usage.input);
	}
	if (config.dryRun) {
		out.text(`DRY RUN ${JSON.stringify({ calls: plan.calls, ordered: plan.ordered, notes: plan.notes })}${debug}`);
		return out.finish("stop", engine.usage.input);
	}
	out.savePlan({ pending: plan.ordered ? plan.calls.slice(1) : [], ordered: plan.ordered, skipped: plan.notes });
	out.calls(plan.ordered ? plan.calls.slice(0, 1) : plan.calls, req.tag);
	if (debug) out.text(debug.trim());
	out.finish("toolUse", engine.usage.input);
}

export function createStream(deps: StreamDeps) {
	return function streamSimple(model: Model<Api>, context: TranscriptContext, options?: SimpleStreamOptions): AssistantMessageEventStream {
		const out = new Output(model);
		(async () => {
			try {
				const messages = context.messages;
				const config = loadConfig(deps.getCwd());
				out.start();
				const req: Request = { model, options, messages, config, out, tag: Date.now().toString(36), deps };
				await (afterToolResults(messages) ? handleToolResults(req) : planFirstTurn(req));
			} catch (error) {
				out.fail(error, options?.signal?.aborted === true);
			}
		})();
		return out.stream;
	};
}
