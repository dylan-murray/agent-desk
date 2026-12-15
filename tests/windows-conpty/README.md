# Windows terminal prototype

Run on Windows x64 with Node 24 and PowerShell 7 (`pwsh.exe`) on PATH. From this directory run `npm ci --ignore-scripts` and `npm test`. The test-only node-pty beta includes a prebuilt ConPTY binding and handles console enumeration after the shell has exited. Keep this experimental dependency outside the shipping app. Other platforms skip this check.

The test starts a disposable PowerShell in a temporary Unicode folder. It verifies text input and output, resizing, Ctrl+C, a fresh shell after shutdown and forced shutdown of a tree rooted at the disposable shell via Windows taskkill. The PTY binding alone did not reliably terminate a running child. Production use still needs managed process ownership and recovery after an owner crash. The fixture loads no PowerShell profile and invokes no agent CLI.

This tests a terminal inside a Node process. Agent Desk still needs to connect a Windows terminal owner to its backend, preserve sessions across backend restarts, isolate users, and package the native dependency. The fixture does not install a desktop app or require WSL.

Windows CI also installs the repository and desktop test dependencies. The `windows-conpty-screenshots` artifact shows the Agent Desk renderer at 1280 and 600 pixels in a disposable Electron window. Playwright supplies fictional session metadata and passes live ConPTY output and resize requests through a test adapter. Only the test sends commands. This does not exercise a production Windows backend.
