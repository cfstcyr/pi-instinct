// Config: project file overrides global, env overrides both.

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { contextScope, loadConfig, saveTools, writableFile } from "../src/config.ts";
import { contextText } from "../src/engine.ts";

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

const block = (p: string, body: string) => `<project_instructions path="${p}">\n${body}\n</project_instructions>`;

test("contextScope: cwd = home sends nothing from home or the agent dir", () => {
	const fakeHome = mkdtempSync(path.join(tmpdir(), "instinct-home-"));
	const agent = path.join(fakeHome, ".pi", "agent");
	mkdirSync(agent, { recursive: true });
	mkdirSync(path.join(fakeHome, ".git"));
	const saved = [process.env.HOME, process.env.PI_CODING_AGENT_DIR];
	process.env.HOME = fakeHome;
	delete process.env.PI_CODING_AGENT_DIR;
	try {
		const section = [block(path.join(agent, "AGENTS.md"), "GLOBAL"), block(path.join(fakeHome, "AGENTS.md"), "HOMEFILE")].join("\n");
		assert.equal(contextText(section, contextScope(fakeHome)), "");
		mkdirSync(path.join(fakeHome, "house"));
		const t = contextText(
			`${section}\n${block(path.join(fakeHome, "house", "AGENTS.md"), "Rooms")}`,
			contextScope(path.join(fakeHome, "house")),
		);
		assert.match(t, /Rooms/);
		assert.doesNotMatch(t, /GLOBAL|HOMEFILE/);
	} finally {
		process.env.HOME = saved[0];
		process.env.PI_CODING_AGENT_DIR = saved[1];
	}
});

test("contextScope: subfolder of a git repo sends the root file; agent dir inside the repo is skipped", () => {
	const repo = mkdtempSync(path.join(tmpdir(), "instinct-repo-"));
	writeFileSync(path.join(repo, ".git"), "gitdir: elsewhere\n");
	mkdirSync(path.join(repo, "sub"));
	mkdirSync(path.join(repo, "agent"));
	const saved = process.env.PI_CODING_AGENT_DIR;
	process.env.PI_CODING_AGENT_DIR = path.join(repo, "agent");
	try {
		const scope = contextScope(path.join(repo, "sub"));
		const t = contextText(
			[block(path.join(repo, "AGENTS.md"), "ROOTFILE"), block(path.join(repo, "agent", "AGENTS.md"), "GLOBAL")].join("\n"),
			scope,
		);
		assert.match(t, /ROOTFILE/);
		assert.doesNotMatch(t, /GLOBAL/);
	} finally {
		process.env.PI_CODING_AGENT_DIR = saved;
	}
});

test("contextScope: no git root means scope = cwd", () => {
	const dir = mkdtempSync(path.join(tmpdir(), "instinct-nogit-"));
	mkdirSync(path.join(dir, "sub"));
	const scope = contextScope(path.join(dir, "sub"));
	assert.equal(scope.root, path.join(scope.real(dir), "sub"));
	const t = contextText([block(path.join(dir, "AGENTS.md"), "PARENT"), block(path.join(dir, "sub", "AGENTS.md"), "OWN")].join("\n"), scope);
	assert.match(t, /OWN/);
	assert.doesNotMatch(t, /PARENT/);
});
