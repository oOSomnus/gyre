import * as Dialog from "@radix-ui/react-dialog";
import { AlertTriangle } from "lucide-react";
import { useLayoutEffect, useRef } from "react";
import { finishWorkspaceDialog, useWorkspaceDialog } from "../store/workspace-dialogs";

export function WorkspaceDialog() {
	const request = useWorkspaceDialog(s => s.request);
	const accept = useRef<HTMLButtonElement>(null);
	useLayoutEffect(() => {
		if (request?.kind === "notice") accept.current?.focus();
	}, [request]);
	if (!request) return null;
	return (
		<Dialog.Root open onOpenChange={open => { if (!open) finishWorkspaceDialog(null); }}>
			<Dialog.Portal>
				<Dialog.Overlay className="gy-ob-drawer-overlay" />
				<Dialog.Content className="gy-ob-dialog" {...(request.message ? {} : { "aria-describedby": undefined })} onCloseAutoFocus={event => {
					event.preventDefault();
					if (request.returnFocus?.isConnected) request.returnFocus.focus();
					if (document.activeElement === document.body) document.querySelector<HTMLElement>('.gy-ob-tabs [aria-selected="true"]')?.focus();
				}}>
					<div className="gy-ob-dialog-heading">
						{(request.danger || request.kind === "notice") && <AlertTriangle size={21} aria-hidden />}
						<Dialog.Title>{request.title}</Dialog.Title>
					</div>
					<form onSubmit={event => {
						event.preventDefault();
						finishWorkspaceDialog(String(new FormData(event.currentTarget).get("value") ?? ""));
					}}>
						<div className="gy-ob-dialog-body">
							{request.message && <Dialog.Description>{request.message}</Dialog.Description>}
							{request.kind === "prompt" && <input name="value" className="gy-input" aria-label={request.title} defaultValue={request.initial} autoFocus />}
						</div>
						<div className="gy-ob-dialog-actions">
							{request.kind !== "notice" && <Dialog.Close className="gy-btn">Cancel</Dialog.Close>}
						<button ref={accept} type="submit" className={`gy-btn ${request.danger ? "danger" : "primary"}`}>{request.accept}</button>
						</div>
					</form>
				</Dialog.Content>
			</Dialog.Portal>
		</Dialog.Root>
	);
}
