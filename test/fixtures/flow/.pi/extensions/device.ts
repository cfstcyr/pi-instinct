// Fake device tool. "flaky" fails on the first call of each process, "broken" always fails.

import { appendFileSync } from "node:fs";
import { StringEnum } from "@earendil-works/pi-ai";
import { Type } from "typebox";

let flaky = 0;
export default function (pi: any) {
	pi.registerTool({
		name: "device",
		label: "Device",
		description: "Turn a device on or off.",
		parameters: Type.Object({ name: StringEnum(["alpha", "beta", "gamma", "flaky", "broken"] as const), on: Type.Boolean() }),
		async execute(_id: string, p: any) {
			appendFileSync(process.env.DEVICE_LOG!, `${p.name}=${p.on}\n`);
			const ok = p.name === "broken" ? false : p.name === "flaky" ? flaky++ > 0 : true;
			return { content: [{ type: "text", text: JSON.stringify({ ok, ...(ok ? {} : { error: "device did not answer" }) }) }], details: {} };
		},
	});
}
