import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readFeatures, registerOpenUI } from "../src/openui";
import { OPENUI_PROMPT } from "../src/openui-prompt.generated";

type Handler = (event: any, ctx: any) => any;

let dir: string;
let file: string;
let handler: Handler;
const main = { agent: { kind: "main" } };
const sub = { agent: { kind: "sub" } };
const start = (ctx: unknown, systemPrompt = ["base prompt"], prompt = "hi", images?: unknown[]) =>
	handler({ type: "before_agent_start", reason: "prompt", prompt, systemPrompt, images }, ctx);

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "gy-openui-"));
	file = join(dir, "features.json");
	process.env.GYRE_FEATURES = file;
	const handlers: Handler[] = [];
	registerOpenUI({ on: (name: string, h: Handler) => name === "before_agent_start" && handlers.push(h) } as any);
	expect(handlers).toHaveLength(1);
	handler = handlers[0] as Handler;
});

afterEach(() => {
	delete process.env.GYRE_FEATURES;
	rmSync(dir, { recursive: true, force: true });
});

test("off by default: no file, or the switch off, leaves the system prompt alone", () => {
	expect(start(main)).toBeUndefined();
	writeFileSync(file, JSON.stringify({ openui: false }));
	expect(start(main)).toBeUndefined();
});

test("on: appends the OpenUI reference to the main agent's system prompt", () => {
	writeFileSync(file, JSON.stringify({ openui: true }));
	expect(start(main)).toEqual({ systemPrompt: ["base prompt", OPENUI_PROMPT] });
	expect(OPENUI_PROMPT).toContain("```openui-lang");
});

test("the switch is read every turn, so toggling applies without a restart", () => {
	writeFileSync(file, JSON.stringify({ openui: true }));
	expect(start(main)).toBeDefined();
	writeFileSync(file, JSON.stringify({ openui: false }));
	expect(start(main)).toBeUndefined();
});

test("/openui supplies an explicit request and the reference for one reply with the switch off", () => {
	const { systemPrompt } = start(main, ["base prompt"], "/openui Compare the packages");
	expect(systemPrompt).toEqual(["base prompt", OPENUI_PROMPT, expect.stringContaining("Include a fenced openui-lang visualization")]);
	expect(start(main)).toBeUndefined();
	expect(start(main, ["base prompt"], "Explain /openui")).toBeUndefined();
	expect(start(main, ["base prompt"], "/openui-other")).toBeUndefined();
});

test("bare, attached and queued /openui requests get the same guidance", () => {
	const { systemPrompt } = start(main, [], "/openui");
	expect(systemPrompt[1]).toContain("visualize the previous answer");
	expect(systemPrompt[1]).toContain("without attachments");
	const image = { type: "image", mimeType: "image/png", data: "image-data" };
	expect(start(main, [], "/openui", [image])).toEqual({ systemPrompt });
	expect(start(main, [], "Tell me more\n\n/openui Show the results")).toEqual({ systemPrompt });
});

test("/openui can reuse the existing reference and still adds the explicit request", () => {
	writeFileSync(file, JSON.stringify({ openui: true }));
	const { systemPrompt } = start(main, ["base prompt", OPENUI_PROMPT], "/openui Show the results");
	expect(systemPrompt).toHaveLength(3);
	expect(systemPrompt[2]).toContain("explicitly requested OpenUI");
	expect(start(main, systemPrompt, "/openui")).toBeUndefined();
	expect(start(sub, [], "/openui")).toBeUndefined();
});

test("subagents never get it, and it is not appended twice", () => {
	writeFileSync(file, JSON.stringify({ openui: true }));
	expect(start(sub)).toBeUndefined();
	expect(start(main, ["base prompt", OPENUI_PROMPT])).toBeUndefined();
});

test("a malformed or non-boolean file counts as off", () => {
	writeFileSync(file, "{not json");
	expect(readFeatures(file)).toEqual({ openui: false });
	writeFileSync(file, JSON.stringify({ openui: "true" }));
	expect(readFeatures(file)).toEqual({ openui: false });
	expect(readFeatures(undefined)).toEqual({ openui: false });
});
