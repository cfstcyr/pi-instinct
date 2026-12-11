/** Planning: message -> calls, and tool results -> next calls. */
import type { Api, Model, SimpleStreamOptions } from "@earendil-works/pi-ai";
import { errorMessages } from "./auth.ts";
import type { InstinctConfig } from "./config.ts";
import {
	type Answers,
	type ArgMap,
	type Call,
	callKey,
	complete,
	decide,
	dedupe,
	type Fields,
	fillArgs,
	followState,
	isConditional,
	isOrdered,
	isRecord,
	missingArgs,
	NONE,
	partState,
	refillFields,
	resultText,
	splitParts,
	type ToolResult,
	toolName,
} from "./engine.ts";

/** Extraction backends. Add a model here to offer it as `instinct/<id>`. */
export const BACKENDS: Record<string, { name: string; path: string; selector: string; costPerMTok: number }> = {
	clairic: { name: "Clairic (Cloudflare, 27B)", path: "@cf/cloudflare/clairic", selector: "clairic", costPerMTok: 0.24 },
	"clairic-flash": {
		name: "Clairic Flash (Cloudflare, 9B)",
		path: "@cf/cloudflare/clairic-flash",
		selector: "clairic-flash",
		costPerMTok: 0.1,
	},
};

/** A read is cheap and safe, so it needs at most this confidence, even when minConfidence is higher. */
export const READ_MIN_CONFIDENCE = 0.35;
/** The enum value that means every place; a read with no target reads them all. */
const ALL = "all";

export type Engine = {
	readOnly: Set<string>;
	model: Model<Api>;
	options?: SimpleStreamOptions;
	config: InstinctConfig;
	fields: Fields;
	args: Record<string, ArgMap[]>;
	usage: { input: number };
	timeoutMs: number;
	/** The user's AGENTS.md / CLAUDE.md text, put before every request; empty for none. */
	context: string;
};

export type Done = { call: Call; result: ToolResult };
type PartPlan = { call?: Call; note?: string; answers?: Answers };

// ---------------------------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------------------------

function requireLogin(model: Model<Api>, options?: SimpleStreamOptions): asserts options is SimpleStreamOptions & { apiKey: string } {
	if (!options?.apiKey || !/\/(accounts|acc)\b/.test(model.baseUrl)) {
		throw new Error("The instinct provider is not logged in. Run /login instinct (Cloudflare API token or Wrangler).");
	}
}

/** POST once, and once more with twice the time when Workers AI leaves the request hanging. */
async function postWithRetry(url: string, payload: unknown, options: SimpleStreamOptions & { apiKey: string }, timeoutMs: number) {
	const post = (ms: number) =>
		fetch(url, {
			method: "POST",
			headers: {
				...(options.headers as Record<string, string>),
				authorization: `Bearer ${options.apiKey}`,
				"content-type": "application/json",
			},
			body: JSON.stringify(payload),
			signal: options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(ms)]) : AbortSignal.timeout(ms),
		});
	try {
		return await post(timeoutMs);
	} catch (error) {
		if (options.signal?.aborted || (error as Error).name !== "TimeoutError") throw error;
		return await post(timeoutMs * 2);
	}
}

async function extract(engine: Engine, body: unknown): Promise<Record<string, unknown>> {
	const { model, options } = engine;
	requireLogin(model, options);
	const backend = BACKENDS[model.id];
	let payload = body;
	const replaced = await options.onPayload?.(payload, model);
	if (replaced !== undefined) payload = replaced;
	if (process.env.PI_INSTINCT_DUMP) (await import("node:fs")).appendFileSync(process.env.PI_INSTINCT_DUMP, `${JSON.stringify(payload)}\n`);
	const res = await postWithRetry(`${model.baseUrl}/${backend.path}`, payload, options, engine.timeoutMs);
	await options.onResponse?.({ status: res.status, headers: Object.fromEntries(res.headers) }, model);
	const json: unknown = await res.json().catch(() => ({}));
	const parsed = isRecord(json) ? json : {};
	if (!res.ok || parsed.success === false) {
		const hint = res.status === 401 || res.status === 403 ? " Check the token's Workers AI permission, or run /login instinct again." : "";
		throw new Error(`${backend.name} returned HTTP ${res.status}: ${errorMessages(parsed.errors) || res.statusText}.${hint}`);
	}
	return isRecord(parsed.result) ? parsed.result : parsed;
}

async function ask(engine: Engine, state: string, fields: Fields): Promise<Answers> {
	const selector = BACKENDS[engine.model.id].selector;
	const full = engine.context ? `${engine.context}\n\n${state}` : state;
	const result = await extract(engine, { model: selector, state: full, fields, reference_date: new Date().toISOString().slice(0, 10) });
	const usage = isRecord(result.usage) ? result.usage.input_tokens : undefined;
	engine.usage.input += typeof usage === "number" ? usage : 0;
	return isRecord(result.answers) ? (result.answers as Answers) : {};
}

/** Ask again, tool-specifically, for the arguments still missing, and keep the accepted ones. */
async function refill(engine: Engine, state: string, call: Call, missing: string[]): Promise<void> {
	const maps = engine.args[call.name];
	const more = await ask(engine, state, refillFields(engine.fields, call, maps));
	fillArgs(call, maps, more, engine.config.minConfidence, missing);
}

// ---------------------------------------------------------------------------------------------
// Planning a message
// ---------------------------------------------------------------------------------------------

/** The first enum argument usually names the target (room, speaker); it is what a follow-up changes. */
const firstEnum = (args: ArgMap[]) => args.find((m) => m.kind === "enum");

/** The enum argument that can name every place at once, from the schema. */
const allTarget = (engine: Engine, name: string) =>
	engine.args[name]?.find((m) => m.kind === "enum" && engine.fields[m.field]?.enum?.includes(ALL));

/**
 * Follow-up ("et la chambre aussi"): carry over a number from the latest previous call of this tool
 * with the same choices, unless the new part states its own. Names and choices are never carried over.
 */
function carryNumbers(maps: ArgMap[], call: Call, previous: Call[]): void {
	const target = firstEnum(maps)?.arg;
	const same = (c: Call) =>
		c.name === call.name &&
		maps.every((m) => m.kind !== "enum" || m.arg === target || !(m.arg in call.args) || c.args[m.arg] === call.args[m.arg]);
	const source = [...previous].reverse().find(same);
	if (!source) return;
	for (const m of maps) {
		if (m.kind === "number" && !(m.arg in call.args) && m.arg in source.args) call.args[m.arg] = source.args[m.arg];
	}
}

/** Why the call can't run yet, or undefined when it can. */
function blocker(maps: ArgMap[], call: Call, part: string, previous: Call[]): string | undefined {
	// The part states a number, or follows up on calls that had one, but none reached the call:
	// ask rather than act without it.
	const numbers = maps.filter((m) => m.kind === "number");
	const previousHadNumber = previous.some((c) => c.name === call.name && numbers.some((m) => m.arg in c.args));
	if ((/\d/.test(part) || previousHadNumber) && numbers.length && !numbers.some((m) => m.arg in call.args)) {
		return `"${part}": ${call.name} needs ${numbers.map((m) => m.arg).join(" or ")}`;
	}
	if (!complete(call, maps)) {
		const need = maps.filter((m) => m.required && !(m.arg in call.args)).map((m) => m.arg);
		return `"${part}": ${call.name} needs ${need.join(", ")}`;
	}
	return undefined;
}

/** One part -> one complete call, or a reason it has none. */
async function planPart(engine: Engine, state: string, part: string, previous: Call[] = []): Promise<PartPlan> {
	const answers = await ask(engine, state, engine.fields);
	const decision = decide(answers, engine.args, engine.config.minConfidence);
	if (decision.kind === "none") return { answers };
	if (decision.kind === "unsure") {
		return { note: `"${part}": not sure (${decision.name}, ${Math.round(decision.confidence * 100)}%)`, answers };
	}
	const call: Call = { name: decision.name, args: decision.args };
	const maps = engine.args[call.name];
	if (!/\d/.test(part)) carryNumbers(maps, call, previous);
	const missing = missingArgs(call, maps, part);
	if (missing.length) await refill(engine, state, call, missing);
	const note = blocker(maps, call, part, previous);
	return note ? { note, answers } : { call, answers };
}

/** The engine narrowed to read tools, for a first round that may only read. */
function readOnlyEngine(engine: Engine, reads: string[]): Engine {
	const fields = Object.fromEntries(
		Object.entries(engine.fields).filter(([k]) => k === "tool" || reads.some((n) => k.startsWith(`${n}.`))),
	);
	const lines = String(engine.fields.tool.instructions).split("\n");
	const kept = lines.filter((l) => !l.startsWith("- ") || reads.some((n) => l.startsWith(`- ${n}:`)) || l.startsWith(`- ${NONE}:`));
	fields.tool = { ...fields.tool, enum: [...reads, NONE], instructions: `First look up what the request depends on. ${kept.join("\n")}` };
	return {
		...engine,
		fields,
		args: Object.fromEntries(reads.map((n) => [n, engine.args[n]])),
		config: { ...engine.config, minConfidence: Math.min(READ_MIN_CONFIDENCE, engine.config.minConfidence) },
	};
}

export type MessagePlan = { calls: Call[]; notes: string[]; ordered: boolean; answers: (Answers | undefined)[] };

/**
 * A condition or lookup ("if…", "whatever is playing") must be grounded in a read: the first round
 * may only read. The action comes in the next round, from the result.
 */
async function planRead(engine: Engine, message: string, previous: Call[]): Promise<MessagePlan | undefined> {
	const reads = [...engine.readOnly].filter((n) => engine.args[n]);
	if (!isConditional(message) || !reads.length) return undefined;
	const state = partState({ message, languages: engine.config.languages, previous });
	const { call, answers } = await planPart(readOnlyEngine(engine, reads), state, message, previous);
	if (!call) return undefined;
	const target = allTarget(engine, call.name);
	if (target && !call.args[target.arg]) call.args[target.arg] = ALL;
	return { calls: [call], notes: [], ordered: false, answers: [answers] };
}

export async function planMessage(engine: Engine, message: string, previous: Call[]): Promise<MessagePlan> {
	const read = await planRead(engine, message, previous);
	if (read) return read;
	const parts = splitParts(message);
	const single = parts.length === 1;
	const { languages } = engine.config;
	const results = await Promise.all(
		parts.map((part) => planPart(engine, partState({ message, part: single ? undefined : part, languages, previous }), part, previous)),
	);
	return {
		calls: dedupe(results.map((r) => r.call)),
		notes: results.flatMap((r) => (r.note ? [r.note] : [])),
		ordered: !single && isOrdered(message),
		answers: results.map((r) => r.answers),
	};
}

// ---------------------------------------------------------------------------------------------
// Acting on results
// ---------------------------------------------------------------------------------------------

/** The places the read results mention, among the target's enum values. */
function readPlaces(engine: Engine, target: ArgMap, done: Done[]): string[] {
	const readText = done
		.filter((d) => engine.readOnly.has(d.call.name))
		.map((d) => resultText(d.result, 4000))
		.join(" ");
	const values = engine.fields[target.field].enum ?? [];
	return values.filter((v) => v !== ALL && new RegExp(`"${v}"\\s*:`).test(readText));
}

/** One yes/no field per place: Clairic answers these reliably, where a list often stops at one. */
async function choosePlaces(engine: Engine, state: string, message: string, places: string[]): Promise<string[]> {
	const fields: Fields = Object.fromEntries(
		places.map((v, i) => [
			`target_${i}`,
			{
				type: "boolean",
				nullable: false,
				instructions: `Going by the results above, is ${v} one of the places the user's request ("${message}") is about? Answer true or false.`,
			},
		]),
	);
	const yes = await ask(engine, state, fields);
	return places.filter(
		(_, i) => yes[`target_${i}`]?.value === true && (yes[`target_${i}`]?.confidence ?? 1) >= engine.config.minConfidence,
	);
}

/** The next action's tool, when the answer is a tool and is confident enough. */
function nextTool(engine: Engine, answers: Answers): { name: string; isRead: boolean } | undefined {
	const name = toolName(answers);
	if (!name || name === NONE) return undefined;
	const isRead = engine.readOnly.has(name);
	const bar = isRead ? Math.min(READ_MIN_CONFIDENCE, engine.config.minConfidence) : engine.config.minConfidence;
	return (answers.tool?.confidence ?? 0) < bar ? undefined : { name, isRead };
}

/**
 * After tools ran: ask for the next action given the results. A read tool may run first ("if the
 * light is on…", "whatever is playing"); its result then decides the action. When the chosen
 * action follows results, its target (first enum argument) is decided per place the read returned,
 * so one read can lead to one call per matching room or device.
 */
export async function planNext(engine: Engine, message: string, done: Done[]): Promise<Call[]> {
	const state = followState({ message, languages: engine.config.languages, done });
	const answers = await ask(engine, state, engine.fields);
	const next = nextTool(engine, answers);
	if (!next) return [];
	const { name, isRead } = next;
	const maps = engine.args[name] ?? [];
	const call: Call = { name, args: {} };
	fillArgs(call, maps, answers, engine.config.minConfidence);
	const missing = missingArgs(call, maps, message);
	if (!isRead && missing.length) await refill(engine, state, call, missing);
	let calls: Call[] = [call];
	const target = firstEnum(maps);
	// After a read of several places, decide the targets one by one, among the places the read
	// returned. When only one place was read, or the request names one, the main answer stands.
	const places = target ? readPlaces(engine, target, done) : [];
	if (!isRead && target && places.length > 1) {
		const chosen = await choosePlaces(engine, state, message, places);
		calls = chosen.map((v) => ({ name, args: { ...call.args, [target.arg]: v } }));
	}
	if (isRead && target && !(target.arg in call.args) && engine.fields[target.field].enum?.includes(ALL)) call.args[target.arg] = ALL;
	const seen = new Set(done.map((d) => callKey(d.call)));
	return calls.filter((c) => complete(c, engine.args[c.name]) && !seen.has(callKey(c)));
}
