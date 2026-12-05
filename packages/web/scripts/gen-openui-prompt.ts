#!/usr/bin/env bun
/** Regenerate the OpenUI system prompt the omp extension appends (see src/lib/openui-prompt.ts). */
import { join } from "node:path";
import { buildOpenUIPrompt, renderOpenUIPromptModule } from "../src/lib/openui-prompt";

export const OPENUI_PROMPT_MODULE = join(import.meta.dir, "../../omp-extension/src/openui-prompt.generated.ts");

if (import.meta.main) {
	const prompt = buildOpenUIPrompt();
	await Bun.write(OPENUI_PROMPT_MODULE, renderOpenUIPromptModule(prompt));
	console.log(`Wrote ${OPENUI_PROMPT_MODULE} (${prompt.length} characters, ~${Math.round(prompt.length / 4)} tokens)`);
}
