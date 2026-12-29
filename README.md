# truora-mcp

An unofficial [MCP](https://modelcontextprotocol.io) server for the [Truora](https://www.truora.com) API, built
for working with an AI agent without handing it the personal data of the people you verify:

- **178 tools**: 84 reads and 94 writes over Truora's API (Digital Identity flows and processes, background
  checks, rules and their webhook actions, users and roles, WhatsApp, customers and the Validator Suite).
- **Writes are off by default.** Until you start the server with `TRUORA_ALLOW_WRITES=1` it offers the reads
  only, and refuses a write if one is called anyway.
- **Reads run freely, writes ask first, in four lines.** With writes on, the server shows you a short form
  before each one, in Claude Code, VS Code, Cursor or any client with MCP forms (elicitation), and sends
  nothing to Truora unless you accept. [Three levels](#how-much-it-asks) say how much it asks. Up to 20 calls of
  the same write go in one form that shows every one of them.
- **Skills included.** The server brings its own instructions for whole jobs (running a background check,
  changing an identity flow, finding out why a process failed, managing webhooks, erasing a person's data), which
  Claude Code and other clients load when the task calls for them. See [Skills](#skills).
- **Long work in the background.** A check, a batch, a report or a PDF becomes an MCP task: you keep working
  and the agent gets the result when Truora finishes.
- **A copy before each change.** Before a write changes or deletes a flow, a rule, an action or another
  setting that a read can return, the server reads it as it stands and keeps that copy in your log. If the
  copy cannot be read or kept, nothing is sent.
- **The model sees a filtered copy of each answer.** Configuration shows whole except keys, tokens, secrets
  and request headers. A person's record shows ids, states, reasons, dates, names and emails; CURP, RFC,
  dates of birth, addresses, photos, links, IP addresses, devices, location and whole phone numbers are hidden.
- **You keep the whole answer** in a local log; the agent gets the entry's id, never where the log is.
- **The current MCP and the earlier ones.** It speaks MCP 2026-07-28, the stateless revision, to clients
  that use it, and the versions that open with `initialize` (2024-11-05 to 2025-11-25) to the rest.
- **No dependencies.** One Node file speaks MCP over stdio; nothing to build or install.

What a write looks like in Claude Code:

```
MCP server “truora” requests your input
Send update_flow to Truora, on your live account? Publishes at once.
Flow "Customer onboarding" (permanent, enabled)
Changes (2): config.time_to_live 60, identity_verifications (2 before, 3 now: "face_recognition")

  Accept  ❯ Decline
```

**Truora has a single environment, production.** Every tool, read or write, acts on your live account.

**Also for ZapSign.** [zapsign-mcp](https://github.com/blancruzj/zapsign-mcp) brings ZapSign's e-signature API
(documents, signers, templates, webhooks) to your agent the same way: reads run freely, writes ask first,
a copy is kept before each change, the model sees a filtered copy and you keep the whole answer. It has one
server for ZapSign's sandbox and one for production. Both can be added to the same Claude Code.

This project is unofficial. It is not affiliated with, endorsed by or sponsored by Truora; the name is used
only to say which API the server talks to. Truora's own documentation is at
[dev.truora.com](https://dev.truora.com/docs/).

## Requirements

- Node.js 22 or newer.
- A Truora API key. A key made for this server alone, in Truora's dashboard, can be revoked on its own.

## Install

Pick one:

- **As a Claude Code plugin** (the shortest way in Claude Code). In a session, add this repository as a
  marketplace and install the plugin from it:

  ```
  /plugin marketplace add blancruzj/truora-mcp
  /plugin install truora-mcp@truora-mcp
  ```

  The plugin adds the server, named `truora`, started from npm at the plugin's version, so skip step 2 of
  the setup. It takes the key from `TRUORA_API_KEY` in the environment Claude Code starts in; without it,
  on macOS, from the Keychain (step 1). Writes stay off unless `TRUORA_ALLOW_WRITES=1` is set in that
  environment too, such as `TRUORA_ALLOW_WRITES=1 claude`. The plugin sets no permission rules or sandbox
  settings: step 3 still applies, with the plugin's example file. While the plugin is on, Claude Code also
  puts the repository's `bin/` on the PATH of its shell, so `truora-mcp.js` can run from a Bash command;
  such a command stays in the sandbox of step 3, which keeps shell commands away from Truora's API (see
  [Limits](#limits)).
- **From npm** (recommended). Nothing to download by hand: Claude Code starts the server with
  `npx -y truora-mcp@1.3.0`, which fetches that exact version the first time and reuses it after that.
  The version is pinned on purpose: a new release runs only when you change the number. Versions published
  by this repository's [`publish`](.github/workflows/publish.yml) workflow are built by GitHub Actions, carry
  npm provenance, and go live on [npm](https://www.npmjs.com/package/truora-mcp) only after the maintainer
  approves them with 2FA. The first version, 1.0.0, did not come from the workflow: it was published by
  hand, because npm sets up trusted publishing only for a package that already exists.
- **As a VS Code plugin**, like the Claude Code plugin:

  [![Install the truora-mcp plugin in VS Code](https://img.shields.io/badge/VS_Code-Install_the_truora--mcp_plugin-0098FF?style=flat-square)](https://vscode.dev/redirect?url=vscode%3A%2F%2Fchat-plugin%2Finstall%3Fsource%253Dblancruzj%252Ftruora-mcp%2526plugin%253Dtruora-mcp)

  VS Code reads this repository's plugin as it is (agent plugins, in preview): turn on
  `chat.plugins.enabled` in its settings first.
- **As a Cursor plugin.** Once it is listed in [Cursor's marketplace](https://cursor.com/marketplace),
  install it from there. Until then:
  `git clone https://github.com/blancruzj/truora-mcp ~/.cursor/plugins/local/truora-mcp`, then run
  **Developer: Reload Window**.

  Both plugins install the server with writes off. For writes, install it with the buttons in
  [Other clients](#other-clients) instead and turn them on as that section says; each write then asks
  with a form.
- **In Cursor or VS Code, without the plugin.** One click with the buttons in [Other clients](#other-clients);
  with writes on, each write asks with a form.
- **From source.** Clone the repository and start the server with Node; update it with `git pull`.

  ```sh
  git clone https://github.com/blancruzj/truora-mcp.git ~/truora-mcp
  ```

  Then, in the commands below, use `node ~/truora-mcp/bin/truora-mcp.js` in place of
  `npx -y truora-mcp@1.3.0`.

## Setup

### 1. Give it your key

The server reads `TRUORA_API_KEY`. The key is read when a tool is called, not when the server starts.

On macOS you can keep the key in the Keychain instead of in a configuration file. The server reads it from
there when the variable is not set. Store it from the clipboard: the prompt of `-w` keeps 128 characters, a
Truora key is longer, and a cut key gets a 401 from every host (the server notices a cut key and sends nothing).

```sh
security add-generic-password -s truora-mcp -a "$USER" -U -w "$(pbpaste)"   # with the key copied
pbcopy < /dev/null                                                          # empties the clipboard
```

### 2. Add it to Claude Code

One server, named `truora` (the permission rules below use that name):

```sh
# Reads only, with the key in the Keychain (macOS)
claude mcp add --scope user truora -- npx -y truora-mcp@1.3.0

# Reads only, with the key in a variable (any system). Claude Code keeps it in ~/.claude.json.
claude mcp add --scope user truora -e TRUORA_API_KEY=your-key -- npx -y truora-mcp@1.3.0

# Writes on: each write still asks before it runs
claude mcp add --scope user truora -e TRUORA_ALLOW_WRITES=1 -- npx -y truora-mcp@1.3.0
```

To turn writes on or off later, remove the server (`claude mcp remove --scope user truora`) and add it again
with or without `TRUORA_ALLOW_WRITES=1`.

The skills need Claude Code 2.1.331 or newer, and tasks 2.1.304. An older version works with the tools
alone. In `claude -p` nobody can answer a form, so a write that must be approved is not sent.

### 3. Add the permission rules and the sandbox

Merge [`examples/claude-settings.json`](examples/claude-settings.json) into `~/.claude/settings.json`; with
the plugin, merge [`examples/claude-settings-plugin.json`](examples/claude-settings-plugin.json) instead,
since Claude Code names a plugin's tools `mcp__plugin_truora-mcp_truora__…`:

- `permissions.allow`: Claude Code does not ask before this server's tools, because the server does. Without
  this rule you would answer twice: Claude Code's own prompt, with every argument, and then the form.
  **Coming from 1.1.0 or earlier?** Remove the `ask` rules of this server from your settings: an `ask` rule
  wins over an `allow` rule.
- `permissions.deny`: the agent's file tools may not read the log folder, and WebFetch may not reach
  Truora's API.
- `sandbox`: turns on Claude Code's [Bash sandbox](https://code.claude.com/docs/en/sandboxing). No shell
  command, and no program one starts (a Python or Node script included), can read the log folder or reach
  Truora's API, even with your key in hand. `autoAllowBashIfSandboxed: false` keeps Claude Code asking
  before commands as it did: without it, turning the sandbox on lets every sandboxed command run unasked.

**Keep the `deny` rules and the `sandbox` block**: without them the agent can open the unfiltered answers,
or call Truora without this server. If you set `XDG_STATE_HOME`, change the log path in both to
`$XDG_STATE_HOME/truora-mcp`.

The sandbox also limits what every other command can do: by default it writes only in the working folder
and the temporary one, and a host it has not reached before asks once per session. Widen it with
`sandbox.filesystem.allowWrite` and `sandbox.network.allowedDomains`; `deniedDomains` still wins over them.

## Environment variables

| Variable | Default | What it does |
| --- | --- | --- |
| `TRUORA_API_KEY` | not set | The API key. When it is not set, on macOS the server reads the Keychain item `truora-mcp`; elsewhere a tool call answers with how to set the key. |
| `TRUORA_ALLOW_WRITES` | not set (writes off) | `1` offers the 94 writes, each asking before it runs. Any other value leaves writes off. |
| `TRUORA_APPROVAL` | `all` | Which writes ask you first: `all`, `destructive` or `none`. See [How much it asks](#how-much-it-asks). |
| `XDG_STATE_HOME` | `~/.local/state` | When set to an absolute path, the log goes to `$XDG_STATE_HOME/truora-mcp/`. |

## How much it asks

With writes on, `TRUORA_APPROVAL` says which ones ask you first:

| Value | What asks |
| --- | --- |
| `all` (the default) | Every write |
| `destructive` | Only the 21 that delete something or cancel a campaign |
| `none` | Nothing |

```sh
claude mcp add --scope user truora -e TRUORA_ALLOW_WRITES=1 -e TRUORA_APPROVAL=destructive -- npx -y truora-mcp@1.3.0
```

The server reads it once, when it starts. With the plugin, set it in the environment Claude Code starts in. No
tool or argument can change the level, a value that is not one of these asks for everything, and no level turns
writes on: that is still `TRUORA_ALLOW_WRITES=1`.

**Below `all`, the agent acts on its own, on your live account.** What it reads in a record, an email or a web
page can talk it into a call, and here a call can publish a flow that people are using, start checks that are
charged, message a person or create an API key. With `none` it can also delete a flow or a person's process.
Prefer `all`.

At every level the copy before a change and the log are kept, and the log marks each write that did not ask
(`"asked": false`). A client that cannot show forms is offered the writes that need no approval.

## Skills

The server offers these over MCP ([Skills over MCP](https://modelcontextprotocol.io/extensions/skills/overview)).
In [Claude Code 2.1.331 or newer](https://code.claude.com/docs/en/mcp#use-skills-from-mcp-servers), type the server's name to
see them, such as `/truora:run-background-check`, or ask for the job and Claude loads the one that fits:

| Skill | For |
| --- | --- |
| `run-background-check` | Checking a person, a company or a vehicle, one or a spreadsheet of them, and reading the score |
| `build-identity-flow` | Changing a Digital Identity flow in a draft, trying it, publishing it and going back |
| `investigate-identity-process` | Finding out why a person could not verify their identity, and what to do next |
| `manage-webhooks` | Telling another system about Truora's events: creating, moving and turning off rules and their actions |
| `erase-person-data` | Deleting what Truora holds about one person, and saying what could not be deleted |

They are the files of [`skills/`](skills), the same for every user. They only tell the agent how to use the
tools: every write they lead to still asks as above. Before Claude loads one by itself it may ask you; **Allow
this version** keeps it from asking again until the skill changes. On a Team or Enterprise plan your organization
may have to turn MCP skills on, and `claude -p` does not load them. The plugin also brings them as its own
(`/truora-mcp:run-background-check`), which works without any of that.

## Security

- **Writes off.** By default `tools/list` gives the 84 reads only, and a write called anyway is refused with
  how to turn writes on. Nothing is read, sent or written for it.
- **Approval per call.** With `TRUORA_ALLOW_WRITES=1`, every write asks you in a form before it leaves,
  unless you [chose otherwise](#how-much-it-asks), and is offered only to a client that can ask you. The form
  and the write's description say when it is charged, messages a person or cannot be undone.
- **A copy before each change.** 35 writes that change or delete something a read can return (flows and
  their canvas, rules, rule actions and their variables, users, roles, custom check types, continuous checks,
  flow test cases, WhatsApp lines and templates, agent templates, catalogs, contacts, segments, validator
  settings, and an identity process before it is deleted) first read it and write that copy to the log, in a
  line of its own marked `"sent": false`, before the change leaves. When that read fails or the copy cannot be
  written, nothing is sent. The line of the result holds the copy too, so a change can be undone by hand.
- **A personal data filter.** The agent never gets Truora's answer as it came; see
  [What the model sees](#what-the-model-sees).
- **Nothing undocumented reaches Truora.** Arguments a tool does not document are refused; values that go into
  a path are checked, so they cannot point the request somewhere else; a body that carries a mark the filter
  left (`[hidden]`, `[curp]`, `[key]`…) is refused, so a filtered answer cannot overwrite real data.
- **The key stays with its host.** It goes only in the `Truora-API-Key` header to Truora's own hosts; a redirect
  to another host is not followed; should Truora echo the key, it is cut out of the answer and of the log. A
  write is sent once and never again, even when Truora answers with a redirect.

What the copy does not cover: when the copy comes from a list (users, rule actions, custom check types, agent
templates) it holds the list's first page, so an item beyond it is changed without being in the copy.
`restore_flow` takes the id of an earlier version, not of the flow it replaces: read the flow with `get_flow`
first. Writes that create, send, start or delete things no read returns whole (checks, validations,
enrollments…) have no copy.

## Tools

| Area | Reads | Writes | For example |
| --- | --- | --- | --- |
| Flows | 5 | 9 | `list_flows`, `get_flow`, `update_flow`, `restore_flow`, `create_flow_test_case` |
| Identity processes | 7 | 3 | `list_processes`, `get_process_result`, `get_process_pdf`, `send_process_access_link` |
| Background checks | 17 | 15 | `create_check`, `list_check_details`, `create_continuous_check`, `create_batch` |
| Account | 10 | 14 | `list_rules`, `update_rule_action`, `list_users`, `update_role`, `get_integration` |
| WhatsApp | 8 | 13 | `list_waba_lines`, `create_whatsapp_outbound`, `send_whatsapp_outbound` |
| Chats and agents | 9 | 11 | `list_chats`, `list_chat_activities`, `send_chat_message`, `update_agent_status` |
| Catalogs | 3 | 9 | `list_catalogs`, `create_catalog_products`, `publish_catalog` |
| Contacts | 3 | 4 | `list_contacts`, `create_contact`, `update_contact` |
| Customers | 11 | 6 | `list_customers`, `list_customer_transactions`, `create_segment` |
| Validator Suite | 11 | 9 | `get_validation`, `create_validation`, `update_validator_config` |
| This server's own | 0 | 1 | `repeat_write` |
| **Total** | **84** | **94** | |

A read is named `get_…` or `list_…` and is a `GET`; a write is named for what it does, starting with a verb.
[`lib/operations.js`](lib/operations.js) lists every request with its host, path and what it takes, and says
what was left out on purpose and why. A write takes the request's body as `body` and sends it to Truora as it
is (as JSON, or form-encoded where Truora expects a form), so every option in Truora's documentation is
available. A list whose items are long shows each item's own fields and names the read that gives one whole.

**Several calls of the same write** need one approval instead of one each: `repeat_write` takes the name of a write
and 2 to 20 calls of it. Every call is checked before you are asked, and one that is wrong stops them all. The
form shows, in its four lines, how many there are, that they go to your live account, whether they delete, cost or
message someone, what each one changes, and once what they have in common:

```
Send 4 × delete_check to Truora, on your live account? DESTRUCTIVE.
Check: "Ana Lima"; "Beto Ruiz"; "Carla Soto"; "Diego Paz"
In all: its type person, its country MX, its status completed
```

Nothing in it is folded away or counted as "more". Every value that is sent shows whole, in two lines when it
takes them, and only a secret is not shown. How each thing stands (its type, country and status) was read and is
not sent: without room for it, it is what goes first. When the calls do not fit, nothing is asked and the agent
is told how many do. Two fields that would read the same are refused, since you could not tell which one is
sent.

Your approval is for that very list, once. The calls go one by one, in order, each with the copy it keeps and
its own line in the log, and stop at the first that fails or whose answer the log could not keep; the agent is
told which were done, which failed (or may have arrived without an answer) and which were not sent. It is off
with the writes, and asks when the write it repeats asks. It does not take `update_flow`, whose body stands for
the whole flow: what it leaves out is lost, and only its own form says it.

What the calls act on is there by its whole name while it fits. When it does not, what the names share is said
once and each shows what follows, cut short and never so short that two read the same: `Document "Package A…":
3520079…; 3520080…`. A record without a name shows its id, or else the last eight characters of it. The agent is
asked to show you before, in the chat, the list with the full names and ids. Fifteen records without a name fit
in a form.

**What takes a while.** A client that follows MCP tasks (Claude Code 2.1.304 or newer) gets a task for a
background check, a batch, a batch's report, the PDF of a check, and the PDF or the recordings of a process that
Truora is still making. The task ends with the result itself. The client can be closed or restarted meanwhile,
since the work is Truora's; dropping the task here does not stop it there. Any other client gets Truora's first
answer at once, as before, and asks again with the read.

## What the model sees

[`lib/response-filter.js`](lib/response-filter.js) decides. Each tool says which of two kinds its answer is.

- **Configuration** (flows, rules and their actions, roles, the settings of checks and validators, WhatsApp
  lines and templates) is shown whole, links included, so it can be read, changed and sent back. Keys,
  tokens, passwords, secrets, credentials and request headers are hidden. A CURP, an RFC or an IP address
  written in it is still masked. After `update_rule_action` the agent is told whether the `signing_key` of that
  webhook changed, by the copy from before and the answer, or that it is not known; never the key.
- **A record** (a process, a validation, an enrollment, a check, a customer, a user) shows only the keys the
  filter lists: ids, states and their reasons, steps, retries, scores, dates, and who it is about by name and
  email. Any other key keeps its name and shows `[hidden]`, so a field Truora adds later is hidden until
  someone lists it. CURP and RFC (also when written inside a text), dates of birth, addresses, photos, videos
  and file links, IP addresses, devices and location, what a person answered in a step and what a background
  check found are hidden; a phone shows its last 4 digits.
- Errors go through the same filter; their messages stay readable. To one that names a permission the key lacks
  (403) the server adds where that is changed, how to see the permissions the key has, and that calling again is
  no use. It hides no tool for it: Truora's list of a key's permissions can leave out some that work.

Known gaps: a name, an email and a document number are shown, since they are what one debugs with. A phone
number, an address or a date of birth written inside free text (a name, a message, a setting) is not masked.

## The log

Every call is kept whole, with its arguments and Truora's full answer, in `$XDG_STATE_HOME/truora-mcp/` (by
default `~/.local/state/truora-mcp/`):

- one JSON line per call, one file per day, kept for 30 days; a file Truora answers with (a PDF, a recording)
  sits beside it, named after the entry;
- the copy taken before a change is a line of its own, written before the change is sent;
- folders `0700`, files `0600`.

The answer the agent gets names the log entry's id, never the folder. To read an entry whole, run this in your
own terminal with that id:

```sh
npx -y truora-mcp@1.3.0 log 0a1b2c3d
```

It prints only to a terminal, so a command the agent runs, whose output goes to the agent, gets nothing. That
is a brake and not a barrier (see [Limits](#limits)). A file kept beside the entry is named in it, not printed.

The `Read` deny rule keeps Claude Code's file tools out of the log, and the sandbox's `denyRead` closes it to
every program a shell command starts.

## Limits

The filter and the switch on writes hold only while the agent goes through this server. With the example
settings, a shell command can neither read the log nor reach Truora's API, and WebFetch cannot reach the API.
They do not stop:

- **Reading the key.** A key in the Keychain can be read with `security find-generic-password`, inside the
  sandbox too: it asks a system service, not a file. A key given with `-e` sits in `~/.claude.json`. The agent
  can see the key, though it cannot use it against Truora from a shell command or WebFetch.
- **A command you let out of the sandbox.** When a command fails inside it, Claude can ask to run it
  unsandboxed ("Bash command (unsandboxed)"); if you approve, it runs without these limits.
  `"allowUnsandboxedCommands": false` takes that option away.
- **A made-up terminal.** `truora-mcp log` prints a whole entry only to a terminal, and outside the sandbox a
  program can pretend to be one. Inside it, the command cannot read the log folder.
- **Code that runs outside the sandbox,** such as MCP servers and hooks. An agent you let edit their files
  can change what they do. An `Elicitation` hook, for one, can answer this server's forms for you.

## Other clients

The server speaks plain MCP over stdio and works with any client. Writes stay off in every client until
`TRUORA_ALLOW_WRITES=1` is in the server's environment. With writes on, how a write gets your approval
depends on the client:

- **A client that shows MCP forms (elicitation)**, such as Claude Code, VS Code and Cursor, gets a form from the
  server before each write that must be approved. At most four lines say what is sent, to your live account, what
  it acts on (the server asks Truora for the name of the flow, rule or check), and every other field. When a
  flow, a rule, a catalog, a contact or another record with a copy is changed, only what differs from how
  Truora has it is listed and, for a flow, what the new one leaves out. In Claude Code you answer Accept or
  Decline; elsewhere there is one yes-or-no field, "Send … to Truora", which starts at
  No. The write goes only if you accept. Declining, closing the form, leaving it unanswered for 10 minutes or
  cancelling the call sends nothing. The form comes from the server, so allowing the tool in the client ("Always
  allow", an allowlist) does not skip it. While the form waits, the server tells the client every 10 seconds that
  the call is alive, so it is not dropped after a minute.
- **A Claude Code too old to show forms** asks with its own prompt, because the write carries the
  `anthropic/requiresUserInteraction` mark. It is not offered `repeat_write` for writes that ask, since only the
  server's form shows a list whole.
- **Any other client** is offered the reads, and only the writes you chose not to be asked for.

**MCP 2026-07-28.** A client that speaks the stateless revision of MCP sends its protocol version,
capabilities and name with every request instead of opening with `initialize`, and can ask
`server/discover` what the server speaks; the server serves both kinds of client from the same process. In
that revision a server no longer sends the client requests, so the form arrives as the answer to the write
itself (`input_required`), and the client calls the tool again with your answer. That answer counts only
for the call it was given for (the same tool and arguments), only once, only from the same server process
and only for 10 minutes; anything else sends nothing. With writes on, a client that cannot show forms is
told that a write needs `elicitation` (error `-32021`). [Skills](#skills) and tasks belong to this revision too.

To add it to Cursor or VS Code in one click (each button adds the server, started from npm at this version):

[![Install truora in Cursor](https://cursor.com/deeplink/mcp-install-dark.svg)](https://cursor.com/install-mcp?name=truora&config=eyJjb21tYW5kIjoibnB4IiwiYXJncyI6WyIteSIsInRydW9yYS1tY3BAMS4zLjAiXX0%3D)
[![Install truora in VS Code](https://img.shields.io/badge/VS_Code-Install_truora-0098FF?style=flat-square)](https://vscode.dev/redirect?url=vscode:mcp/install%3F%7B%22name%22%3A%22truora%22%2C%22type%22%3A%22stdio%22%2C%22command%22%3A%22npx%22%2C%22args%22%3A%5B%22-y%22%2C%22truora-mcp%401.3.0%22%5D%7D)

- **The key.** The buttons put none in the client's settings. On macOS the server reads it from the
  Keychain ([step 1](#1-give-it-your-key)); elsewhere, add `TRUORA_API_KEY` to the server's `env` after
  installing.
- **Writes.** The buttons install the server with writes off. To turn them on, add
  `"env": { "TRUORA_ALLOW_WRITES": "1" }` to the server in the client's MCP settings and restart it.
- **A mode that answers for you.** A client mode that answers questions on its own, such as VS Code's
  Autopilot, may answer these forms too. Keep it off while writes are on.
- **The log.** These clients have no rule like those of [step 3](#3-add-the-permission-rules-and-the-sandbox).
  Keep their agent out of the log folder, where the answers are whole:
  - Cursor: copy [`examples/cursor-sandbox.json`](examples/cursor-sandbox.json) to `~/.cursor/sandbox.json`
    (or add its keys to yours). `"readBoundary": "workspace"` makes the agent ask before it reads a file
    outside the project, and `networkPolicy.deny` keeps its sandboxed commands away from Truora's API.
  - VS Code: its agent's file tools read only inside the workspace. Do not add the log folder to
    `chat.additionalReadAccessFolders`, and turn on agent sandboxing for terminal commands.

  Claude Code with the example settings is still the setup that closes it fully.

## Development

```sh
npm test
```

The tests never reach Truora or the Keychain: the server is built with stand-ins for both, and its log goes
to a temporary folder.

The [evals](evals/README.md) check with a real model that each tool, skill and task is used as it should.
A pull request runs those of what it changes for the model, and a release runs them all.

### Releasing

1. In a pull request, set the new version in `package.json`, in `server.json` (twice), in
   `.claude-plugin/plugin.json` (its `version` and the `npx` command), in `.cursor-plugin/plugin.json`, in
   `mcp.json` (the `npx` command, which Cursor's and VS Code's plugins start), in the README's `npx`
   commands and in its install buttons (the failing test prints the links for the new version). The tests
   fail until all of them agree.
2. Once it is merged, publish a GitHub release whose tag is `v` and that version, such as `v1.3.0`.
3. The [`publish`](.github/workflows/publish.yml) workflow checks the tag against the version, runs every
   eval and the tests, and stages the version on npm through npm's trusted publishing (no token). The evals
   need the repository's secret `ANTHROPIC_API_KEY`, a key of the [Claude Console](https://platform.claude.com)
   with credit: without it nothing is staged. If an eval fails nothing is staged either; running the job
   again plays only what had not passed.
4. Approve the staged version on [npmjs.com](https://www.npmjs.com/package/truora-mcp) with 2FA. Only
   then does it go live, and the workflow lists it in the
   [MCP Registry](https://registry.modelcontextprotocol.io). It waits an hour for the approval; after
   that, approve and re-run its `mcp-registry` job.

## License

[MIT](LICENSE)
