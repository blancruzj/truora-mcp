---
name: investigate-identity-process
description: Find out why a Truora identity process failed, expired or is stuck, and what to do next. Use it when someone says a person could not verify their identity, or to see why many processes of a flow fail.
---

# Find out why an identity process failed

## 1. Find the process

With a process id (`IDP…`), go to step 2. Without one, `list_processes` takes in `search` a flow id, or part of an account id, document number, phone or name. It gives 20 a page, newest first. A date range needs both `start_date` and `end_date`, and covers two months at most.

One person often has several processes. Read them all before you say what happened: the last one may have gone well.

## 2. Read the result

`get_process_result`, in this order:

1. `override_status`. When it is there, somebody changed the result by hand, and it wins over `status`.
2. `status`: `pending`, `success` or `failure`.
3. With `failure`, `failure_status` says how: declined, expired, canceled or an error of the system.
4. The reason: `declined_reason` when something was checked and not accepted, `expired_reason` when the person did not get to the end in time.
5. `validations`: the first one that is not a success is where it stopped. The ones after it may never have run.

[reasons.md](references/reasons.md) says what the reasons mean and what helps.

Still `pending`: `get_process` shows which step the person is on. They may be in the middle of it, so look at when it started before you call it stuck.

## 3. Look closer, if the reason is not enough

- `get_validation` with the id of the validation that failed.
- `get_process_variables`, when the flow took a path nobody expected.
- `get_flow` with the process's flow, to see which verifications it has, how many retries it gives and when it expires.

Personal data is hidden from you on purpose. The whole answer is in the user's log, under the entry the answer names. When only a photo or a name can settle it, point the user there.

## 4. Say it plainly

One line with what happened, one with what to do. For example: "The document photo was blurred twice and the retries ran out. Send them a new link and ask for a photo in good light."

`send_process_access_link` sends a new link to the person. It messages someone, so the user decides when.

A sign of fraud is a sign, not proof. Say which check raised it and leave the decision to the user.

## Many failures

To see why a flow fails often, take `list_processes` with the flow in `search`, `status: "failure"` and a range of dates, a page at a time. `declined_reason` narrows it to some reasons. Count by reason, give the three most common with their share, and say how many processes you read.

Then compare with the flow. Many expired ones point to its times, many blurred photos to its texts or retries, and one source that does not answer to Truora's side: `get_validators_status` says whether the validators are up. To change the flow, use the `build-identity-flow` skill.
