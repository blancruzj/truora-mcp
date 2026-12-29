'use strict';
// repeat — the form that approves several calls of one write at once.
//
// An approval is worth something only if the person sees all of what they approve. Claude Code
// shows four lines of a form's message; with a fifth it shows three and "+N more lines", and it
// cuts each line at the width of the terminal, which at 80 columns leaves 74 characters (measured
// with Claude Code 2.1.358 at 80, 120 and 200 columns). So one approval takes as many calls as fit
// whole in four lines of 74: what is not the same in all of them, call by call, and once what is.
// When they do not fit nothing is asked, and the agent is told how many do.
const { cut, isSecret, json, plain, shown } = require('./form.js');

const WIDE = 74;
const ROWS = 4;
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

// The fields of a call, those of an object one by one: its name for the form, the place it really
// has in the call (`at`), how it reads whole (`text`), how it reads cut short (`brief`), and what
// tells whether it is the same as another's (`same`).
function partsOf(object, prefix = '', at = []) {
  return Object.entries(object).filter(([, value]) => value !== undefined).flatMap(([key, value]) => {
    const part = { name: `${prefix}${key}`, at: [...at, key] };
    if (isObject(value) && !isSecret(key, value) && Object.keys(value).length > 0) return partsOf(value, `${part.name}.`, part.at);
    if (isSecret(key, value)) return [{ ...part, secret: true, same: JSON.stringify(value) }];
    const text = typeof value === 'string' ? JSON.stringify(plain(value)) : json(value);
    return [{ ...part, text, brief: shown(value, key), same: JSON.stringify(value) }];
  });
}

// The name of a field as the form says it. One that holds a mark of the form itself is quoted, so
// that it cannot pass for another field and its value.
function nameOf(name) {
  const told = cut(plain(name), 40);
  return /[",:;]/.test(told) ? JSON.stringify(told) : told;
}
// A name by which two different fields of these calls would read, if there is one: with it, the
// form could show the value of one and the call send that of the other.
function readTwice(calls) {
  const places = new Map();
  for (const { called, parts } of calls) {
    for (const { name, at } of [...(called ? [{ name: called, at: [] }] : []), ...parts]) {
      const told = nameOf(name);
      const place = JSON.stringify(at);
      if ((places.get(told) ?? place) !== place) return told;
      places.set(told, place);
    }
  }
  return null;
}

// What is the same in all the calls (`common`), the names of what is not (`differ`) and what each
// call says of those (`each`). A secret is never shown, only said to be there, and whether it is
// the same in all. Each call is { called, about, id, parts }: what it acts on, if anything (what
// kind of thing it is, its name and its id), and its fields.
function compared(calls) {
  const all = calls.map(({ called, about, id, parts }) => [...(about ? [{ name: called, text: about, brief: about, same: id ?? about, id }] : []), ...parts]);
  const names = [...new Set(all.flatMap((parts) => parts.map((part) => part.name)))];
  const common = [];
  const differ = [];
  for (const name of names) {
    const found = all.map((parts) => parts.find((part) => part.name === name));
    const same = found.every((part) => part && part.same === found[0].same);
    const secret = found.some((part) => part && part.secret);
    const told = nameOf(name);
    if (secret) common.push({ name: told, text: `${told} (not shown${same ? '' : ', not the same in all'})` });
    else if (same) common.push({ name: told, text: `${told} ${found[0].text}`, brief: `${told} ${found[0].brief ?? found[0].text}` });
    else differ.push({ name: told, texts: found.map((part) => (part ? part.text : 'not given')), ids: found.map((part) => part && part.id) });
  }
  // Two that are called the same are told apart by the end of their ids.
  for (const { texts, ids } of differ) {
    const said = [...texts];
    said.forEach((text, i) => { if (ids[i] && said.indexOf(text) !== said.lastIndexOf(text)) texts[i] = `${text} …${ids[i].slice(-6)}`; });
  }
  return { common, differ: differ.map(({ name }) => name), each: calls.map((_, i) => differ.map(({ texts }) => texts[i])) };
}

// Pieces in rows as wide as a line, none split between two.
function wrapped(pieces) {
  const rows = [];
  for (const piece of pieces) {
    const last = rows.at(-1);
    if (last !== undefined && [...last].length + 1 + [...piece].length <= WIDE) rows[rows.length - 1] = `${last} ${piece}`;
    else rows.push(piece);
  }
  return rows;
}
// Items one after another, each closed by a mark, the last one by another.
const closed = (items, mark, end = '') => items.map((item, i) => `${item}${i < items.length - 1 ? mark : end}`);

// The message for these calls, or null when they do not fit whole. Of what is the same in all a
// value may be cut or, the last ones first, left out for want of room, but never its name.
function messageOf(head, { common, differ, each }) {
  const top = [
    ...wrapped(head),
    ...wrapped([...closed(differ, ',', ':'), ...each.flatMap((texts, i) => closed(texts, ',', i < each.length - 1 ? ';' : ''))]),
  ];
  const fits = (told) => {
    const rows = [...top, ...(told.length > 0 ? wrapped(['In all:', ...closed(told, ',')]) : [])];
    return rows.length <= ROWS && rows.every((row) => [...row].length <= WIDE) ? rows.join('\n') : null;
  };
  const brief = common.map((part) => part.brief ?? part.text);
  let message = fits(common.map((part) => part.text));
  for (let whole = common.length; message === null && whole >= 0; whole -= 1) message = fits(common.map((part, i) => (i < whole ? brief[i] : part.name)));
  return message;
}

// The form for several calls of one write: its `message`; or how many of them, from the first, do
// fit in one (`fits`); or two places, counted from 0, of calls that would read the same (`alike`);
// or the name that two different fields would have (`twice`). `head` gives the pieces its first
// line is made of for so many calls.
function formOfMany(head, calls) {
  const twice = readTwice(calls);
  if (twice !== null) return { twice };
  const told = compared(calls);
  const read = told.each.map((texts) => texts.join(', '));
  const second = read.findIndex((text, i) => read.indexOf(text) !== i);
  if (second !== -1) return { alike: [read.indexOf(read[second]), second] };
  const message = messageOf(head(calls.length), told);
  if (message !== null) return { message };
  let fits = calls.length - 1;
  while (fits > 1 && messageOf(head(fits), compared(calls.slice(0, fits))) === null) fits -= 1;
  return { fits };
}

// "call 4", "calls 4 and 5", "calls 4 to 9": places counted from 1.
function placesOf(first, last) {
  if (first === last) return `call ${first}`;
  return last === first + 1 ? `calls ${first} and ${last}` : `calls ${first} to ${last}`;
}

module.exports = { formOfMany, partsOf, placesOf, WIDE, ROWS };
