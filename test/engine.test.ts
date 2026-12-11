// Engine: schema mapping, decisions and reports. Run: npm test

import assert from "node:assert/strict";
import { test } from "node:test";
import { requestTimeoutMs } from "../src/config.ts";
import { buildFields, decide, isFailure, mappable, summarize } from "../src/engine.ts";
import { decodePlan, encodePlan } from "../src/plan.ts";

const tools: any[] = [
	{
		name: "lights",
		description: "L",
		parameters: {
			type: "object",
			required: ["room", "on"],
			properties: {
				room: { anyOf: [{ const: "salon" }, { const: "chambre" }] },
				on: { type: "boolean" },
				brightness: { type: "integer", minimum: 1, maximum: 100 },
			},
		},
	},
	{
		name: "speaker",
		description: "S",
		parameters: { type: "object", required: ["speaker"], properties: { speaker: { type: "string", enum: ["salon"] } } },
	},
	{ name: "weird", description: "W", parameters: { type: "object", required: ["blob"], properties: { blob: { type: "array" } } } },
];

test("maps enum, boolean and bounded integer to Clairic fields", () => {
	const { fields } = buildFields(tools);
	assert.deepEqual(fields["lights.room"].enum, ["salon", "chambre"]);
	assert.equal(fields["lights.on"].type, "boolean");
	assert.deepEqual(
		[fields["lights.brightness"].integer, fields["lights.brightness"].minimum, fields["lights.brightness"].maximum],
		[true, 1, 100],
	);
	assert.equal(fields["speaker.speaker"].type, "enum");
});

test("drops a tool whose required argument has no mapping, keeps none", () => {
	const { fields, usable } = buildFields(tools);
	assert.deepEqual(
		usable.map((t) => t.name),
		["lights", "speaker"],
	);
	assert.deepEqual(fields.tool.enum, ["lights", "speaker", "none"]);
	assert.equal(fields.tool.nullable, false);
	assert.ok(!Object.keys(fields).some((k) => k.startsWith("weird")));
});

const { args } = buildFields(tools);
const a = (v: any, confidence = 0.99) => ({ value: v, confidence });

test("calls the tool with only its own non-null arguments", () => {
	const d: any = decide(
		{ tool: a("lights"), "lights.room": a("salon"), "lights.on": a(false), "lights.brightness": a(null), "speaker.speaker": a("salon") },
		args,
		0.6,
	);
	assert.deepEqual(d, { kind: "call", name: "lights", args: { room: "salon", on: false }, confidence: 0.99 });
});

test("keeps false and 0 values", () => {
	const d: any = decide({ tool: a("lights"), "lights.room": a("chambre"), "lights.on": a(false) }, args, 0.6);
	assert.equal(d.args.on, false);
});

test("none, low confidence, and missing required args never call", () => {
	assert.equal(decide({ tool: a("none") }, args, 0.6).kind, "none");
	assert.equal(decide({ tool: a("lights", 0.4), "lights.room": a("salon"), "lights.on": a(true) }, args, 0.6).kind, "unsure");
	assert.deepEqual(decide({ tool: a("lights"), "lights.room": a(null), "lights.on": a(true) }, args, 0.6), {
		kind: "missing",
		name: "lights",
		missing: ["room"],
		args: { on: true },
	});
	assert.deepEqual((decide({ tool: a("lights"), "lights.room": a("salon", 0.3), "lights.on": a(true) }, args, 0.6) as any).missing, [
		"room",
	]);
});

test("mappable is false only when a required argument has no field type", () => {
	assert.equal(mappable(tools[0].parameters), true);
	assert.equal(mappable(tools[2].parameters), false);
	assert.equal(mappable({ type: "object", properties: { x: { type: "array" } } }), true);
});

test("summarize marks failures from isError, ok:false and per-item status", () => {
	const r = (toolName: string, body: unknown, isError = false) => ({
		toolName,
		isError,
		content: [{ type: "text", text: typeof body === "string" ? body : JSON.stringify(body) }],
	});
	assert.equal(summarize([r("speaker", { ok: true, volume: 20 })]), "✓ speaker: ok");
	assert.equal(summarize([r("speaker", { ok: false, error: "boom" })]), "✗ speaker: failed (boom)");
	assert.equal(
		summarize([
			r("lights", {
				ok: false,
				report: [
					{ name: "Lamp", status: "unconfirmed" },
					{ name: "B", status: "confirmed" },
				],
			}),
		]),
		"✗ lights: failed, Lamp: unconfirmed",
	);
	assert.equal(summarize([r("x", "plain text", true)]), "✗ x: plain text");
});

import { complete, dedupe, isConditional, isOrdered, missingArgs, partState, refillFields, splitParts } from "../src/engine.ts";

test("splitParts cuts on joiners and keeps one part for a single command", () => {
	assert.deepEqual(splitParts("éteins le salon et mets la musique pour dormir."), ["éteins le salon", "mets la musique pour dormir"]);
	assert.deepEqual(splitParts("lights off in the kitchen then skip the song, thanks"), [
		"lights off in the kitchen",
		"skip the song",
		"thanks",
	]);
	assert.deepEqual(splitParts("éteins la chambre"), ["éteins la chambre"]);
	assert.equal(isOrdered("allume la cuisine, puis éteins le salon"), true);
	assert.equal(isOrdered("allume la cuisine et le salon"), false);
});

test("partState gives the full request around a part, and the previous call for follow-ups", () => {
	const s = partState({ message: "allume la chambre et le salon", part: "le salon", languages: "French or English" });
	assert.match(s, /Full request from the user \(French or English\): allume la chambre et le salon\nPart to handle now: "le salon"/);
	assert.equal(partState({ message: "éteins tout", languages: "English" }), "Request from the user (English): éteins tout");
	const f = partState({
		message: "et la cuisine aussi",
		languages: "French",
		previous: [{ name: "lights", args: { room: "salon", on: false } }],
	});
	assert.match(f, /^Previous command, already done: lights\(room=salon, on=false\)\nNew request/);
});

test("refill asks only for missing arguments, required enums non-null", () => {
	const { fields, args } = buildFields(tools);
	const call = { name: "lights", args: { on: true } };
	assert.deepEqual(missingArgs(call, args.lights, "allume le salon"), ["room"]);
	assert.deepEqual(missingArgs(call, args.lights, "allume le salon à 30%"), ["room", "brightness"]);
	const r = refillFields(fields, call, args.lights);
	assert.deepEqual(Object.keys(r), ["lights.room", "lights.on", "lights.brightness"]);
	assert.equal(r["lights.room"].nullable, false);
	assert.equal(complete(call, args.lights), false);
	assert.equal(complete({ name: "lights", args: { room: "salon", on: true } }, args.lights), true);
});

test("dedupe keeps order and drops exact repeats", () => {
	const a = { name: "speaker", args: { speaker: "salon", action: "next" } };
	assert.deepEqual(dedupe([a, undefined, { ...a, args: { action: "next", speaker: "salon" } }]), [a]);
});

test("conditional messages stay whole", () => {
	assert.deepEqual(splitParts("si la cuisine est éteinte, allume-la"), ["si la cuisine est éteinte, allume-la"]);
	assert.deepEqual(splitParts("pause whatever is playing and turn on the kitchen"), ["pause whatever is playing and turn on the kitchen"]);
	assert.deepEqual(splitParts("allume la cuisine et le salon"), ["allume la cuisine", "le salon"]);
});

test("conditional detection works next to accented letters", () => {
	assert.equal(isConditional("chanson suivante là où la musique joue"), true);
	assert.equal(isConditional("allume la cuisine"), false);
	assert.equal(isConditional("mets la musique au salon"), false);
});

test("isFailure agrees with summarize", () => {
	const r = (body: unknown, isError = false) => ({ toolName: "t", isError, content: [{ type: "text", text: JSON.stringify(body) }] });
	assert.equal(isFailure(r({ ok: true })), false);
	assert.equal(isFailure(r({ ok: false })), true);
	assert.equal(isFailure(r({ report: [{ name: "x", status: "unconfirmed" }] })), false);
	assert.equal(isFailure({ toolName: "t", isError: true, content: "boom" }), true);
});

test("PI_INSTINCT_TIMEOUT_MS falls back to 10000 when invalid", () => {
	assert.equal(requestTimeoutMs("2500"), 2500);
	for (const bad of [undefined, "", "abc", "0", "-5", "Infinity"]) assert.equal(requestTimeoutMs(bad), 10_000);
});

test("a plan with the wrong shape in the transcript is ignored", () => {
	const plan = { pending: [{ name: "lights", args: { room: "salon" } }], ordered: true, skipped: ["x"] };
	assert.deepEqual(decodePlan(encodePlan(plan)), plan);
	assert.equal(decodePlan("instinct-plan:{not json"), undefined);
	assert.equal(decodePlan('instinct-plan:{"pending":"x","ordered":true,"skipped":[]}'), undefined);
	assert.equal(decodePlan('instinct-plan:{"pending":[{"name":1}],"ordered":true,"skipped":[]}'), undefined);
	assert.equal(decodePlan("other thinking"), undefined);
});

import { contextText, MAX_CONTEXT_CHARS } from "../src/engine.ts";

const file = (path: string, body: string) => `<project_instructions path="${path}">\n${body}\n</project_instructions>`;
const wrap = (...files: string[]) =>
	`<project_context>\nProject-specific instructions and guidelines:\n\n${files.join("\n\n")}\n</project_context>`;

test("contextText sends only files inside the project, not global or ancestor files", () => {
	const section = wrap(
		file("/home/u/.pi/agent/AGENTS.md", "GLOBAL secret"),
		file("/home/u/AGENTS.md", "ANCESTOR me@example.com"),
		file("/home/u/house/AGENTS.md", "Rooms: salon, chambre"),
		file("/home/u/house/sub/CLAUDE.md", "Playlists: jazz"),
	);
	const sc = (root: string) => ({ root, agentDir: "/home/u/.pi/agent", home: "/home/u" });
	const t = contextText(section, sc("/home/u/house"));
	assert.match(t, /^Context from the user's instruction files/);
	assert.match(t, /<project_instructions path="\/home\/u\/house\/AGENTS.md">\nRooms: salon, chambre/);
	assert.match(t, /Playlists: jazz/);
	assert.doesNotMatch(t, /GLOBAL|ANCESTOR|project_context|Project-specific/);
	assert.ok(t.indexOf("Rooms") < t.indexOf("Playlists"), "keeps Pi's order");
	assert.equal(contextText(section, sc("/elsewhere")), "");
	assert.equal(contextText(section, sc("/home/u/housex")), "");
	assert.equal(contextText(undefined, sc("/")), "");
	assert.equal(contextText(wrap(), sc("/home/u/house")), "");
});

test("contextText caps the length keeping the innermost project file and marks the cut", () => {
	const big = "x".repeat(MAX_CONTEXT_CHARS);
	const section = wrap(
		file("/home/u/AGENTS.md", "ANCESTOR"),
		file("/p/AGENTS.md", `ROOT ${big}`),
		file("/p/inner/AGENTS.md", "INNER rooms"),
	);
	const t = contextText(section, { root: "/p", agentDir: "/home/u/.pi/agent", home: "/home/u" });
	assert.match(t, /INNER rooms/);
	assert.match(t, /ROOT x/);
	assert.match(t, /\[… cut: \d+ more characters of \/p\/AGENTS.md not sent\]/);
	assert.doesNotMatch(t, /ANCESTOR/);
	assert.ok(t.length < MAX_CONTEXT_CHARS + 300);
});

test("contextText never sends home-folder or agent-dir files, even inside the scope", () => {
	const section = wrap(
		file("/home/u/.pi/agent/AGENTS.md", "GLOBAL"),
		file("/home/u/AGENTS.md", "HOMEFILE"),
		file("/AGENTS.md", "ABOVE"),
		file("/home/u/house/AGENTS.md", "Rooms"),
	);
	const t = contextText(section, { root: "/", agentDir: "/home/u/.pi/agent", home: "/home/u" });
	assert.match(t, /Rooms/);
	assert.doesNotMatch(t, /GLOBAL|HOMEFILE|ABOVE/);
	assert.equal(contextText(wrap(file("/home/u/AGENTS.md", "H")), { root: "/home/u", agentDir: "/x", home: "/home/u" }), "");
	assert.equal(contextText(wrap(file("/p/..x/AGENTS.md", "DOTS")), { root: "/p", agentDir: "/x", home: "/h" }).includes("DOTS"), true);
});
