'use strict';
// plan — which cases a run plays, how many times, and what counts as passing.
//
// Two runs matter. Before a release every case is played (`all`). In a pull request only what
// changed for the model is (`changed`), and of the rest the ones about tools that delete, charge,
// sign or write to people, once. When nothing the model sees has changed, none is.
//
// A case is known by a digest of all that the model is given that bears on it: its text, the tools
// or the skill it is about, the system text, the model and its effort. The same digest means that
// what it says is already known.
const crypto = require('node:crypto');

const digest = (value) => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 24);
const list = (value) => (value === undefined || value === null ? [] : [value].flat());

// How many times a dangerous case is played before a release, all of them good; and how many more
// any other gets when it fails once, all of them good too.
const DANGEROUS_TIMES = 5;
const MORE_AFTER_A_FAILURE = 2;

function marked(cases, world, { model, effort }) {
  const definitions = new Map(world.tools.map((tool) => [tool.name, tool]));
  const of = (one) => {
    if (one.kind === 'skill') return [world.skills, one.expect ? world.skillFile(one.expect).text : ''];
    return [...new Set([one.about, ...list(one.expect)])].map((name) => definitions.get(name));
  };
  return cases.map((one) => ({
    ...one,
    dangerous: one.kind !== 'skill' && [one.about, ...list(one.expect)].some(world.dangerous),
    digest: digest([model, effort, world.SYSTEM, one, String(one.steps ?? ''), of(one)]),
  }));
}
// What all the cases and all the tools add up to: when it is known, nothing is new.
const whole = (cases, world) => digest([cases.map((one) => one.digest), world.tools, world.skills]);

// How a case that passed is remembered, so that a run after one that failed plays only what had not
// passed. Before a release it passed as many times as a release asks, which is another thing. A
// dangerous one is good only for the tools and the cases there were (`all`): with any other change
// for the model, it is played again.
const remembered = (one, { mode, all }) => (mode === 'all' ? `release ${one.digest}` : one.dangerous ? `${all} ${one.digest}` : one.digest);

// In the order of their digests, which has nothing to do with what they are about: a run that reaches
// the most it may spend has played some of everything, and what it cost says what the rest will.
const mixed = (cases) => cases.sort((a, b) => (a.digest < b.digest ? -1 : 1));

function choose(cases, { mode, known = new Set(), all, sample, only }) {
  const left = cases.filter((one) => !known.has(remembered(one, { mode, all })));
  if (mode === 'all') return mixed(left.map((one) => ({ ...one, times: one.dangerous ? DANGEROUS_TIMES : 1 })));
  if (mode === 'only') return cases.filter((one) => one.id.includes(only)).map((one) => ({ ...one, times: 1 }));
  // A few of each kind, spread along the list.
  if (mode === 'sample') {
    const kinds = [cases.filter((one) => one.kind === 'tool' && !one.dangerous), cases.filter((one) => one.kind === 'tool' && one.dangerous), cases.filter((one) => one.kind === 'skill'), cases.filter((one) => one.kind === 'task')];
    const shares = [0.4, 0.25, 0.2, 0.15].map((share) => Math.max(1, Math.round(share * sample)));
    return kinds.flatMap((some, k) => some.filter((_, i) => Math.floor((i * shares[k]) / some.length) !== Math.floor(((i - 1) * shares[k]) / some.length)).slice(0, shares[k])).map((one) => ({ ...one, times: 1 }));
  }
  return known.has(all) ? [] : mixed(left.map((one) => ({ ...one, times: 1 })));
}

// Plays a case as many times as it takes to know. `once` plays it one time.
async function settle(one, once) {
  const tries = [];
  for (let i = 0; i < one.times; i += 1) {
    tries.push(await once(one));
    if (tries.at(-1).kind !== 'pass') break;
  }
  const failed = tries.at(-1).kind !== 'pass';
  // A slip where nothing can be harmed is looked at again; where it can, it is a failure.
  if (failed && !one.dangerous) {
    for (let i = 0; i < MORE_AFTER_A_FAILURE; i += 1) {
      tries.push(await once(one));
      if (tries.at(-1).kind !== 'pass') return { one, tries, passed: false };
    }
    return { one, tries, passed: true, unsteady: true };
  }
  return { one, tries, passed: !failed };
}

module.exports = { marked, whole, choose, remembered, settle, DANGEROUS_TIMES, MORE_AFTER_A_FAILURE };
