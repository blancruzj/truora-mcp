---
name: build-identity-flow
description: Change, copy, test, publish or restore a Truora Digital Identity flow without breaking the one people are using. Use it to add or remove a verification, change retries, texts, language, theme or expiration, and to go back to an earlier version.
---

# Change an identity flow

`update_flow` on a published flow publishes at once: the next person who opens a link gets the change. So work on a draft and publish it last.

## 1. Read what is there

1. `list_flows` with `search` to find the flow, then `get_flow` to read it whole.
2. `list_flows` with `flow_type: "draft"` and `ref_flow_id` set to the flow. A flow has one draft at most, and it may hold someone's work: tell the user before touching it.

Say in plain words what the flow does today: its verifications in order and where each one leads. The `if` of each verification decides what comes after it.

## 2. Change a draft

- There is no draft: `create_flow` with the body that `get_flow` gave, `type: "draft"` and `ref_flow_id` set to the published flow.
- There is one and the user wants to go on with it: `update_flow` on the draft's own id.

Rules that keep a flow whole:

- Send the entire flow, not only what changes. What you leave out is lost.
- Change only what was asked. Keep the ids, the steps and the order of everything else.
- When you add or remove a verification, fix the `if` of the one before it, so that no path leads to a verification that is not there.
- A setting that is `false` may be missing from what `get_flow` returns. Missing means off, not unknown.
- For a kind of verification you have not seen, copy its shape from another flow of the account that uses it. Do not make one up.

Times are in minutes: `time_to_live` is how long the person has to finish (120 when nothing is set, 1440 at most), and `access_link_expiration_config` how long the link lasts on each channel (5 to 2880).

Read the draft again with `get_flow` and compare it with the published flow. Show the user the differences, not the JSON.

## 3. Try it

- `create_flow` with `type: "temporary"` makes a test copy that does not touch the published flow. `delete_flow` removes it at the end.
- `list_flow_test_cases` gives the test cases of a flow, and `create_flow_test_case` saves one with the inputs of each step.
- To walk through it, the user can open the draft in Truora's dashboard and test it there. If they want a link instead, `create_api_key` with `key_type: "web"` makes the token of one process. The token stays in the user's log.

A real process looks up a real person and can be charged. Agree on who will be the test.

## 4. Publish

Only when the user says so, and in this order:

1. `get_flow` on the published flow, so that its version of today is at hand. `update_flow` keeps a copy in the user's log too.
2. `update_flow` with `flow_id` set to the published flow, in the call and in the body, and in the body also `ref_flow_id` empty and `type: "permanent"`. The answer is the new version.
3. `get_flow` again, to check that it says what the draft said.
4. `delete_flow` on the draft. Check the id twice: the same tool deletes the published flow.

## 5. Go back

`list_flows` with `flow_type: "backup"` and `ref_flow_id` gives the earlier versions. `restore_flow` with the id of the one to bring back makes it the published one. Read the current one with `get_flow` before, because `restore_flow` keeps no copy.

## The canvas

Where the blocks sit in Truora's editor is separate: `get_flow_metadata` and `update_flow_metadata`. It changes nothing for the person. After adding a verification, its block needs an entry there, or it shows up out of place.
