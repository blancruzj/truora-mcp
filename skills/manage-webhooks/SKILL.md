---
name: manage-webhooks
description: Create, change, move or turn off the webhooks by which Truora tells another system about processes, validations and checks. Use it when a system must receive Truora's events, when its address changes, or when events do not arrive.
---

# Manage webhooks

In Truora a webhook has two parts: a **rule** says which events, and its **actions** say what to do with each one. The action that calls an address has `type: "http_request"`.

Truora has one environment, and it is the real one. A rule without a `condition` gets the events of everyone: of every flow and of every person of the account, tests included.

## 1. Read what there is

1. `list_rules`: name, event type, condition and status of each one. Follow `next` until the last page.
2. `list_rule_actions` for each rule that matters: the address, the method and the status of each action.

`list_rule_actions` sometimes answers 500. Ask once more; if it answers 500 again, tell the user that Truora is failing there, and change nothing that you could not read.

Say in plain words what each rule does today, for which events, and where it sends them.

## 2. Create one

The order matters: an action that is enabled before its receiver is ready loses events.

1. **The rule**, with `create_rule`: `event_type`, `name` and a `condition` that lets through only what this receiver is for, such as one flow. `get_variables_spec` gives the variables a condition can use; do not make one up. If the user wants every event, say what that includes before creating it.
2. **The action, disabled**, with `create_rule_action`: `type: "http_request"`, `status: "disabled"` and its `config` (`url`, `http_method`, `body_template`).
3. **The key.** Truora makes the `signing_key` with which the receiver checks that an event comes from Truora. It stays in the user's log, and the answer names the entry. The user reads it there, in their own terminal, with `truora-mcp log` and that id, and puts it in the receiver. It never goes in the chat: do not ask for it.
4. **Deploy the receiver**, with the key in place, and see that it answers 2xx.
5. **Then enable it**, with `update_rule_action`: `status: "enabled"` and the rest as it was.
6. Finish a test process that meets the condition, and see that its event arrives.

## 3. Change the address

1. `list_rule_actions` and take the action as it stands.
2. `update_rule_action` with the new `url` and the rest of `config` as it was: name, type, status, method and body template too. What you leave out may be lost.
3. If the action has headers, they come as `[hidden]`, and a body that carries that mark is refused. Tell the user that you cannot send the headers back, and let them make the change in Truora's dashboard. `config.signing_key` comes as `[hidden]` too: leave it out, since Truora makes it.
4. Read what the answer says of the `signing_key`: the same, changed, or not known. If it changed, the receiver refuses every event until the user gives it the new one. If it is not known, the user compares the one in the receiver with the one that the next `list_rule_actions` leaves in the log.
5. `list_rule_actions` again, to see that only the address changed.

Several actions that change the same way go in one `repeat_write`, which the user approves once.

## 4. Turn one off

Set the action to `status: "disabled"`: it can be turned on again. `delete_rule_action` and `delete_rule` cannot be undone, and a rule takes its actions with it. Delete only what the user names, after showing what it does.

## Events that do not arrive

Look in this order: the rule is enabled, its action is enabled, the condition lets that event through, the address is the right one, and the receiver answers 2xx. If all that is right, the receiver may be refusing the signature: ask the user whether the `signing_key` it has is the one of the action.
