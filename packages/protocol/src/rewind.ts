export interface RewindEntry<Message> {
	id: string;
	parentId: string | null;
	type: string;
	message?: Message;
}

export interface RewindHistory<Message> {
	entries: RewindEntry<Message>[];
	leafId: string | null;
}

export interface RewindTarget {
	sessionPath: string;
	leafId: string;
	entryId: string;
}

export interface PromptImage {
	type: "image";
	data: string;
	mimeType: string;
}

export type RewindResult =
	| { outcome: "cancelled" | "already_there" }
	| { outcome: "rewound"; draft?: { text: string; images: PromptImage[] } };

/** get_entries is append history, which also contains entries off the active branch. */
export function activeBranch<Message>({ entries, leafId }: RewindHistory<Message>): RewindEntry<Message>[] {
	const byId = new Map(entries.map(entry => [entry.id, entry]));
	const branch: RewindEntry<Message>[] = [];
	for (let id = leafId; id !== null;) {
		const entry = byId.get(id);
		if (!entry) throw new Error("Could not read the active session history.");
		byId.delete(id);
		branch.push(entry);
		id = entry.parentId;
	}
	return branch.reverse();
}
