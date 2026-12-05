import { afterAll, expect, spyOn, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Chat } from "../src/chats";
import { OmpCommandError, OmpProcess } from "../src/omp-process";
import { rewindChat } from "../src/rewind";
import { rewindHistory, rewindImage } from "./fixtures/rewind-history";

const cwd = mkdtempSync(join(tmpdir(), "gyre-rewind-recovery-"));
const sessionPath = join(cwd, "original.jsonl");
const rewoundPath = join(cwd, "rewound.jsonl");
await Bun.write(sessionPath, "");
afterAll(() => rmSync(cwd, { recursive: true, force: true }));

function setup(resultingSession: string | undefined) {
	const process = new OmpProcess({ cwd, onFrame: () => {}, onExit: () => {} });
	const chat = new Chat({ chatId: "rewind", projectId: "test", cwd, status: "ready", sessionPath }, process);
	const failure = new OmpCommandError("branch response failed", "branch", "timeout");
	let rewindSent = false;
	const calls = spyOn(process, "send").mockImplementation(async command => {
		const reply = (data: unknown) => ({ type: "response" as const, command: command.type, success: true, data });
		if (command.type === "get_entries") return reply(rewindHistory);
		if (command.type === "get_state") {
			if (rewindSent && !resultingSession) throw new OmpCommandError("state timed out", "get_state", "timeout");
			return reply({ sessionFile: rewindSent ? resultingSession : sessionPath, isSettled: true });
		}
		expect(command).toEqual({ type: "branch", entryId: "second-prompt" });
		rewindSent = true;
		throw failure;
	});
	const rewind = () => rewindChat(chat, { sessionPath, entryId: "second-prompt", leafId: rewindHistory.leafId });
	return { calls, chat, failure, process, rewind };
}

test("a committed branch with a failed response still restores the selected draft", async () => {
	const { chat, rewind } = setup(rewoundPath);
	await expect(rewind()).resolves.toEqual({ outcome: "rewound", draft: { text: "Second prompt", images: [rewindImage] } });
	expect(chat.info).toMatchObject({ sessionPath: rewoundPath, rewindRevision: 1 });
	expect(chat.rewinding).toBe(false);
});

test("an error before changing sessions is still a failed rewind", async () => {
	const { chat, failure, rewind } = setup(sessionPath);
	await expect(rewind()).rejects.toBe(failure);
	expect(chat.info.sessionPath).toBe(sessionPath);
	expect(chat.info.rewindRevision).toBeUndefined();
	expect(chat.rewinding).toBe(false);
});

test("an unconfirmed rewind keeps its gate until omp stops", async () => {
	const { calls, chat, process, rewind } = setup(undefined);
	const stopping = Promise.withResolvers<void>();
	const stopped = Promise.withResolvers<void>();
	spyOn(process, "stop").mockImplementation(() => {
		stopping.resolve();
		return stopped.promise;
	});
	const pending = rewind().catch(error => error);
	await Promise.race([stopping.promise, pending]);
	try {
		expect(chat.rewinding).toBe(true);
		expect(calls.mock.calls.at(-1)).toEqual([{ type: "get_state" }, expect.any(Number)]);
		await expect(rewind()).rejects.toMatchObject({ code: "rewind_pending" });
	} finally {
		stopped.resolve();
	}
	expect(await pending).toMatchObject({ code: "rewind_unresolved" });
	expect(chat.rewinding).toBe(false);
});
