// Engine: schema mapping, decisions and reports. Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildFields, decide, mappable, summarize } from "../src/engine.ts";

const tools: any[] = [
	{ name: "lights", description: "L", parameters: { type: "object", required: ["room", "on"], properties: {
		room: { anyOf: [{ const: "salon" }, { const: "chambre" }] }, on: { type: "boolean" }, brightness: { type: "integer", minimum: 1, maximum: 100 } } } },
	{ name: "speaker", description: "S", parameters: { type: "object", required: ["speaker"], properties: { speaker: { type: "string", enum: ["salon"] } } } },
	{ name: "weird", description: "W", parameters: { type: "object", required: ["blob"], properties: { blob: { type: "array" } } } },
];

test("maps enum, boolean and bounded integer to Clairic fields", () => {
	const { fields } = buildFields(tools);
	assert.deepEqual(fields["lights.room"].enum, ["salon", "chambre"]);
	assert.equal(fields["lights.on"].type, "boolean");
	assert.deepEqual([fields["lights.brightness"].integer, fields["lights.brightness"].minimum, fields["lights.brightness"].maximum], [true, 1, 100]);
	assert.equal(fields["speaker.speaker"].type, "enum");
});

test("drops a tool whose required argument has no mapping, keeps none", () => {
	const { fields, usable } = buildFields(tools);
	assert.deepEqual(usable.map((t) => t.name), ["lights", "speaker"]);
	assert.deepEqual(fields.tool.enum, ["lights", "speaker", "none"]);
	assert.equal(fields.tool.nullable, false);
	assert.ok(!Object.keys(fields).some((k) => k.startsWith("weird")));
});

const { args } = buildFields(tools);
const a = (v: any, confidence = 0.99) => ({ value: v, confidence });

test("calls the tool with only its own non-null arguments", () => {
	const d: any = decide({ tool: a("lights"), "lights.room": a("salon"), "lights.on": a(false), "lights.brightness": a(null), "speaker.speaker": a("salon") }, args, 0.6);
	assert.deepEqual(d, { kind: "call", name: "lights", args: { room: "salon", on: false }, confidence: 0.99 });
});

test("keeps false and 0 values", () => {
	const d: any = decide({ tool: a("lights"), "lights.room": a("chambre"), "lights.on": a(false) }, args, 0.6);
	assert.equal(d.args.on, false);
});

test("none, low confidence, and missing required args never call", () => {
	assert.equal(decide({ tool: a("none") }, args, 0.6).kind, "none");
	assert.equal(decide({ tool: a("lights", 0.4), "lights.room": a("salon"), "lights.on": a(true) }, args, 0.6).kind, "unsure");
	assert.deepEqual(decide({ tool: a("lights"), "lights.room": a(null), "lights.on": a(true) }, args, 0.6), { kind: "missing", name: "lights", missing: ["room"] });
	assert.deepEqual((decide({ tool: a("lights"), "lights.room": a("salon", 0.3), "lights.on": a(true) }, args, 0.6) as any).missing, ["room"]);
});

test("mappable is false only when a required argument has no field type", () => {
	assert.equal(mappable(tools[0].parameters), true);
	assert.equal(mappable(tools[2].parameters), false);
	assert.equal(mappable({ type: "object", properties: { x: { type: "array" } } }), true);
});

test("summarize marks failures from isError, ok:false and per-item status", () => {
	const r = (toolName: string, body: unknown, isError = false) => ({ toolName, isError, content: [{ type: "text", text: typeof body === "string" ? body : JSON.stringify(body) }] });
	assert.equal(summarize([r("speaker", { ok: true, volume: 20 })]), "✓ speaker: ok");
	assert.equal(summarize([r("speaker", { ok: false, error: "boom" })]), "✗ speaker: failed (boom)");
	assert.equal(summarize([r("lights", { ok: false, report: [{ name: "Lamp", status: "unconfirmed" }, { name: "B", status: "confirmed" }] })]), "✗ lights: failed, Lamp: unconfirmed");
	assert.equal(summarize([r("x", "plain text", true)]), "✗ x: plain text");
});
