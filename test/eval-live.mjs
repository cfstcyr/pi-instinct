#!/usr/bin/env node
// Conditional eval: runs each case for real through Pi, against a simulated house (test/fixtures/house),
// so reads and follow-up rounds happen as in use but no device is touched.
// Usage: node test/eval-live.mjs [clairic|clairic-flash] [conditional|conditional-holdout|...] [--reps N]
import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const argv = process.argv.slice(2);
const [model = "clairic", set = "conditional"] = argv.filter((a, i) => !a.startsWith("--") && !argv[i - 1]?.startsWith("--"));
const reps = Number(argv.includes("--reps") ? argv[argv.indexOf("--reps") + 1] : 1);
const root = path.resolve(import.meta.dirname, "..");
const house = path.join(import.meta.dirname, "fixtures/house");
const cases = JSON.parse(readFileSync(new URL(`./eval/${set}.json`, import.meta.url))).flatMap((c) => Array(reps).fill(c));
const tmp = mkdtempSync(path.join(tmpdir(), "instinct-eval-"));
const run = (c, i) =>
	new Promise((res) => {
		const log = path.join(tmp, `${i}.log`);
		const t = Date.now();
		const p = execFile(
			"pi",
			["--no-session", "-e", root, "--approve", "--model", `instinct/${model}`, "-p", c.q],
			{ cwd: house, timeout: 120000, env: { ...process.env, HOUSE_WORLD: JSON.stringify(c.world ?? {}), HOUSE_LOG: log } },
			(e, out) => {
				const calls = existsSync(log)
					? readFileSync(log, "utf8")
							.trim()
							.split("\n")
							.filter(Boolean)
							.map((l) => JSON.parse(l))
					: [];
				res({ calls, reply: (out || "").trim(), error: e ? "error" : null, ms: Date.now() - t });
			},
		);
		p.stdin.end();
	});
const key = (calls) =>
	calls
		.map(([n, a]) => JSON.stringify([n, Object.entries(a).sort()]))
		.sort()
		.join("|");
const rows = [];
for (let i = 0; i < cases.length; i += 6)
	rows.push(
		...(await Promise.all(
			cases.slice(i, i + 6).map(async (c, j) => {
				const r = await run(c, i + j);
				return { ...c, got: r.calls, reply: r.reply, pass: !r.error && key(r.calls) === key(c.calls), ms: r.ms };
			}),
		)),
	);
const ok = rows.filter((r) => r.pass).length;
for (const r of rows)
	console.log(
		`${r.pass ? "PASS" : "FAIL"} ${String(r.ms).padStart(5)}ms  ${r.q}  →  ${r.got.map(([n, a]) => `${n}${JSON.stringify(a)}`).join(" + ") || "no action"}${r.pass ? "" : `   | ${r.reply.replace(/\n/g, " / ").slice(0, 160)}`}`,
	);
console.log(`\n${set} ${model}: ${ok}/${rows.length} passed, median ${rows.map((r) => r.ms).sort((a, b) => a - b)[rows.length >> 1]} ms`);
writeFileSync(
	new URL(`./results-${set}-${model}.json`, import.meta.url),
	JSON.stringify({ model, set, ok, total: rows.length, date: new Date().toISOString(), rows }, null, 1),
);
