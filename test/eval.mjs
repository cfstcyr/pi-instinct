#!/usr/bin/env node
// Live accuracy eval, dry run: the engine plans but runs nothing.
// Needs a Pi project where the evaluated tools are active (default: ~/code/local/bot) and instinct auth.
// Usage: node test/eval.mjs [clairic|clairic-flash] [cases|holdout|multi|multi-holdout|followup] [--reps N] [--cwd <project>]
import { execFile } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";

const argv = process.argv.slice(2);
const opt = (n, d) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : d);
const [model = "clairic", set = "cases"] = argv.filter((a, i) => !a.startsWith("--") && !argv[i - 1]?.startsWith("--"));
const cwd = opt("--cwd", `${homedir()}/code/local/bot`);
const reps = Number(opt("--reps", 1));
const cases = JSON.parse(readFileSync(new URL(`./eval/${set}.json`, import.meta.url))).flatMap((c) => Array(reps).fill(c));
// "lights(room=salon, on=false)" -> {name, args}
const parsePrev = (s) => {
	const m = s.match(/^(\w+)\((.*)\)$/);
	return {
		name: m[1],
		args: Object.fromEntries(
			m[2].split(", ").map((kv) => {
				const [k, v] = kv.split("=");
				return [k, v === "true" ? true : v === "false" ? false : Number.isNaN(+v) ? v : +v];
			}),
		),
	};
};
const run = (c) =>
	new Promise((res) => {
		const t = Date.now();
		const env = {
			...process.env,
			PI_INSTINCT_DRY_RUN: "1",
			...(c.prev ? { PI_INSTINCT_PREVIOUS: JSON.stringify([parsePrev(c.prev)]) } : {}),
		};
		const p = execFile("pi", ["--no-session", "--model", `instinct/${model}`, "-p", c.q], { cwd, env, timeout: 120000 }, (e, out, err) =>
			res({
				out: out || "",
				error: e
					? String(err || e.message)
							.trim()
							.split("\n")
							.at(-1)
							.slice(0, 160)
					: null,
				ms: Date.now() - t,
			}),
		);
		p.stdin.end();
	});
const key = (calls) =>
	calls
		.map(([n, a]) => JSON.stringify([n, Object.entries(a).sort()]))
		.sort()
		.join("|");
const rows = [];
for (let i = 0; i < cases.length; i += 6) {
	rows.push(
		...(await Promise.all(
			cases.slice(i, i + 6).map(async (c) => {
				const { out, ms, error } = await run(c);
				const m = out.match(/DRY RUN (\{.*\})/);
				const got = m ? JSON.parse(m[1]).calls.map((x) => [x.name, x.args]) : [];
				const pass = !error && key(got) === key(c.calls);
				return { q: c.q, prev: c.prev, want: c.calls, got, note: m ? undefined : (error ?? out.trim().split("\n").at(-1)), pass, ms };
			}),
		)),
	);
}
const ok = rows.filter((r) => r.pass).length;
for (const r of rows)
	console.log(
		`${r.pass ? "PASS" : "FAIL"} ${String(r.ms).padStart(5)}ms  ${r.prev ? `[after ${r.prev}] ` : ""}${r.q}  →  ${r.got.length ? r.got.map(([n, a]) => `${n}${JSON.stringify(a)}`).join(" + ") : `none${r.note && !r.pass ? ` (${r.note})` : ""}`}`,
	);
console.log(`\n${set} ${model}: ${ok}/${rows.length} passed, median ${rows.map((r) => r.ms).sort((a, b) => a - b)[rows.length >> 1]} ms`);
writeFileSync(
	new URL(`./results-${set}-${model}.json`, import.meta.url),
	JSON.stringify({ model, set, ok, total: rows.length, date: new Date().toISOString(), rows }, null, 1),
);
