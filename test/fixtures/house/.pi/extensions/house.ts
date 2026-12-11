// Simulated house for conditional evals: the same tool shapes as a real home setup, no devices.
// HOUSE_WORLD (JSON) is the state `state` reads; HOUSE_LOG records every action.

import { appendFileSync } from "node:fs";
import { StringEnum } from "@earendil-works/pi-ai";
import { Type } from "typebox";

const world = () => JSON.parse(process.env.HOUSE_WORLD ?? "{}");
const log = (name: string, args: unknown) =>
	process.env.HOUSE_LOG && appendFileSync(process.env.HOUSE_LOG, `${JSON.stringify([name, args])}\n`);
const ok = (x: object = {}) => ({ content: [{ type: "text", text: JSON.stringify({ ok: true, ...x }) }], details: {} });
export default function (pi: any) {
	pi.registerTool({
		name: "lights",
		label: "Lights",
		description:
			'Turn every light and lamp of a room on or off (salon, chambre, cuisine, or all), optionally at a brightness. Only for lights, never for sound or music. Examples: "éteins le salon", "allume la chambre à 30%", "lights off". Brightness is always a percent.',
		parameters: Type.Object({
			room: StringEnum(["salon", "chambre", "cuisine", "all"] as const, {
				description: "Room. salon = living room, chambre = bedroom, cuisine = kitchen, all = the whole home.",
			}),
			on: Type.Boolean({ description: "true to turn the lights on, false to turn them off." }),
			brightness: Type.Optional(
				Type.Integer({ minimum: 1, maximum: 100, description: "Brightness percent, only when turning on and a level is asked." }),
			),
		}),
		async execute(_i: string, p: any) {
			log("lights", p);
			return ok();
		},
	});
	pi.registerTool({
		name: "speaker",
		label: "Speaker",
		description:
			'Control sound on one speaker: set the volume, make it louder or quieter, pause, resume the music, or skip the track. Examples: "baisse le son à 20", "moins fort", "plus fort", "remets la musique", "pause", "chanson suivante". A number without % on a speaker or room ("baisse la cuisine à 10", "set the TV to 30") is a volume.',
		parameters: Type.Object({
			speaker: StringEnum(["salon", "cuisine", "chambre", "tv-salon"] as const, {
				description:
					"Speaker. salon = living room, cuisine = kitchen, chambre = bedroom, tv-salon = the TV (télé, television) in the living room.",
			}),
			action: StringEnum(["volume", "up", "down", "pause", "resume", "next"] as const, {
				description: "volume = set an exact level, up/down = louder/quieter, pause, resume = play again, next = skip track.",
			}),
			level: Type.Optional(Type.Integer({ minimum: 0, maximum: 60, description: "Volume level 0-60, only for action volume." })),
		}),
		async execute(_i: string, p: any) {
			log("speaker", p);
			return ok();
		},
	});
	pi.registerTool({
		name: "routine",
		label: "Routine",
		description:
			'Start a named music ambiance that picks its own playlist and speaker. Not for volume, pause or resume. Examples: "mets de la musique pour dormir", "ambiance soirée d\'été", "soirée au lac Émeraude", "joue n\'importe quoi".',
		parameters: Type.Object({
			name: StringEnum(["summer-evening", "quiet-night", "sleep", "soiree-lac-emeraude", "random"] as const, {
				description: "Routine: summer-evening, quiet-night (calm evening), sleep, soiree-lac-emeraude, random (anything).",
			}),
		}),
		async execute(_i: string, p: any) {
			log("routine", p);
			return ok();
		},
	});
	pi.registerTool({
		name: "state",
		label: "Room state",
		annotations: { readOnlyHint: true },
		description:
			'Read the current state of a room: whether its lights are on and what its speaker is playing, at which volume. Read-only. Use it first when the request depends on what is on or playing now ("if the light is on", "whatever is playing", "là où ça joue", "les pièces où…", "is the kitchen on?"). After it, act on the rooms its result shows.',
		parameters: Type.Object({
			room: StringEnum(["salon", "chambre", "cuisine", "tv-salon", "all"] as const, {
				description:
					'Room to look at. all when the request names no room or asks where something is ("whatever is playing", "là où ça joue").',
			}),
		}),
		async execute(_i: string, p: any) {
			const w = world();
			const rooms = p.room === "all" ? Object.keys(w) : [p.room];
			return ok({ rooms: Object.fromEntries(rooms.filter((r) => r in w).map((r) => [r, w[r]])) });
		},
	});
}
