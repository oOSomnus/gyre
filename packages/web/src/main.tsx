import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { applyFontSize } from "./lib/font-size";
import { gateway, token } from "./lib/gateway";
import { wireOmpStatus } from "./lib/ompStatus";
import { readTheme, useApp } from "./store/app";
import { chatLifecycle } from "./store/chat-lifecycle";
import { useChats, wireChatStore } from "./store/chats";
import { useNotifications, wireNotifications } from "./store/notifications";
import "./styles.css";

// Report UI errors to the gateway log (desktop webviews have no devtools).
function report(level: string, message: string) {
	void fetch("/api/client-log", {
		method: "POST",
		headers: { "content-type": "application/json", "x-gyre-token": token },
		body: JSON.stringify({ level, message }),
	}).catch(() => undefined);
}
window.addEventListener("error", e => report("error", `${e.message} @ ${e.filename}:${e.lineno}`));
window.addEventListener("unhandledrejection", e => report("rejection", String((e.reason as Error)?.stack ?? e.reason)));

// Apply appearance preferences before the first render.
document.documentElement.dataset.theme = readTheme();
document.documentElement.dataset.layout = useApp.getState().layoutMode;
applyFontSize(useApp.getState().fontSize);
wireChatStore({ accepts: chatLifecycle.accepts });
wireOmpStatus();
wireNotifications();
// Store handles for tests and debugging from the devtools console.
(window as unknown as { __gyre: unknown }).__gyre = { useApp, useChats, useNotifications };
gateway.connect();

const root = document.getElementById("root");
if (root) {
	createRoot(root).render(
		<StrictMode>
			<App />
		</StrictMode>,
	);
}
