---
name: run-background-check
description: Run a Truora background check on a person, a company or a vehicle, follow it until it ends, read its score and get its PDF. Use it for one check, for a check that failed or is slow, and for a spreadsheet of many people.
---

# Run a background check

A check is charged, and it looks a real person up in public records. Never start one to try something out.

Many people at once: read [batches.md](references/batches.md) instead.

## 1. See if there is one already

When the user names a check (`CHK…`) or says one was run before, read it with `get_check` or look for it with `list_checks`. A new one costs again.

## 2. Get what it needs

Ask for everything that is missing in one message.

| Field of `body` | What it is |
| --- | --- |
| `type` | `person`, `company`, `vehicle`, or one of the account's own types (`list_custom_types`) |
| `country` | `MX`, `CO`, `BR`, `CL`, `PE`, `CR`, or `ALL` for the international sources |
| `national_id` | The person's document number. In Mexico, the CURP |
| `user_authorized` | `true` only when the user says the person agreed to be checked. Ask; do not assume it |

For a person, besides:

- Brazil also needs `date_of_birth`.
- Mexico without a CURP takes `first_name`, `last_name`, `date_of_birth`, `gender` and `state_id` (the two letters of the state of birth) instead.

For a company or a vehicle the fields depend on the country. If Truora answers 400, its message names the one that is missing.

## 3. Start it and wait

`create_check`. It answers at once with a `check_id` and the check goes on at Truora.

A client that follows tasks is told when it ends. In any other, ask `get_check` again after a minute, then less often. Most end in two or three minutes.

| `status` | What it means |
| --- | --- |
| `not_started`, `in_progress` | Still working |
| `delayed` | A source is slow. It is not a failure, and it can take much longer |
| `completed` | Done, with at least 70% of the sources answering |
| `error` | Too many sources failed. It is not charged |

After an `error`, look at `get_checks_health` for that country before trying again: if the sources are down, a new check ends the same way.

## 4. Say what it found

- Scores go from 0 (high risk) to 1 (low risk). Truora's dashboard shows the same score from 0 to 10. A score of -1 means it is not finished.
- `list_check_details` gives each database with its status, result and severity. Start with the ones that are not clean.
- What was found about the person is hidden from you on purpose. It is in the user's log, under the entry the answer names. Point the user there; do not guess it.
- A source that did not answer is not a clean result. Name it.

A score is not a verdict on a person. Give the facts and let the user decide.

## 5. The PDF, when they want it

`create_check_pdf` asks for it and `get_check_pdf` brings it, with `lang` for its language. Truora takes a moment to make it, so an error right after asking can mean only that it is not ready: ask once more in a minute. The file stays in the user's log.
