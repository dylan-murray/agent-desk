<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/wordmark-dark.svg">
    <img src="docs/images/wordmark-light.svg" alt="Agent Desk" width="260">
  </picture>
  <br>
  <strong>Multiple coding agents. One desk.</strong>
</p>

<p align="center">
  <a href="https://github.com/dylan-murray/agent-desk/releases/latest/download/Agent-Desk-arm64.dmg"><strong>Download for macOS</strong></a>
  &nbsp;·&nbsp; <a href="#browser">Run in a browser</a>
  &nbsp;·&nbsp; <a href="docs/guide.md">Guide</a>
</p>

Agent Desk is a local terminal workspace for coding agents. Run Claude Code, Codex, and other CLIs side by side. Each pane has its own files, editor, code review, and GitHub PR status.

![Three agents working on a signup form, its tests, and a shopping cart.](docs/images/terminals.webp)

## Review one change while the others run

Claude is working on a signup form. Codex is writing tests in the pane beside it. A third agent has a failing check on an unrelated PR.

Open **Review** next to Claude’s terminal. You can see the diff and the comments already on GitHub. Click **Second opinion** to have Codex review the same changes. Its notes appear on the lines they refer to.

![Codex adds two comments to Claude’s diff and the engineer sends the notes back to Claude.](docs/images/review.webp)

Send the notes back to Claude. While it works, click the failed check in the third pane to paste the log into that agent’s prompt. You can edit it before pressing Enter.

<sub>In the 0.4.0 Mac app, use Save feedback and copy the prompt into the terminal. The source version sends notes directly.</sub>

## Get started

### macOS

[Download the app](https://github.com/dylan-murray/agent-desk/releases/latest/download/Agent-Desk-arm64.dmg) for Apple Silicon on macOS 14 or later. Drag Agent Desk into Applications. Python and Node.js are included. Install and sign in to the coding agents you want to use.

### Browser

On macOS (including Intel) or Linux, install Python 3.11+, Node.js 18+, and your agent CLIs.

```sh
git clone https://github.com/dylan-murray/agent-desk.git
cd agent-desk
python3 -m agent_desk
```

Open [localhost:4310](http://127.0.0.1:4310). You can also ask your agent to use the [setup skill](skills/agent-desk-setup/SKILL.md).

### Your first desk

Choose **New → Terminal**, pick a project folder, and start an agent. Add a second pane in another folder or worktree. Drag the divider to give one more room. Save the layout as a [template](docs/guide.md#desk-templates) to start fresh sessions in those same folders tomorrow.

Agent Desk supports Claude Code, Codex, Grok, OpenCode, Pi, Cortex Code, Cursor, and custom commands.

## More ways to work

- [Continue a conversation](docs/guide.md#continue-with-a-different-harness) in another agent, including Claude Code, Codex, and Grok.
- [Connect over SSH](docs/guide.md#remote-ssh-connections) to keep remote terminals alongside local ones.
- [Delegate a task](docs/guide.md#agent-map-and-workflows) to a coordinator and follow its workers on the agent map.
- [Schedule jobs](docs/guide.md#event-driven-workflows) and review results in the [inbox](docs/guide.md#special-agents-and-review-inbox).

[Full demo](docs/images/agent-desk-demo.webp) · [Guide](docs/guide.md) · [Contributing](CONTRIBUTING.md) · [All docs](INDEX.md) · [Apache 2.0](LICENSE)

Bundled xterm.js and highlight.js keep their own licenses in `agent_desk/static/vendor/`.
