/**
 * Pure logic: tool schemas -> extraction fields (Clairic field specs), and answers -> a decision.
 * No imports, so plain Node can test it.
 */

export const NONE = "none";
export type Json = any;
export type ArgMap = { field: string; arg: string; required: boolean; kind: string };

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

/** One JSON-schema property -> one Clairic field spec, or undefined when the type has no mapping. */
function toField(prop: Json, instructions: string): { spec: Json; kind: string } | undefined {
	const p = prop?.anyOf?.length === 1 ? prop.anyOf[0] : prop;
	const values =
		p?.enum ?? (Array.isArray(p?.anyOf) && p.anyOf.every((v: Json) => "const" in v) ? p.anyOf.map((v: Json) => v.const) : undefined);
	const desc = [instructions, p?.description].filter(Boolean).join(" ");
	if (values?.every((v: Json) => typeof v === "string")) return { kind: "enum", spec: { type: "enum", enum: values, instructions: desc } };
	if (p?.type === "boolean") return { kind: "boolean", spec: { type: "boolean", instructions: desc } };
	if (p?.type === "integer" || p?.type === "number") {
		const spec: Json = { type: "number", instructions: desc };
		if (p.type === "integer") spec.integer = true;
		if (typeof p.minimum === "number") spec.minimum = p.minimum;
		if (typeof p.maximum === "number") spec.maximum = p.maximum;
		return { kind: "number", spec };
	}
	if (p?.type === "string") return { kind: "text", spec: { type: "text", instructions: desc } };
	return undefined;
}

/** Whether the engine can fill every required argument of a tool with this parameter schema. */
export function mappable(parameters: unknown): boolean {
	const schema = parameters as Json;
	const required = new Set<string>(schema?.required ?? []);
	return Object.entries<Json>(schema?.properties ?? {}).every(([arg, prop]) => !required.has(arg) || toField(prop, "") !== undefined);
}

export function buildFields(tools: Tool[]) {
	const fields: Record<string, Json> = {};
	const args: Record<string, ArgMap[]> = {};
	const usable: Tool[] = [];
	for (const tool of tools) {
		const schema = tool.parameters as Json;
		const required = new Set<string>(schema?.required ?? []);
		const maps: ArgMap[] = [];
		let ok = true;
		for (const [arg, prop] of Object.entries<Json>(schema?.properties ?? {})) {
			const f = toField(
				prop,
				`Argument "${arg}" of tool "${tool.name}". Fill it only when the chosen tool is "${tool.name}"; otherwise null.${required.has(arg) ? "" : " Optional: null unless the request states it."}`,
			);
			if (!f) {
				if (required.has(arg)) ok = false;
				continue;
			}
			const name = fieldName(tool.name, arg);
			maps.push({ field: name, arg, required: required.has(arg), kind: f.kind });
			fields[name] = f.spec;
		}
		if (!ok) {
			for (const m of maps) delete fields[m.field];
			continue;
		}
		args[tool.name] = maps;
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

export function decide(answers: Json, args: Record<string, ArgMap[]>, minConfidence: number) {
	const t = answers.tool;
	const name: string | null = t?.value ?? null;
	const confidence: number = t?.confidence ?? 0;
	if (!name || name === NONE) return { kind: "none" as const };
	if (confidence < minConfidence) return { kind: "unsure" as const, name, confidence };
	const out: Record<string, Json> = {};
	const missing: string[] = [];
	for (const m of args[name] ?? []) {
		const a = answers[m.field];
		const v = a?.value;
		if (v === null || v === undefined || (typeof a?.confidence === "number" && a.confidence < minConfidence)) {
			if (m.required) missing.push(m.arg);
			continue;
		}
		out[m.arg] = v;
	}
	if (missing.length) return { kind: "missing" as const, name, missing };
	return { kind: "call" as const, name, args: out, confidence };
}

// ---------------------------------------------------------------------------------------------
// Reports
// ---------------------------------------------------------------------------------------------

export function textOf(content: Json): string {
	if (typeof content === "string") return content;
	return (content ?? []).flatMap((b: Json) => (b.type === "text" ? [b.text] : [])).join("\n");
}

/** One line per tool result. Recognises `{ ok: false }` and per-item `status` reports. */
export function summarize(results: Json[]): string {
	return results
		.map((r) => {
			const body = textOf(r.content);
			let short = body.replace(/\s+/g, " ").slice(0, 300);
			let failed = r.isError === true;
			try {
				const v = JSON.parse(body);
				if (v && typeof v === "object" && !Array.isArray(v)) {
					const bad = (Array.isArray(v.report) ? v.report : [])
						.filter((d: Json) => d?.status && d.status !== "confirmed" && d.status !== "ok")
						.map((d: Json) => `${d.name ?? "item"}: ${d.status}`);
					if (v.ok === false) failed = true;
					if ("ok" in v || bad.length)
						short = [v.ok === false ? `failed${v.error ? ` (${String(v.error).slice(0, 200)})` : ""}` : "ok", ...bad].join(", ");
				}
			} catch {}
			return `${failed ? "✗" : "✓"} ${r.toolName}: ${short}`;
		})
		.join("\n");
}

// ---------------------------------------------------------------------------------------------
// Several commands in one message
// ---------------------------------------------------------------------------------------------

/** Words and marks that join commands. "puis"/"then" also mean the parts run in order. */
const JOINERS = /\s*(?:[,;:]|\b(?:et|and|puis|then|ensuite|also|aussi|plus)\b)\s*/i;
const ORDERED = /\b(?:puis|then|ensuite|after that|après)\b/i;

/**
 * Cut a message into candidate parts. A part may be noise ("merci") or lack a verb or place;
 * the model drops noise and fills gaps from the full message.
 */
/** Conditions and lookups ("if the light is on…", "wherever it plays") depend on a read first: keep them whole. */
const CONDITIONAL =
	/(?<!\p{L})(?:si|if|when|quand|lorsque|whenever|wherever|where|là où|partout où|où|whatever|n'importe quel|qui (?:est|sont|joue)|that (?:is|are))(?!\p{L})/iu;
export const isConditional = (message: string) => CONDITIONAL.test(message);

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

export type Call = { name: string; args: Record<string, Json> };
export const formatCall = (c: Call) =>
	`${c.name}(${Object.entries(c.args)
		.map(([k, v]) => `${k}=${v}`)
		.join(", ")})`;

/** The text sent to the model for one part, with what helps it fill gaps. */
export function partState(o: { message: string; part?: string; languages: string; previous?: Call[] }): string {
	const lines: string[] = [];
	if (o.previous?.length) lines.push(`Previous command, already done: ${o.previous.map(formatCall).join("; ")}`);
	const label = o.previous?.length ? "New request" : "Request";
	if (!o.part || o.part === o.message) {
		lines.push(`${label} from the user (${o.languages}): ${o.message}`);
	} else {
		lines.push(`Full request from the user (${o.languages}): ${o.message}`);
		lines.push(`Part to handle now: "${o.part}"`);
		lines.push("Answer for this part only. Take a missing verb, place or number from the rest of the full request.");
	}
	if (o.previous?.length) {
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
export function refillFields(fields: Record<string, Json>, call: Call, args: ArgMap[], _missing: string[]): Record<string, Json> {
	const out: Record<string, Json> = {};
	for (const m of args) {
		const spec = { ...fields[m.field] };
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
	return calls.filter(
		(c): c is Call =>
			!!c &&
			!seen.has(JSON.stringify([c.name, Object.entries(c.args).sort()])) &&
			!!seen.add(JSON.stringify([c.name, Object.entries(c.args).sort()])),
	);
}

// ---------------------------------------------------------------------------------------------
// Acting on results
// ---------------------------------------------------------------------------------------------

/** Tool results as short text for the model; long results are cut. */
export function resultText(result: Json, max = 1500): string {
	const t = textOf(result?.content).replace(/\s+/g, " ").trim();
	return t.length > max ? `${t.slice(0, max)}…` : t;
}

/** The text sent after tools ran: the request, every call so far with its result, and the question. */
export function followState(o: { message: string; languages: string; done: { call: Call; result: Json }[] }): string {
	return [
		`Request from the user (${o.languages}): ${o.message}`,
		"Done so far, with results:",
		...o.done.map((d) => `- ${formatCall(d.call)} → ${resultText(d.result)}`),
		"Choose the next action the request still needs, using these results. none when the request is complete.",
	].join("\n");
}
