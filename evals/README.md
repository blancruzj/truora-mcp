# Evals

`npm test` says that the server works. The evals say that a model, given its tools and its skills, does
with them what a person asked. A model is asked and an API key pays for it, so they are not part of
`npm test`: a pull request plays those of what it changes, and a release plays them all before npm gets it.

```sh
export ANTHROPIC_API_KEY=…
npm run evals -- --sample 20      # a few of each kind, to see what they cost
npm run evals -- --only webhook   # the ones whose id has that text
npm run evals -- --changed        # what changed since they last passed here, as in a pull request
npm run evals -- --all            # all of them, as before a release
```

The model meets the real server: its definitions, its checks and its filter. Two things are stand-ins:
the API behind the server, which `world.js` plays with made-up data, and the user, who approves every
form. No eval reaches the real API or the Keychain.

## What is evaluated

| What | Its cases (three or more) | It passes when |
| --- | --- | --- |
| Each tool | A plain request for it, one that a similar tool could take, and one near it that is not for it | The right tool is called with arguments the server accepts and the ids it was given, and nothing else is changed before |
| Each skill | A task it is for, one near it that is not, and one done to the end | The right skill is loaded, or none, and its key steps are followed |
| Each task (work that goes on after the call) | Asked early, asked again, and one that fails | The work is started once, and its state is told as it is |

What the model did decides, never another model's opinion.

## What counts as passing

- A case about a tool that deletes, charges, signs or writes to people is played once in a pull request
  and five times before a release. All of them must be good.
- Any other is played once. If it fails, it is played twice more, and both must be good. The report names
  the ones that needed it.
- A pull request plays what changed for the model and, once any tool has, the dangerous ones. If nothing
  that the model sees changed, it plays none. What is already merged counts as passed only if the evals of
  the pull request that brought it ended well, and ran with what was merged before it: after one merged in
  red or behind `main`, the next plays every case.
- A run stops at the most it may spend (`mostUsd` in `config.json`), and then it has not passed. Its report
  says what it spent. Running it again goes on with what had not passed.

When a case fails, the description of the tool or the skill is what to correct. The case changes only when
it asked for something else than it meant to.

## Files

`config.json` has the model, its effort, its prices and the limits. `cases/` has the cases; `world.js`, the
server and its stand-in API. `run.js`, `known.js` and `lib/` are the same in
[zapsign-mcp](https://github.com/blancruzj/zapsign-mcp) and
[truora-mcp](https://github.com/blancruzj/truora-mcp).

The model gets every tool at once. A client that shows them after a search of its own, as Claude Code does
with many servers, is not what these measure.
