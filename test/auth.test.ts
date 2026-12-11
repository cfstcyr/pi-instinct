// Auth: both /login methods, env resolution and wrangler refresh, against a fake Cloudflare API and wrangler.

import assert from "node:assert/strict";
import http from "node:http";
import path from "node:path";
import { after, before, test } from "node:test";

const accounts: Record<string, { id: string; name: string }[]> = {
	"tok-one": [{ id: "acc1", name: "Solo" }],
	"tok-two": [
		{ id: "accA", name: "A" },
		{ id: "accB", name: "B" },
	],
};
let server: http.Server;
let auth: any;

before(async () => {
	server = http.createServer((req, res) => {
		const token = (req.headers.authorization ?? "").replace("Bearer ", "");
		const list = accounts[token];
		res.setHeader("content-type", "application/json");
		if (!list) return res.writeHead(401).end(JSON.stringify({ success: false, errors: [{ message: "Invalid API Token" }] }));
		res.end(JSON.stringify({ success: true, result: list }));
	});
	await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
	process.env.PI_INSTINCT_CF_API = `http://127.0.0.1:${(server.address() as any).port}`;
	process.env.PI_INSTINCT_WRANGLER = path.join(import.meta.dirname, "fixtures/wrangler");
	auth = (await import("../src/auth.ts")).createAuth();
});
after(() => server.close());

function interaction(answers: string[]) {
	const events: any[] = [],
		prompts: any[] = [];
	return {
		events,
		prompts,
		signal: new AbortController().signal,
		notify: (e: any) => events.push(e),
		prompt: async (p: any) => {
			prompts.push(p);
			return answers.shift() ?? "";
		},
	};
}
const env = (vars: Record<string, string>) => ({ env: async (n: string) => vars[n], fileExists: async () => false });
const signal = new AbortController().signal;

test("API token login: one account is chosen without asking", async () => {
	const i = interaction(["tok-one"]);
	const cred = await auth.apiKey.login(i);
	assert.deepEqual(cred, { type: "api_key", key: "tok-one", env: { CLOUDFLARE_ACCOUNT_ID: "acc1" } });
	assert.equal(i.prompts.length, 1);
	assert.equal(i.prompts[0].type, "secret");
	assert.ok(i.events.some((e) => e.links?.[0]?.url.includes("api-tokens")));
});

test("API token login: several accounts ask which one", async () => {
	const i = interaction(["tok-two", "accB"]);
	const cred = await auth.apiKey.login(i);
	assert.equal(cred.env.CLOUDFLARE_ACCOUNT_ID, "accB");
	assert.equal(i.prompts[1].type, "select");
	assert.equal(i.prompts[1].options.length, 2);
});

test("API token login: a bad token fails with Cloudflare's message", async () => {
	await assert.rejects(auth.apiKey.login(interaction(["nope"])), /rejected the token \(HTTP 401: Invalid API Token\)/);
});

test("resolve: stored credential, then env vars, else not configured", async () => {
	const stored = await auth.apiKey.resolve({
		ctx: env({}),
		credential: { type: "api_key", key: "k", env: { CLOUDFLARE_ACCOUNT_ID: "a1" } },
		signal,
	});
	assert.equal(stored.auth.apiKey, "k");
	assert.match(stored.auth.baseUrl, /\/accounts\/a1\/ai\/run$/);
	const fromEnv = await auth.apiKey.resolve({ ctx: env({ CLOUDFLARE_API_TOKEN: "e", CLOUDFLARE_ACCOUNT_ID: "a2" }), signal });
	assert.equal(fromEnv.auth.apiKey, "e");
	assert.equal(await auth.apiKey.resolve({ ctx: env({ CLOUDFLARE_API_TOKEN: "e" }), signal }), undefined);
	assert.equal(await auth.apiKey.check({ ctx: env({}), signal }), undefined);
});

test("Wrangler login stores the account, refresh re-reads the token", async () => {
	process.env.FAKE_TOKEN = "one";
	const cred = await auth.oauth.login(interaction([]));
	assert.equal(cred.type, "oauth");
	assert.equal(cred.accountId, "acc1");
	assert.ok(cred.expires > Date.now());
	process.env.FAKE_TOKEN = "two";
	const next = await auth.oauth.refresh(cred, signal);
	assert.equal(next.access, "tok-two");
	assert.equal(next.accountId, "acc1");
	const a = await auth.oauth.toAuth(next);
	assert.match(a.baseUrl, /\/accounts\/acc1\/ai\/run$/);
});

test("Wrangler without a login explains what to run", async () => {
	process.env.FAKE_WRANGLER = "nologin";
	await assert.rejects(auth.oauth.login(interaction([])), /Run `wrangler login`/);
	delete process.env.FAKE_WRANGLER;
});

test("Missing wrangler binary explains how to install it", async () => {
	process.env.PI_INSTINCT_WRANGLER = "/nonexistent/wrangler";
	await assert.rejects(auth.oauth.login(interaction([])), /not installed/);
	process.env.PI_INSTINCT_WRANGLER = path.join(import.meta.dirname, "fixtures/wrangler");
});
