/**
 * Pure logic: tool schemas -> extraction fields (Clairic field specs), and answers -> a decision.
 * Only Node built-in imports, so plain Node can test it.
 */
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";

export const NONE = "none";

export type JsonValue = null | boolean | number | string | readonly JsonValue[] | { [key: string]: JsonValue };
export type JsonObject = { [key: string]: JsonValue };
export type ArgKind = "enum" | "boolean" | "number" | "text";
export type ArgMap = { field: string; arg: string; required: boolean; kind: ArgKind };

/** One Clairic extraction field. */
export type FieldSpec = {
	type: ArgKind;
	instructions?: string;
	enum?: string[];
	nullable?: boolean;
	integer?: boolean;
	minimum?: number;
	maximum?: number;
};
export type Fields = Record<string, FieldSpec>;
/** Clairic's answer for one field. */
export type Answer = { value?: JsonValue; confidence?: number };
export type Answers = Record<string, Answer | undefined>;

/** A tool result, as Pi stores it: text blocks (or a string) and an error flag. */
export type ToolResult = { toolName: string; content?: string | readonly { type: string; text?: string }[]; isError?: boolean };

export const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const asRecord = (v: unknown): Record<string, unknown> => (isRecord(v) ? v : {});

/** An answer counts when it has a value and its confidence (absent means sure) reaches the bar. */
export const accepted = (a: Answer | undefined, minConfidence: number): a is Answer & { value: JsonValue } =>
	a?.value != null && (a.confidence ?? 1) >= minConfidence;

/** Copy accepted answers into `call.args`, for the arguments `only` allows (all by default). */
export function fillArgs(call: Call, maps: ArgMap[], answers: Answers, minConfidence: number, only?: string[]): void {
	for (const m of maps) {
		const a = answers[m.field];
		if ((!only || only.includes(m.arg)) && accepted(a, minConfidence)) call.args[m.arg] = a.value;
	}
}

// ---------------------------------------------------------------------------------------------
// Tool schema -> Clairic fields
// ---------------------------------------------------------------------------------------------

type Tool = { name: string; description: string; parameters: unknown };

/** Field names allow [A-Za-z0-9_.-], start with a letter or underscore, max 64 chars. */
function fieldName(tool: string, arg: string): string {
	return `${tool}.${arg}`
		.replace(/[^A-Za-z0-9_.-]/g, "_")
		.replace(/^[^A-Za-z_]/, "_")
		.slice(0, 64);
}

/** Enum values of a schema property: `enum`, or `anyOf` of `const`s. */
function enumValues(p: Record<string, unknown>): unknown[] | undefined {
	if (Array.isArray(p.enum)) return p.enum;
	const anyOf = p.anyOf;
	if (Array.isArray(anyOf) && anyOf.every((v) => isRecord(v) && "const" in v)) return anyOf.map((v) => v.const);
	return undefined;
}

/** One JSON-schema property -> one Clairic field spec, or undefined when the type has no mapping. */
function toField(prop: unknown, instructions: string): { spec: FieldSpec; kind: ArgKind } | undefined {
	const outer = asRecord(prop);
	const p = Array.isArray(outer.anyOf) && outer.anyOf.length === 1 ? asRecord(outer.anyOf[0]) : outer;
	const values = enumValues(p);
	const desc = [instructions, p.description].filter(Boolean).join(" ");
	if (values?.every((v): v is string => typeof v === "string"))
		return { kind: "enum", spec: { type: "enum", enum: values, instructions: desc } };
	if (p.type === "boolean") return { kind: "boolean", spec: { type: "boolean", instructions: desc } };
	if (p.type === "integer" || p.type === "number") {
		const spec: FieldSpec = { type: "number", instructions: desc };
		if (p.type === "integer") spec.integer = true;
		if (typeof p.minimum === "number") spec.minimum = p.minimum;
		if (typeof p.maximum === "number") spec.maximum = p.maximum;
		return { kind: "number", spec };
	}
	if (p.type === "string") return { kind: "text", spec: { type: "text", instructions: desc } };
	return undefined;
}

/** The required argument names and the properties of a tool's parameter schema. */
function schemaParts(parameters: unknown): { required: Set<string>; properties: [string, unknown][] } {
	const schema = asRecord(parameters);
	const required = new Set(Array.isArray(schema.required) ? schema.required.filter((r): r is string => typeof r === "string") : []);
	return { required, properties: Object.entries(asRecord(schema.properties)) };
}

/** Whether the engine can fill every required argument of a tool with this parameter schema. */
export function mappable(parameters: unknown): boolean {
	const { required, properties } = schemaParts(parameters);
	return properties.every(([arg, prop]) => !required.has(arg) || toField(prop, "") !== undefined);
}

/** A tool's fields and argument map, or undefined when a required argument has no mapping. */
function toolFields(tool: Tool): { fields: Fields; maps: ArgMap[] } | undefined {
	const { required, properties } = schemaParts(tool.parameters);
	const fields: Fields = {};
	const maps: ArgMap[] = [];
	for (const [arg, prop] of properties) {
		const optional = required.has(arg) ? "" : " Optional: null unless the request states it.";
		const f = toField(
			prop,
			`Argument "${arg}" of tool "${tool.name}". Fill it only when the chosen tool is "${tool.name}"; otherwise null.${optional}`,
		);
		if (!f) {
			if (required.has(arg)) return undefined;
			continue;
		}
		const name = fieldName(tool.name, arg);
		maps.push({ field: name, arg, required: required.has(arg), kind: f.kind });
		fields[name] = f.spec;
	}
	return { fields, maps };
}

export function buildFields(tools: Tool[]) {
	const fields: Fields = {};
	const args: Record<string, ArgMap[]> = {};
	const usable: Tool[] = [];
	for (const tool of tools) {
		const mapped = toolFields(tool);
		if (!mapped) continue;
		Object.assign(fields, mapped.fields);
		args[tool.name] = mapped.maps;
		usable.push(tool);
	}
	fields.tool = {
		type: "enum",
		enum: [...usable.map((t) => t.name), NONE],
		nullable: false,
		instructions:
			"The one tool that carries out the request. Tools:\n" +
			usable.map((t) => `- ${t.name}: ${t.description}`).join("\n") +
			`\n- ${NONE}: the request matches no tool, is a question, or is unclear.`,
	};
	return { fields, args, usable };
}

export type Decision =
	| { kind: "none" }
	| { kind: "unsure"; name: string; confidence: number }
	| { kind: "missing"; name: string; missing: string[]; args: JsonObject }
	| { kind: "call"; name: string; args: JsonObject; confidence: number };

/** The chosen tool's name, or null when the answer is not a tool name. */
export const toolName = (answers: Answers): string | null => {
	const v = answers.tool?.value;
	return typeof v === "string" && v ? v : null;
};

/** `args` holds the accepted arguments, also when some required ones are missing. */
export function decide(answers: Answers, args: Record<string, ArgMap[]>, minConfidence: number): Decision {
	const name = toolName(answers);
	const confidence = answers.tool?.confidence ?? 0;
	if (!name || name === NONE) return { kind: "none" };
	if (confidence < minConfidence) return { kind: "unsure", name, confidence };
	const call: Call = { name, args: {} };
	fillArgs(call, args[name] ?? [], answers, minConfidence);
	const missing = (args[name] ?? []).filter((m) => m.required && !(m.arg in call.args)).map((m) => m.arg);
	if (missing.length) return { kind: "missing", name, missing, args: call.args };
	return { kind: "call", name, args: call.args, confidence };
}

// ---------------------------------------------------------------------------------------------
// Reports
// ---------------------------------------------------------------------------------------------

export function textOf(content: ToolResult["content"] | UserContent): string {
	if (typeof content === "string") return content;
	return (content ?? []).flatMap((block) => (block.type === "text" && "text" in block ? [String(block.text)] : [])).join("\n");
}
type UserContent = readonly { type: string; text?: string }[] | string | undefined;

/** A tool's text body parsed as a JSON object, or undefined when it is not one. */
export function parseBody(body: string): Record<string, unknown> | undefined {
	try {
		const parsed: unknown = JSON.parse(body);
		return isRecord(parsed) ? parsed : undefined;
	} catch {
		// Plain-text results are normal: there is simply no structured report.
		return undefined;
	}
}

/** Whether a result failed: an error, `{ ok: false }`, or a per-item status that is not ok. */
function judge(result: ToolResult): { failed: boolean; short: string } {
	const body = textOf(result.content);
	const report = parseBody(body);
	let short = body.replace(/\s+/g, " ").slice(0, 300);
	let failed = result.isError === true;
	if (report) {
		const bad = (Array.isArray(report.report) ? report.report : [])
			.filter((item) => isRecord(item) && item.status && item.status !== "confirmed" && item.status !== "ok")
			.map((item) => `${item.name ?? "item"}: ${item.status}`);
		if (report.ok === false) failed = true;
		if ("ok" in report || bad.length) {
			const error = report.error ? ` (${String(report.error).slice(0, 200)})` : "";
			short = [report.ok === false ? `failed${error}` : "ok", ...bad].join(", ");
		}
	}
	return { failed, short };
}

export const isFailure = (result: ToolResult): boolean => judge(result).failed;

/** One line per tool result. Recognises `{ ok: false }` and per-item `status` reports. */
export function summarize(results: ToolResult[]): string {
	return results
		.map((result) => {
			const { failed, short } = judge(result);
			return `${failed ? "✗" : "✓"} ${result.toolName}: ${short}`;
		})
		.join("\n");
}

// ---------------------------------------------------------------------------------------------
// Several commands in one message
// ---------------------------------------------------------------------------------------------

/** Words and marks that join commands. "puis"/"then" also mean the parts run in order. */
const JOINERS = /\s*(?:[,;:]|\b(?:et|and|puis|then|ensuite|also|aussi|plus)\b)\s*/i;
const ORDERED = /\b(?:puis|then|ensuite|after that|après)\b/i;

/** Conditions and lookups ("if the light is on…", "wherever it plays") depend on a read first: keep them whole. */
const CONDITIONAL =
	/(?<!\p{L})(?:si|if|when|quand|lorsque|whenever|wherever|where|là où|partout où|où|whatever|n'importe quel|qui (?:est|sont|joue)|that (?:is|are))(?!\p{L})/iu;
export const isConditional = (message: string) => CONDITIONAL.test(message);

/**
 * Cut a message into candidate parts. A part may be noise ("merci") or lack a verb or place;
 * the model drops noise and fills gaps from the full message.
 */
export function splitParts(message: string): string[] {
	if (isConditional(message)) return [message.trim()];
	const parts = message
		.trim()
		.replace(/[.!?]+$/, "")
		.split(JOINERS)
		.map((p) => p.trim())
		.filter((p) => p.length > 1);
	return parts.length ? parts : [message.trim()];
}

export const isOrdered = (message: string) => ORDERED.test(message);

export type Call = { name: string; args: JsonObject };
/** Identity of a call regardless of argument order, for dropping repeats. */
export const callKey = (call: Call) => JSON.stringify([call.name, Object.entries(call.args).sort()]);
export const formatCall = (c: Call) =>
	`${c.name}(${Object.entries(c.args)
		.map(([k, v]) => `${k}=${v}`)
		.join(", ")})`;

/** The text sent to the model for one part, with what helps it fill gaps. */
export function partState(input: { message: string; part?: string; languages: string; previous?: Call[] }): string {
	const { message, part, languages, previous } = input;
	const lines: string[] = [];
	if (previous?.length) lines.push(`Previous command, already done: ${previous.map(formatCall).join("; ")}`);
	const label = previous?.length ? "New request" : "Request";
	if (!part || part === message) {
		lines.push(`${label} from the user (${languages}): ${message}`);
	} else {
		lines.push(`Full request from the user (${languages}): ${message}`);
		lines.push(`Part to handle now: "${part}"`);
		lines.push("Answer for this part only. Take a missing verb, place or number from the rest of the full request.");
	}
	if (previous?.length) {
		lines.push(
			`Answer for the new request. When it is short or refers back ("aussi", "encore", "la", "same", a bare number), reuse the previous tool and arguments and change only what the new request says.`,
		);
	}
	return lines.join("\n");
}

/**
 * Fields that re-ask all of one tool's arguments, now that the tool is known; required enums and
 * booleans cannot be null. All arguments are asked together because they give each other context;
 * the caller keeps only the missing ones.
 */
export function refillFields(fields: Fields, call: Call, args: ArgMap[]): Fields {
	const out: Fields = {};
	for (const m of args) {
		const spec: FieldSpec = { ...fields[m.field] };
		spec.instructions = `Argument "${m.arg}" of the ${call.name} tool for this request.${String(spec.instructions ?? "")
			.split("otherwise null.")
			.pop()}`;
		if (m.required && (spec.type === "enum" || spec.type === "boolean")) spec.nullable = false;
		// A plain "the number written in the request" makes Clairic copy it; tool-specific wording
		// ("Volume level 0-60, only for action volume") often makes it return null.
		if (m.kind === "number")
			spec.instructions = `The number written in the request for ${m.arg}, e.g. 29 in "à 29" or "to 29". Null if none.`;
		out[m.field] = spec;
	}
	return out;
}

/** Arguments the call still needs: required ones, plus numbers when the part has a digit. */
export function missingArgs(call: Call, args: ArgMap[], part: string): string[] {
	const hasDigit = /\d/.test(part);
	return args.filter((m) => !(m.arg in call.args) && (m.required || (hasDigit && m.kind === "number"))).map((m) => m.arg);
}

export const complete = (call: Call, args: ArgMap[]) => args.every((m) => !m.required || m.arg in call.args);

/** Merge calls in message order, dropping exact duplicates. */
export function dedupe(calls: (Call | undefined)[]): Call[] {
	const seen = new Set<string>();
	return calls.filter((call): call is Call => {
		if (!call || seen.has(callKey(call))) return false;
		seen.add(callKey(call));
		return true;
	});
}

// ---------------------------------------------------------------------------------------------
// Context files
// ---------------------------------------------------------------------------------------------

/** Longest context text sent; every request carries it, so it costs tokens on each call. */
export const MAX_CONTEXT_CHARS = 12_000;

/** Where context files may come from. Paths should already be realpaths; `real` maps each file path. */
export type ContextScope = {
	/** Git root around the session folder, else the session folder. */
	root: string;
	/** Pi's agent folder: never sent. */
	agentDir: string;
	/** Home folder: a file directly in it, or above it, is never sent. */
	home: string;
	/** Realpath of a file path (identity by default). */
	real?: (path: string) => string;
};

/** True when `child` is `parent` or inside it. */
export function within(parent: string, child: string): boolean {
	const rel = relative(parent, child);
	return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

/**
 * Pi's `project_context` prompt section -> text for the model, or "".
 * Only files of the project are kept: inside `scope.root`, never inside the agent folder, and never in the
 * home folder itself or above it (e.g. ~/AGENTS.md may hold private details and must not go to the extraction API).
 * The cap keeps the innermost files first; a cut file ends with a visible marker.
 */
export function contextText(section: string | null | undefined, scope: ContextScope): string {
	const real = scope.real ?? ((p: string) => p);
	const root = resolve(scope.root);
	const files = [...(section ?? "").matchAll(/<project_instructions path="([^"]*)">[\s\S]*?<\/project_instructions>/g)]
		.map((m, i) => ({ i, path: real(resolve(root, m[1])), text: m[0] }))
		.filter(
			(f) =>
				f.path !== root &&
				within(root, f.path) &&
				!within(resolve(scope.agentDir), f.path) &&
				!within(dirname(f.path), resolve(scope.home)),
		);
	let left = MAX_CONTEXT_CHARS;
	const kept: { i: number; text: string }[] = [];
	for (const f of [...files].sort((x, y) => y.path.split(sep).length - x.path.split(sep).length || y.i - x.i)) {
		if (left <= 0) break;
		const text =
			f.text.length <= left ? f.text : `${f.text.slice(0, left)}\n[… cut: ${f.text.length - left} more characters of ${f.path} not sent]`;
		left -= f.text.length;
		kept.push({ i: f.i, text });
	}
	if (!kept.length) return "";
	const body = kept
		.sort((x, y) => x.i - y.i)
		.map((f) => f.text)
		.join("\n\n");
	return `Context from the user's instruction files (rooms, devices, names, habits). Use it to map the request to tools and arguments:\n${body}`;
}

// ---------------------------------------------------------------------------------------------
// Acting on results
// ---------------------------------------------------------------------------------------------

/** Tool results as short text for the model; long results are cut. */
export function resultText(result: ToolResult | undefined, max = 1500): string {
	const text = textOf(result?.content).replace(/\s+/g, " ").trim();
	return text.length > max ? `${text.slice(0, max)}…` : text;
}

/** The text sent after tools ran: the request, every call so far with its result, and the question. */
export function followState(input: { message: string; languages: string; done: { call: Call; result: ToolResult }[] }): string {
	return [
		`Request from the user (${input.languages}): ${input.message}`,
		"Done so far, with results:",
		...input.done.map((d) => `- ${formatCall(d.call)} → ${resultText(d.result)}`),
		"Choose the next action the request still needs, using these results. none when the request is complete.",
	].join("\n");
}
