#!/usr/bin/env node
// Live accuracy eval, dry run: the engine decides but runs nothing.
// Needs a Pi project where the evaluated tools are active (default: ~/code/local/bot) and instinct auth.
// Usage: node test/eval.mjs [clairic|clairic-flash] [cases|holdout] [--cwd <project>]
import { execFile } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
const [model = "clairic", set = "cases"] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const cwdArg = process.argv.indexOf("--cwd");
const cwd = cwdArg > 0 ? process.argv[cwdArg + 1] : `${homedir()}/code/local/bot`;
const cases = JSON.parse(readFileSync(new URL(`./eval/${set}.json`, import.meta.url)));
const run = (q) => new Promise((res) => {
	const t = Date.now();
	const p = execFile("pi", ["--no-session", "--model", `instinct/${model}`, "-p", q], { cwd, env: { ...process.env, PI_INSTINCT_DRY_RUN: "1" }, timeout: 120000 }, (e, out, err) =>
		res({ out: out || "", error: e ? String(err || e.message).trim().split("\n").at(-1).slice(0, 160) : null, ms: Date.now() - t }));
	p.stdin.end();
});
const eq = (a, b) => JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());
const rows = [];
for (let i = 0; i < cases.length; i += 4) {
	rows.push(...(await Promise.all(cases.slice(i, i + 4).map(async (c) => {
		const { out, ms, error } = await run(c.q);
		const m = out.match(/DRY RUN (\{.*\})/);
		const got = m ? JSON.parse(m[1]) : { tool: "none", text: error ?? out.trim().split("\n").at(-1) };
		const pass = !error && (c.tool === "none" ? !m : got.tool === c.tool && eq(got.args, c.args));
		return { q: c.q, want: c.tool === "none" ? "none" : { tool: c.tool, args: c.args }, got, pass, ms };
	}))));
}
const ok = rows.filter((r) => r.pass).length;
for (const r of rows) console.log(`${r.pass ? "PASS" : "FAIL"} ${String(r.ms).padStart(5)}ms  ${r.q}  →  ${r.got.tool}${r.got.args ? " " + JSON.stringify(r.got.args) : r.got.text && !r.pass ? ` (${r.got.text})` : ""}`);
console.log(`\n${set} ${model}: ${ok}/${rows.length} passed, median ${rows.map((r) => r.ms).sort((a, b) => a - b)[rows.length >> 1]} ms`);
writeFileSync(new URL(`./results-${set}-${model}.json`, import.meta.url), JSON.stringify({ model, set, ok, total: rows.length, date: new Date().toISOString(), rows }, null, 1));
