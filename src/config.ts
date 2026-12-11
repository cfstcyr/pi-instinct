/**
 * Settings: `~/.pi/agent/instinct.json` (global), then `<project>/.pi/instinct.json`, then environment.
 *
 *   { "tools": ["lights", "speaker"], "minConfidence": 0.6, "languages": "French or English" }
 *
 * Env: PI_INSTINCT_CONTEXT_FILES=0, PI_INSTINCT_TOOLS (comma list), PI_INSTINCT_MIN_CONFIDENCE, PI_INSTINCT_LANGUAGES, PI_INSTINCT_DRY_RUN=1, PI_INSTINCT_DEBUG=1.
 */
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { isRecord } from "./engine.ts";

export interface InstinctConfig {
	tools: string[];
	minConfidence: number;
	/** Named in the request text; it helps the model. */
	languages: string;
	/** Give the model the AGENTS.md / CLAUDE.md files Pi loaded (rooms, devices, playlists...). */
	contextFiles: boolean;
	dryRun: boolean;
	debug: boolean;
}

export const agentDir = () => process.env.PI_CODING_AGENT_DIR ?? path.join(homedir(), ".pi", "agent");
/** Realpath when the path exists, else the resolved path. */
export function realOr(p: string): string {
	try {
		return realpathSync(p);
	} catch {
		return path.resolve(p);
	}
}

/** Where AGENTS.md / CLAUDE.md files may be sent from: the git root around `cwd` (else `cwd`), minus agent dir and home. */
export function contextScope(cwd: string) {
	const start = realOr(cwd);
	let root = start;
	for (let dir = start; ; dir = path.dirname(dir)) {
		if (existsSync(path.join(dir, ".git"))) {
			root = dir;
			break;
		}
		if (path.dirname(dir) === dir) break;
	}
	return { root, agentDir: realOr(agentDir()), home: realOr(homedir()), real: realOr };
}

export const globalFile = () => path.join(agentDir(), "instinct.json");
export const projectFile = (cwd: string) => path.join(cwd, ".pi", "instinct.json");

function readJson(file: string): Record<string, unknown> {
	if (!existsSync(file)) return {};
	let parsed: unknown;
	try {
		parsed = JSON.parse(readFileSync(file, "utf8"));
	} catch (error) {
		throw new Error(`${file} is not valid JSON: ${(error as Error).message}`);
	}
	if (!isRecord(parsed)) throw new Error(`${file} must hold a JSON object.`);
	return parsed;
}

export function loadConfig(cwd: string): InstinctConfig {
	const merged = { ...readJson(globalFile()), ...readJson(projectFile(cwd)) };
	const envTools = process.env.PI_INSTINCT_TOOLS?.split(",")
		.map((s) => s.trim())
		.filter(Boolean);
	const min = Number(process.env.PI_INSTINCT_MIN_CONFIDENCE ?? merged.minConfidence ?? 0.6);
	return {
		tools: envTools ?? (Array.isArray(merged.tools) ? merged.tools.map(String) : []),
		minConfidence: Number.isFinite(min) ? Math.min(1, Math.max(0, min)) : 0.6,
		languages: String(process.env.PI_INSTINCT_LANGUAGES ?? merged.languages ?? "French or English"),
		contextFiles: !["0", "false"].includes(String(process.env.PI_INSTINCT_CONTEXT_FILES ?? merged.contextFiles ?? true)),
		dryRun: process.env.PI_INSTINCT_DRY_RUN === "1",
		debug: process.env.PI_INSTINCT_DEBUG === "1",
	};
}

/** Where /instinct writes: the project file when it exists, else the global one. */
export function writableFile(cwd: string): string {
	return existsSync(projectFile(cwd)) ? projectFile(cwd) : globalFile();
}

export function saveTools(file: string, tools: string[]) {
	const current = readJson(file);
	mkdirSync(path.dirname(file), { recursive: true });
	writeFileSync(file, `${JSON.stringify({ ...current, tools }, null, 2)}\n`);
}

export const DEFAULT_TIMEOUT_MS = 10_000;

/** Per-request timeout from PI_INSTINCT_TIMEOUT_MS; anything but a positive number falls back to 10 s. */
export function requestTimeoutMs(raw: string | undefined = process.env.PI_INSTINCT_TIMEOUT_MS): number {
	const value = Number(raw);
	return raw !== undefined && raw.trim() !== "" && Number.isFinite(value) && value > 0 ? value : DEFAULT_TIMEOUT_MS;
}
