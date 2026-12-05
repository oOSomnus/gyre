/** The OpenUI system prompt the omp extension appends must match what the installed OpenUI generates. */
import { expect, test } from "bun:test";
import { createParser } from "@openuidev/react-lang";
import { openuiLibrary } from "@openuidev/react-ui/genui-lib";
import { OPENUI_PROMPT_MODULE } from "../scripts/gen-openui-prompt";
import { buildOpenUIPrompt, renderOpenUIPromptModule } from "../src/lib/openui-prompt";

test("the checked-in prompt is up to date (run `bun run openui-prompt` after changing OpenUI or the Gyre rules)", async () => {
	expect(await Bun.file(OPENUI_PROMPT_MODULE).text()).toBe(renderOpenUIPromptModule(buildOpenUIPrompt()));
});

test("the prompt asks for fenced openui-lang blocks and drops rules for tools Gyre does not connect", () => {
	const prompt = buildOpenUIPrompt();
	expect(prompt).toContain("```openui-lang");
	expect(prompt).not.toContain("ENTIRE response");
	expect(prompt).not.toMatch(/realistic\/plausible data/);
	expect(prompt).not.toContain("Multi-query refresh");
	expect(prompt).not.toContain("$days");
	expect(prompt).not.toContain("third Form argument");
	expect(prompt).toContain("as the second argument in Form(name, buttons, fields)");
	expect(prompt).toContain("tbl = Table(");
	expect(prompt).toContain("chart = BarChart(");
	expect(prompt).toContain('form = Form("contact", btns,');
});

test("the prompt's own example is a valid program for the full library", () => {
	const prompt = buildOpenUIPrompt();
	const example = /```openui-lang\n([\s\S]*?)```/.exec(prompt)?.[1];
	expect(example).toBeDefined();
	const result = createParser(openuiLibrary.toJSONSchema(), openuiLibrary.root).parse(example ?? "");
	expect(result.root).not.toBeNull();
	expect(result.meta.errors).toEqual([]);
	expect(result.meta.unresolved).toEqual([]);
	expect(result.meta.orphaned).toEqual([]);
});
