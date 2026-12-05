/**
 * OpenUI visualizations: when the user turns them on in Gyre (Settings →
 * General), append the OpenUI Lang reference to the main agent's system prompt
 * so it can answer with ```openui-lang blocks that Gyre renders as live charts,
 * tables and cards.
 *
 * The switch lives in the file named by `GYRE_FEATURES`, written by the
 * gateway (`/api/features`) and read fresh every turn, so toggling it applies
 * from the next message without restarting the chat.
 */
import { readFileSync } from "node:fs";
import type { GyreFeatures } from "@gyre/protocol";
import type { ExtensionAPI, ExtensionContext } from "@oh-my-pi/pi-coding-agent";
import { OPENUI_PROMPT } from "./openui-prompt.generated";

/** The switches in `path`; a missing, unreadable or malformed file means everything is off. */
export function readFeatures(path = process.env.GYRE_FEATURES): GyreFeatures {
	if (!path) return { openui: false };
	try {
		const parsed = JSON.parse(readFileSync(path, "utf8")) as Partial<GyreFeatures> | null;
		return { openui: parsed?.openui === true };
	} catch {
		return { openui: false };
	}
}

const isMain = (ctx: ExtensionContext | undefined) => !ctx || (ctx as { agent?: { kind?: string } }).agent?.kind !== "sub";

export function registerOpenUI(pi: ExtensionAPI): void {
	pi.on("before_agent_start", (event, ctx) => {
		if (!isMain(ctx) || !readFeatures().openui) return undefined;
		const current = Array.isArray(event.systemPrompt) ? event.systemPrompt : [];
		if (current.includes(OPENUI_PROMPT)) return undefined;
		return { systemPrompt: [...current, OPENUI_PROMPT] };
	});
}
