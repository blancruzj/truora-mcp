'use strict';
// repeat — the form that approves several calls of one write at once.
//
// An approval is worth something only if the person sees all of what they approve. Claude Code
// shows four lines of a form's message; with a fifth it shows three and "+N more lines", and it
// cuts each line at the width of the terminal, which at 80 columns leaves 74 characters (measured
// with Claude Code 2.1.358 at 80, 120 and 200 columns). So one approval takes as many calls as fit
// whole in four lines of 74: what is not the same in all of them, call by call, and once what is.
// Every value that is sent shows whole, in more than one line when it takes them; what was only read
// (how the thing it acts on stands) is there while there is room for it. When the calls do not fit
// nothing is asked, and the agent is told how many do.
const { cut, isSecret, json, plain } = require('./form.js');

const WIDE = 74;
const ROWS = 4;
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

// The fields of a call, those of an object one by one: its name for the form, the place it really
// has in the call (`at`), how it reads (`text`), and what tells whether it is the same as another's
// (`same`). A part that was not sent but read is marked so (`read`).
function partsOf(object, prefix = '', at = []) {
  return Object.entries(object).filter(([, value]) => value !== undefined).flatMap(([key, value]) => {
    const part = { name: `${prefix}${key}`, at: [...at, key] };
    if (isObject(value) && !isSecret(key, value) && Object.keys(value).length > 0) return partsOf(value, `${part.name}.`, part.at);
    if (isSecret(key, value)) return [{ ...part, secret: true, same: JSON.stringify(value) }];
    const text = typeof value === 'string' ? JSON.stringify(plain(value)) : json(value);
    return [{ ...part, text, same: JSON.stringify(value) }];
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
// kind of thing it is, its name and its id), and its fields. Of what was read, only what is named
// in `facts` is told.
function compared(calls, facts) {
  const all = calls.map(({ called, about, id, parts }) => [
    ...(about ? [{ name: called, text: about, same: id ?? about, id }] : []), ...parts.filter((part) => !part.read || facts.includes(part.name)),
  ]);
  const names = [...new Set(all.flatMap((parts) => parts.map((part) => part.name)))];
  const common = [];
  const differ = [];
  for (const name of names) {
    const found = all.map((parts) => parts.find((part) => part.name === name));
    const same = found.every((part) => part && part.same === found[0].same);
    const secret = found.some((part) => part && part.secret);
    const told = nameOf(name);
    if (secret) common.push(`${told} (not shown${same ? '' : ', not the same in all'})`);
    else if (same) common.push(`${told} ${found[0].text}`);
    else differ.push({ name: told, texts: found.map((part) => (part ? part.text : 'not given')), ids: found.map((part) => part && part.id) });
  }
  // Two that are called the same are told apart by the end of their ids.
  for (const { texts, ids } of differ) {
    const said = [...texts];
    said.forEach((text, i) => { if (ids[i] && said.indexOf(text) !== said.lastIndexOf(text)) texts[i] = `${text} …${ids[i].slice(-6)}`; });
  }
  return { common, differ: differ.map(({ name }) => name), each: calls.map((_, i) => differ.map(({ texts }) => texts[i])) };
}

const wide = (text) => [...text].length;
// Pieces in rows as wide as a line. One that has room in a row of its own is not split between two,
// unless they are packed `tight`: then the rows take as many words as fit in each. A word longer
// than a row, as an address may be, goes on in the next one.
function wrapped(pieces, tight) {
  const rows = [];
  const add = (text) => {
    const left = rows.length > 0 ? WIDE - wide(rows.at(-1)) - 1 : 0;
    if (wide(text) <= left) rows.push(`${rows.pop()} ${text}`);
    else if (wide(text) <= WIDE) rows.push(text);
    else if (text.includes(' ')) text.split(' ').forEach(add);
    else {
      const letters = [...text];
      if (left > 0) rows.push(`${rows.pop()} ${letters.splice(0, left).join('')}`);
      while (letters.length > 0) rows.push(letters.splice(0, WIDE).join(''));
    }
  };
  (tight ? pieces.flatMap((piece) => piece.split(' ')) : pieces).forEach(add);
  return rows;
}
// Items one after another, each closed by a mark, the last one by another.
const closed = (items, mark, end = '') => items.map((item, i) => `${item}${i < items.length - 1 ? mark : end}`);

// The message for these calls, or null when they do not fit whole: with all that was read of what
// they act on, or else with less of it, the last things first.
function messageOf(head, calls) {
  const facts = [...new Set(calls.flatMap(({ parts }) => parts.filter((part) => part.read).map((part) => part.name)))];
  for (let kept = facts.length; kept >= 0; kept -= 1) {
    const { common, differ, each } = compared(calls, facts.slice(0, kept));
    const groups = [
      head,
      [...closed(differ, ',', ':'), ...each.flatMap((texts, i) => closed(texts, ',', i < each.length - 1 ? ';' : ''))],
      common.length > 0 ? ['In all:', ...closed(common, ',')] : [],
    ];
    // No text this long fits, and wrapping one that holds a file would take long.
    if (groups.flat().reduce((sum, piece) => sum + piece.length, 0) <= 2 * ROWS * WIDE) {
      for (const tight of [false, true]) {
        const rows = groups.flatMap((pieces) => wrapped(pieces, tight));
        if (rows.length <= ROWS) return rows.join('\n');
      }
    }
  }
  return null;
}

// The form for several calls of one write: its `message`; or how many of them, from the first, do
// fit in one (`fits`); or two places, counted from 0, of calls that would read the same (`alike`);
// or the name that two different fields would have (`twice`). `head` gives the pieces its first
// line is made of for so many calls.
function formOfMany(head, calls) {
  const twice = readTwice(calls);
  if (twice !== null) return { twice };
  const read = compared(calls, []).each.map((texts) => texts.join(', '));
  const second = read.findIndex((text, i) => read.indexOf(text) !== i);
  if (second !== -1) return { alike: [read.indexOf(read[second]), second] };
  const message = messageOf(head(calls.length), calls);
  if (message !== null) return { message };
  let fits = calls.length - 1;
  while (fits > 1 && messageOf(head(fits), calls.slice(0, fits)) === null) fits -= 1;
  return { fits };
}

// "call 4", "calls 4 and 5", "calls 4 to 9": places counted from 1.
function placesOf(first, last) {
  if (first === last) return `call ${first}`;
  return last === first + 1 ? `calls ${first} and ${last}` : `calls ${first} to ${last}`;
}

module.exports = { formOfMany, partsOf, placesOf, WIDE, ROWS };
