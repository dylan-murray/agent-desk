# Agent Desk for macOS

The desktop app targets macOS 14+ on Apple Silicon and Intel. Packaged builds bundle Python and Node 24; source development uses your local interpreters. Install and authenticate your agent CLIs separately. The normal browser command, `python3 -m agent_desk`, remains supported with its localhost HTTP/WebSocket server.

Desktop HTTP requests use native `fetch()` through `agent-desk://app` and a private Unix socket. Terminal events use one Electron message-port adapter over the existing socket transport. Agent Desk and compatible managed visual tools do not need TCP listening ports. Agent CLIs, login callbacks, MCP integrations, and development servers you run may use ports independently.

At window widths of 760 px or less, the Mac app shows sessions as tabs below search and navigation. Hover over a tab or focus it with the keyboard to reveal its controls.

## Development

Use Python 3.11+ and Node 24, matching desktop CI and the bundled Node runtime. For the first launch, start in the repository root:

```sh
npm ci
cd desktop
npm ci
npx install-electron --no
npm start
```

After setup, launch from the repository root with:

```sh
npm --prefix desktop start
```

This runs the same command as `npm start` inside `desktop/`. The remaining npm commands in this guide run from `desktop/`.

The start command prepares a cached, locally signed development bundle named Agent Desk Dev with its own Dock label and profile. It still loads the current checkout, and Forge’s restart command remains available. The bundle is rebuilt when Electron or the icon changes; `node_modules` and the installed app are not modified.

About shows **Version 0.1.0** (using the shared version from `../pyproject.toml`) with a separate **Development build · <commit>** or **Release build · <commit>** line. Running from source always shows Development build, including at a release-tagged commit. Full metadata, including the UTC build date and uncommitted-change flag, is saved to `logs/build-info.json`, available through **Agent Desk → Open Local Diagnostics**. Desktop source package manifests deliberately omit a separate version; packaging derives it from the project version.

`AGENT_DESK_PYTHON` and `AGENT_DESK_NODE` select development interpreters. Packaged builds always use their bundled runtimes. Source development does not require signing credentials.

### Editing the source

There is no compile step for the app code. `npm start` serves `agent_desk/static/` and runs `agent_desk/` straight from your checkout; only the cached Agent Desk Dev wrapper is built, and only when Electron or the icon changes. The browser workflow, `python3 -m agent_desk`, is unchanged and uses the same files.

| You changed | Browser (`python3 -m agent_desk`) | Agent Desk Dev (`npm --prefix desktop start`) |
| --- | --- | --- |
| Frontend (`agent_desk/static/`) | Reload the page | **View → Reload** |
| Backend Python (`agent_desk/`) | Restart the server | **Agent Desk → Restart Backend** (terminals keep running) |
| Terminal supervisor or worker code | Stop sessions, then restart | **Stop Work and Quit**, then start again |
| Electron shell (`desktop/src/`) | — | Quit and start again |
| Installed `Agent Desk.app` | — | Rebuild and reinstall (`npm run package`); it runs its own bundled copy |

A source edit therefore reaches both the browser and Agent Desk Dev after the step above. If a backend edit fails to start, fix it and press Retry: the restarted backend reattaches to the surviving terminals, as browser mode does. Quit refuses to close while terminals are running and the backend cannot start, so it never leaves them unmanaged.

Agent Desk Dev turns on development tools as browser mode does by default; installed apps keep them off. The annotation tool is the exception: it's for developing the desk in a browser, so neither desktop app loads it. Annotate in browser mode (`python3 -m agent_desk` after `npm ci`) instead.

Installed apps default to `~/Library/Application Support/Agent Desk/`. Source/debug runs default to `~/Library/Application Support/Agent Desk Dev/`, so both can run independently:

```text
Agent Desk/
├── data/       # Databases, accounts, sessions, window state and shutdown state
├── browser/    # Chromium storage
├── runtime/    # Verified bundled Python, Node and application code
└── logs/       # Desktop backend/bootstrap diagnostics and startup timing
```

Set `AGENT_DESK_PROFILE_DIR` to choose a separate desktop profile. The desktop launcher sets its backend's `AGENT_DESK_DATA_DIR` to the profile's `data/` directory; an inherited web-mode `AGENT_DESK_DATA_DIR` does not select a desktop profile. Browser mode keeps its existing data-directory behavior. This prerelease layout starts directly in the new folders and does not migrate old profiles. **Agent Desk → Open Browser Workspace…** instead points the backend at a browser data folder: the choice is saved in `<profile>/workspace.json`, and the backend runs with `--browser-port PORT`. It keeps that port's state files and terminal supervisor, and it also listens on `127.0.0.1:PORT`. Running agents carry that address in `AGENT_DESK_URL`. Startup is refused while a browser server still holds the port. **Use Desktop Workspace** removes the choice. Either switch stops only the backend (as Restart Backend does) and relaunches the app. Window state, logs and runtime stay in the profile. Unix sockets live in a private, stable directory under `~/.agent-desk/run/`. `AGENT_DESK_SOCKET_ROOT` can select a shorter root for isolated tests.

Desktop diagnostic logs rotate at 5 MiB and daily, expire after 14 days, and have a shared 50 MiB budget. Cleanup runs when a backend starts and while it writes logs; an app that is not running cleans up on its next start. Startup timings are overwritten per launch. Open the folder with **Agent Desk → Open Local Diagnostics**. Saved conversations, terminal/tool output and workflow history in `data/` are not deleted by diagnostic-log retention.

## Screenshots and file drops

In a local desktop terminal, **⌘V** or **Edit → Paste** saves an image-only clipboard payload as PNG and inserts its quoted absolute path at the terminal cursor. Nonempty plain text takes precedence, including when the clipboard also contains an image. Ordinary and long text paste, native Ctrl+V and Shift+Enter keep their existing behavior. Text already queued for transmission finishes in its original terminal when its pane is hidden.

Drop files into a terminal to insert their original absolute paths, separated by spaces. Each file insertion ends with a space so consecutive drops and screenshot pastes stay separate. Originals are never copied or deleted. A dropped image without a filesystem path uses the screenshot-saving flow; other pathless drops are rejected. The target pane highlights while dragging, and saving/errors appear in its existing status area. File input waiting to be sent stays with that pane and is cancelled if it closes or becomes unavailable. Once transmission starts, the current paste finishes; uncertain input is never retried.

Generated images are stored in `<desktop profile>/data/pasted-images/screenshot-<UUID>.png`, including when the desktop opens a browser workspace. The directory and files are private to your user. Captured bytes and the normalized PNG must each fit within 20 MiB. Completed images remain indefinitely across pane closes, terminal stops, quits, restarts and upgrades. There is no automatic cleanup or retention setting; remove images manually when no longer needed.

Agent Desk uses xterm's bracketed-paste support and adds no Enter, image labels or terminal styling. Claude/Codex keep their native prompts; whether a path turns into a colored image chip depends on the CLI. Known remote panes reject file input, and transfers into SSH sessions started manually inside a local terminal are unsupported. Browser text paste is unchanged; browser uploads and remote transfers are not provided.

## Closing, quitting, and recovery

On experimental Linux builds, closing the main window requests a full quit. With active work, **Cancel** keeps the window open and **Stop Work and Quit** shuts down managed work. An idle workspace closes without a prompt.

On macOS, closing the window hides it; agents and schedules keep running. Reopen it from the Dock. The app uses no extra menu bar icon; the standard Agent Desk menu provides diagnostics, recovery controls and Quit. Cmd+Q offers Keep Running, Stop Work and Quit, or Cancel while local terminals, tools, jobs, enabled schedules, coordinator planning, queued turns or deliveries, or active PR monitors exist. Idle saved coordinators alone do not trigger confirmation.

Stop Work and Quit blocks new launches and scheduling, waits for tool launches already underway, cancels local planner turns, stops managed workflow workers and their command children, stops managed terminals and tools, and drains the supervisor and backend. Processes get a short graceful-stop timeout, followed by forced cleanup of verified owners without another prompt. Success requires confirmed exit. It leaves unrelated and remote work running. After a confirmed shutdown, reopening enables launches and scheduling normally. An unconfirmed stop keeps the app open and records an incomplete shutdown; reopening preserves that pause until recovery. Same-build crash recovery reconnects to existing owners without replacing live terminals.

Desktop quit uses the shared terminal supervisor's existing teardown and restore behavior. Session records survive stopping and reopening the app: agents resume captured Claude/Codex conversations, shells reopen in the same folder, and other commands open a shell instead of running again. Previous terminal scrollback is not saved. Coordinator conversations and saved worker metadata remain in SQLite; standalone terminal restore records use `data/terminal-sessions-WORKSPACE_ID.json`.

Before stopping terminals, desktop quit discovers and saves coordinator workers' exact conversation IDs without cancelling their assignments. If conversation lookup or saving fails, shutdown remains incomplete and the terminals keep running. Retry **Finish Previous Shutdown** after resolving the error. Forced terminal cleanup starts only after the supervisor confirms its session checkpoint succeeded.

Temporary connection failures retry automatically after 1, 2, 5, 10, then 30 seconds between attempts, capped at 30 seconds until recovery. Returning to the app or waking the computer retries immediately when disconnected. The existing Retry button and Retry Connection menu item can also start an attempt immediately. Authentication, incompatible runtime/connection metadata, and setup failures require manual recovery. Retries pause during quit/shutdown and remain stopped after an incomplete shutdown. Use the Agent Desk menu to finish a shutdown, resume scheduling, or open local diagnostics. A live but unreachable owner is not replaced. Force Stop Backend requires a native confirmation and verified process identity; it leaves the terminal supervisor running. Never remove a live socket directory to recover a workspace.

## Updating the installed app

Release builds update themselves from this repository's GitHub Releases through [update.electronjs.org](https://github.com/electron/update.electronjs.org). A minute after opening and then every 4 hours, the app checks for a newer published release and downloads it in the background. Squirrel, Electron's macOS updater, accepts the download only if it is signed by the same Developer ID as the running app. Nothing installs without asking:

- Once the update is downloaded, Agent Desk asks once: **Restart Now** or **Later**. A blue dot on the Settings gear stays until it is installed.
- **Settings → Updates** shows the version, when it last checked and any error, with **Check now**. When an update is ready it shows **Restart to update** and a **What's new** link to the release. For three days after an update it also says which version it came from.
- **Agent Desk → Check for Updates…** does the same check from the menu and answers in dialogs.

Restart Now and Restart to update use the same shutdown as Stop Work and Quit. If work is running, Agent Desk first asks **Stop Work and Update** or **Cancel**. It then stops terminals and tools, installs the new version and reopens; supported conversations resume when possible. Some sessions need a manual restart. Cancel is the default when work is running. With **Later**, the update installs the next time Agent Desk quits, and the app stays closed. On macOS, closing the window or choosing Keep Running does not install it.

Development builds, local packages and source runs never check for updates; Settings calls them a development build. Users on 0.3.0 or earlier must install 0.4.0 manually from the DMG. Later releases arrive in the app. Squirrel replaces the app where it is, so it must be in a folder you can write to, such as `/Applications` for an administrator.

To try the updater on a local package, set `AGENT_DESK_UPDATE_SERVICE` to a loopback server that answers like update.electronjs.org (`/dylan-murray/agent-desk/darwin-arm64/<running version>` returns 204, or 200 with `{"name", "url"}` pointing at a zipped newer build). Both builds must be signed with the same identity; a throwaway self-signed code-signing certificate works, while the default ad-hoc signature does not. Use a disposable `AGENT_DESK_PROFILE_DIR` (mode 700) and `AGENT_DESK_SOCKET_ROOT`. Squirrel relaunches the app through Launch Services, so set those variables with `launchctl setenv` for the test and unset them afterwards.

To replace the app by hand instead:

1. In the running app, choose **Stop Work and Quit** and wait for it to exit completely.
2. Replace the installed app.
3. Start it again. The launcher verifies and replaces the stable runtime after confirming the old managed work has exited. Saved application data is preserved.

On macOS, closing the window or choosing Keep Running does not complete shutdown. If startup reports an old owner, finish shutdown in the previous app first. An incomplete shutdown remains paused and can be finished from the Agent Desk menu. Same-build backend crash recovery keeps its existing behavior. Source runs follow [Editing the source](#editing-the-source) instead.

If the backend exits before it is ready, Quit and Finish Previous Shutdown close the app once no managed terminals, tools or workers remain. If they do remain, the app restarts the backend so Stop Work and Quit can stop them; if it cannot, the app stays open.

## Pane review feedback

Open **Review** beside a local Claude Code or Codex terminal, add a line comment and choose **Send**. The review bridge uses the desktop workspace’s private socket. A busy terminal holds the feedback until its prompt is ready. The check mark confirms delivery to the terminal.

Run `node test/pane-review.cjs` from `desktop/` to exercise this flow in Electron with a temporary Git repository and a fictional agent.

## Webhook adapters

The event source connection dialog shows the real workspace address, private Unix socket, bearer token, and a copyable curl example. The workspace address is `agent-desk://WORKSPACE_ID`; it is distinct from the app window's `agent-desk://app` origin. A local adapter can submit using only its source token:

```sh
curl --unix-socket '/absolute/private/path/backend.sock' \
  'http://app/api/event-bus/webhook/SOURCE_ID' \
  -H "Authorization: Bearer $SOURCE_TOKEN" \
  -H 'Content-Type: application/json' \
  --data '{"id":"upstream-event-id","payload":{"type":"message"}}'
```

Use the exact socket path from the dialog. Webhooks are rejected while shutdown is paused. Browser mode continues to show its loopback HTTP URL.

## Checks

```sh
npm test
npm run test:transport
npm run test:startup
npm run test:quit-preparation
npm run test:quit
npm run test:backend-lifecycle
npm run test:webhooks
npm run test:smoke
npm run test:paste-drop
npm run test:development-workflow
npm run package
npm run test:packaged
npm run make
npm run test:dmg
```

Run the repository's Python and Node suites too. `test:smoke` launches a real Electron window with a fictional shell and visual tool, tests report windows, streaming, backend-crash recovery and web-pane restoration after a full app process restart, and writes desktop/narrow screenshots to `AGENT_DESK_EVIDENCE_DIR` or the system temp directory. It uses the root Playwright development dependency. `test:packaged` launches the actual `.app` with host Python/Node removed from PATH, checks the bundled runtime, second-launch reuse, a real fixture PTY, no TCP listeners across the app process tree, and confirmed shutdown. `test:dmg` verifies and mounts the DMG read-only and repeats the packaged-app check from the mounted volume. `test:development-workflow` covers source-run annotations (save, reload, edit, delete, send) in the desktop profile, Restart Backend and post-edit crash recovery with a surviving terminal, tool pop-out isolation, and Quit after a failed backend start. None of these checks calls model services or uses real conversations. Failed fixtures retain private local diagnostics under the system temporary directory.

`test:paste-drop` uses raw fictional PTYs and disposable files to check native screenshot Paste, filesystem paths, exact bracketed input, cancellation, failures and persistence across a full app restart. It writes `agent-desk-file-{drag,error}-{1280,480}.png` to the evidence directory. Hosts without a functioning system pasteboard report native Paste as unverified and still exercise DOM paste through the real bridge. Real Claude/Codex image-chip conversion is a separate manual check.

## Visual tool compatibility

The six recognized review/annotation integrations use the inherited-listener adapter in `scripts/serve_skill_ui.py`. Third-party manifests opt in with `"transports": ["unix-http-v1"]` alongside `"runtime": "python-http"`. A compatible entry point accepts `--port 0 --no-browser` and creates one standard-library loopback HTTP server; the adapter substitutes its inherited Unix socket without binding TCP. Explicit TCP binds in that process are rejected. This is a compatibility adapter, not an OS sandbox for arbitrary skill code. A docked tool's pop-out button opens it in a separate desktop window limited to that tool's address, with no preload, desk APIs or native IPC; the tool cannot open further windows or navigate to the workspace.

Each tool receives a separate internal origin and no desktop preload bridge. Electron authorizes proxy requests using browser frame metadata, rather than trusting renderer-supplied Origin headers. Existing tool script policies are preserved. Additional tool roots can be configured through `AGENT_DESK_TOOL_ROOTS`, separated by the platform path separator.

The automated visual check exercises a focused fixture. Real installed skill entry points still need compatibility verification before being advertised as supported.

## Packaging and release

```sh
npm run make
```

Build on the target Mac architecture with a native Node installation. Check it with `node -p process.arch` (`arm64` for Apple Silicon, `x64` for Intel). The build downloads checksum-pinned runtimes for that architecture from `runtime-lock.json` at build time, copies an allowlisted application payload, builds `out/Agent Desk-darwin-<arch>/Agent Desk.app`, and creates `out/make/Agent-Desk-<arch>.dmg`. Local builds and pull-request CI use an ad-hoc signature without hardened-runtime enforcement; they are not Developer ID signed or notarized. Published releases are Developer ID signed, use the hardened runtime and are notarized, and only the GitHub release job can make them (see below).

Internal runtimes are signed first; their final hashes are then sealed into the app. Runtime symlinks are preserved across packaging and installation. On startup the app verifies its signature and stages a verified runtime into `<profile>/runtime/`. Existing content-hashed `runtimes/` directories are left untouched during this transition. Application data stays in `data/`.

Packaging generates `.build/build-info.json` with the shared app version, short commit, dirty flag, validated release tag (or null), and UTC packaging timestamp, then embeds it in the signed app's resources. Installed apps read this file without Git. Dirty detection includes staged, unstaged, and untracked source changes and respects Git's ignore rules; `.build/`, `out/`, dependency caches, and generated metadata are excluded. Forge uses the shared version for the macOS bundle and packaged package.json. The bundled Python source includes `pyproject.toml` so its runtime version stays consistent; installed Python wheels use distribution metadata.

### Linux package (preview, not released)

```sh
npm run make:linux
```

On Ubuntu x64 with `fakeroot` and `dpkg`, this builds `out/make/deb/x64/agent-desk_<version>_amd64.deb` with pinned Linux runtimes. The package installs to `/usr/lib/agent-desk`, adds `agent-desk` to `PATH` and a desktop launcher, and depends on `procps`, `git` and the ALSA runtime. Linux has no app signature, so the app trusts its runtime manifest only when it runs from a root-owned install that no other user can write and `dpkg --verify` reports no changed files. Install upgrades manually with apt. There is no configured update repository. The in-app updater is macOS-only.

The **Linux desktop package** workflow builds the package and installs it in a clean `ubuntu:24.04` container. Desktop dependencies can install system Python, so the test checks that the backend uses the bundled interpreter. It runs a fictional shell as an ordinary user under Xvfb, checks that a modified install refuses to start, and uninstalls. No Linux download is published yet. Use the following checklist before publishing.

#### Verify a Linux candidate

After this workflow lands on main, a manual run on main can attest the tested package. The separate provenance job downloads the same artifact, checks its digest, creates a GitHub build attestation and verifies it against the workflow commit. PR builds skip that job. No job publishes a package.

From the extracted artifact, set `COMMIT` to the full main commit you intend to install. Verify the package before giving it to apt. Stop if either check fails.

```sh
cd dist
sha256sum -c SHA256SUMS &&
  gh attestation verify ./*.deb --repo dylan-murray/agent-desk \
    --signer-workflow dylan-murray/agent-desk/.github/workflows/desktop-linux.yml \
    --source-ref refs/heads/main --source-digest "${COMMIT:?set the expected commit}"
```

#### Linux desktop verification

Run these checks as an ordinary user in a disposable graphical VM with fictional work. Download the `agent-desk-linux-x64-deb` artifact from the intended CI run, extract it, and run `sha256sum -c SHA256SUMS` inside `dist/`. Record the commit, checksum, distribution, desktop environment and session type with each result. Run once on Ubuntu 24.04 under Wayland and once under X11. Repeat on a second supported distribution before claiming broader compatibility.

- [ ] Install the package with the system package manager and launch from the application menu with no developer shell setup. Confirm a plain terminal opens without an AI CLI.
- [ ] Open two shells in different folders, including a folder with spaces and Unicode. Resize, switch panes and check keyboard shortcuts. Copy Unicode text to another app and paste it back into the intended shell.
- [ ] Trigger a preview notification with notifications allowed, then denied. Check focus and delivery for a fictional session while another window is active.
- [ ] Test window close when idle and with a running shell. Record whether the app remains reachable and verify no running work is silently lost. Cancel a quit and check that the same shell still accepts input.
- [ ] Launch again from the menu and verify there is only one workspace. Use Stop Work and Quit and confirm the managed processes exit.
- [ ] Upgrade from the previous package when available. Verify settings survive and uninstall leaves no executable or launcher. Record the package signing and update channel before distribution.

The installed package tests use Xvfb and headless Weston with X11 disabled for the Wayland run. The Xvfb test covers installation, terminal I/O, crash recovery, modified files and removal. It also upgrades from a synthetic predecessor with an older Debian version and an extra runtime file. It checks that the saved profile marker survives and the obsolete runtime file disappears. Keep manual results separate from CI.

### Desktop CI and automatic GitHub releases

[The desktop workflow](../.github/workflows/desktop.yml) runs separately on Apple Silicon and Intel macOS 15 runners for pull requests that change desktop code, application code, relevant fixtures/tests, packaging manifests, or the workflow. Its manual **Run workflow** trigger performs validation only, even when a version tag is selected, unless signing is asked for (below); it never publishes. Pushes to `main` that change `pyproject.toml` first compare `[project].version` before and after the entire push. An unchanged version skips the desktop build and publishing jobs; a version decrease fails validation. Other branch pushes and tag pushes do not trigger this workflow.

Pushing a version increase to `main` builds that exact pushed commit. Versions and release tags use bare `MAJOR.MINOR.PATCH`, for example `0.2.1`, without `desktop-` or `v`. CI rejects a dirty release checkout, the wrong checked-out commit, or an existing version tag pointing to a different commit before packaging. After all desktop tests, app packaging, packaged-app checks, DMG creation, and read-only mounted-DMG checks pass, a separate `signed` job for each architecture packages the app again with Developer ID signing, notarizes and staples the app and the DMG, repeats the packaged-app and DMG checks, checks that Gatekeeper accepts both, zips the tested app for in-app updates and checks the unzipped copy the same way, then computes SHA-256 checksums and saves the tested DMG, update zip and checksums as the `desktop-release-<arch>` Actions artifact. A separate job verifies the checksum again, creates the version tag on the tested commit, prepares a GitHub Release as a draft, attaches both architectures’ `Agent-Desk-<arch>.dmg`, `Agent-Desk-darwin-<arch>.zip` (what installed apps download to update themselves) and a `.sha256` file for each, and automatically publishes it. Release notes include GitHub's generated list of merged pull requests and contributors since the previous release, using PR titles as change descriptions, alongside the platform and checksum instructions. There is no manual tagging or publishing step. Release CI packages show the app version and **Release build · <commit>** in About. PRs, manual validation runs, and local packages show **Development build · <commit>**. Only release builds are Developer ID signed.

The project version can stay at `0.1.0` across many commits to `main`. Change it only when preparing a new release; commit hashes distinguish development builds. For a release:

1. Finish validation and choose the release commit.
2. Increase `[project].version` in `pyproject.toml` (patch for fixes, minor for features or breaking changes during `0.x`) and commit the change.
3. Merge or push the version bump to `main`. The workflow builds, tags and publishes the new version automatically.
4. Verify the GitHub Release, downloaded DMG, update zip and checksums, and that an installed earlier version offers the update. Subsequent changes on `main` can retain the version until the next release.

Each published version is immutable: use a new version for changed release contents. The version and tag convention is shared across desktop platforms; only macOS packaging is implemented today.

Release runs for the same commit are serialized; separate version bumps have separate concurrency groups so pending releases are not cancelled by later pushes. The publishing job validates its clean checkout and the original version bump before downloading the tested assets, then verifies their checksum before creating a tag or changing a GitHub Release. An existing lightweight or annotated version tag must point to the tested commit and is never moved. Rerunning a failed workflow resumes an incomplete draft and replaces its assets before publishing. A release that is already published is left unchanged, including its assets. If the Actions artifact has expired, rerun all jobs to rebuild and validate it.

Version detection and the build have read-only repository permissions. Only the publishing job gets `contents: write`, using the built-in `GITHUB_TOKEN` and the repository running the workflow. Actions must be enabled and repository policies must permit tag and release writes. Version bumps pushed to an upstream `main` publish upstream releases; version bumps on a fork's `main` publish independent releases in that fork.

Choose the DMG for your Mac on macOS 14+. To check a download, place its matching checksum in the same folder. Use `x64` in place of `arm64` for Intel.

```sh
shasum -a 256 -c Agent-Desk-arm64.dmg.sha256
```

The first intentional version-bump release must validate GitHub publication end to end, including the generated notes, downloadable assets and checksum. Implementing or locally testing the workflow does not perform that publication or imply acceptance. Installed release builds then offer the new version themselves; see [Updating the installed app](#updating-the-installed-app). An update always goes through a full shutdown: if managed processes from the old code remain, startup refuses the new version until shutdown finishes, and the changed runtime is copied and verified before launch. There is no live upgrade handoff; agents resume their saved conversations as after any quit.

### Developer ID signing (release builds only)

GitHub Actions is the only place that Developer ID signs Agent Desk. No laptop holds the signing key: `AGENT_DESK_APPLE_SIGNING=1` refuses to run outside GitHub Actions, and the `signed` job is the only job that sets it. That job runs only for a version bump pushed to `main`, after the unsigned build has passed every desktop check, and it is the only job in the `release` environment that holds these secrets:

| Secret | Contents |
| --- | --- |
| `APPLE_CERT_P12_BASE64` | The Developer ID Application certificate and its private key, exported as `.p12`, base64-encoded |
| `APPLE_CERT_PASSWORD` | The `.p12` export password |
| `APPLE_API_KEY_P8_BASE64` | An App Store Connect API key (`.p8`) for notarization, base64-encoded |
| `APPLE_API_KEY_ID` | That key's ID |
| `APPLE_API_ISSUER_ID` | The issuer ID shown with App Store Connect API keys |
| `APPLE_TEAM_ID` | The 10-character Apple Developer team ID; the certificate must belong to it |

The job imports the certificate into a temporary keychain, signs the bundled runtimes and the app with the hardened runtime, notarizes and staples the app and the DMG with the API key, checks that Gatekeeper accepts them, and deletes the keychain and key file when it finishes. A missing secret, a certificate for another team, a rejected notarization (its log is printed) or a Gatekeeper refusal fails the release before anything is tagged or published. Pull-request runs and ordinary manual runs never enter the `release` environment, so they never see the secrets. To check the credentials without releasing, start the workflow manually on `main` with **Also Developer ID sign and notarize** ticked: it runs the `signed` job and keeps the signed DMG as the run's `desktop-release` artifact, but publishes nothing.

Only the repository owner can approve changes to what a release is built and signed from: `.github/CODEOWNERS` assigns the workflows, `pyproject.toml` (whose version bump starts a release), the desktop packaging and signing scripts, manifests, runtime lock and entitlements to them, and the `main` ruleset requires code-owner review. The signing job imports the key as non-extractable, so build steps can sign with it but cannot copy it.

Setting up or replacing the credentials:

1. Make the signing key and request in a temporary folder: `openssl req -new -newkey rsa:2048 -nodes -keyout developer-id.key -out developer-id.csr -subj "/CN=Agent Desk Developer ID"`.
2. At developer.apple.com → Certificates, add a **Developer ID Application** certificate (the Account Holder must do this), upload `developer-id.csr`, and download the `.cer`.
3. Combine them: `openssl x509 -inform DER -in developerID_application.cer -out developer-id.pem` then `openssl pkcs12 -export -legacy -inkey developer-id.key -in developer-id.pem -out developer-id.p12` (choose an export password).
4. At App Store Connect → Users and Access → Integrations → App Store Connect API, create a Team Key with the Developer role and download its `.p8` (it downloads once). Note its key ID and the issuer ID.
5. In the repository's Settings → Environments, create `release`, limit it to the `main` branch, and add the secrets above (`base64 -i developer-id.p12 | pbcopy` and `base64 -i AuthKey_<id>.p8 | pbcopy` give the encoded values).
6. Keep the `.p12`, its password and the `.p8` in a password manager (GitHub secrets cannot be read back), then delete the temporary folder.

Do not revoke an old certificate when replacing it: notarized releases it signed keep opening, but revoking can stop them. Apple limits how many Developer ID Application certificates a team can hold.

## Shell startup and native header

The macOS window first displays a near-black loading screen with a centered 48px logo, muted status text, and a blue dot. It says “Opening your workspace…” or “Setting up Agent Desk…” while staging a first installation. Reduce Motion keeps the dot static. Native traffic lights and window dragging remain available. A failure shows a short explanation and one Retry button; diagnostics remain in the native menu.

Runtime signature/integrity verification and staging run in a worker. Once verification and backend readiness finish, the same window loads the shared workspace. The launcher obtains real configuration over the Unix socket before navigation and serves that exact snapshot to the first blocking `/config.js` script. Development controls are enabled in source runs and disabled in installed apps. Later configuration requests proxy normally. There is no placeholder configuration or account hydration step.

Ordinary API requests preserve methods, query strings, application headers, byte bodies, HTTP statuses and streamed responses. The main process selects the Unix socket, supplies authentication, and refuses lifecycle API requests from renderers. Chromium frame/window metadata authorizes each request; embedded tools have separate origins and cannot obtain application authority. Cancelling a fetch or response reader closes its socket request. Uploads are framed with Content-Length for the existing Python server.

After the initial workspace load, automatic or manual retries reconnect the existing document. Drafts and live terminals stay in place; disconnected mutations fail without being queued or replayed. Concurrent retries share one attempt. Quitting during preparation prevents a later backend launch.

Traffic lights and the full-size logo share a 60px header aligned with the workspace toolbar. Native 14 × 16px button frames sit 14px from the left and 22px from the top, with a 20px gap before the logo. Empty header space drags the window; the logo returns to Sessions. Fullscreen centers the logo within the sidebar. Narrow windows keep the same control spacing on their own header row. Desktop pane selection, geometry and web-page names and addresses persist across app restarts; closing a web pane removes its saved page. Window position and normal bounds are clamped to available displays.

Expanding one pane to fill a regular window hides the traffic lights so they do not overlap its title. Escape, collapsing or closing that pane, and leaving Sessions restore the controls. The whole window's native fullscreen behavior is preserved.

Additional focused checks:

```sh
npm run test:startup
npm run test:about
node test/quit-preparation.cjs
node test/browser-header.cjs
npm run branding
```

Branding generation uses the existing SVG with local Chrome and macOS iconutil; generated PNG/ICNS resources ship with the app. The browser header fixture also uses local Chrome.
