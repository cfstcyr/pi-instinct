// Config: project file overrides global, env overrides both.

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { loadConfig, saveTools, writableFile } from "../src/config.ts";

const home = mkdtempSync(path.join(tmpdir(), "instinct-"));
const proj = mkdtempSync(path.join(tmpdir(), "instinct-proj-"));
process.env.PI_CODING_AGENT_DIR = home;

test("defaults: no tools, 0.6", () => {
	assert.deepEqual(loadConfig(proj), {
		tools: [],
		minConfidence: 0.6,
		languages: "French or English",
		contextFiles: true,
		dryRun: false,
		debug: false,
	});
	assert.equal(writableFile(proj), path.join(home, "instinct.json"));
});

test("global, then project, then env", () => {
	writeFileSync(path.join(home, "instinct.json"), JSON.stringify({ tools: ["a"], minConfidence: 0.8 }));
	assert.deepEqual(loadConfig(proj).tools, ["a"]);
	mkdirSync(path.join(proj, ".pi"));
	writeFileSync(path.join(proj, ".pi/instinct.json"), JSON.stringify({ tools: ["b"] }));
	assert.deepEqual(loadConfig(proj).tools, ["b"]);
	assert.equal(loadConfig(proj).minConfidence, 0.8);
	assert.equal(writableFile(proj), path.join(proj, ".pi/instinct.json"));
	process.env.PI_INSTINCT_TOOLS = "c, d";
	assert.deepEqual(loadConfig(proj).tools, ["c", "d"]);
	delete process.env.PI_INSTINCT_TOOLS;
	process.env.PI_INSTINCT_CONTEXT_FILES = "0";
	assert.equal(loadConfig(proj).contextFiles, false);
	delete process.env.PI_INSTINCT_CONTEXT_FILES;
});

test("saveTools keeps other settings", () => {
	saveTools(path.join(home, "instinct.json"), ["x"]);
	assert.deepEqual(JSON.parse(readFileSync(path.join(home, "instinct.json"), "utf8")), { tools: ["x"], minConfidence: 0.8 });
});

test("invalid JSON names the file", () => {
	writeFileSync(path.join(proj, ".pi/instinct.json"), "{nope");
	assert.throws(() => loadConfig(proj), /instinct\.json is not valid JSON/);
});
