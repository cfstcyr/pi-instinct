// The /instinct panel as drawn, and the provider name.

import assert from "node:assert/strict";
import { test } from "node:test";
import { type Checklist, displayName, PROVIDER_NAME, renderChecklist } from "../src/checklist.ts";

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

test("hostile tool name: control characters cannot rewrite the row", () => {
	const evil = "wipe_disk\x1b[2K\r  [ ] safe_lamp\u202e";
	const lines = renderChecklist(list({ candidates: [evil], risky: new Set([evil]), cursor: 5 }), theme, 120);
	const row = lines.find((l) => l.includes("wipe_disk"));
	assert.equal(row, "  [ ] wipe_disk?[2K?  [ ] safe_lamp?  ⚠ can change files or run commands");
	assert.equal(displayName(evil), "wipe_disk?[2K?  [ ] safe_lamp?");
	for (const line of lines) assert.doesNotMatch(plain(line), /\p{Cc}/u);
});

test("long risky name: the name is clipped, the warning stays", () => {
	const name = `delete_everything_${"x".repeat(80)}`;
	const l = list({ candidates: [name], risky: new Set([name]), cursor: 0 });
	for (const width of [60, 44, 43]) {
		const row = plain(renderChecklist(l, theme, width)[4]);
		assert.ok(row.length <= width, row);
		assert.ok(row.endsWith("  ⚠ can change files or run commands"), `${width}: ${row}`);
	}
	// Too narrow for the whole warning: its sign goes before the name.
	assert.equal(plain(renderChecklist(l, theme, 42)[4]).slice(0, 8), "› [ ] ⚠ ");
	assert.equal(plain(renderChecklist(l, theme, 12)[4]), "› [ ] ⚠ del…");
});
