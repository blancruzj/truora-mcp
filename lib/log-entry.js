'use strict';
// log-entry — shows a person one entry of the log, whole.
//
// The agent is given an entry's id and a filtered copy of the answer; the person reads the rest
// here. The entry is printed only when the output is a terminal, so that a command an agent runs,
// whose output is a pipe, gets nothing. That is a brake, not a wall: a program that is free to run
// what it wants can make itself a terminal, or open the file.
const fs = require('node:fs');
const path = require('node:path');

// The entry of that id among the day files of a folder, the newest day first, or null.
function entryIn(dir, id) {
  let days;
  try {
    days = fs.readdirSync(dir).filter((name) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(name)).sort().reverse();
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  for (const day of days) {
    for (const line of fs.readFileSync(path.join(dir, day), 'utf8').split('\n')) {
      // The id may also be written inside another entry: only its own counts.
      if (!line.includes(id)) continue;
      try {
        const entry = JSON.parse(line);
        if (entry !== null && typeof entry === 'object' && entry.id === id) return entry;
      } catch { /* a line cut short holds no entry */ }
    }
  }
  return null;
}

// JSON escapes the lower control characters by itself. These are the others that could act on a
// terminal or turn the direction of a text around; written as JSON escapes they stay readable.
const ACTING = /[\u007f-\u009f\u00ad\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb]/g;
const printed = (entry) => JSON.stringify(entry, null, 2).replace(ACTING, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

// What the command does, and its exit code. No message says where the log is.
function showEntry({ dir, id, out, err }) {
  const refuse = (why, code) => { err.write(`${why}\n`); return code; };
  if (typeof id !== 'string' || !/^[0-9a-f]{8}$/.test(id)) return refuse('the id of an entry is eight characters, digits and a to f, as the answers give it', 2);
  if (!out.isTTY) return refuse('an entry holds what the agent is not shown, so it is printed only to a terminal: run this yourself, without a pipe or a file', 1);
  let entry;
  try {
    entry = entryIn(dir, id);
  } catch (error) {
    return refuse(`the log could not be read (${error.code || error.name})`, 1);
  }
  if (!entry) return refuse(`there is no entry ${id} in this log, which keeps 30 days`, 1);
  out.write(`${printed(entry)}\n`);
  return 0;
}

module.exports = { showEntry };
