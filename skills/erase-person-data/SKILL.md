---
name: erase-person-data
description: Delete what Truora holds about one person (identity processes, background checks, validations and enrollments), as for a legal request or to clean up a test. Use it to find everything first, delete it with one approval per list, and report what could not be deleted.
---

# Erase a person's data

Nothing here can be undone, and it is the real account. Find everything, show it, and delete only after the user says yes to that list.

## 1. See if the key can do it

`list_permissions` with `list: "user"` gives the permissions of the key. Look for the ones that delete processes, checks, validations and enrollments. That list can leave out some that work, so one that is missing is a warning, not a no. If Truora answers 403 to a deletion, stop: the permission is given in Truora's dashboard, by the user.

## 2. Find everything

Ask for what identifies the person: document number, phone, full name, and any process or account id they have. Then go through every page of each list, not only the first:

1. **Processes.** `list_processes` with `search`, once with each thing you know: it finds part of a document number, a phone or a name. Note the `account_id` of each process. When it comes as `[curp]` or `[rfc]`, the account is named after an id that is not shown to you: ask the user for it, since step 3 of this list needs it whole.
2. **Checks.** `list_checks` has no search: go through its pages and read the ones that may be of this person with `get_check`. Look in `list_continuous_checks` too: one that goes on makes new checks, so turn it off first with `update_continuous_check`.
3. **Validations and enrollments**, for each account: `list_account_validations` and `list_account_enrollments`.

A person can have more than one account, and an account can hold more than one person: a shared test account, a family, an id reused by mistake. Read who each process, validation and check of an account is about. If the account is not of only this person, take from it only what is theirs, and if you cannot tell, ask.

## 3. Show it before you delete

One table: what it is, its id, its date, its status and its account. Say how many there are of each kind, which ones you are not sure about, and what cannot be deleted from here (step 5). Wait for a yes to that list.

## 4. Delete it

Use `repeat_write`, one for each kind, so that the user approves whole lists and not one call at a time. Leave the processes for last, since they lead to the rest:

1. `delete_validation`
2. `delete_enrollment`
3. `delete_check`
4. `delete_process`

The form shows only the end of each id, so that about fifteen fit in it: before each `repeat_write`, write in the chat the list with the full ids it is going to delete. If one fails, the rest of its list is not sent: read which were done, take out the one that failed, and go on with the others.

Then check each one by its id, with `get_validation`, `get_enrollment`, `get_check` and `get_process`: it must not be there any more. Do not check with a search or a list, which take a while to catch up and still show what was deleted.

## 5. Say what is left

- **Enrollments.** Some answer that they cannot be deleted. Do not try again.
- **The account.** There is no tool that deletes the account itself.
- **Validations.** Truora can bring a deleted one back (`restore_validation`), so its data is not gone at once.
- **This computer.** The user's log keeps whole copies of what was read and deleted here, for 30 days. The user decides whether to delete them before.
- **Other systems.** What a webhook or an export took out of Truora is not touched.

For the first three, the user asks Truora, with the ids. Give the user the list: what was deleted, what was not and why. In that report name the person as the user did, and leave out their document number and phone.
