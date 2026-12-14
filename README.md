<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/wordmark-dark.svg">
    <img src="docs/images/wordmark-light.svg" alt="Agent Desk" width="280">
  </picture>
  <br>
  <strong>Real terminals for coding agents, with code review built in.</strong>
</p>

<p align="center">
  <a href="https://github.com/dylan-murray/agent-desk/releases/latest/download/Agent-Desk-arm64.dmg"><img src="docs/images/download-macos.svg" width="256" height="52" alt="Download Agent Desk for macOS"></a><br>
  <sub>Apple Silicon · macOS 14 or later · <a href="https://github.com/dylan-murray/agent-desk/releases/latest">Release notes</a></sub>
</p>

![Three live terminals stay in view as the engineer opens the signup form files.](docs/images/terminals.webp)

<h3 align="center">See everything</h3>

<p align="center">
  Give Claude the wide pane for the signup form. Stack the tests and a cart fix beside it.<br>
  Each terminal shows its branch, pull request, and checks so you can spot a failing build.
</p>

<br>

![Codex leaves two inline comments on Claude’s signup form changes.](docs/images/review.webp)

<h3 align="center">Review everything</h3>

<p align="center">
  Ask Codex for a second opinion on Claude’s diff. Read its comments inline and add your own.<br>
  Pass the feedback to Claude. Files you’ve reviewed show up as unread if they change again.
</p>

<br>

![The engineer asks Claude to commit the signup form fixes while the tests and shopping cart sessions stay visible.](docs/images/commit.webp)

<h3 align="center">Stay in control</h3>

<p align="center">
  Every pane is a real terminal. Read Claude’s fix and run the tests yourself.<br>
  Type “Commit it” when you’re ready. The other agents keep working alongside you.
</p>

## Get started on macOS

1. **[Download Agent Desk](https://github.com/dylan-murray/agent-desk/releases/latest/download/Agent-Desk-arm64.dmg)** and drag the app from the DMG into Applications.
2. **Connect your agents.** Install and sign in to the CLIs you use.
3. **Open your first desk.** Choose **New → Terminal**, pick a project folder, and start an agent. Open a second terminal in another Git worktree to work on two branches at once.

Agent Desk runs locally with Claude Code, Codex, Grok, OpenCode, Pi, Cortex Code, Cursor, or your own CLI command. The signed and notarized Mac app includes Python, Node.js, and automatic updates.

<details>
<summary><strong>Run in a browser on macOS or Linux</strong></summary>

This option also works on Intel Macs. Install Python 3.11+, Node.js 18+, and your agent CLIs.

```sh
git clone https://github.com/dylan-murray/agent-desk.git
cd agent-desk
python3 -m agent_desk
```

Open [localhost:4310](http://127.0.0.1:4310). The server listens only on `127.0.0.1`. Use `--port` to change the port or `AGENT_DESK_DATA_DIR` to store state outside `data/`.

For guided setup, ask your agent to use the [setup skill](skills/agent-desk-setup/SKILL.md) in the cloned repository.

</details>

---

<p align="center">
  <a href="docs/guide.md">Guide</a> · <a href="CONTRIBUTING.md">Contributing</a> · <a href="INDEX.md">All docs</a> · <a href="LICENSE">Apache 2.0</a><br>
  <sub>Bundled xterm.js and highlight.js keep their own licenses in <code>agent_desk/static/vendor/</code>.</sub>
</p>
