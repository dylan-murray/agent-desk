<h4 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/wordmark-dark.svg">
    <img src="docs/images/wordmark-light.svg" alt="Agent Desk" width="260">
  </picture>
  <br>
  Run, coordinate, and review coding agents in your browser or on macOS
</h4>

<p align="center">
  <a href="https://github.com/dylan-murray/agent-desk/actions/workflows/checks.yml"><img src="https://img.shields.io/github/actions/workflow/status/dylan-murray/agent-desk/checks.yml?branch=main&label=checks&logo=githubactions&logoColor=white&style=flat-square&labelColor=24292f" alt="Checks"></a>
  <a href="pyproject.toml"><img src="https://img.shields.io/badge/python-3.11%2B-3776ab?logo=python&logoColor=white&style=flat-square&labelColor=24292f" alt="Python 3.11+"></a>
  <a href="package.json"><img src="https://img.shields.io/badge/node.js-18%2B-5fa04e?logo=nodedotjs&logoColor=white&style=flat-square&labelColor=24292f" alt="Node.js 18+"></a>
  <img src="https://img.shields.io/badge/macOS%20%7C%20Linux-555?logo=apple&logoColor=white&style=flat-square&labelColor=24292f" alt="macOS or Linux">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache%202.0-d22128?style=flat-square&labelColor=24292f" alt="License: Apache 2.0"></a>
</p>

<h2></h2>

Agent Desk is a local workspace for coding agents. Run any coding agent side by
side in real terminals, with built-in support for Claude Code, Codex, Grok,
OpenCode, Pi, Cortex Code, and Cursor, and a custom command option for any other agent CLI.
Hand work to a coordinator that splits it across agents, and review what comes
back in one inbox.

<img src="docs/images/agent-desk-demo.webp" alt="Agent Desk demo: three Claude Code and Codex sessions are open side by side. One opens its side panel, glances at the Files tab, then opens a code review of its change that already shows a GitHub comment on the pull request. A second opinion from Codex adds two more notes, the notes are sent to the agent, and it fixes the code and commits while its pull request status in the pane header goes to passing and approved. Another pane's pull request has a failing check; its failure log is sent to that agent, which fixes it. Then on a new desk a coordinator is asked to add a password rule, launches three Claude Code and Codex workers whose terminals open beside it, and reports back when they finish. Last, the Automations page shows a scheduled workflow and its recent runs.">

## ✨ What you get

- 🖥️ **Terminals** for Claude Code, Codex, Grok, OpenCode, Pi, Cortex Code, Cursor, and more, 32 per desk by default, configurable up to 64 in resizable layouts
- 🗂️ **Desks** that keep separate projects' agents apart, each with its own panes
- 🧭 **Coordinators** that hand work to agents and track what comes back
- 🔀 **Model router** support, so coordinators pick each worker's model and harness per task
- 🗺️ **Agent map** showing which agent launched which
- 📥 **Inbox** for questions, finished work, and scheduled runs
- 📌 **Annotations** you click onto the UI and send to an agent
- 🧩 **Skills** shared across every agent you use

## 🚀 Quick start

The quickest way in is to let your coding agent set it up. Clone the repo, open
it in Claude Code, Codex, or Grok, and say:

> Set up Agent Desk with the skill in `skills/agent-desk-setup`.

The [agent-desk-setup](skills/agent-desk-setup/SKILL.md) skill checks the
prerequisites, starts Agent Desk, and adds your Claude and Codex accounts.

To do it by hand:

### Browser

```sh
git clone https://github.com/dylan-murray/agent-desk.git
cd agent-desk
python3 -m agent_desk
```

Then open [localhost:4310](http://127.0.0.1:4310). Pass `--port` to use another port.

Requires macOS or Linux, Python 3.11+, Node.js 18+ (22+ to run the test suite), and the agent CLIs you want to use. To install the `agent-desk` command instead, run `pip install .` from the checkout.

Using more than one Claude, Codex, Grok, OpenCode or Pi login, or more than one Snowflake connection for Cortex Code? Add each under **New → Terminal → Accounts**.

The browser server only listens on 127.0.0.1. It saves its state in `data/`, or wherever `AGENT_DESK_DATA_DIR` points.

### macOS desktop

Download the macOS desktop app from [Releases](https://github.com/dylan-murray/agent-desk/releases).

## 📚 Docs

[Guide](docs/guide.md) · [Contributing](CONTRIBUTING.md) · [All docs](INDEX.md)

## 📄 License

[Apache-2.0](LICENSE). Bundled xterm.js and highlight.js keep their own licenses in `agent_desk/static/vendor/`.
