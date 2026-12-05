# Architecture

Gyre runs the installed omp executable in RPC mode. The gateway manages processes and persistent UI state. The browser and desktop app use the same web client.

```mermaid
flowchart LR
    Desktop["Tauri desktop shell"] -->|Starts sidecar| Gateway["Bun gateway"]
    Desktop -->|Loads UI| Web["React web client"]
    Web <-->|HTTP /api and WebSocket /ws| Gateway
    Gateway <-->|NDJSON over stdio| Omp["omp RPC process per chat"]
    Omp -->|Loads| Extension["Gyre omp extension"]
    Gateway --> SQLite[("Gyre SQLite database")]
```

| Area | Entry point |
|---|---|
| Web client | [App.tsx](../packages/web/src/App.tsx) |
| Gateway | [main.ts](../packages/gateway/src/main.ts), [server.ts](../packages/gateway/src/server.ts) |
| Browser–gateway wire types | [protocol/src/index.ts](../packages/protocol/src/index.ts) |
| omp extension | [omp-extension/src/index.ts](../packages/omp-extension/src/index.ts) |
| Desktop shell | [desktop/src-tauri/src/lib.rs](../apps/desktop/src-tauri/src/lib.rs) |

## Chats and terminals

[omp-process.ts](../packages/gateway/src/omp-process.ts) starts `omp --mode rpc-ui`, negotiates protocol v2 and reassembles chunked frames with omp's `RpcFrameDecoder`. It matches responses to requests by ID and forwards events. Closing stdin requests a clean omp shutdown.

[chats.ts](../packages/gateway/src/chats.ts) keys chats by pane ID. Reloading the UI can reattach to the same process. Restarting a chat opens its existing session file in a new process, which lets omp discover changed hooks, MCP servers and extensions. With no subscribers, the gateway checks after 10 minutes and closes the chat if the agent is idle. A close during startup also stops that process unless a newer open has taken ownership.

### Wire protocol

The client sends `hello` with its access token. It uses `open_chat`, `subscribe` and `close_chat` for chat lifecycle, `rpc` for omp commands and `ui_response` for dialog answers. The gateway replies with `welcome` after authentication, correlates requests with `result.reqId`, and streams `chat` lifecycle updates and `frame` events.

On attachment, `chat_replay` introduces the chat, followed by retained presentation state and unanswered dialogs. The client reloads transcript history through omp. Both sides use [ui-requests.ts](../packages/protocol/src/ui-requests.ts) to classify dialog, presentation and cancellation frames. Unknown request methods are kept for replay and shown with their payload and a dismiss action.

omp accepts one sub-agent subscription level per process. The gateway sends the highest level requested by any subscriber and forwards `subagent_event` only to subscribers that asked for `events`. [session-events.ts](../packages/web/src/store/session-events.ts) folds message and tool frames for both main and sub-agent transcripts. The main chat's Events pane shows its raw frames, while the Sub-agent pane receives the sub-agent stream. Unknown tools and message roles have generic renderers.

The gateway uses Bun's native PTY. A terminal is keyed by project and pane ID and lives across component remounts. The UI detaches on unmount, reattaches with scrollback and closes the shell when the pane closes. The attachment ID returned by `pty_open` is its `reqId`. Clients must use a new request ID for each open on a socket so a delayed detach cannot release a newer attachment. See [pty.ts](../packages/gateway/src/pty.ts).

## State and storage

- The gateway stores projects, workspaces and UI key/value records in `gyre.db` under `GYRE_DATA_DIR` (default `~/.gyre`). Per-chat plan preferences live in that directory's `plan-prefs/`, and feature switches in `features.json`. omp owns chat sessions. The web client keeps the theme, active workspace and notification history in browser storage. See [db.ts](../packages/gateway/src/db.ts), [app store](../packages/web/src/store/app.ts) and [notifications store](../packages/web/src/store/notifications.ts).
- Workspaces save the split tree, pane specs, hidden and floating panes, and focus history. Saves compare workspace revisions and return `409` on conflict. The client reloads the workspace on conflict. Deleted IDs stay tombstoned, so a new workspace needs a new ID. See [db.ts](../packages/gateway/src/db.ts).
- `GET /api/kv/ui.*` returns an `ETag`. A `PUT` with `If-Match` updates only that version and returns `412` on conflict. Agent Studio uses this to merge changes to different agent drafts and detect concurrent edits to the same draft. See [agent-drafts.ts](../packages/web/src/lib/agent-drafts.ts).
- At startup, the gateway checks `omp --version` and lists models in the background. `ompStatus` is `checking`, `ok`, `missing`, `no-models` or `unknown`. Chat opens wait for an ongoing check and return `omp_setup` for `missing` or `no-models`. An `unknown` result lets the chat attempt startup. `POST /api/omp/recheck` reruns the checks. See [server.ts](../packages/gateway/src/server.ts).

### Feature switches and OpenUI

`GET`/`PUT /api/features` reads and writes Gyre-wide switches (`GyreFeatures` in [protocol](../packages/protocol/src/index.ts)). `PUT` accepts only boolean values, merges them into the saved set and writes `features.json` under `GYRE_DATA_DIR` by writing a temporary file and renaming it. Every chat's omp gets that path as `GYRE_FEATURES`.

When `openui` is on, the omp extension's `before_agent_start` handler ([openui.ts](../packages/omp-extension/src/openui.ts)) appends OpenUI's component reference to the main agent's system prompt. It reads the file each turn, so a change applies from the next message. Subagents never get the reference.

The reference is generated, not loaded at runtime. [openui-prompt.ts](../packages/web/src/lib/openui-prompt.ts) builds it from `@openuidev/react-ui`'s full library with Gyre's rules, and `bun run openui-prompt` writes it to [openui-prompt.generated.ts](../packages/omp-extension/src/openui-prompt.generated.ts), so omp never loads React. A test fails when the checked-in copy is stale; regenerate it after upgrading `@openuidev/*`.

In the web client, [Markdown](../packages/web/src/chat/Markdown.tsx) sends `openui-lang` fences to the lazily loaded [OpenUIBlock](../packages/web/src/chat/OpenUIBlock.tsx), which renders with `@openuidev/react-lang`. OpenUI's theme variables are scoped to `.gy-openui`, and the transcript's Markdown element styles skip that subtree. Actions go through `sendOpenUIAction` in [actions.ts](../packages/web/src/store/actions.ts): `continue_conversation` becomes a prompt, `open_url` opens only `http(s)` links, and anything else is ignored. No tool provider is connected, so OpenUI `Query` and `Mutation` never run.

### omp settings and files

The gateway uses [omp-cli.ts](../packages/gateway/src/omp-cli.ts) for allowlisted settings, skills and bundled agents. `PATCH /api/omp/config` changes one assignment in `modelRoles` or `task.agentModelOverrides`. Mutations are serialized and merged into the latest saved map. A `null` value removes the assignment.

User agent definitions and MCP config live in omp's agent directory. Project definitions and MCP config live under `<project>/.omp/`. Hook Studio writes `hooks/{pre,post}/<tool>.ts` or `.js` under either location, with `*` for a wildcard hook. Hook saves check syntax and look for a default export, then save against the version that was read. See [studio.ts](../packages/gateway/src/studio.ts) and [hooks.ts](../packages/gateway/src/hooks.ts).

Session listing uses omp's in-process `SessionManager.list` or `listAll`. The import is lazy and isolated in [sessions.ts](../packages/gateway/src/sessions.ts).

## Project files and Git

The project file API checks canonical paths against the project root and opens files through contained directory descriptors. An in-project symlink resolves to its target. The Add Project folder picker (`GET /api/fs/browse`) can browse folders the gateway user can read before a project exists.

`GET /api/fs/read` returns a SHA-256 version when the whole file was read. Send that version as `baseVersion` on `PUT /api/fs/write`. A conflict returns `412` with the current version when available. Use `baseVersion: null` for a create. The gateway serializes saves to each file and publishes a synced temporary sibling in one step. Creates use a no-replace rename or a hard link. On filesystems that support an atomic swap, saves verify the replaced file and attempt to restore it on conflict. The fallback checks the file immediately before rename, leaving a race with external writers. See [fs.ts](../packages/gateway/src/fs.ts) and [contained-file.ts](../packages/gateway/src/contained-file.ts).

The Git pane runs the Git CLI from the repository root containing the project. Mutations are serialized per repository. A hunk action rebuilds the diff and looks up the requested hunk by ID, returning `409` if it no longer matches. Generate runs `omp commit --legacy --dry-run --no-changelog` against staged changes. The staged-changes requirement keeps omp from staging everything when its index is empty. See [git.ts](../packages/gateway/src/git.ts) and [commit-message.ts](../packages/gateway/src/commit-message.ts).

Review snapshots the repository work tree before and after each agent run. The extension uses a temporary Git index and records tree IDs, which include untracked files except ignored ones. It retains up to 30 turns per session and prunes other sessions untouched for 14 days when attaching to a session. Git refs keep the recorded trees available. Review compares these trees or snapshots the current work tree for **Since then**. Revert updates the work tree while leaving the real index alone. See [turns.ts](../packages/omp-extension/src/turns.ts) and [git.ts](../packages/gateway/src/git.ts).

## Gateway access and previews

The gateway binds to loopback by default. It accepts loopback hostnames, its configured bind host and names in `GYRE_ALLOWED_HOSTS`. `/api/health` is public on those hosts. Other application API calls require the token. WebSocket clients authenticate with `hello`. The app page embeds the token for loopback peers using a loopback hostname and for clients with a valid login cookie.

Remote login exchanges the token for an HttpOnly cookie. For cookie-authenticated writes that carry an `Origin`, the gateway rejects a host or port that differs from the request's `Host`. The app page blocks framing. See [server.ts](../packages/gateway/src/server.ts) and [remote setup](../README.md#remote-access).

For remote Browser panes, the gateway serves one preview proxy per target port on a separate origin. The proxy exchanges a single-use token for a preview cookie, strips Gyre cookies before forwarding, rewrites redirects back to the proxy where applicable and bridges WebSockets. It stops when the last pane releases it. See [preview.ts](../packages/gateway/src/preview.ts).

## Desktop and releases

[build-desktop.ts](../scripts/build-desktop.ts) builds the web client, compiles the gateway with Bun and stages it as the Tauri sidecar. The bundle includes the web assets and the omp extension. The shell starts the gateway on a free port, reads the `GYRE_READY` line and opens the returned URL with its token. On exit it closes the sidecar's stdin and gives it 10 seconds to shut down before killing it. The desktop shell focuses the existing window on a second launch and opens external links in the system browser. See [lib.rs](../apps/desktop/src-tauri/src/lib.rs) and [tauri.conf.json](../apps/desktop/src-tauri/tauri.conf.json).

Both editions find omp through `OMP_PATH`, `PATH` and common install directories. When needed, the gateway adds Bun's bin directory to the child's search path. See [omp-path.ts](../packages/gateway/src/omp-path.ts).

[build-release.ts](../scripts/build-release.ts) replaces `dist/release/` with web archives, a manifest containing the Gyre and tested omp versions, the icon and checksums. Each archive contains the gateway, built web assets, extension source and a `VERSION` file beneath `gyre/`. The [release workflow](../.github/workflows/release.yml) adds the desktop bundles and installer, regenerates checksums and publishes the assets under stable filenames.

[install.sh](../install.sh) records the version, edition and install directories in the launcher. `gyre update` downloads the current installer from `main` and uses that record to update in place. For web and AppImage installs the launcher is published last so a failed update can restore the previous assets. apt manages the system package.

## Tracking omp upstream

Run the installed omp binary as shipped, using its RPC and extension APIs. Keep the gateway and extension npm pins aligned with the tested executable. Use omp's CLI for settings and its file formats for agent, hook and MCP files.

Discover commands through `get_available_commands` and `available_commands_update`, models through `get_model_picker`, thinking levels through `get_state.thinkingLevels` and login providers through `get_login_providers`. When omp advertises the name or alias of a Gyre local command, its version takes precedence.

### Coupling points

| Integration | Source and checks |
|---|---|
| RPC framing, state, model picker, command discovery and replies, dialogs, session listing | [Gateway contract tests](../packages/gateway/test/contract.test.ts) and [browser smoke test](../packages/e2e/run.ts) |
| Tool result details and sub-agent event/history payloads | [Tool renderers](../packages/web/src/tools/registry.tsx), [sub-agent transcript tests](../packages/web/test/subagent-transcript.test.ts), [gateway tests](../packages/gateway/test/gateway.test.ts) |
| `ask` form markup: `<booldeck>` yes/no cards, `<pre class="mermaid">` diagrams and `<img>` pictures | [Form module](../packages/web/src/lib/ask-form.ts), [form tests](../packages/web/test/ask-form.test.ts) and [gateway contract tests](../packages/gateway/test/contract.test.ts) |
| omp config output, hook loading and Git commit-generator flags | [Gateway contract tests](../packages/gateway/test/contract.test.ts) |
| Plan APIs and Plannotator's event bus | [Extension tests](../packages/omp-extension/test/extension.test.ts) and [gateway contract tests](../packages/gateway/test/contract.test.ts) |
| Job snapshot payload and turn lifecycle | [Job tests](../packages/omp-extension/test/jobs.test.ts), [turn tests](../packages/omp-extension/test/turns.test.ts) and [gateway contract tests](../packages/gateway/test/contract.test.ts) |
| Compile-time omp imports | [Gateway build script](../packages/gateway/package.json), which treats `omp-legacy-pi-modules` as external |

### Plan mode and upstream

Gyre implements plan review for RPC through its omp extension. The extension sends plan state to the client in the `gyre.plan` widget. The UI sends decisions through `/gyre-plan` and persists role and context choices through `/api/chats/:id/plan-prefs`.

Approval verifies that the submitted file still matches the reviewed plan. A fresh session receives a copy of the plan at the same `local://` path. Feedback and approval dispatch the follow-up message after the state transition and let the command return while the new run proceeds. This lets a feedback run call `submit_plan` again without waiting for itself to finish. See [extension code](../packages/omp-extension/src/index.ts) and the [plan review workflow](ux-spec.md#plan-mode).

### Plan mode shell policy

The extension restricts recognized file-writing tools to session-local `local://` paths during planning. The prompts prohibit state changes and the shell guard blocks some commands. Shell commands still run with the gateway user's permissions. See [plan guard](../packages/omp-extension/src/index.ts) and [plan prompts](../packages/omp-extension/src/prompts.ts).

### Upgrade procedure

1. Install the target omp version on `PATH`. Use `omp update` to update an existing installation or install a specific version with Bun.
2. Run `bun scripts/bump-omp.ts`. It checks the installed executable, changes both npm pins, installs dependencies, type-checks the packages and runs the extension and gateway tests.
3. Compare omp's `plan-mode-active.md` and `plan-mode-approved.md` with [Gyre's adapted prompts](../packages/omp-extension/src/prompts.ts). Run the [browser smoke test](../README.md#run-checks) to verify the UI against the new binary.

[CI](../.github/workflows/ci.yml) checks the pinned and latest omp releases on pushes to `main`, pull requests and a daily schedule.
