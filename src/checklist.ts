// The /instinct checklist: what it draws. Kept apart from the extension so tests can render it.
import type { Theme } from "@earendil-works/pi-coding-agent";

/** The project logo, as plain text. */
export const LOGO = "[■]";
/** Provider name in Pi's /login and /logout lists. Pi colors it itself, so it stays plain text. */
export const PROVIDER_NAME = `${LOGO} Instinct (tool-calling engine)`;

export type Checklist = { status: string; candidates: string[]; risky: Set<string>; chosen: Set<string>; cursor: number };
type Paint = Pick<Theme, "fg">;

export const clip = (s: string, width: number) => (s.length > width ? `${s.slice(0, Math.max(0, width - 1))}…` : s);

/** The logo in the theme's coral, yellow and blue (error, warning, mdLink). */
const paintLogo = (theme: Paint) => theme.fg("error", "[") + theme.fg("warning", "■") + theme.fg("mdLink", "]");

/** Clips plain text first, then colors the logo at its start if it survived the clip. */
function logoLine(theme: Paint, rest: string, width: number): string {
	const line = clip(`${LOGO}${rest}`, width);
	return line.startsWith(LOGO) ? paintLogo(theme) + line.slice(LOGO.length) : line;
}

export function renderChecklist(list: Checklist, theme: Paint, width: number): string[] {
	const label = (n: string) =>
		`${list.chosen.has(n) ? LOGO : "[ ]"} ${n}${list.risky.has(n) ? "  ⚠ can change files or run commands" : ""}`;
	const rows = list.candidates.map((n, i) => {
		const line = `${i === list.cursor ? "›" : " "} ${label(n)}`;
		return i === list.cursor ? theme.fg("accent", clip(line, width)) : clip(line, width);
	});
	const empty = theme.fg(
		"warning",
		"No eligible tools: only active tools whose arguments are enums, booleans, numbers or text are listed.",
	);
	return [
		logoLine(theme, " instinct", width),
		...list.status.split("\n").map((l) => theme.fg("muted", clip(l, width))),
		"",
		...(rows.length ? rows : [empty]),
		"",
		theme.fg("dim", clip(`↑↓ move · Space toggle · Enter save (${list.chosen.size} enabled) · Esc cancel`, width)),
	];
}
