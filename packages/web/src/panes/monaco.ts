import { loader } from "@monaco-editor/react";
import * as monaco from "monaco-editor/editor/editor.api";
import "monaco-editor/basic-languages/monaco.contribution";
import EditorWorker from "monaco-editor/editor/editor.worker?worker";
import { OPENBRIDGE_PALETTES, THEMES, type ThemeId } from "../lib/themes";
import type { LayoutMode } from "../lib/layout-mode";

// Keep the editor and syntax workers local for the packaged desktop app.
self.MonacoEnvironment = { getWorker: () => new EditorWorker() };
loader.config({ monaco: monaco as unknown as typeof import("monaco-editor") });

function baseTheme(theme: ThemeId) {
	return THEMES[theme].scheme === "light" ? "vs" : "vs-dark";
}

for (const id of OPENBRIDGE_PALETTES) {
	const { xterm, swatches } = THEMES[id];
	monaco.editor.defineTheme(`gyre-${id}`, {
		base: baseTheme(id),
		inherit: true,
		rules: [
			{ token: "keyword", foreground: xterm.blue },
			{ token: "string", foreground: xterm.green },
			{ token: "comment", foreground: xterm.white },
			{ token: "number", foreground: xterm.magenta },
		],
		colors: {
			"editor.background": xterm.background,
			"editor.foreground": xterm.foreground,
			"editorCursor.foreground": xterm.cursor,
			"editor.selectionBackground": xterm.selectionBackground,
			"editorGutter.background": swatches[0],
			"editorLineNumber.foreground": xterm.white ?? xterm.foreground,
			"editorLineNumber.activeForeground": xterm.foreground,
			"diffEditor.insertedTextBackground": `${xterm.green}32`,
			"diffEditor.removedTextBackground": `${xterm.red}32`,
		},
	});
}

export function editorTheme(layout: LayoutMode, theme: ThemeId): string {
	return layout === "openbridge" ? `gyre-${theme}` : baseTheme(theme);
}

export { monaco };
