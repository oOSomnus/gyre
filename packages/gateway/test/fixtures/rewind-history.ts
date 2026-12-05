export const rewindImage = {
	type: "image" as const,
	mimeType: "image/png",
	data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX2kAAAAASUVORK5CYII=",
};

const timestamp = Date.UTC(2026, 0, 1);

export const rewindEntries = [
	{ id: "first-prompt", parentId: null, type: "message", message: { role: "user", timestamp, content: [{ type: "text", text: "First prompt" }] } },
	{ id: "first-reply", parentId: "first-prompt", type: "message", message: { role: "assistant", timestamp: timestamp + 1, content: [{ type: "text", text: "First reply" }] } },
	{ id: "second-prompt", parentId: "first-reply", type: "message", message: { role: "user", timestamp: timestamp + 2, content: [{ type: "text", text: "Second prompt" }, rewindImage] } },
	{ id: "second-reply", parentId: "second-prompt", type: "message", message: { role: "assistant", timestamp: timestamp + 3, content: [{ type: "text", text: "Second reply" }] } },
];

export const rewindHistory = { entries: rewindEntries, leafId: "second-reply" };
