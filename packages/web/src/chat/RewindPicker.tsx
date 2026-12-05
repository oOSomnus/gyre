import * as Dialog from "@radix-ui/react-dialog";
import { Command } from "cmdk";
import { Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import { textOf } from "../lib/omp";
import { useChats } from "../store/chats";
import { readRewindChoices, rewindToEntry } from "../store/rewind";
import { time } from "./Cards";

export function RewindPicker({ chatId }: { chatId: string }) {
	const [choices, setChoices] = useState<Awaited<ReturnType<typeof readRewindChoices>>>();
	const [error, setError] = useState<string>();
	const close = () => useChats.getState().patch(chatId, { rewindPickerOpen: false });

	useEffect(() => {
		let open = true;
		void readRewindChoices(chatId).then(
			data => {
				if (open) setChoices(data);
			},
			error => {
				if (open) setError((error as Error).message);
			},
		);
		return () => {
			open = false;
		};
	}, [chatId]);

	return (
		<Dialog.Root open onOpenChange={open => { if (!open) close(); }}>
			<Dialog.Portal>
				<Dialog.Overlay className="fixed inset-0 z-40 bg-black/35" />
				<Dialog.Content className="gy-panel fixed left-1/2 top-[12vh] z-50 w-[min(640px,92vw)] -translate-x-1/2 overflow-hidden border shadow-[var(--shadow)]">
					<div className="space-y-1 px-4 pb-2 pt-4">
						<Dialog.Title className="text-[14px] font-medium">Rewind to a message</Dialog.Title>
						<Dialog.Description className="text-[12px]" style={{ color: "var(--text-dim)" }}>
							Continue from this point in a new session. The original stays in Sessions.
						</Dialog.Description>
					</div>
					<Command loop label="Search messages">
						<Command.Input
							placeholder="Search messages…"
							className="h-10 w-full border-b bg-transparent px-4 text-[13px] outline-none"
							style={{ borderColor: "var(--border)" }}
						/>
						<Command.List className="max-h-[55vh] overflow-y-auto p-1">
							{error ? (
								<div role="alert" className="px-3 py-2 text-[12px]" style={{ color: "var(--err)" }}>{error}</div>
							) : !choices ? (
								<div role="status" className="flex items-center gap-2 px-3 py-2 text-[12px]">
									<Loader2 size={13} className="animate-spin" /> Loading messages…
								</div>
							) : (
								<>
									<Command.Empty className="px-3 py-2 text-[12px]" style={{ color: "var(--text-dim)" }}>
										{choices.entries.length ? "No matching messages." : "There are no saved messages to rewind to."}
									</Command.Empty>
									{[...choices.entries].reverse().map(({ id, message }) => {
										const role = message.role === "user" ? "User" : "Assistant";
										const text = textOf(message.content).replace(/\s+/g, " ").trim() ||
											(message.role === "user" ? "Image attachment" : "Assistant message");
										return (
											<Command.Item
												key={id}
												value={id}
												keywords={[role, text]}
												onSelect={() => {
													if (!choices.leafId) return;
													close();
													void rewindToEntry(chatId, { sessionPath: choices.sessionPath, leafId: choices.leafId, entryId: id });
												}}
												className="flex cursor-pointer items-baseline gap-2 px-3 py-2 text-[13px]"
											>
												<span className="gy-label w-16 shrink-0">{role}</span>
												<span className="min-w-0 flex-1 truncate">{text}</span>
												<span className="shrink-0 font-mono text-[11px]" style={{ color: "var(--text-dim)" }}>{time(message.timestamp)}</span>
											</Command.Item>
										);
									})}
								</>
							)}
						</Command.List>
					</Command>
					<div className="flex justify-end border-t px-3 py-2" style={{ borderColor: "var(--border)" }}>
						<Dialog.Close asChild>
							<button type="button" className="gy-btn">Cancel</button>
						</Dialog.Close>
					</div>
				</Dialog.Content>
			</Dialog.Portal>
		</Dialog.Root>
	);
}
