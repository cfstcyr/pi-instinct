import { renderChecklist } from "./feat/src/checklist.ts";
const t = { fg: (_c: string, s: string) => s } as any;
const names = ["bash", "wipe\x1b[2K\r\u202e\x9b31m\u200b x", "a".repeat(80)];
const list = { status: "s", candidates: names, risky: new Set(names), chosen: new Set(["bash"]), cursor: 0 };
let bad = 0;
for (let w = 1; w <= 120; w++) {
  const rows = renderChecklist(list, t, w).slice(3, 6);
  for (const r of rows) {
    if (r.length > w) { bad++; console.log("too long", w, JSON.stringify(r)); }
    if (/[\p{Cc}\p{Cf}]/u.test(r)) { bad++; console.log("control", w, JSON.stringify(r)); }
    const shown = r.replace(/…$/, "").trim().length > 6; // row shows a name char at all
    if (r.length >= 7 && !r.includes("⚠")) { bad++; console.log("no warn", w, JSON.stringify(r)); }
  }
}
for (const w of [1,3,6,7,8,12]) console.log(w, JSON.stringify(renderChecklist(list, t, w).slice(0,6)));
console.log("bad", bad);
