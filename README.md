<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/wordmark-dark.svg">
    <img src="docs/images/wordmark-light.svg" alt="Agent Desk" width="280">
  </picture>
</p>

<p align="center">
  <strong>Run, coordinate, and review coding agents in your browser or on macOS</strong><br>
  Review Claude’s diff, get a second opinion from Codex, and see when another PR needs you.
</p>

<p align="center">
  <a href="https://github.com/dylan-murray/agent-desk/releases/latest/download/Agent-Desk-arm64.dmg"><img src="docs/images/download-macos.svg" width="256" height="52" alt="Download Agent Desk for macOS"></a><br>
  <sub>Apple Silicon · macOS 14 or later · <a href="https://github.com/dylan-murray/agent-desk/releases/latest">Release notes</a></sub>
</p>

![Three terminals on one desk. Opening Files beside the signup form keeps the tests and shopping cart sessions in view.](docs/images/terminals.webp)

## Keep every branch in sight

Give the feature you’re building a wide terminal on the left. Stack a test run and a bug fix on the right. Each pane shows its branch, how long the agent has been working, and the status of its GitHub pull request. You can spot a failing check or a request for changes without cycling through tabs.

- **Stay in the terminal.** Open files, edit code, or inspect a diff beside the agent. Drag the panel below the terminal or expand it to fill the pane.
- **Get straight to a failure.** Click a failed check to put the relevant log in the right agent’s prompt. Read it, add instructions, and press Enter when you’re ready.
- **Reuse your setup.** Save the layout, folders, commands, and starting prompts as a [desk template](docs/guide.md#desk-templates). Start fresh sessions in that arrangement the next time you work on the project.

## Get a second opinion before you merge

Open **Review** on Claude’s pane and ask Codex for a **Second opinion**. Codex reads the changes and leaves comments on the diff. You can read them alongside your own notes and existing GitHub feedback.

![Codex adds two inline notes to a signup form diff beside Claude’s terminal.](docs/images/review.webp)

Select a line or range, suggest an exact edit, and send the notes back to the agent. Mark reviewed files as viewed. If the agent changes one again, it shows up as unread.

In the **0.4.0 Mac app**, choose **Save feedback** and copy the prompt into the terminal. The latest source sends notes directly to Claude Code or Codex and queues them while the agent is busy.

[Code review guide](docs/guide.md#editor-and-review) · [GitHub checks](docs/guide.md#pull-requests-and-checks) · [Watch the full demo](docs/images/agent-desk-demo.webp)

## Work with the agents you already use

Agent Desk runs locally with Claude Code, Codex, Grok, OpenCode, Pi, Cortex Code, Cursor, and custom CLI commands. Use your own accounts and keep [work and personal logins](docs/guide.md#accounts) separate.

- **Switch agents mid-task.** [Continue a conversation](docs/guide.md#continue-with-a-different-harness) across Claude Code, Codex, and Grok without writing a new briefing.
- **Work across machines.** Put [remote SSH sessions](docs/guide.md#remote-ssh-connections) beside local terminals on the same desk.
- **Delegate a larger task.** Have a [coordinator](docs/guide.md#agent-map-and-workflows) split the work, watch the agents in their own panes, and review their results in one [inbox](docs/guide.md#special-agents-and-review-inbox).
- **Run recurring jobs.** Schedule a workflow or [start it from an event](docs/guide.md#event-driven-workflows).

## Get started on macOS

1. [Download Agent Desk](https://github.com/dylan-murray/agent-desk/releases/latest/download/Agent-Desk-arm64.dmg), open the DMG, and drag Agent Desk into Applications.
2. Install and sign in to the agent CLIs you want to use. The signed and notarized app includes Python, Node.js, and automatic updates.
3. Choose **New → Terminal**, pick a project folder, and start an agent. Open a second terminal in another Git worktree to work on two branches at once.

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

## Project

[Guide](docs/guide.md) · [Contributing](CONTRIBUTING.md) · [All docs](INDEX.md) · [Apache 2.0](LICENSE)

Bundled xterm.js and highlight.js keep their own licenses in `agent_desk/static/vendor/`.
