/**
 * The turn plan: calls still to send (ordered steps) and parts that could not become calls. It rides
 * in a thinking block of the turn's assistant messages, so it survives session save and resume.
 */
import { type Call, isRecord } from "./engine.ts";

export type Plan = { pending: Call[]; ordered: boolean; skipped: string[] };
export const PLAN_TAG = "instinct-plan:";

const isCall = (v: unknown): v is Call => isRecord(v) && typeof v.name === "string" && isRecord(v.args);

function isPlan(v: unknown): v is Plan {
	return (
		isRecord(v) &&
		Array.isArray(v.pending) &&
		v.pending.every(isCall) &&
		typeof v.ordered === "boolean" &&
		Array.isArray(v.skipped) &&
		v.skipped.every((s) => typeof s === "string")
	);
}

export const encodePlan = (plan: Plan) => PLAN_TAG + JSON.stringify(plan);

/** The plan in a thinking block, or undefined when the text is not a valid plan (treated as no plan). */
export function decodePlan(thinking: string): Plan | undefined {
	if (!thinking.startsWith(PLAN_TAG)) return undefined;
	try {
		const parsed: unknown = JSON.parse(thinking.slice(PLAN_TAG.length));
		return isPlan(parsed) ? parsed : undefined;
	} catch {
		// A damaged or edited transcript: ignore the plan rather than fail the turn.
		return undefined;
	}
}
