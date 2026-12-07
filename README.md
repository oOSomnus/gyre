<img src="docs/assets/gyre-icon.png" width="96" alt="Gyre's gyroscope mark" />

# Gyre

Gyre is a tiled, keyboard-first interface for the omp coding agent. Run it in a browser or as a Linux desktop app. Open chats, terminals, diffs and local previews side by side, then switch between them with the keyboard. Optionally, let the agent answer with interactive charts and tables ([OpenUI visualizations](docs/ux-spec.md#openui-visualizations)). See the [interface guide](docs/ux-spec.md) and [omp project](https://github.com/can1357/oh-my-pi).

## Install

```bash
curl -fsSL https://raw.githubusercontent.com/oOSomnus/gyre/main/install.sh | bash
```

| Edition | Supported platforms |
|---|---|
| Web | Linux and macOS, x64 and arm64 |
| Desktop | Linux x64, as a `.deb` installed through apt or an AppImage installed without sudo |

The installer checks release assets against the published checksums. It offers to install omp and Bun if needed, offers the optional Plannotator plan-review plugin, and checks whether omp has a model available. If assets are unavailable for your platform, you can [run from source](#run-from-source). See [GitHub releases](https://github.com/oOSomnus/gyre/releases).

Pass installer flags after `bash -s --`.

```bash
curl -fsSL https://raw.githubusercontent.com/oOSomnus/gyre/main/install.sh |
  bash -s -- --web --with-plannotator --yes
```

| Flags | Effect |
|---|---|
| `--web`, `--desktop` | Choose an edition. Web is the default. |
| `--deb`, `--appimage` | Choose a desktop package. The unattended default is AppImage. |
| `--install-omp`, `--no-omp` | Install omp if missing, or skip installation. |
| `--with-plannotator`, `--no-plannotator` | Install or skip Plannotator. |
| `--version vX.Y.Z` | Select a release. The default is the latest release. |
| `--yes`, `-y` | Accept the default answers. An explicit `--deb` still requires cached or passwordless sudo. |
| `--uninstall` | Remove Gyre's launcher, web files and AppImage. For the system package, also run `sudo apt remove gyre`. |

The launcher and AppImage go in `~/.local/bin` (`GYRE_BIN_DIR`). Add that directory to `PATH` if your shell cannot find `gyre`. The web files go in `~/.local/share/gyre` (`GYRE_INSTALL_DIR`). Project and workspace data live in `~/.gyre` by default and survive updates and uninstall. AppImage startup requires WebKitGTK 4.1 and may require FUSE 2.

### Start Gyre

Run `gyre`. For the web edition, open the URL shown in the terminal or use `gyre --open`. In the interactive console, press `o` to open the browser, `u` to reveal the full URL, `c` to copy it, PgUp/PgDn to scroll, and `q` or Ctrl+C to stop the server. Use `gyre --plain` for line-by-line logs. Pipes, redirected streams and background jobs also use plain logs, which include the access token.

For the desktop edition, run `gyre` or open Gyre from the app menu. The launcher writes output to `~/.gyre/desktop.log`.

### Update Gyre

```bash
gyre update
gyre update --version vX.Y.Z
```

Use either command to update the installed edition in place. Replace `vX.Y.Z` with a published tag to select a specific release. The installer may offer to match omp to the release's tested version. If omp is missing, install it separately. Restart Gyre after the update. If your launcher predates the `update` command, rerun the installer.

### Configure omp

Gyre needs an `omp` executable and at least one usable model to start chats. Use the omp version listed in the release's `gyre-manifest.json` when installing it yourself. If you keep omp in a custom location, set `OMP_PATH` to the executable.

```bash
curl -fsSL https://bun.sh/install | bash  # If you need Bun
bun install -g @oh-my-pi/pi-coding-agent  # Append @<version> to match a Gyre release
omp --version
```

Run `omp login` or configure a provider in omp, then click **Re-check** in Gyre. See [omp's provider setup](https://omp.sh/docs/providers).

To add Plannotator later, install its omp plugin and restart your open chats from **Task Manager**. See the [plan review workflow](docs/ux-spec.md#plan-mode).

```bash
omp plugin install @plannotator/pi-extension
```

## Open a project

A project points to a folder on the machine running Gyre. Choose **Add project** on the welcome screen, from the top bar or palette, or in **Settings → Projects**. Browse to a folder or paste its path. Chats and terminals start in the project folder.

Use **Settings → Projects** to rename a project, start a chat, or remove it. Removing a project closes its panes and stops its chats and terminals. The folder and its files stay on disk.

## Remote access

The web edition binds to `127.0.0.1:7341` by default. To use it over SSH, leave the server on loopback and forward the port from the client.

```bash
ssh -L 7341:127.0.0.1:7341 user@gyre-host
```

Open `http://127.0.0.1:7341` on the client. To connect directly over a private network such as a tailnet, start Gyre with the client-facing hostname on the allowlist and set a long secret token. Access to Gyre includes access to a shell running as the gateway user.

```bash
GYRE_HOST=0.0.0.0 GYRE_ALLOWED_HOSTS=my-laptop.tailnet.ts.net \
  GYRE_TOKEN='replace-with-a-long-secret' gyre
```

Open `http://my-laptop.tailnet.ts.net:7341` and enter the token, or append `#token=<secret>` to the URL. A 30-day cookie remembers the login while the server uses the same token.

The Browser pane can show a dev server on the Gyre host, such as `http://localhost:5173`. When you access Gyre by its remote hostname, the browser reaches the preview through a separate, dynamically assigned port on that host. Forwarding only the gateway port leaves that preview port unreachable. When you access Gyre at the client's loopback address through SSH, forward each dev-server port you want to open in the Browser pane as well.

## Development

Use the Bun version in [package.json](package.json). Install Git for the Git and Review panes and for the tests that exercise them. Use the omp version pinned in the [gateway package](packages/gateway/package.json) for development and contract tests.

### Run from source

```bash
bun install
bun run --cwd packages/web build
bun packages/gateway/src/main.ts
```

For UI hot reload, run these in two terminals and open `http://127.0.0.1:5173`.

```bash
GYRE_TOKEN=dev bun packages/gateway/src/main.ts
VITE_GYRE_TOKEN=dev bun run --cwd packages/web dev
```

### Build the desktop app

Install Rust and the [Tauri Linux prerequisites](https://v2.tauri.app/start/prerequisites/#linux). The release workflow lists the packages used for the Linux build. See [.github/workflows/release.yml](.github/workflows/release.yml).

```bash
bun install --cwd apps/desktop
bun scripts/build-desktop.ts --bundles deb
```

The `.deb` lands in `apps/desktop/src-tauri/target/release/bundle/deb/`. To run the desktop app in development, build the sidecar, then start Tauri.

```bash
bun scripts/build-desktop.ts --sidecar-only
bun run --cwd apps/desktop dev
```

### Run checks

```bash
bun run typecheck
bun run test
```

The test command covers the web UI, omp extension, gateway and installer. The gateway contract tests use `omp` on `PATH` or `OMP_PATH`. They skip if omp is unavailable and need a configured model to start RPC mode. For credentials-free setup, use the placeholder model from the [CI workflow](.github/workflows/ci.yml).

For the browser smoke test, build the web UI as above and install Chromium through Playwright. You can also set `CHROMIUM_PATH` to an existing Chromium executable.

```bash
bun packages/e2e/node_modules/playwright-core/cli.js install chromium
```

Run the gateway in one terminal and the smoke test in another. Stop the gateway when the test finishes.

```bash
GYRE_TOKEN=e2e GYRE_OMP_ARGS=--no-session GYRE_PORT=7399 GYRE_DATA_DIR="$(mktemp -d)" \
  bun packages/gateway/src/main.ts
```

```bash
E2E_OUT="$(mktemp -d)" bun packages/e2e/run.ts
```

The smoke test uses real omp and makes model calls only with `E2E_LIVE=1`.

After upgrading `@openuidev/*` or editing Gyre's OpenUI rules, regenerate the system prompt the omp extension appends. The test suite fails while the checked-in copy is stale.

```bash
bun run openui-prompt
```

### Build a release

Build a web archive for your platform, then try the installer with local assets and temporary install directories. The build replaces the contents of `dist/release/`. Replace `linux-x64` with `linux-arm64`, `darwin-x64` or `darwin-arm64` as needed.

```bash
bun scripts/build-release.ts --target linux-x64
GYRE_RELEASE_BASE="file://$PWD/dist/release" \
  GYRE_INSTALL_DIR="$(mktemp -d)" GYRE_BIN_DIR="$(mktemp -d)" \
  bash install.sh --web --no-omp --no-plannotator --yes
```

The [release workflow](.github/workflows/release.yml) checks `main` daily at 07:37 UTC. If there are commits since the last stable release, it increments the patch version and publishes the web and desktop packages to GitHub. For a manual release, push a `v*` tag or run the workflow from the Actions tab with a tag. To change the omp version, follow the [omp upgrade procedure](docs/architecture.md#upgrade-procedure).

## Reference

- [Interface guide](docs/ux-spec.md) covers panes, plan review and keyboard shortcuts.
- [Architecture](docs/architecture.md) covers the gateway, protocol, persistence, desktop shell and omp compatibility.

## License

Gyre and omp each use the MIT License. The bundled Space Grotesk, JetBrains Mono, and Noto Sans fonts use the SIL Open Font License. See the [Gyre license](LICENSE), [omp license](https://github.com/can1357/oh-my-pi/blob/main/LICENSE), and [Noto Sans license](packages/web/public/noto-sans-OFL.txt).
