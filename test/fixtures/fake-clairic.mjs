// Fake Clairic for flow tests: answers from keywords in the part being handled.
import http from "node:http";

const port = Number(process.argv[2] ?? 0);
const srv = http
	.createServer((req, res) => {
		let b = "";
		req
			.on("data", (c) => (b += c))
			.on("end", async () => {
				const j = JSON.parse(b);
				if (process.env.FAKE_LOG_STATE) (await import("node:fs")).appendFileSync(process.env.FAKE_LOG_STATE, `${j.state}\n---\n`);
				const part = (j.state.match(/Part to handle now: "(.*)"/)?.[1] ?? j.state.split(": ").pop()).toLowerCase();
				const a = {};
				for (const k of Object.keys(j.fields)) a[k] = { value: null, confidence: 1 };
				const set = (k, v) => {
					if (k in j.fields) a[k] = { value: v, confidence: 0.99 };
				};
				const m = part.match(/(alpha|beta|gamma|flaky|broken)/);
				if (m) {
					set("tool", "device");
					set("device.name", m[1]);
					set("device.on", !/off/.test(part));
				} else set("tool", "none");
				res.setHeader("content-type", "application/json");
				res.end(JSON.stringify({ success: true, result: { answers: a, usage: { input_tokens: 10 } } }));
			});
	})
	.listen(port, "127.0.0.1", () => console.log(srv.address().port));
