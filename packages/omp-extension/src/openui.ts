/**
 * Append the OpenUI Lang reference to the main agent's system prompt when
 * Visualizations is enabled or the user requests it for a reply with /openui.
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

// omp joins user prompts in a queued batch with a blank line.
const OPENUI_COMMAND = /(?:^|\r?\n\r?\n)\/openui(?=\s|$)/;
const OPENUI_REQUEST = "The user explicitly requested OpenUI for this reply with /openui. Include a fenced openui-lang visualization that fits the request, with Markdown for any surrounding explanation. If /openui was sent on its own without attachments, visualize the previous answer if there is one. Otherwise, if there is no task or answer to visualize, ask the user what to show.";

export function registerOpenUI(pi: ExtensionAPI): void {
	pi.on("before_agent_start", (event, ctx) => {
		if (!isMain(ctx)) return undefined;
		const requested = OPENUI_COMMAND.test(event.prompt);
		if (!requested && !readFeatures().openui) return undefined;
		const current = Array.isArray(event.systemPrompt) ? event.systemPrompt : [];
		const additions = (requested ? [OPENUI_PROMPT, OPENUI_REQUEST] : [OPENUI_PROMPT]).filter(part => !current.includes(part));
		if (additions.length === 0) return undefined;
		return { systemPrompt: [...current, ...additions] };
	});
}
