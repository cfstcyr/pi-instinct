// Turn flow through real Pi: parallel parts, ordered steps, retry once, stop after a failed step.
// Uses a fake Clairic and a fake tool; needs `pi` on PATH. Run: npm test

import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";

const root = path.resolve(import.meta.dirname, "..");
const fixtures = path.join(import.meta.dirname, "fixtures");
let server: any,
	port = 0,
	home = "",
	proj = "";
const hasPi = (() => {
	try {
		execFileSync("pi", ["--version"]);
		return true;
	} catch {
		return false;
	}
})();

before(async () => {
	if (!hasPi) return;
	home = mkdtempSync(path.join(tmpdir(), "instinct-home-"));
	proj = mkdtempSync(path.join(tmpdir(), "instinct-flow-"));
	server = spawn(process.execPath, [path.join(fixtures, "fake-clairic.mjs")], {
		env: { ...process.env, FAKE_LOG_STATE: path.join(proj, "states.log") },
	});
	port = await new Promise((r) => server.stdout.once("data", (d: Buffer) => r(Number(String(d).trim()))));
	cpSync(path.join(fixtures, "flow"), proj, { recursive: true });
	writeFileSync(path.join(proj, "AGENTS.md"), "The reading lamp is called alpha.\n");
});
after(() => server?.kill());

function run(message: string) {
	const log = path.join(proj, `log-${Math.random().toString(36).slice(2)}`);
	writeFileSync(log, "");
	const out = execFileSync("pi", ["--no-session", "-e", root, "--approve", "--model", "instinct/clairic", "-p", message], {
		cwd: proj,
		input: "",
		encoding: "utf8",
		timeout: 60000,
		env: {
			...process.env,
			PI_CODING_AGENT_DIR: home,
			CLOUDFLARE_API_KEY: "x",
			CLOUDFLARE_ACCOUNT_ID: "acc",
			PI_INSTINCT_CF_RUN_BASE: `http://127.0.0.1:${port}/acc`,
			DEVICE_LOG: log,
		},
	});
	return { reply: out.trim(), calls: readFileSync(log, "utf8").trim().split("\n").filter(Boolean) };
}

test("one message, several parts: all calls run", { skip: !hasPi }, () => {
	const r = run("turn on alpha and beta, thanks");
	assert.deepEqual(r.calls.sort(), ["alpha=true", "beta=true"]);
	assert.match(r.reply, /✓ device: ok\n✓ device: ok/);
});

test("a failing call is retried once", { skip: !hasPi }, () => {
	const r = run("turn on flaky");
	assert.deepEqual(r.calls, ["flaky=true", "flaky=true"]);
	assert.match(r.reply, /✓ device: ok \(after 2 tries\)/);
});

test("ordered steps stop after a step that still fails", { skip: !hasPi }, () => {
	const r = run("turn on broken then turn on gamma");
	assert.deepEqual(r.calls, ["broken=true", "broken=true"]);
	assert.match(r.reply, /✗ device: failed \(device did not answer\) \(after 2 tries\)/);
	assert.match(r.reply, /device\(name=gamma, on=true\): skipped, an earlier step failed/);
});

test("ordered steps run one after the other", { skip: !hasPi }, () => {
	const r = run("turn off alpha then turn on beta");
	assert.deepEqual(r.calls, ["alpha=false", "beta=true"]);
});

test("nothing to do", { skip: !hasPi }, () => {
	assert.match(run("what time is it").reply, /No tool matches/);
});

test("a follow-up sees the previous call", { skip: !hasPi }, () => {
	const sess = path.join(proj, "sessions");
	const go = (m: string) =>
		execFileSync("pi", ["--session-dir", sess, "--continue", "-e", root, "--approve", "--model", "instinct/clairic", "-p", m], {
			cwd: proj,
			input: "",
			encoding: "utf8",
			timeout: 60000,
			env: {
				...process.env,
				PI_CODING_AGENT_DIR: home,
				CLOUDFLARE_API_KEY: "x",
				CLOUDFLARE_ACCOUNT_ID: "acc",
				PI_INSTINCT_CF_RUN_BASE: `http://127.0.0.1:${port}/acc`,
				DEVICE_LOG: path.join(proj, "fu.log"),
			},
		});
	go("turn on alpha");
	go("and gamma too");
	const states = readFileSync(path.join(proj, "states.log"), "utf8");
	assert.match(states, /Previous command, already done: device\(name=alpha, on=true\)\nNew request from the user \([^)]*\): and gamma too/);
});

test("AGENTS.md reaches the model", { skip: !hasPi }, () => {
	run("turn on alpha");
	const states = readFileSync(path.join(proj, "states.log"), "utf8");
	assert.match(states, /Context from the user's instruction files[\s\S]*The reading lamp is called alpha\.[\s\S]*Request from the user/);
});
