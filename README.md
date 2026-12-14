<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/wordmark-dark.svg">
    <img src="docs/images/wordmark-light.svg" alt="Agent Desk" width="280">
  </picture>
</p>

<p align="center">
  <strong>Run coding agents side by side. Review their work where it happens.</strong>
</p>

<p align="center">
  <a href="https://github.com/dylan-murray/agent-desk/releases/latest/download/Agent-Desk-arm64.dmg"><img src="docs/images/download-macos.svg" width="256" height="52" alt="Download Agent Desk for macOS"></a><br>
  <sub>Apple Silicon · macOS 14 or later · <a href="https://github.com/dylan-murray/agent-desk/releases/latest">Release notes</a></sub>
</p>

## See everything

Claude is building a signup form. Codex is writing tests. A third agent is fixing the shopping cart. Give the form a wide terminal and stack the other two beside it. Each pane shows its branch, pull request, and checks, so you can spot a failing build while you work.

![Three live terminals stay in view as the engineer opens the signup form files.](docs/images/terminals.webp)

## Review everything

Open the diff beside Claude’s terminal. Ask Codex for a **Second opinion** and read its comments inline. Add your own suggestions and give Claude the feedback. If Claude changes a file you’ve marked as viewed, Agent Desk marks it unread again.

![Codex leaves two inline comments on Claude’s signup form changes.](docs/images/review.webp)

## Stay in control

Every pane is a real terminal. Read Claude’s fix, run the tests yourself, or type “Commit it” when you’re ready. The other agents keep working alongside you.

![The engineer asks Claude to commit the signup form fixes while the tests and shopping cart sessions stay visible.](docs/images/commit.webp)

Agent Desk runs locally with Claude Code, Codex, Grok, OpenCode, Pi, Cortex Code, Cursor, or your own CLI command.

## Get started on macOS

1. [Download Agent Desk](https://github.com/dylan-murray/agent-desk/releases/latest/download/Agent-Desk-arm64.dmg), open the DMG, and drag Agent Desk into Applications.
2. Install and sign in to the agent CLIs you want to use. The signed and notarized app includes Python, Node.js, and automatic updates.
3. Choose **New → Terminal**, pick a project folder, and start an agent. Open a second terminal in another Git worktree to work on two branches at once.

## Project

[Guide](docs/guide.md) · [Contributing](CONTRIBUTING.md) · [All docs](INDEX.md) · [Apache 2.0](LICENSE)

Bundled xterm.js and highlight.js keep their own licenses in `agent_desk/static/vendor/`.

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
