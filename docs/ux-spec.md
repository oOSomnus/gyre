# Gyre interface guide

For installation and project setup, see the [README](../README.md).

## Workspaces and panes

A workspace groups views. In OpenBridge, use **Application navigation** to switch workspaces or open pages such as Chat, Files, Review, and Task Manager. The top bar shows your current workspace and page. On narrower screens, the navigation button opens a drawer. Each open view gets a tab. Choose **Open alongside** in the tab bar to pin a second view. When the workspace is too narrow for a split, Gyre shows the selected view and keeps both tabs available. Use **View actions** to move a view between workspaces.

In Classic, use the minimaps in the top bar to switch workspaces and see which chats are running, need attention, finished or failed. New panes split the largest docked pane along its longer side. When space runs out, Gyre moves the least recently focused docked panes to the hidden bar and restores them as space returns. A pane you hide manually stays there until you restore it. Hover a chip in the hidden bar to preview its pane. Terminals show a placeholder. Click a chip to restore the pane.

In Classic, choose **Float** in the pane menu, drag the title bar to move the pane and drag its corner to resize it. Use **Dock into grid** to return it to the tiling layout. At 767 CSS pixels wide or less, Classic shows one pane at a time with a bottom tab strip. Terminals keep running across layout changes.

## Chats and settings

- The chat strip shows the model, thinking level, agent status and context usage. It also opens Plan, Review, Objectives, Sub-agents and the Event graph. Narrow panes hide some controls. Use **Alt+C** to find actions for the focused pane.
- The newest transcript card stays open while the agent streams. Select an older card's heading to read it again. It folds back when a new card appears.
- Use **view** on a reply to open it in a separate pane or **review** to send an edited version of the reply back to the agent. Use **fork** to branch the conversation at a message.
- Click **rewind** beside **fork**, or use `/rewind` to choose a saved message. Rewinding to your prompt brings it back to the composer. Rewinding to a reply keeps the reply. The new session opens in the same pane and the original is available in **Sessions**.
- Use `/new` to start a fresh session in the pane, `/clear` to start one linked to the previous session, or `/resume` to open the session list.
- Open a sub-agent's transcript from its card, the Agents pane or Task Manager. You can follow its work, steer it or cancel it. Task Manager also lists chats and terminals and can restart or stop them.
- Use **Background jobs** to see commands, status and duration for async jobs. Stop a running job with **Kill**. The result becomes available after omp delivers it to the chat.
- The notification bell shows questions, completed and failed runs, plans ready for review, completed jobs and warnings. **Settings → General** can enable system notifications for when the Gyre window or tab is hidden, subject to browser support and permission.
- Use the model picker to choose a model for the focused chat. In its **Roles** view you can see the model omp resolves for each role and its configured effort. Use **Settings → Models & roles** to edit defaults or **Settings → Agent routing** to assign model overrides to sub-agents.
- Edit agent definitions in **Agent Studio**, MCP servers in **Settings → MCP servers**, and user or project hooks in **Hook Studio**. The hook editor offers templates and a guided form. Restart affected chats after saving hook or MCP changes. **Settings → Config sources** lets omp read supported tools' user configuration in place.

## OpenUI visualizations

- Use `/openui <prompt>` to ask for an OpenUI visualization in a single reply. Send `/openui` by itself to visualize the previous answer.
- Turn on **Settings → General → Visualizations** to let the agent answer with interactive charts, tables, cards, steps, tabs and forms built with [OpenUI](https://github.com/thesysdev/openui). The switch applies to every chat from its next message and needs no restart. It adds OpenUI's component reference to the agent's system prompt, roughly 9,000 extra tokens per request.
- The agent writes each visualization as an `openui-lang` code block. Gyre renders the block in place while it streams, and the text around it stays a normal reply. The block header switches between the rendered view and the source, and copies the source. A block that cannot be rendered falls back to its source with the parser's error.
- In the newest reply, buttons, follow-ups and form submits send their label and any form values to the agent as your next message, queued as a follow-up while it is busy. Links open in a browser tab, or in the Browser pane for localhost. Buttons in older replies do nothing, so a stale choice is never sent.
- Blocks already in a transcript render whether or not the switch is on.

## Files, Git and Review

| Pane | What you can do |
|---|---|
| Files | Open a file from the project tree or a recognized path in a reply. Use **New file** to create one and **Save** to write text edits. The editor has a **Ctrl+S** shortcut. If a file changed on disk, you can reload it, see a diff when the disk contents are available, or overwrite the current disk version. Gyre asks before closing a pane with unsaved edits. |
| Git | Open with `/git`, the **New** menu or the palette. View staged and unstaged diffs, mark conflicts resolved by staging, and stage, unstage or discard files and hunks. Create or amend a commit with **Ctrl+Enter** in the commit-message field. **Generate** uses omp's commit model and requires staged changes. `/git HEAD~2` shows only that commit in a read-only pane. Use a terminal for operations such as push, pull, branch management and stash. |
| Review | Open with `/review`, **Alt+R** or the chat strip. The project needs a Git repository. **This turn** compares the snapshots from before and after the selected run. **Since then** compares the before snapshot with the current work tree, which may include other edits. Revert a file or hunk in **Since then**. Click line numbers to add comments and put them in the chat composer for editing and sending. |
| Browser | Enter a URL or open a localhost link from a reply. The pane offers back, forward, reload and open in a browser tab. To preview a dev server on a remote Gyre host, see [remote access](../README.md#remote-access). |

## Plan mode

1. Use `/plan [task]` or the chat strip's plan toggle. Gyre applies the `plan` role's model and any configured effort. The agent explores the project and submits a session-local plan for review. Recognized file-writing tools are limited to `local://` paths during planning. Shell commands can still change files. See the [shell policy](architecture.md#plan-mode-shell-policy).
2. Review the plan in the **Plan** pane. Gyre embeds Plannotator when its omp plugin is available. For section comments and overall feedback in Gyre, choose **Use Gyre review** if Plannotator is open.
3. Choose **Request changes** to send feedback. The agent can revise and resubmit the plan. Earlier revisions remain in the pane's history.
4. Before approving, choose an execution role under **Continue with** and choose whether to start fresh, compact or keep the current context. Approval restores the tools and sends the reviewed plan to the agent. With a fresh context, Gyre carries the approved plan into the new session.

## Keyboard map

**Settings → Keyboard** shows the in-app shortcut reference. On macOS, the global shortcuts using Ctrl in this table also accept Cmd.

| Keys | Action |
|---|---|
| Alt+X or Ctrl+K | Open the global palette. Type `/` to find omp commands. |
| Alt+C | Open actions for the focused pane. |
| Alt+W or Alt+J | Enter Marks. Type a label to target a control, or pick a numbered action for a link, table, image, code block or file. A terminal mark focuses its input. |
| Alt+M | Enter keyboard mode. |
| Alt+Arrow | Focus a pane in that direction. |
| Alt+Z | Maximize or restore the focused pane. |
| Alt+R | Review the focused chat's changes. |
| Alt+N | Open notifications. |
| Ctrl+M | Open the focused chat's model picker. Press again to switch between Models and Roles. |
| Alt+Shift+1–9 | Switch to the numbered workspace. |
| Alt+1–9 | Pick an option in the newest select or confirmation dialog in the focused chat. |
| Ctrl+Shift+Enter | Open a chat beside the focused pane. |
| Enter or Alt+Enter in the composer | While the agent is working, steer it with Enter or queue a follow-up with Alt+Enter. |
| Esc in the composer | Stop the agent. |

### Keyboard mode

In OpenBridge, **1–9** selects view tabs, **F** toggles a split for the focused view, and **Z** focuses one view or restores the split. The following geometry shortcuts apply to Classic.

| Keys | Action |
|---|---|
| W / A / S / D | Focus up, left, down or right. |
| Shift+W / A / S / D | Swap with a neighboring docked pane. |
| Ctrl+W / A / S / D | Resize the focused pane. |
| Q / E | Switch to the previous or next workspace. |
| 1–9 | Focus the numbered pane. |
| H / F | Hide the focused pane or float and dock it. |
| Z / X | Maximize or restore the focused pane, or close it. |
| N / T | Open a chat or terminal. |
| Esc, Enter or Alt+M | Leave keyboard mode. |

## Layout, themes, and visual state

Choose **Classic** or **OpenBridge** under **Settings → General → Layout** or search `Layout:` in the command palette. Gyre starts in Classic and remembers the layout in the browser. Each layout remembers its own arrangement. Open views, chat drafts, file edits, and running sessions carry over when you switch.

The OpenBridge top bar shows gateway status and **Needs attention**. Open it to respond to a question or review a plan from any workspace. Switch to **History** to see previous notifications. You can also press **Alt+N**.

In OpenBridge, use **Display palette** in the top bar or under **Settings → General → Display** to select Bright, Day, Dusk, or Night. Day is the initial palette unless an OpenBridge theme is already saved. Classic starts with Graphite and remembers its own theme. Both layouts support searching `Theme:` in the command palette. Classic offers these theme families under **Settings → General → Theme**.

| Family | Light | Dark |
|---|---|---|
| Graphite | Graphite | Carbon |
| Riso | Riso | Blacklight |
| Phosphor | Greenbar | Phosphor |
| Dune | Dune | Dusk |
| OpenBridge | Bright, Day | Dusk, Night |

Gyre's OpenBridge layout uses a global top bar, grouped navigation, flat panels and controls, and four display palettes drawn from the public design system. [OpenBridge design guidance](https://www.openbridge.no/)

The Classic gyroscope in the top bar drifts when idle, spins up during work and turns toward the viewer when a question or plan needs attention. It uses the selected theme's instrument and warning colors, and a still pose when reduced motion is enabled. Click it to open the palette. See [Gyroscope.tsx](../packages/web/src/shell/Gyroscope.tsx).

Theme colors and pane styles are in [styles.css](../packages/web/src/styles.css) and [openbridge.css](../packages/web/src/openbridge.css). The OpenBridge interface uses React and Radix with dedicated styles for the [layout](../packages/web/src/openbridge-layout.css), [controls](../packages/web/src/openbridge-controls.css), and [pages](../packages/web/src/openbridge-pages.css). The [theme registry](../packages/web/src/lib/themes.tsx) provides terminal and graph colors and the light/dark selection for renderers such as Monaco. Classic uses Space Grotesk, OpenBridge uses Noto Sans, and both use JetBrains Mono for code.

## UI integration points

| Surface | Implementation | Data source |
|---|---|---|
| Layout and pane titles | [app store](../packages/web/src/store/app.ts), [PaneGrid](../packages/web/src/shell/PaneGrid.tsx), [OpenBridgeWorkspace](../packages/web/src/shell/OpenBridgeWorkspace.tsx), [pane titles](../packages/web/src/shell/panes.ts) | Gateway workspace layouts, browser-stored OpenBridge view selection and pinning, session names and user messages |
| Transcript, inline file links and dialogs | [Transcript](../packages/web/src/chat/Transcript.tsx), [Markdown](../packages/web/src/chat/Markdown.tsx), [DialogCard](../packages/web/src/chat/DialogCard.tsx) | omp `get_messages`, message events and `extension_ui_request`, plus gateway `/api/fs/stat` for file links |
| Sub-agent transcripts | [SubagentCard](../packages/web/src/chat/SubagentCard.tsx), [SubagentPane](../packages/web/src/panes/SubagentPane.tsx) | omp lifecycle and progress events, live `subagent_event` frames, and incremental history via `get_subagent_messages` |
| Objectives and Event graph | [ObjectivesPane](../packages/web/src/panes/ObjectivesPane.tsx), [GraphPane](../packages/web/src/panes/GraphPane.tsx) | omp goal state, todo phases and the chat store's transcript, tool executions and sub-agents |
| Model picker and local slash commands | [ModelPicker](../packages/web/src/palette/ModelPicker.tsx), [localCommands](../packages/web/src/chat/localCommands.ts) | omp `get_model_picker`, discovered command names and aliases, and Gyre pane actions |
| Plan, jobs and turn review | [PlanPane](../packages/web/src/panes/PlanPane.tsx), [JobsPane](../packages/web/src/panes/JobsPane.tsx), [ReviewPane](../packages/web/src/panes/ReviewPane.tsx) | Extension widgets `gyre.plan`, `gyre.jobs` and `gyre.turns` |

See [architecture](architecture.md) for gateway APIs, persistence and compatibility tests.
