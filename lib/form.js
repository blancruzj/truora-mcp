'use strict';
// form — writes the short summary that the user approves a call by.
//
// A terminal shows a form's message in a few rows and folds the rest away, so a summary is at
// most four lines: what it does and where, what it acts on, who is involved, and every other
// field by name with its value cut short. What did not fit is always counted, never left out in
// silence. Whatever comes from the call is quoted, on one line and without control or direction
// characters, so no value can pass for a line of the form.
const LINE = 100;
// No four lines hold more items than these, so no more are tried.
const MOST_ITEMS = 100;

// Control characters, line ends, zero-width characters and those that turn the direction of a
// text around.
const UNSEEN = /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb]+/g;
const plain = (value) => String(value).replace(UNSEEN, ' ').replace(/\s+/g, ' ').trim();
const cut = (text, most) => {
  const letters = [...text];
  return letters.length > most ? `${letters.slice(0, most - 1).join('')}…` : text;
};
const quoted = (value, most = 60) => JSON.stringify(cut(plain(value), most));

const count = (many, one) => `${many.toLocaleString('en-US')} ${one}${many === 1 ? '' : 's'}`;
function bytes(size) {
  if (size < 1024) return count(size, 'byte');
  return size < 1024 * 1024 ? `${Math.round(size / 1024)} KB` : `${(size / 1024 / 1024).toFixed(1)} MB`;
}

// The fields whose value is a secret: the form says they are there, and no more.
const SECRET = /password|secret|credential|complement|headers|api_?(?:key|token)/i;
const isSecret = (name, value) => SECRET.test(name) && value !== null && typeof value !== 'boolean' && typeof value !== 'number';
const json = (value) => plain(JSON.stringify(value, (name, inner) => (isSecret(name, inner) ? '(not shown)' : inner)));

// A value of a field, cut short: a long text by its length, a list or an object by what it holds.
function shown(value, name = '') {
  if (isSecret(name, value)) return `${Array.isArray(value) ? `(${value.length}) ` : ''}(not shown)`;
  if (typeof value === 'string') return value.length > 200 ? `(${count(value.length, 'character')})` : quoted(value, 40);
  if (Array.isArray(value)) {
    if (value.length === 0) return 'none';
    return value.every((item) => item === null || typeof item !== 'object')
      ? `(${value.length}) ${cut(value.map((item) => shown(item)).join(', '), 60)}`
      : `(${value.length}) ${cut(json(value), 60)}`;
  }
  if (value !== null && typeof value === 'object') return cut(json(value), 60);
  return String(value);
}

// Items in as few rows as they take, each row cut at the width of a line.
function rowsOf(head, items, most = LINE) {
  const rows = [];
  let row = head;
  for (const [i, item] of items.entries()) {
    const piece = `${item}${i < items.length - 1 ? ',' : ''}`;
    const next = `${row}${row === '' || row.endsWith(' ') ? '' : ' '}${piece}`;
    if (row !== '' && row !== head && [...next].length > most) {
      rows.push(row);
      row = piece;
    } else row = next;
  }
  return [...rows, row].map((line) => cut(line, most));
}

// The items in at most so many rows, and how many did not fit. The first one always shows.
function fitting(label, items, rows = 1) {
  const head = `${label} (${items.length}): `;
  for (let shownItems = Math.min(items.length, MOST_ITEMS); shownItems > 0; shownItems -= 1) {
    const left = items.length - shownItems;
    const lines = rowsOf(head, left > 0 ? [...items.slice(0, shownItems), `and ${left} more`] : items);
    if (lines.length <= rows) return lines;
  }
  // Not even one with the count beside it: the first is cut to make room.
  const rest = items.length > 1 ? `, and ${items.length - 1} more` : '';
  return [`${head}${cut(items[0], LINE - head.length - rest.length)}${rest}`];
}

// Every field of an object, in at most so many rows. All their names come before any value: a
// field's value is written, in order, only while every name still fits. `more` are items said as
// they are.
function fields(label, object, more = [], rows = 1) {
  const names = Object.keys(object);
  const items = names.map((name) => `${cut(plain(name), 40)}${Array.isArray(object[name]) ? ` (${object[name].length})` : ''}`);
  const all = [...items, ...more];
  if (all.length === 0) return [];
  const head = `${label} (${all.length}): `;
  for (const [i, name] of names.slice(0, MOST_ITEMS).entries()) {
    const brief = all[i];
    all[i] = `${cut(plain(name), 40)} ${shown(object[name], name)}`;
    if (rowsOf(head, all).length > rows) all[i] = brief;
  }
  return fitting(label, all, rows);
}

// A summary from its lines: those that say nothing are left out. `last` writes the other fields in
// the rows that remain.
const ROWS = 4;
function summary(lines, last) {
  const said = lines.filter(Boolean).map((line) => cut(line, LINE)).slice(0, ROWS - 1);
  return [...said, ...last(ROWS - said.length)].join('\n');
}

module.exports = { plain, cut, quoted, count, bytes, json, shown, isSecret, fitting, fields, summary, LINE };
