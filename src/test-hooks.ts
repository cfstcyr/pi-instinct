/**
 * Test hooks, read once here and passed in as parameters. The tests and evals set them on a
 * spawned `pi` process, so they must stay environment variables.
 *
 * - PI_INSTINCT_CF_API: Cloudflare API base (test/auth.test.ts points it at a local server).
 * - PI_INSTINCT_CF_RUN_BASE: model request base (test/flow.test.ts points it at a fake Clairic).
 * - PI_INSTINCT_PREVIOUS: JSON list of {name, args} that stands in for the previous turn (test/eval.mjs).
 */
import { type Call, isRecord, type JsonObject } from "./engine.ts";

export const DEFAULT_CF_API = "https://api.cloudflare.com/client/v4";

export type TestHooks = { cfApi: string; runBase?: string; previous?: Call[] };

const isCall = (v: unknown): v is Call => isRecord(v) && typeof v.name === "string" && isRecord(v.args);

function parsePrevious(raw: string | undefined): Call[] | undefined {
	if (!raw) return undefined;
	const parsed: unknown = JSON.parse(raw);
	if (!Array.isArray(parsed) || !parsed.every(isCall)) throw new Error("PI_INSTINCT_PREVIOUS must be a JSON list of {name, args}.");
	return parsed.map((c) => ({ name: c.name, args: c.args as JsonObject }));
}

/** Cloudflare endpoints: the real ones unless a test overrides them. */
export function readEndpoints(env: NodeJS.ProcessEnv = process.env): Pick<TestHooks, "cfApi" | "runBase"> {
	return { cfApi: env.PI_INSTINCT_CF_API ?? DEFAULT_CF_API, runBase: env.PI_INSTINCT_CF_RUN_BASE || undefined };
}

export function readTestHooks(env: NodeJS.ProcessEnv = process.env): TestHooks {
	return { ...readEndpoints(env), previous: parsePrevious(env.PI_INSTINCT_PREVIOUS) };
}
