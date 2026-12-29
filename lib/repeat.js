'use strict';
// repeat — the form that approves several calls of one write at once.
//
// An approval is worth something only if the person sees all of what they approve. Claude Code
// shows four lines of a form's message; with a fifth it shows three and "+N more lines", and it
// cuts each line at the width of the terminal, which at 80 columns leaves 74 characters (measured
// with Claude Code 2.1.358 at 80, 120 and 200 columns). So one approval takes as many calls as fit
// whole in four lines of 74: what is not the same in all of them, call by call, and once what is.
// Every value that is sent shows whole, in more than one line when it takes them. What was only read
// gives way: how the things stand is left out, and then their names are cut short, down to what tells
// one from another. When the calls do not fit nothing is asked, and the agent is told how many do.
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

// The name of a field as the form says it, whole. One that holds a mark of the form itself is
// quoted, so that it cannot pass for another field and its value.
function nameOf(name) {
  const told = plain(name);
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

// How the things the calls act on read, each by its name and one without a name by its id: whole, or
// each cut at so many letters (`most`). Cut, what all their names share is said once (`shared`) and
// each shows what follows it; one without a name shows the end of its id. Two that would read the
// same are made longer until they do not, and two with the same name also show the end of their ids.
const LEAST = 7;
const ID_END = 8;
const SHARED = 30;
const SHARED_LEAST = 12;
const kindOf = (letter) => (/\p{L}/u.test(letter) ? 'letter' : /\p{N}/u.test(letter) ? 'digit' : '');
// How many letters all these names start with, without splitting a word or a number, and leaving
// something of each. Fewer than three are not worth saying apart.
function startOf(names) {
  let at = 0;
  while (at < names[0].length && names.every((letters) => letters[at] === names[0][at])) at += 1;
  const splits = (letters) => kindOf(letters[at - 1]) !== '' && kindOf(letters[at - 1]) === kindOf(letters[at]);
  while (at > 0 && names.some((letters) => letters.length === at || splits(letters))) at -= 1;
  return names[0].slice(0, at).join('').trim().length < 3 ? 0 : at;
}
function aboutThem(calls, { whole = false, most, sharedMost = SHARED }) {
  const things = new Map();
  for (const { id, about, name = '', note = '' } of calls) things.set(id, { id, about, note, letters: [...plain(name)], most, end: 0 });
  const all = [...things.values()];
  const named = all.filter((thing) => thing.letters.length > 0);
  // One without a name says so (`note`), or else it could pass for one that starts like the others.
  const together = !whole && named.length > 1 && all.every((thing) => thing.letters.length > 0 || thing.note !== '');
  const alike = together && named.length === all.length && named.every(({ letters }) => letters.join('') === named[0].letters.join(''));
  const from = alike ? named[0].letters.length : together ? startOf(named.map(({ letters }) => letters)) : 0;
  const start = named.length > 0 ? named[0].letters.slice(0, from).join('').trim() : '';
  const isCut = (thing) => !whole && [...thing.letters.slice(from).join('').trim()].length > thing.most + 1;
  const endOf = (thing) => (thing.id.length > thing.end + 1 ? `…${thing.id.slice(-thing.end)}` : thing.id);
  const read = (thing) => {
    if (whole) return thing.end > 0 ? `${thing.about} ${endOf(thing)}` : thing.about;
    if (thing.letters.length <= from) return `${endOf({ ...thing, end: Math.max(thing.end, ID_END) })}${thing.letters.length === 0 ? thing.note : ''}`;
    const rest = [...thing.letters.slice(from).join('').trim()];
    const said = isCut(thing) ? `${rest.slice(0, thing.most).join('').trim()}…` : rest.join('');
    // After the shared start only what could pass for more than one name is quoted.
    const quoted = from > 0 && /^[\p{L}\p{N} ._\-/#]+…?$/u.test(said) ? said : JSON.stringify(said);
    return thing.end > 0 ? `${quoted} ${endOf(thing)}` : quoted;
  };
  for (;;) {
    const same = new Map();
    for (const thing of all) {
      const text = read(thing).split('…').join('');
      same.set(text, [...(same.get(text) ?? []), thing]);
    }
    const clashes = [...same.values()].filter((group) => group.length > 1);
    if (clashes.length === 0) break;
    for (const group of clashes) {
      const sameName = group.every(({ letters }) => letters.join('') === group[0].letters.join(''));
      const longer = sameName ? [] : group.filter((thing) => thing.end === 0 && isCut(thing));
      if (longer.length > 0) for (const thing of longer) thing.most += 1;
      else for (const thing of group) thing.end = Math.max(thing.end + 1, ID_END);
    }
  }
  const letters = [...start];
  const told = letters.length > sharedMost ? `${letters.slice(0, sharedMost).join('')}…` : `${start}${alike ? '' : '…'}`;
  return { shared: from > 0 ? ` ${JSON.stringify(told)}` : '', texts: new Map(all.map((thing) => [thing.id, read(thing)])) };
}

// What is the same in all the calls (`common`), the names of what is not (`differ`) and what each
// call says of those (`each`). A secret is never shown, only said to be there, and whether it is
// the same in all. Each call is { called, about, id, name, note, parts }: what it acts on, if
// anything (what kind of thing it is, how it reads whole, its id, its name, and what is said beside
// the end of its id when it has none), and its fields. `layout` says how short what they act on
// reads and what is told of what was read (`facts`).
function compared(calls, layout) {
  // What some calls act on may be of another kind, or not be known: each kind is told on its own.
  const kinds = new Map([...new Set(calls.map(({ called }) => called).filter(Boolean))].map((kind) => [kind, aboutThem(calls.filter(({ called }) => called === kind), layout)]));
  const all = calls.map(({ called, id, parts }) => [
    ...(called ? [{ name: called, text: kinds.get(called).texts.get(id), same: id }] : []), ...parts.filter((part) => !part.read || layout.facts.includes(part.name)),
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
    else differ.push({ name: `${told}${kinds.get(name)?.shared ?? ''}`, texts: found.map((part) => (part ? part.text : 'not given')) });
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

// The message for these calls told in one way, or null when it does not fit.
function messageIn(head, calls, layout) {
  const { common, differ, each } = compared(calls, layout);
  const groups = [
    head,
    [...closed(differ, ',', ':'), ...each.flatMap((texts, i) => closed(texts, ',', i < each.length - 1 ? ';' : ''))],
    common.length > 0 ? ['In all:', ...closed(common, ',')] : [],
  ];
  // No text this long fits, and wrapping one that holds a file would take long.
  if (groups.flat().reduce((sum, piece) => sum + piece.length, 0) > 2 * ROWS * WIDE) return null;
  for (const tight of [false, true]) {
    const rows = groups.flatMap((pieces) => wrapped(pieces, tight));
    if (rows.length <= ROWS) return rows.join('\n');
  }
  return null;
}
// The shortest of them, by which it is known whether they fit at all.
const SHORTEST = { most: LEAST, sharedMost: SHARED_LEAST, facts: [] };
// The best one that fits. What was read of how the things stand is left out, the last of it first,
// before any name is cut. Once they are cut it is back if it fits: it says more than some letters.
function messageOf(head, calls) {
  const facts = [...new Set(calls.flatMap(({ parts }) => parts.filter((part) => part.read).map((part) => part.name)))];
  const longest = Math.max(LEAST, ...calls.map(({ name = '' }) => [...plain(name)].length));
  const lengths = Array.from({ length: Math.min(longest, WIDE) - LEAST + 1 }, (_, i) => LEAST + i).reverse();
  const told = facts.map((_, i) => facts.slice(0, facts.length - i)).concat([[]]);
  const layouts = [
    ...told.map((some) => ({ whole: true, facts: some })),
    ...(calls.some(({ called }) => called) ? told.flatMap((some) => lengths.flatMap((most) => [{ most, sharedMost: WIDE, facts: some }, { most, facts: some }])) : []),
    SHORTEST,
  ];
  for (const layout of layouts) {
    const message = messageIn(head, calls, layout);
    if (message !== null) return message;
  }
  return null;
}

// The form for several calls of one write: its `message`; or how many of them, from the first, do
// fit in one (`fits`); or two places, counted from 0, of calls that would read the same (`alike`);
// or the name that two different fields would have (`twice`). `head` gives the pieces its first
// line is made of for so many calls.
function formOfMany(head, calls) {
  const twice = readTwice(calls);
  if (twice !== null) return { twice: cut(twice, 60) };
  const read = compared(calls, { whole: true, facts: [] }).each.map((texts) => texts.join(', '));
  const second = read.findIndex((text, i) => read.indexOf(text) !== i);
  if (second !== -1) return { alike: [read.indexOf(read[second]), second] };
  const message = messageOf(head(calls.length), calls);
  if (message !== null) return { message };
  let fits = calls.length - 1;
  const some = (many) => [{ whole: true, facts: [] }, SHORTEST].some((layout) => messageIn(head(many), calls.slice(0, many), layout) !== null);
  while (fits > 1 && !some(fits)) fits -= 1;
  return { fits };
}

// "call 4", "calls 4 and 5", "calls 4 to 9": places counted from 1.
function placesOf(first, last) {
  if (first === last) return `call ${first}`;
  return last === first + 1 ? `calls ${first} and ${last}` : `calls ${first} to ${last}`;
}

// What the agent is told of a lot: whether all of it was done (`fine`), and the text. `told` has a
// line for each call that was sent, the last one the one it stopped at, if it did: because it was not
// done (`stopped` says how that went) or because its answer could not be kept (`unkept` says why).
// `kept` is how many answers were kept, and `cancelled` whether the client stopped it.
function reportOf({ name, of, told, done, stopped, unkept, kept, cancelled }) {
  const last = told.length;
  const notKept = `the answer of call ${last} could not be saved to the user's log (${unkept})`;
  const note = [
    'Fields marked [hidden] are not shown here.',
    ...(kept > 0 ? [`The full answers are kept in the user's log, each in the entry beside it${unkept === null ? '' : `, but for that of call ${last}`}.`] : []),
  ].join(' ');
  const closing = `\n\n${told.join('\n')}\n\n${note}`;
  if (done === of) return { fine: true, text: `All ${done} calls of ${name} were done${unkept === null ? '' : `, but ${notKept}`}.${closing}` };
  const outcome = [
    done === 0 ? `None of the ${of} calls of ${name} was done` : `${done} of ${of} calls of ${name} ${done === 1 ? 'was' : 'were'} done`,
    ...(stopped ? [`call ${last} ${stopped}`] : []),
    ...(unkept === null ? [] : [notKept]),
    ...(last < of ? [`${placesOf(last + 1, of)} ${last + 1 === of ? 'was' : 'were'} not sent${cancelled ? ': the call was cancelled' : ''}`] : []),
  ].join('; ');
  return { fine: false, text: `${outcome}. Do not send again the ones that were done.${closing}` };
}

module.exports = { formOfMany, partsOf, reportOf, WIDE, ROWS };
