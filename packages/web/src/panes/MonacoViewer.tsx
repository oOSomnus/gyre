import Editor from "@monaco-editor/react";
import { useRef } from "react";
import { useApp } from "../store/app";
import { editorTheme } from "./monaco";

/**
 * A Monaco editor for one file. Read-only unless `readOnly` is false; then `onChange`
 * reports every edit and Ctrl/Cmd+S calls `onSave`. `value` is the saved text: changing
 * it (a reload) replaces the buffer, while typing leaves it alone.
 */
export default function MonacoViewer({
	path,
	content,
	modelKey,
	readOnly = true,
	onChange,
	onSave,
}: {
	path: string;
	content: string;
	/** Prefix that keeps two panes on the same file from sharing one Monaco model. */
	modelKey?: string;
	readOnly?: boolean;
	onChange?: (value: string) => void;
	onSave?: () => void;
}) {
	const theme = useApp(s => editorTheme(s.layoutMode, s.theme));
	const fontSize = useApp(s => s.fontSize);
	const saveRef = useRef(onSave);
	saveRef.current = onSave;
	return (
		// Ctrl/Cmd+S is caught here, per editor: Monaco's addCommand is global, so with two
		// editors open the last one registered would take every save.
		<div
			className="h-full"
			onKeyDownCapture={event => {
				if (!saveRef.current || !(event.ctrlKey || event.metaKey) || event.altKey || event.key.toLowerCase() !== "s") return;
				event.preventDefault();
				event.stopPropagation();
				saveRef.current();
			}}
		>
			<Editor
				path={modelKey ? `${modelKey}/${path}` : path}
				value={content}
				theme={theme}
				onChange={value => onChange?.(value ?? "")}
				options={{
					readOnly,
					minimap: { enabled: false },
					fontSize,
					fontFamily: "JetBrains Mono, IBM Plex Mono, ui-monospace, monospace",
					scrollBeyondLastLine: false,
					renderLineHighlight: readOnly ? "none" : "line",
					automaticLayout: true,
				}}
			/>
		</div>
	);
}
