/**
 * Slash commands Gyre contributes to the composer and palette.
 *
 * Some omp builtins (`/new`, `/clear`, `/resume`, `/model`, `/settings`, …) are
 * implemented only in omp's TUI: they are missing from `get_available_commands`
 * and, typed over RPC, reach the model as plain text. Gyre intercepts the
 * useful ones and maps them onto RPC commands or its own panes. If a future omp
 * advertises a command with the same name, omp's version wins.
 */
import { gateway } from "../lib/gateway";
import type { SlashCommand } from "../lib/omp";
import { openChatPane, openGitPane, useApp } from "../store/app";
import { startFreshSession, useChats } from "../store/chats";
import { openRewindPicker } from "../store/rewind";

interface LocalCommand extends SlashCommand {
	/** Commands without a handler go through the usual prompt flow. */
	run?(chatId: string, args: string): Promise<void> | void;
}

function notice(chatId: string, level: "info" | "warning" | "error", message: string): void {
	useChats.getState().apply(chatId, { type: "notice", level, message });
}

async function freshSession(chatId: string, label: string, linkParent: boolean): Promise<void> {
	const chat = useChats.getState().chats[chatId];
	if (chat?.busy) {
		notice(chatId, "warning", `${label}: wait for the current response to finish, or stop it first.`);
		return;
	}
	const parentSession = linkParent ? chat?.info.sessionPath : undefined;
	const created = await startFreshSession(chatId, parentSession);
	if (!created) notice(chatId, "warning", `${label} was cancelled by an extension.`);
	else if (linkParent) notice(chatId, "info", parentSession ? "Context cleared. The previous conversation is still in Sessions." : "Context cleared.");
}

const LOCAL_COMMANDS: LocalCommand[] = [
	{
		name: "clear",
		description: "Clear the conversation context (previous conversation stays in Sessions)",
		source: "gyre",
		run: chatId => freshSession(chatId, "Clear", true),
	},
	{
		name: "new",
		description: "Start a new session in this pane",
		source: "gyre",
		run: chatId => freshSession(chatId, "New session", false),
	},
	{
		name: "resume",
		description: "Open the session list to resume an earlier session",
		source: "gyre",
		run: chatId => {
			const projectId = useChats.getState().chats[chatId]?.info.projectId;
			useApp.getState().addPane({ kind: "sessions", projectId });
		},
	},
	{
		name: "rewind",
		description: "Continue from a saved message in this pane",
		source: "gyre",
		run: (chatId, args) => {
			if (args) notice(chatId, "warning", "Enter /rewind to open the message picker.");
			else openRewindPicker(chatId);
		},
	},
	{
		name: "model",
		description: "Switch model for this chat",
		source: "gyre",
		run: chatId => useApp.getState().openModelPicker(chatId),
	},
	{
		name: "git",
		description: "Open the Git pane: diff, staging and commit (optionally pinned to a revision)",
		input: { hint: "[revision]" },
		source: "gyre",
		run: (chatId, args) => {
			const projectId = useChats.getState().chats[chatId]?.info.projectId;
			if (!projectId) {
				notice(chatId, "warning", "Git: this chat has no project.");
				return;
			}
			const revision = args.split(/\s+/)[0] || undefined;
			if (revision?.startsWith("-")) {
				notice(chatId, "warning", "Git: give a revision such as HEAD~2 or a commit sha.");
				return;
			}
			openGitPane(projectId, revision, chatId);
		},
	},
	{
		name: "review",
		description: "Review the agent's changes turn by turn: diffs, revert, line comments",
		source: "gyre",
		run: chatId => void openChatPane("review", chatId),
	},
	{
		name: "openui",
		description: "Request an OpenUI visualization for this reply",
		input: { hint: "[prompt]" },
		source: "gyre",
	},
	{
		name: "settings",
		description: "Open settings",
		source: "gyre",
		run: () => useApp.getState().addPane({ kind: "settings" }),
	},
];

/** Local commands not shadowed by a command omp advertises. */
export function localCommands(ompCommands: SlashCommand[]): SlashCommand[] {
	const taken = new Set(ompCommands.flatMap(c => [c.name, ...(c.aliases ?? [])]));
	return LOCAL_COMMANDS.filter(c => !taken.has(c.name));
}

/** The local command `text` invokes, bound to its arguments, or undefined when omp should handle it. */
export function findLocalCommand(chatId: string, text: string): (() => Promise<void>) | undefined {
	const match = /^\/(\S+)(?:\s+([\s\S]*))?$/.exec(text.trim());
	if (!match) return undefined;
	const ompCommands = useChats.getState().chats[chatId]?.commands ?? [];
	const command = LOCAL_COMMANDS.find(c => c.name === match[1] && localCommands(ompCommands).includes(c));
	const run = command?.run;
	if (!run) return undefined;
	return async () => run(chatId, match[2]?.trim() ?? "");
}

/** Runs `text` if it is a local command. Returns false when omp should handle it. */
export async function runLocalCommand(chatId: string, text: string): Promise<boolean> {
	const run = findLocalCommand(chatId, text);
	if (!run) return false;
	await run();
	return true;
}
