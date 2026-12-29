# Many checks at once

A batch runs one check per row of a spreadsheet, 1,000 rows at most. The user fills the file and uploads it: you never see the people in it.

1. **Agree on it first.** How many rows, which type and which country. Every row is a check and is charged.
2. **`create_batch`** with `type`, `country` and `service: "checks"`. The answer holds the columns the file must have and a link to upload it, both hidden from you: the user finds them in the log, under the entry the answer names. The link lasts 30 minutes and works once.
3. **The user makes the file**, an `.xlsx` with those columns in the first row, all of them and in the same order, then uploads it with a `PUT` to the link.
4. **`get_batch`** says what Truora read. Compare `size` with the rows the user has, and look at `invalid_inputs_counter`. If they do not match, stop: a wrong file needs a new batch.
5. **`start_batch`** once the user agrees. From here it is charged. `stop_batch` stops it.
6. **Follow it** with `get_batch`: `status` goes through `not_started` and `in_progress` to `finished`, `stopped` or `error`, and `progress_percentage` says how far it is.
7. **`request_batch_report`** with `format: "xlsx"`, then `get_batch` until `report_status` is `ready` (or `failed`), then `get_batch_report`. The file stays in the user's log. Before a report was asked for, `get_batch_report` answers 404.

One person of the batch can be read like any other check, with `get_check` and `list_check_details`.
