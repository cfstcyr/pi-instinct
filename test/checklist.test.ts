// The /instinct panel as drawn, and the provider name.

import assert from "node:assert/strict";
import { test } from "node:test";
import { type Checklist, PROVIDER_NAME, renderChecklist } from "../src/checklist.ts";

/** Marks each colored span as <token:text> so tests see both text and color. */
const theme = { fg: (color: string, text: string) => `<${color}:${text}>` };
const plain = (s: string) => s.replace(/<[A-Za-z]+:/g, "").replace(/>/g, "");

const list = (over: Partial<Checklist> = {}): Checklist => ({
	status: "Login: yes\nEnabled tools: device",
	candidates: ["device", "read", "bash"],
	risky: new Set(["bash"]),
	chosen: new Set(["device"]),
	cursor: 1,
	...over,
});

test("provider name starts with the logo", () => {
	assert.equal(PROVIDER_NAME, "[■] Instinct (tool-calling engine)");
});

test("first line is the logo in theme colors, then instinct", () => {
	const [first] = renderChecklist(list(), theme, 80);
	assert.equal(first, "<error:[><warning:■><mdLink:]> instinct");
});

test("enabled tool shows [■], disabled [ ], cursor row in accent", () => {
	const lines = renderChecklist(list(), theme, 80);
	assert.ok(lines.includes("  [■] device"));
	assert.ok(lines.includes("<accent:› [ ] read>"));
	assert.ok(lines.includes("  [ ] bash  ⚠ can change files or run commands"));
	assert.ok(!lines.some((l) => l.includes("[x]")));
});

test("narrow width: every line fits and the logo line stays well-formed", () => {
	for (const width of [10, 5, 2]) {
		for (const line of renderChecklist(list(), theme, width)) assert.ok(plain(line).length <= width, `${width}: ${line}`);
	}
	assert.equal(renderChecklist(list(), theme, 6)[0], "<error:[><warning:■><mdLink:]> i…");
	assert.equal(renderChecklist(list(), theme, 2)[0], "[…");
});
