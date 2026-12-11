/** Turn state, read back from the transcript. */
import type { Message, ToolResultMessage } from "@earendil-works/pi-ai";
import { type Call, isFailure, parseBody, textOf } from "./engine.ts";
import { decodePlan, PLAN_TAG, type Plan } from "./plan.ts";

export type Attempt = { call: Call; id: string; result?: ToolResultMessage };

const nonSystem = (messages: Message[]) => messages.filter((m) => m.role !== "system");

/** Messages since the last user message. */
export function turnMessages(messages: Message[]): Message[] {
	const tail = nonSystem(messages);
	return tail.slice(tail.findLastIndex((m) => m.role === "user") + 1);
}

/** The latest valid plan of the turn; an invalid one counts as no plan. */
export function readPlan(turn: Message[]): Plan | undefined {
	for (const message of [...turn].reverse()) {
		if (message.role !== "assistant") continue;
		for (const block of message.content) {
			if (block.type === "thinking" && block.thinking.startsWith(PLAN_TAG)) return decodePlan(block.thinking);
		}
	}
	return undefined;
}

/** Tool calls of the turn paired with their results, in order. */
export function attempts(turn: Message[]): Attempt[] {
	const out: Attempt[] = [];
	for (const message of turn) {
		if (message.role === "assistant") {
			for (const block of message.content)
				if (block.type === "toolCall") out.push({ call: { name: block.name, args: block.arguments }, id: block.id });
		}
		if (message.role === "toolResult") {
			const attempt = out.find((x) => x.id === message.toolCallId);
			if (attempt) attempt.result = message;
		}
	}
	return out;
}

/** The last completed turn's calls, for follow-ups such as "et la cuisine aussi". */
export function previousCalls(messages: Message[]): Call[] {
	const tail = nonSystem(messages);
	const before = tail.slice(
		0,
		tail.findLastIndex((m) => m.role === "user"),
	);
	const prevUser = before.findLastIndex((m) => m.role === "user");
	return attempts(before.slice(prevUser + 1))
		.filter((a) => a.result && !isFailure(a.result))
		.map((a) => a.call);
}

/**
 * Worth one more try: the tool ran and reported a failure (`{"ok": false}` or an item that did not
 * confirm). A thrown error or a rejected argument would fail the same way again.
 */
export function retryable(result: ToolResultMessage): boolean {
	if (!isFailure(result) || result.isError) return false;
	const report = parseBody(textOf(result.content));
	return !!report && (report.ok === false || Array.isArray(report.report));
}

/** The text of the turn's user message. */
export const userText = (messages: Message[]) => {
	const last = messages.filter((m) => m.role === "user").at(-1);
	return textOf(last?.content);
};

/** Whether the request answers tool results (a later request of the turn). */
export const afterToolResults = (messages: Message[]) => nonSystem(messages).at(-1)?.role === "toolResult";
