/**
 * Cloudflare authentication for the `instinct` provider.
 *
 * Two `/login` methods, both resolved to a Workers AI base URL that carries the account id:
 * - API token (`apiKey`): a Cloudflare API token with Workers AI permission. Also read from
 *   CLOUDFLARE_API_KEY or CLOUDFLARE_API_TOKEN plus CLOUDFLARE_ACCOUNT_ID, like Pi's built-in
 *   Cloudflare providers.
 * - Wrangler (`oauth`): reuses the `wrangler login` session. Pi calls `refresh` when the stored token
 *   expires; it asks wrangler again, and wrangler refreshes its own OAuth token when needed.
 */
import { execFile } from "node:child_process";
import type { ApiKeyCredential, AuthInteraction, OAuthCredential, ProviderAuth } from "@earendil-works/pi-ai";
import { isRecord } from "./engine.ts";
import { DEFAULT_CF_API, readEndpoints } from "./test-hooks.ts";

/** Where the Cloudflare API and model requests go; tests point these at local servers. */
export type Endpoints = { cfApi: string; runBase?: string };
/** Re-ask wrangler this often. Its OAuth tokens last about an hour. */
const WRANGLER_TOKEN_TTL_MS = 20 * 60_000;
const TOKEN_HELP = "https://dash.cloudflare.com/profile/api-tokens";

export const runBaseUrl = (endpoints: Endpoints, accountId: string) =>
	endpoints.runBase ?? `${endpoints.cfApi}/accounts/${accountId}/ai/run`;

type Account = { id: string; name: string };

/** Accounts the token can see. Throws a readable error for a bad token. */
export async function listAccounts(token: string, signal?: AbortSignal, cfApi = DEFAULT_CF_API): Promise<Account[]> {
	const res = await fetch(`${cfApi}/accounts?per_page=50`, { headers: { authorization: `Bearer ${token}` }, signal });
	const body: unknown = await res.json().catch(() => ({}));
	const parsed = isRecord(body) ? body : {};
	if (!res.ok || parsed.success === false) {
		throw new Error(`Cloudflare rejected the token (HTTP ${res.status}: ${errorMessages(parsed.errors) || res.statusText}).`);
	}
	const accounts = Array.isArray(parsed.result) ? parsed.result.filter(isRecord) : [];
	return accounts.map((account) => ({ id: String(account.id), name: String(account.name) }));
}

/** Cloudflare's `errors: [{ message }]` joined, or "" when there are none. */
export function errorMessages(errors: unknown): string {
	if (!Array.isArray(errors)) return "";
	return errors.map((error) => (isRecord(error) ? String(error.message) : "")).join("; ");
}

/** One account: the only one, or the user's choice. */
async function chooseAccount(token: string, interaction: AuthInteraction, cfApi: string): Promise<Account> {
	interaction.notify({ type: "progress", message: "Looking up your Cloudflare accounts…" });
	const accounts = await listAccounts(token, interaction.signal, cfApi);
	if (accounts.length === 0)
		throw new Error("This token cannot see any Cloudflare account. Give it access to the account that runs Workers AI.");
	if (accounts.length === 1) return accounts[0];
	const id = await interaction.prompt({
		type: "select",
		message: "Which Cloudflare account runs Workers AI?",
		options: accounts.map((a) => ({ id: a.id, label: `${a.name} (${a.id.slice(0, 8)}…)` })),
		signal: interaction.signal,
	});
	return accounts.find((a) => a.id === id) ?? accounts[0];
}

/** Current wrangler OAuth token. Wrangler refreshes it first when it has expired. */
export function wranglerToken(signal?: AbortSignal): Promise<string> {
	const bin = process.env.PI_INSTINCT_WRANGLER ?? "wrangler";
	return new Promise((resolve, reject) => {
		execFile(
			bin,
			["auth", "token", "--json"],
			{ timeout: 30_000, signal, env: { ...process.env, WRANGLER_SEND_METRICS: "false" } },
			(error, stdout) => {
				if (error && (error as NodeJS.ErrnoException).code === "ENOENT") {
					return reject(
						new Error(
							"Wrangler is not installed or not on PATH. Install it (npm i -g wrangler, or mise use -g npm:wrangler), then run `wrangler login`.",
						),
					);
				}
				try {
					const parsed: unknown = JSON.parse(stdout);
					const token = isRecord(parsed) ? parsed.token : undefined;
					if (typeof token === "string" && token) return resolve(token);
				} catch {
					// Not JSON: wrangler printed a login prompt or an error. Handled below.
				}
				reject(new Error("Wrangler has no login. Run `wrangler login`, then try again."));
			},
		);
	});
}

export function createAuth(endpoints: Endpoints = readEndpoints()): ProviderAuth {
	return {
		apiKey: {
			name: "Cloudflare API token",
			async login(interaction): Promise<ApiKeyCredential> {
				interaction.notify({
					type: "info",
					message: 'Create a token with the "Workers AI" template (Workers AI: Read and Edit).',
					links: [{ url: TOKEN_HELP, label: "Cloudflare API tokens" }],
				});
				const key = (await interaction.prompt({ type: "secret", message: "Cloudflare API token", signal: interaction.signal })).trim();
				if (!key) throw new Error("No token entered.");
				const account = await chooseAccount(key, interaction, endpoints.cfApi);
				interaction.notify({
					type: "info",
					message: `Using Cloudflare account "${account.name}". Next: /model instinct/clairic, then /instinct to choose tools.`,
				});
				return { type: "api_key", key, env: { CLOUDFLARE_ACCOUNT_ID: account.id } };
			},
			async check({ ctx, credential }) {
				if (credential?.key) return { type: "api_key", source: "stored token" };
				const key = (await ctx.env("CLOUDFLARE_API_KEY")) ?? (await ctx.env("CLOUDFLARE_API_TOKEN"));
				if (key && (await ctx.env("CLOUDFLARE_ACCOUNT_ID"))) return { type: "api_key", source: "environment" };
				return undefined;
			},
			async resolve({ ctx, credential }) {
				const key = credential?.key ?? (await ctx.env("CLOUDFLARE_API_KEY")) ?? (await ctx.env("CLOUDFLARE_API_TOKEN"));
				const accountId = credential?.env?.CLOUDFLARE_ACCOUNT_ID ?? (await ctx.env("CLOUDFLARE_ACCOUNT_ID"));
				if (!key || !accountId) return undefined;
				return {
					auth: { apiKey: key, baseUrl: runBaseUrl(endpoints, accountId) },
					source: credential?.key ? "stored token" : "CLOUDFLARE_API_KEY",
				};
			},
		},
		oauth: {
			name: "Wrangler",
			loginLabel: "Use your Wrangler login",
			signedInLabel: "Signed in to Cloudflare through Wrangler",
			async login(interaction): Promise<OAuthCredential> {
				interaction.notify({ type: "progress", message: "Asking wrangler for its token…" });
				const token = await wranglerToken(interaction.signal);
				const account = await chooseAccount(token, interaction, endpoints.cfApi);
				interaction.notify({
					type: "info",
					message: `Using Cloudflare account "${account.name}" through wrangler. Next: /model instinct/clairic, then /instinct to choose tools.`,
				});
				// Only the account id is persisted for good; the token is re-read from wrangler on refresh.
				return { type: "oauth", access: token, refresh: "wrangler", expires: Date.now() + WRANGLER_TOKEN_TTL_MS, accountId: account.id };
			},
			async refresh(credential, signal): Promise<OAuthCredential> {
				const token = await wranglerToken(signal);
				return { ...credential, type: "oauth", access: token, expires: Date.now() + WRANGLER_TOKEN_TTL_MS };
			},
			async toAuth(credential) {
				return { apiKey: credential.access, baseUrl: runBaseUrl(endpoints, String(credential.accountId)) };
			},
		},
	};
}
