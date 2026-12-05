/** Actions from OpenUI blocks in replies: what gets sent to the agent, and what is ignored. */
import { expect, test } from "bun:test";

const g = globalThis as Record<string, unknown>;
const memoryStorage = () => {
	const m = new Map<string, string>();
	return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
};
g.location ??= new URL("http://localhost/");
g.history ??= { replaceState() {} };
g.localStorage ??= memoryStorage();
g.sessionStorage ??= memoryStorage();
g.window ??= globalThis;
g.fetch = async () => new Response("{}", { headers: { "content-type": "application/json" } });

const { openUIActionMessage, sendOpenUIAction } = await import("../src/store/actions");
const { gateway } = await import("../src/lib/gateway");
const { useChats } = await import("../src/store/chats");

const sent: Array<{ chatId: string; command: Record<string, unknown> }> = [];
(gateway as unknown as { rpc: (chatId: string, command: Record<string, unknown>) => Promise<unknown> }).rpc = async (chatId, command) => {
	sent.push({ chatId, command });
	return {};
};
const opened: string[] = [];
g.open = (url: string) => {
	opened.push(url);
	return null;
};

test("a follow-up sends its label", () => {
	expect(openUIActionMessage({ type: "continue_conversation", params: {}, humanFriendlyMessage: "Show the slowest tests" })).toBe("Show the slowest tests");
});

test("a form submit sends the button label and the form's values", () => {
	const message = openUIActionMessage({
		type: "continue_conversation",
		params: {},
		humanFriendlyMessage: "Submit",
		formName: "triage",
		formState: { triage: { severity: { value: "high", componentType: "Select" }, areas: { value: ["web", "gateway"], componentType: "CheckBoxGroup" }, note: { value: "", componentType: "Input" } } },
	});
	expect(message).toBe("Submit\n\n- severity: high\n- areas: web, gateway");
});

test("nothing to say sends nothing", async () => {
	expect(openUIActionMessage({ type: "continue_conversation", params: {}, humanFriendlyMessage: "  " })).toBeUndefined();
	sent.length = 0;
	await sendOpenUIAction("c1", { type: "continue_conversation", params: {}, humanFriendlyMessage: "" });
	expect(sent).toEqual([]);
});

test("a named form can submit both a field named value and other fields", () => {
	expect(
		openUIActionMessage({
			type: "continue_conversation",
			formName: "contact",
			formState: { contact: { value: { value: "Ada" }, email: { value: "a@x" } } },
		}),
	).toBe("- value: Ada\n- email: a@x");
});

test("continue_conversation prompts the chat, as a follow-up while it is busy", async () => {
	sent.length = 0;
	await sendOpenUIAction("c1", { type: "continue_conversation", params: {}, humanFriendlyMessage: "Yes" });
	useChats.setState(s => ({ chats: { ...s.chats, c2: { busy: true } as never } }));
	await sendOpenUIAction("c2", { type: "continue_conversation", params: {}, humanFriendlyMessage: "Also this" });
	expect(sent).toEqual([
		{ chatId: "c1", command: { type: "prompt", message: "Yes" } },
		{ chatId: "c2", command: { type: "prompt", message: "Also this", streamingBehavior: "followUp" } },
	]);
});

test("open_url opens only http(s) links; other action types do nothing", async () => {
	sent.length = 0;
	opened.length = 0;
	await sendOpenUIAction("c1", { type: "open_url", params: { url: "javascript:alert(1)" } });
	await sendOpenUIAction("c1", { type: "open_url", params: { url: "file:///etc/passwd" } });
	await sendOpenUIAction("c1", { type: "open_url", params: { url: "https://example.com/docs" } });
	await sendOpenUIAction("c1", { type: "custom", params: { anything: true } });
	expect(opened).toEqual(["https://example.com/docs"]);
	expect(sent).toEqual([]);
});
