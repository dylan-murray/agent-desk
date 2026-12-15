# Desktop platform rollout

Ship each native target when its own installation, terminal and upgrade tests pass. Keep the existing browser setup available. A working Electron window alone does not establish desktop support.

## What CI should prove

| Layer | Test | What it proves |
| --- | --- | --- |
| Shell transport | Run `npm --prefix desktop run test:transport` with disposable Electron user data on macOS, Windows and Linux. Use Xvfb on headless Linux. | The real renderer can reach a fictional HTTP backend over local IPC. Check requests, cancellation, streaming, redirects and frame isolation. The Windows named pipe is fixture-only. |
| Backend | Run the existing Python and Node suites on macOS and Ubuntu. Add a Windows backend suite once a terminal implementation is selected. | Process and terminal behavior, independent of the installer. |
| Full app | Start the actual desktop backend under a fresh profile. Launch a fictional shell, send input, resize, stop, reopen, and recover after a backend exit. | Shell, backend and supervisor work together. Include a path with spaces and non-ASCII characters. |
| Distribution | Install on a clean machine with no system Node or Python. Launch from the desktop, upgrade over an earlier build, quit and uninstall. | Bundled runtimes, OS trust prompts, PATH discovery, update selection and data retention. |

Never mount a developer’s home directory, CLI accounts or real sessions in a fixture. Use separate temporary profile, socket and evidence paths. CI must keep untrusted PR jobs separate from release credentials.

## Linux first full-app check

Use an Ubuntu x64 runner and the real Python backend. The existing PTY worker and Unix socket transport are a starting point. Exercise the desktop lifecycle under Xvfb, including closing the last window and launching from a graphical session without a login-shell PATH. Check the desktop menu, clipboard, keyboard shortcuts and notifications on a real desktop before claiming support.

For a first installer, evaluate a Debian package on a clean Ubuntu VM. Pin Linux runtimes, replace the macOS-specific signature check in `src/runtime.cjs` with a Linux package verification design, and preserve runtime integrity checks. Decide the update channel before distributing downloads. Test a second distribution and Wayland before broadening the claim.

## Windows feasibility check

Start the Windows work independently of Linux packaging. Compare two small prototypes using the same fixture task.

- **Native** — run a PowerShell session through ConPTY. Test input, resize, Unicode, Ctrl+C, child cleanup and restart. Replace POSIX-only `pty`, `termios`, `fcntl`, owner checks, locks and signal handling with platform implementations. Test per-user pipe access with a second Windows user.
- **WSL-backed** — keep Electron on Windows and the backend inside one selected distro. Test distro discovery, a missing distro, paths on both filesystems, backend startup, transport and reconnect after WSL shutdown. Label this option explicitly as requiring WSL. Do not enable or install WSL automatically.

Prefer native for general availability if it meets the process and permission checks. A WSL preview can ship independently if it proves useful. Verify installation, code signing and upgrade behavior in a clean Windows VM before publishing.

## First launch on every platform

Test with no agent CLI, an installed CLI that needs sign-in, and an authenticated fictional CLI. Let the user start a plain terminal immediately. Show which commands the app found, where it found them, and how to retry detection. Never send a paid prompt to test credentials. Verify the second launch restores the desk without repeating setup.

## Release gate

Record OS, architecture, app version, installer checksum and test outcome. Verify one real install and upgrade per supported OS with a disposable OS account. Keep automated checks, manual verification and user acceptance separate. Do not advertise a target until its tested artifacts are published.
