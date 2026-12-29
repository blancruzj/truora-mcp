#!/usr/bin/env node
'use strict';
// evals — whether a model that is given this server's tools and skills does with them what a person
// asked. The tests say that the server works; these say that its descriptions do.
//
//     node evals/run.js --all              every case, as before a release; run again, what had not passed
//     node evals/run.js --changed          what changed for the model, as in a pull request
//     node evals/run.js --sample 20        a few of each kind, to see what they cost
//     node evals/run.js --only get_flow    the cases whose id has that text
//     node evals/run.js --digests          what this version of the cases adds up to; asks nobody
//
// The model's API is asked with ANTHROPIC_API_KEY. Nothing else is: the server's own API is a
// stand-in, and its key a made-up text. evals/config.json says the model, its effort, and the most
// a run may spend.
const fs = require('node:fs');
const path = require('node:path');
const { pooled } = require('../lib/pool.js');
const { newClaude, SpentAll } = require('./lib/claude.js');
const { play } = require('./lib/play.js');
const { choose, marked, remembered, settle } = require('./lib/plan.js');
const config = require('./config.json');

const readList = (file) => {
  try {
    const kept = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Array.isArray(kept) ? kept : [];
  } catch {
    return [];
  }
};

function modeOf(args) {
  const [flag, value] = args;
  if (flag === '--all' && args.length === 1) return { mode: 'all' };
  if (flag === '--digests' && args.length === 1) return { mode: 'digests' };
  if (flag === '--changed' && (args.length === 1 || (args.length === 3 && value === '--known'))) return { mode: 'changed', knownFile: args[2] };
  if (flag === '--sample' && args.length === 2 && Number(value) >= 4) return { mode: 'sample', sample: Number(value) };
  if (flag === '--only' && args.length === 2 && value) return { mode: 'only', only: value };
  return null;
}

const dollars = (usd) => `$${usd.toFixed(2)}`;
// What the run says at its end, in Markdown: it goes to the page of the check too.
function reportOf({ mode, results, total, skipped, spent, minutes, model = config.model, effort = config.effort }) {
  const failed = results.filter((result) => !result.passed);
  const unsteady = results.filter((result) => result.unsteady);
  const plays = results.reduce((sum, result) => sum + result.tries.length, 0);
  const row = ({ one, tries }) => {
    const bad = tries.find((one_) => one_.kind !== 'pass');
    return `- **${one.id}** (${tries.filter((one_) => one_.kind === 'pass').length} of ${tries.length}): ${bad.kind}${bad.why ? `, ${bad.why.replace(/\s+/g, ' ')}` : ''}\n  > ${one.prompt.replace(/\s+/g, ' ').slice(0, 300)}`;
  };
  return [
    `## Evals (${mode}): ${failed.length === 0 && skipped === 0 ? 'passed' : 'FAILED'}`,
    '',
    `${results.length - failed.length} of ${results.length} cases passed, of the ${total} there are, in ${plays} plays with ${model} at ${effort} effort. ${dollars(spent.usd)} spent in ${spent.requests} requests and ${minutes.toFixed(1)} minutes: $${(plays ? spent.usd / plays : 0).toFixed(3)} a play.`,
    `Tokens: ${spent.input} read whole, ${spent.cacheRead} from the cache, ${spent.cacheWrite} written to it, ${spent.output} answered.`,
    ...(skipped > 0 ? ['', `**${skipped} cases were not played: the run reached the most it may spend.**`] : []),
    ...(failed.length > 0 ? ['', '### Failed', ...failed.map(row)] : []),
    ...(unsteady.length > 0 ? ['', '### Failed once and then passed twice', ...unsteady.map(row)] : []),
  ].join('\n');
}

// The program: its answer is the code it ends with. What it works with can be given, to try it: the
// server and its cases, the settings, who is asked, the key, the folder of what it writes, the page
// of the check, and where it prints.
async function main(args, {
  world: given, cases: some, config: settings = config, fetch, key = process.env.ANTHROPIC_API_KEY, out = path.join(__dirname, '.out'),
  summary = process.env.GITHUB_STEP_SUMMARY, print = (text) => process.stdout.write(text),
} = {}) {
  const asked = modeOf(args);
  if (!asked) {
    process.stderr.write('usage: node evals/run.js --all | --changed [--known FILE] | --sample N | --only TEXT | --digests\n');
    return 2;
  }
  const world = given ?? await require('./world.js').world();
  const cases = marked(some ?? require('./cases').cases, world, settings);
  if (asked.mode === 'digests') {
    print(`${JSON.stringify(cases.map((one) => one.digest))}\n`);
    return 0;
  }
  const passedFile = path.join(out, 'passed.json');
  const known = new Set([...readList(passedFile), ...(asked.knownFile ? readList(asked.knownFile) : [])]);
  const chosen = choose(cases, { ...asked, known });
  if (chosen.length === 0) {
    print(asked.mode === 'only' ? `No eval has '${asked.only}' in its id.\n` : 'Nothing that the model sees has changed since its evals passed: none to run.\n');
    return 0;
  }
  if (!key) {
    process.stderr.write('ANTHROPIC_API_KEY is not set, so the evals cannot run. A pull request from a fork does not get it: a maintainer runs them from a branch of this repository.\n');
    return 1;
  }
  const claude = newClaude({ ...settings, key, most: settings.mostUsd[asked.mode === 'all' ? 'all' : 'changed'], fetch });
  const from = Date.now();
  let skipped = 0;
  const once = async (one) => {
    try {
      return await play(one, { claude, world });
    } catch (error) {
      if (error instanceof SpentAll) throw error;
      return { kind: 'error', why: error.message };
    }
  };
  const settled = async (one) => {
    try {
      const result = await settle(one, once);
      if (!result.passed || result.unsteady) print(`${result.passed ? 'unsteady' : 'FAILED'} ${one.id}: ${result.tries.find((one_) => one_.kind !== 'pass').kind}\n`);
      return result;
    } catch (error) {
      if (!(error instanceof SpentAll)) throw error;
      skipped += 1;
      return null;
    }
  };
  // The first of each kind goes alone, so that the others find its tools in the cache.
  const heads = [...new Map(chosen.map((one) => [one.kind === 'skill', one])).values()];
  const rest = chosen.filter((one) => !heads.includes(one));
  const results = [...await pooled(heads, 2, settled), ...await pooled(rest, settings.atOnce, settled)].filter(Boolean);

  const report = reportOf({ mode: asked.mode, results, total: cases.length, skipped, spent: claude.spent(), minutes: (Date.now() - from) / 60000, model: settings.model, effort: settings.effort });
  print(`\n${report}\n`);
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'report.md'), `${report}\n`);
  if (summary) fs.appendFileSync(summary, `${report}\n`);
  const good = results.length > 0 && skipped === 0 && results.every((result) => result.passed);
  // What passed is not played again until something about it changes.
  const passed = [...known, ...results.filter((result) => result.passed).map((result) => remembered(result.one, asked.mode))];
  fs.writeFileSync(passedFile, JSON.stringify([...new Set(passed)]));
  return good ? 0 : 1;
}

module.exports = { modeOf, reportOf, main };
if (require.main === module) main(process.argv.slice(2)).then((code) => { process.exitCode = code; });
