/**
 * Settings: `~/.pi/agent/intent.json` (global), then `<project>/.pi/intent.json`, then environment.
 *
 *   { "tools": ["lights", "speaker"], "minConfidence": 0.6, "languages": "French or English" }
 *
 * Env: PI_INTENT_TOOLS (comma list), PI_INTENT_MIN_CONFIDENCE, PI_INTENT_LANGUAGES, PI_INTENT_DRY_RUN=1, PI_INTENT_DEBUG=1.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

export interface IntentConfig {
	tools: string[];
	minConfidence: number;
	/** Named in the request text; it helps the model. */
	languages: string;
	dryRun: boolean;
	debug: boolean;
}

export const agentDir = () => process.env.PI_CODING_AGENT_DIR ?? path.join(homedir(), ".pi", "agent");
export const globalFile = () => path.join(agentDir(), "intent.json");
export const projectFile = (cwd: string) => path.join(cwd, ".pi", "intent.json");

function readJson(file: string): Record<string, any> {
	if (!existsSync(file)) return {};
	try {
		return JSON.parse(readFileSync(file, "utf8"));
	} catch (e) {
		throw new Error(`${file} is not valid JSON: ${(e as Error).message}`);
	}
}

export function loadConfig(cwd: string): IntentConfig {
	const merged = { ...readJson(globalFile()), ...readJson(projectFile(cwd)) };
	const envTools = process.env.PI_INTENT_TOOLS?.split(",").map((s) => s.trim()).filter(Boolean);
	const min = Number(process.env.PI_INTENT_MIN_CONFIDENCE ?? merged.minConfidence ?? 0.6);
	return {
		tools: envTools ?? (Array.isArray(merged.tools) ? merged.tools.map(String) : []),
		minConfidence: Number.isFinite(min) ? Math.min(1, Math.max(0, min)) : 0.6,
		languages: String(process.env.PI_INTENT_LANGUAGES ?? merged.languages ?? "French or English"),
		dryRun: process.env.PI_INTENT_DRY_RUN === "1",
		debug: process.env.PI_INTENT_DEBUG === "1",
	};
}

/** Where /intent writes: the project file when it exists, else the global one. */
export function writableFile(cwd: string): string {
	return existsSync(projectFile(cwd)) ? projectFile(cwd) : globalFile();
}

export function saveTools(file: string, tools: string[]) {
	const current = readJson(file);
	mkdirSync(path.dirname(file), { recursive: true });
	writeFileSync(file, `${JSON.stringify({ ...current, tools }, null, 2)}\n`);
}
