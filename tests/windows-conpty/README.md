# Windows terminal prototype

Run on Windows x64 with Node 24 and PowerShell 7 (`pwsh.exe`) on PATH. From this directory run `npm ci --ignore-scripts` and `npm test`. The pinned node-pty package includes a prebuilt ConPTY binding. Other platforms skip this check.

The test starts a disposable PowerShell in a temporary Unicode folder. It verifies text input and output, resizing, Ctrl+C, a fresh shell after shutdown and graceful interruption of a foreground process before closing the console. Forced shutdown and recovery after an owner crash need separate tests. The fixture loads no PowerShell profile and invokes no agent CLI.

This tests a terminal inside a Node process. Agent Desk still needs to connect a Windows terminal owner to its backend, preserve sessions across backend restarts, isolate users, and package the native dependency. The fixture does not install a desktop app or require WSL.
