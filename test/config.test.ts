// Config: project file overrides global, env overrides both.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { loadConfig, saveTools, writableFile } from "../src/config.ts";

const home = mkdtempSync(path.join(tmpdir(), "intent-"));
const proj = mkdtempSync(path.join(tmpdir(), "intent-proj-"));
process.env.PI_CODING_AGENT_DIR = home;

test("defaults: no tools, 0.6", () => {
	assert.deepEqual(loadConfig(proj), { tools: [], minConfidence: 0.6, languages: "French or English", dryRun: false, debug: false });
	assert.equal(writableFile(proj), path.join(home, "intent.json"));
});

test("global, then project, then env", () => {
	writeFileSync(path.join(home, "intent.json"), JSON.stringify({ tools: ["a"], minConfidence: 0.8 }));
	assert.deepEqual(loadConfig(proj).tools, ["a"]);
	mkdirSync(path.join(proj, ".pi"));
	writeFileSync(path.join(proj, ".pi/intent.json"), JSON.stringify({ tools: ["b"] }));
	assert.deepEqual(loadConfig(proj).tools, ["b"]);
	assert.equal(loadConfig(proj).minConfidence, 0.8);
	assert.equal(writableFile(proj), path.join(proj, ".pi/intent.json"));
	process.env.PI_INTENT_TOOLS = "c, d";
	assert.deepEqual(loadConfig(proj).tools, ["c", "d"]);
	delete process.env.PI_INTENT_TOOLS;
});

test("saveTools keeps other settings", () => {
	saveTools(path.join(home, "intent.json"), ["x"]);
	assert.deepEqual(JSON.parse(readFileSync(path.join(home, "intent.json"), "utf8")), { tools: ["x"], minConfidence: 0.8 });
});

test("invalid JSON names the file", () => {
	writeFileSync(path.join(proj, ".pi/intent.json"), "{nope");
	assert.throws(() => loadConfig(proj), /intent\.json is not valid JSON/);
});
