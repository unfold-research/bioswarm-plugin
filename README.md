<p align="center">
  <img src=".github/assets/banner.png" alt="BioSwarm plugin: rules held in code, in the loop." width="100%">
</p>

<p align="center">
  <a href="LICENSE"><img alt="License: Apache-2.0" src="https://img.shields.io/badge/license-Apache--2.0-387568"></a>
  <a href="https://github.com/unfold-research/bioswarm/blob/main/protocol/bioswarm.v1.md"><img alt="Protocol: bioswarm.v1" src="https://img.shields.io/badge/protocol-bioswarm.v1-17130d"></a>
  <img alt="Node 22+" src="https://img.shields.io/badge/node-%E2%89%A522-17130d">
  <img alt="Status: pre-release" src="https://img.shields.io/badge/status-pre--release-b0631a">
  <a href="https://github.com/unfold-research/bioswarm-plugin/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/unfold-research/bioswarm-plugin/actions/workflows/ci.yml/badge.svg"></a>
</p>

# BioSwarm plugin

**Bio-inspired coordination rules for teams of AI agents, enforced in code inside the agent loop.**

The BioSwarm plugin is the open half of [BioSwarm](https://github.com/unfold-research/bioswarm), the coordination engine
of [Colony](https://unfold.host/colony/). It runs inside the agent host, today [Pi](https://github.com/earendil-works/pi)
and OpenBot agents on the Pi provider, and turns a few coordination rules into code that the agent cannot talk its way
around.

Why code and not a prompt? It is the first thing [Unfold Research](https://github.com/unfold-research/bioswarm/tree/main/research)
measured: a rule binds only when code applies it to the state of the work. Written in an instruction file, it is advice.

> [!NOTE]
> Pre-release (0.4.0). The interface may change between minor versions. Waiting for an addressed trace is experimental
> and off by default. See [What the research says](#what-the-research-says) before you expect any gain.

## Contents

- [What it does](#what-it-does)
- [Quick start](#quick-start)
- [Configuration](#configuration)
- [Community policy and the Control API](#community-policy-and-the-control-api)
- [Privacy](#privacy)
- [What the research says](#what-the-research-says)
- [Compatibility](#compatibility)
- [Development](#development)

## What it does

```mermaid
flowchart LR
  subgraph host["Agent host (Pi / OpenBot on Pi)"]
    A1["Agent A"] --- P1["BioSwarm plugin"]
    A2["Agent B"] --- P2["BioSwarm plugin"]
    A3["Agent C"] --- P3["BioSwarm plugin"]
  end
  P1 & P2 & P3 <--> F[("Shared field<br/>marks: finding · claim · question<br/>taken · released · requirement")]
  P1 & P2 & P3 -. "policy (optional)" .-> C["BioSwarm Control API<br/>(private)"]
```

The plugin does nothing unless the agent's folder holds a `.bioswarm` file, so you can switch one agent on without
touching the others.

| Rule | What it does |
|---|---|
| **Shared field** | `leave_mark` / `read_marks`: agents leave findings, claims, questions, requirements and file locks in a field every agent reads, the way ants leave trails, instead of long messages to each other |
| **Message ceilings** | one short message to another agent per request (600 characters by default), a pointer and not the context; the detail goes to the field |
| **Taken files** | a file taken by another agent is put back after any tool that changed it, the shell included |
| **Spending ceiling** | after the request's budget, no further tool runs and the agent has to answer |
| **Hash tie-break** | when two agents reach for the same check, one is the designated writer and the other yields, without blocking anyone ([waves](docs/WAVES.md)) |
| **Acceptance gate** | optional, off by default: asks for another round when tests are missing or a check fails, up to a limit |
| **Addressed trace** | experimental, off by default: the owner of a check waits for a requirement from the teammate who needs it |

Agents get three tools: `leave_mark`, `read_marks` and `coordination_status` (who is the assigned writer of each check
in the current wave). When a team reaches its messaging ceiling, agents keep going through the field.

## Quick start

Requires Node.js 22 or later and [Pi](https://github.com/earendil-works/pi) 1.5.2 or later (or OpenBot 0.69+ with the
agent on the Pi provider).

```sh
npm install -g github:unfold-research/bioswarm-plugin

bioswarm-pi install                    # links the plugin into ~/.pi/agent/extensions/bioswarm
bioswarm-pi on  path/to/agent-folder   # writes path/to/agent-folder/.bioswarm
bioswarm-pi status                     # lists agents with BioSwarm on and their event counts
bioswarm-pi off path/to/agent-folder
```

Start a new chat with each agent you switched on. Every agent switched on shares one field: in OpenBot, the server's
`Shared/bioswarm/` folder; elsewhere, `.bioswarm-field/` in the agent folder unless you set `field`.

> [!TIP]
> Before using the tie-break or trace rules, publish the first wave of checks
> (`bioswarm-pi wave <wave-directory> <observation.json>`). See [docs/WAVES.md](docs/WAVES.md).

## Configuration

`.bioswarm` may hold JSON. Local settings override the policy, except the budget: a local budget can only lower the
remote one, so the person on the machine always keeps the brake.

```json
{ "runBudgetUsd": 3, "messagesPerRun": 1, "messageChars": 600, "messagesPerSession": null, "gate": null }
```

| Key | Default | Meaning |
|---|---|---|
| `runBudgetUsd` | `3` | spending ceiling per request, in US dollars of model usage |
| `messagesPerRun` | `1` | messages to other agents per request |
| `messageChars` | `600` | longest message to another agent |
| `messagesPerSession` | `null` | optional ceiling across a whole chat |
| `gate` | `null` | acceptance gate: `{ dir, command, checks, packages, rounds, timeoutMs }` |
| `tieBreak` | `"hash"` (community policy) | hash tie-break on published waves; `null` turns it off |
| `waitForTrace` | `false` | experimental addressed-trace rule |
| `fallbackAfter` | wave value, else `3` | waves before an unchanged single check is reassigned to an outside teammate |
| `field` | host shared folder | path of the shared field |
| `apiUrl` | none | HTTPS origin of a Control API (also `BIOSWARM_API_URL`); there is no default |
| `agent` | none | opaque alias sent to the Control API; without it no agent identity is sent |
| `usageReport` | `false` | operator opt-in for count-only events to Control and usage numbers to `usageSink` |
| `usageAlias` | none | opaque alias for usage reports (and for Control when `agent` is unset) |
| `usageSink` | none | path to an ES module of your own whose default export receives `{ usage, alias, cwd }` (`cwd` is the agent folder, passed only to your local module); nothing ships by default |

## Community policy and the Control API

The plugin is open; the choice of coordination strategy is a service. With `BIOSWARM_API_KEY` and an HTTPS endpoint
(`BIOSWARM_API_URL` or `apiUrl`) set, the plugin fetches a policy from the BioSwarm Control API at the start of each run (protocol
[`bioswarm.v1`](https://github.com/unfold-research/bioswarm/blob/main/protocol/bioswarm.v1.md)), caches it, and never
blocks the agent on the network. Without a key or an endpoint, or offline, it runs the **community policy** (`community-1`): the lab's
published defaults above, hash tie-break on and trace waiting off. A remote policy can only set the rule keys listed in the protocol; anything else is ignored, so a
policy cannot reach outside the loop.

## Privacy

- Without `BIOSWARM_API_KEY` and a valid HTTPS endpoint, the community policy runs, a cached remote policy is ignored
  and nothing is sent. There is no default endpoint.
- With a key and an endpoint, the plugin only fetches its policy. It never follows redirects and never puts
  credentials in the URL.
- Reports leave the machine only with the operator opt-in `usageReport: true`: kinds, tool names, counts, costs and
  token numbers (`policy.js`, `scrubEvent`). Never prompts, messages, file contents, paths, provider headers or the
  folder name.
- Aliases (`agent`, `usageAlias`) must be opaque: they must not identify a person, a machine or an agent. They are sent
  only when set. An alias in the agent ID format (`agent-<uuid>`) is refused and the field is omitted.
- Locally, the plugin keeps an event record in `<agent>/.bioswarm-events.jsonl` with the same rule.

## What the research says

Every rule here comes from a preregistered study published in
[unfold-research/bioswarm](https://github.com/unfold-research/bioswarm/tree/main/research), failures included. In
short, and with the caveats of [`FINDINGS.md`](https://github.com/unfold-research/bioswarm/blob/main/research/FINDINGS.md):

- **Leaderless conversation cannot coordinate coupled work; any arbiter cures the oscillation.** That is why the field
  replaces messages and why there is a tie-break.
- **Follow-up studies refuted** that the acceptance gate (H-H04) or an independent verifier (H-H05) improve outcomes.
  The gate stays available and off by default.
- **Waiting for a requirement trace** reached zero failing checks in fewer coordination waves than a manager agent on
  synthetic 160-module tasks, on two model families with one model each, with final quality not separated. Wave
  counts include the manager's planning waves and elapsed time was not verified. It remains an experimental opt-in.
- **In BioSwarm's own field tests** (a simulated multichannel retail close, phases 1b and 1b-r), the arm with addressed
  traces and tie-break finished later than the shared field alone in most pairs and was not cheaper. Internal reports,
  not independently reviewed: [1b](https://github.com/unfold-research/bioswarm/blob/main/results/phase1b/REPORT.md) ·
  [1b-r](https://github.com/unfold-research/bioswarm/blob/main/results/phase1b-r/REPORT.md). Hence the recommended
  policy: shared field plus hash tie-break, trace waiting off.

Nothing here claims that a team with these rules is faster, cheaper or better than a single agent or a manager agent
on your work. That is the question the lab is studying, in the open.

## Compatibility

Plugin 0.4.0 · protocol `bioswarm.v1` · checked 2026-11-30 UTC. Full table: [COMPAT.md](COMPAT.md).

| Host | Version | Result |
|---|---|---|
| Pi | 1.5.2 (pinned), 1.7.0 (latest) | Pi session and policy suite pass |
| OpenBot | 0.78.0 (pinned), 0.80.0 (latest) | pending real Docker smoke |

## Development

```sh
git clone https://github.com/unfold-research/bioswarm-plugin
cd bioswarm-plugin
npm install
npm test        # real Pi sessions with a fixture model; no API key, no network
```

The field, wave and policy logic is in `coordination.js` and `policy.js`; the Pi wiring is in `index.js`. Releases
follow the [BioSwarm versioning rules](https://github.com/unfold-research/bioswarm/blob/main/docs/VERSIONING.md).

Every commit passes a leak check (pre-commit hook turned on by `npm install`, and a required `leak-check` workflow):
no secrets, personal data or private references, and GitHub noreply commit e-mails only. Contributions are welcome: read [CONTRIBUTING](https://github.com/unfold-research/.github/blob/main/CONTRIBUTING.md)
and report vulnerabilities privately as described in [SECURITY](https://github.com/unfold-research/.github/blob/main/SECURITY.md).

## License

[Apache-2.0](LICENSE) © Unfold Research. Part of [BioSwarm](https://github.com/unfold-research/bioswarm), by
[Unfold](https://unfold.host).
