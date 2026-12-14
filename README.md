<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/wordmark-dark.svg">
    <img src="docs/images/wordmark-light.svg" alt="Agent Desk" width="260">
  </picture>
</p>

<h3 align="center">Multiple coding agents. One desk.</h3>

<p align="center">
  Follow agents side by side in real terminals. Review a diff beside the agent that wrote it<br>
  and keep an eye on the tests running in the next pane.
</p>

<p align="center">
  <strong><a href="https://github.com/dylan-murray/agent-desk/releases/latest/download/Agent-Desk-arm64.dmg">Download for macOS</a></strong>
  &nbsp; · &nbsp; <a href="#browser">Browser setup</a>
  &nbsp; · &nbsp; <a href="docs/guide.md">Guide</a><br>
  <sub>Apple Silicon · macOS 14+ &nbsp; | &nbsp; Browser · macOS and Linux</sub>
</p>

<p align="center">
  <a href="https://github.com/dylan-murray/agent-desk/releases/latest"><img src="https://img.shields.io/github/v/release/dylan-murray/agent-desk?style=flat-square" alt="Latest release"></a>
  <a href="https://github.com/dylan-murray/agent-desk/releases"><img src="https://img.shields.io/github/downloads/dylan-murray/agent-desk/total?style=flat-square" alt="Release asset downloads"></a>
  <a href="https://github.com/dylan-murray/agent-desk/actions/workflows/checks.yml"><img src="https://img.shields.io/github/actions/workflow/status/dylan-murray/agent-desk/checks.yml?branch=main&label=checks&style=flat-square" alt="CI checks"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache%202.0-d22128?style=flat-square" alt="Apache 2.0 license"></a>
</p>

![Three live terminals on one desk. The Files panel opens beside the signup form agent while the API and cart sessions stay visible.](docs/images/terminals.webp)

I love building tools for other engineers. I built Agent Desk for the way I like to work. I want to watch the code take shape, step in when an agent goes off track, and decide for myself what ships. If you like to keep a few terminals open at once, I think you’ll feel at home here.

Agent Desk runs locally with the coding agents you already use. Bring Claude Code, Codex, Grok, OpenCode, Pi, Cortex Code, Cursor, or a custom CLI.

## Review code beside the terminal

Open **Review** on a pane to see its changes. Leave a comment on a line or range, suggest an edit, or ask another agent for a **Second opinion**. Its findings appear alongside your notes and GitHub comments.

![Codex reviews Claude’s signup form changes. Two new notes appear on the diff and the feedback goes back to Claude.](docs/images/review.webp)

- **Send feedback.** Send the notes back to the Claude Code or Codex terminal that owns the change. If the agent is busy, the notes wait until its prompt is ready.
- **Pick up where you left off.** Mark files as viewed. If the agent edits one again, it returns to your review queue.
- **Follow the PR.** Each pane shows its pull request and check status. When a check fails, paste the failure into the agent’s prompt and read it before pressing Enter.

The [0.4.0 Mac download](https://github.com/dylan-murray/agent-desk/releases/tag/0.4.0) uses **Save feedback**. Copy the saved prompt into the terminal. Direct sending is available in the current source checkout.

[Explore code review](docs/guide.md#editor-and-review) · [Pull requests and checks](docs/guide.md#pull-requests-and-checks) · [Watch the full desk tour](docs/images/agent-desk-demo.webp)

## Set up a desk for each project

- **Keep your layout.** Resize panes, dock the editor beside or below a terminal, and save the setup as a [desk template](docs/guide.md#desk-templates). Each desk allows 32 panes by default, configurable up to 64.
- **Switch agents mid-task.** [Continue a conversation](docs/guide.md#continue-with-a-different-harness) across Claude Code, Codex, and Grok. The new session gets the previous conversation as context.
- **Delegate work.** A [coordinator](docs/guide.md#agent-map-and-workflows) can split a task across workers. Follow them on the agent map and review results in your [inbox](docs/guide.md#special-agents-and-review-inbox).
- **Automate recurring jobs.** Run a workflow on a schedule or [trigger it from an event](docs/guide.md#event-driven-workflows).

[Remote SSH](docs/guide.md#remote-ssh-connections) · [Multiple accounts](docs/guide.md#accounts) · [Skills and annotations](docs/guide.md#development-tools-and-skills)

## Get started

### macOS desktop

[Download Agent Desk for Apple Silicon](https://github.com/dylan-murray/agent-desk/releases/latest/download/Agent-Desk-arm64.dmg), open the DMG and drag Agent Desk into Applications. The signed and notarized app includes Python, Node.js and automatic updates.

Install and sign in to your preferred agent CLIs. In Agent Desk, choose **New → Terminal**, pick an agent and select a project folder.

### Browser

On macOS (Intel or Apple Silicon) or Linux, install Python 3.11+, Node.js 18+ and your preferred agent CLIs.

```sh
git clone https://github.com/dylan-murray/agent-desk.git
cd agent-desk
python3 -m agent_desk
```

Open [localhost:4310](http://127.0.0.1:4310). The server listens only on `127.0.0.1`. Use `--port` to change the port or `AGENT_DESK_DATA_DIR` to store local state outside `data/`.

For guided setup, open the cloned repo in Claude Code, Codex, or Grok and ask it to use the [Agent Desk setup skill](skills/agent-desk-setup/SKILL.md).

## Project

[Guide](docs/guide.md) · [Contributing](CONTRIBUTING.md) · [All docs](INDEX.md) · [Apache 2.0 license](LICENSE)

Bundled xterm.js and highlight.js keep their own licenses in `agent_desk/static/vendor/`.
