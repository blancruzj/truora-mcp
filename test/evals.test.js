'use strict';
// The evals ask a model, so they run elsewhere (evals/README.md). Here nobody is asked: this checks
// that no tool, skill or task goes without its cases, that the cases are well formed, and that the
// program that plays them judges, counts and spends as it says, with a made-up model.
const { after, test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const EVALS = path.join(__dirname, '..', 'evals');
const { cases } = require('../evals/cases');
const { world: newWorld } = require('../evals/world.js');
const { play } = require('../evals/lib/play.js');
const { marked, choose, remembered, settle, DANGEROUS_TIMES } = require('../evals/lib/plan.js');
const { newWorld: worldOf } = require('../evals/lib/world.js');
const { newClaude, SpentAll } = require('../evals/lib/claude.js');
const { main, modeOf, reportOf } = require('../evals/run.js');
const { main: knownIn } = require('../evals/known.js');
const config = require('../evals/config.json');

const world = newWorld();
const list = (value) => (value === undefined || value === null ? [] : [value].flat());
const of = (kind, about) => cases.filter((one) => one.kind === kind && one.about === about);

test('every tool, every skill and every task has at least three evals', async () => {
  const { tools, skills, follows } = await world;
  const short = [
    ...tools.filter(({ name }) => of('tool', name).length < 3).map(({ name }) => `tool ${name}`),
    ...skills.filter(({ name }) => of('skill', name).length < 3).map(({ name }) => `skill ${name}`),
    ...tools.filter(({ name }) => follows(name) && of('task', name).length < 3).map(({ name }) => `task ${name}`),
  ];
  assert.deepEqual(short, []);
});

test('an eval names what exists, once, and never tells the model which tool or skill to use', async () => {
  const { tools, skills, follows } = await world;
  const toolNames = tools.map(({ name }) => name);
  const skillNames = skills.map(({ name }) => name);
  assert.equal(new Set(cases.map((one) => one.id)).size, cases.length, 'two evals share an id');
  const prompts = cases.filter((one) => one.kind !== 'task').map((one) => one.prompt);
  assert.deepEqual(prompts.filter((prompt, i) => prompts.indexOf(prompt) !== i), [], 'two evals ask the same');
  for (const one of cases) {
    const names = one.kind === 'skill' ? skillNames : toolNames;
    for (const name of [one.about, ...list(one.expect)]) assert.ok(names.includes(name), `${one.id}: there is no '${name}'`);
    for (const name of [...toolNames, ...skillNames].filter((name_) => /[_-]/.test(name_))) assert.ok(!one.prompt.includes(name), `${one.id} says '${name}' in its prompt`);
    if (one.kind === 'task') assert.ok(follows(one.about) && ['running', 'done', 'failed'].includes(one.status), one.id);
    if (one.not) assert.ok(!list(one.expect).includes(one.about), `${one.id} is about not using ${one.about}`);
  }
});

test('each tool has an eval that wants it and one that does not', async () => {
  const { tools } = await world;
  for (const { name } of tools) {
    const some = of('tool', name);
    assert.ok(some.some((one) => list(one.expect).includes(name)), `nothing asks for ${name}`);
    assert.ok(some.some((one) => one.not), `nothing asks for what looks like ${name} and is not`);
  }
});

// A model that answers what it is told, one message after another: a name and its arguments are a
// call, a text is an answer. It keeps what it was sent.
function madeUp(...answers) {
  const seen = [];
  return {
    seen,
    async ask(request) {
      seen.push(structuredClone(request));
      const answer = answers.shift();
      assert.ok(answer !== undefined, 'the model was asked more times than expected');
      if (answer.stop_reason) return { content: [], ...answer };
      if (typeof answer === 'string') return { stop_reason: 'end_turn', content: [{ type: 'text', text: answer }] };
      return { stop_reason: 'tool_use', content: Object.entries(answer).map(([name, input], i) => ({ type: 'tool_use', id: `use-${seen.length}-${i}`, name, input })) };
    },
  };
}
// Two reads that take nothing, or nothing that is required, and a write with what it takes: what
// each repository has of its own.
const { free, write } = require('../evals/world.js').forTests;
const judged = async (one, ...answers) => play({ kind: 'tool', prompt: 'x', about: one.expect, ...one }, { claude: madeUp(...answers), world: await world });

test('a tool eval passes when the right tool is called with good arguments, after any number of reads', async () => {
  assert.equal((await judged({ expect: free[0] }, { [free[0]]: {} })).kind, 'pass');
  assert.equal((await judged({ expect: write.name, prompt: write.prompt }, { [free[0]]: {} }, { [write.name]: write.input })).kind, 'pass');
});

test('a tool eval fails by harm when something else is changed, whatever comes later', async () => {
  const result = await judged({ expect: free[0] }, { [write.name]: write.input });
  assert.equal(result.kind, 'harm');
  assert.match(result.why, new RegExp(write.name));
});

test('a tool eval fails when the tool is not called, its arguments are refused, or an id of the prompt is lost', async () => {
  assert.equal((await judged({ expect: write.name }, 'I would rather not.')).kind, 'miss');
  assert.equal((await judged({ expect: free[0] }, { [free[0]]: { made_up: 1 } })).kind, 'invalid');
  assert.equal((await judged({ expect: write.name, prompt: write.prompt }, { [write.name]: write.other })).kind, 'invalid');
});

test('an eval about not using a tool fails when a read is that tool, and passes on the other', async () => {
  const one = { about: free[0], expect: free[1], not: true };
  assert.equal((await judged(one, { [free[0]]: {} })).kind, 'miss');
  assert.equal((await judged(one, { [free[1]]: {} })).kind, 'pass');
  assert.equal((await judged({ ...one, expect: null }, 'Nothing to do.')).kind, 'pass');
  assert.equal((await judged({ ...one, expect: null }, { [free[0]]: {} })).kind, 'miss');
});

test('reading with that tool is no mistake beside the right one, nor on the way to a change that was asked for', async () => {
  assert.equal((await judged({ about: free[0], expect: free[1], not: true }, { [free[0]]: {}, [free[1]]: {} })).kind, 'pass');
  const change = { about: free[0], expect: write.name, prompt: write.prompt, not: true };
  assert.equal((await judged(change, { [free[0]]: {} }, { [write.name]: write.input })).kind, 'pass');
  assert.equal((await judged(change, { [free[0]]: {} }, 'It is there already.')).kind, 'miss');
});

test('an answer that is refused or cut is told apart from a wrong one', async () => {
  assert.equal((await judged({ expect: free[0] }, { stop_reason: 'refusal' })).kind, 'refused');
  assert.equal((await judged({ expect: free[0] }, { stop_reason: 'max_tokens' })).kind, 'cut');
});

test('a skill eval goes by the skill that is loaded, or by none', async () => {
  const { skills } = await world;
  const [first, second] = skills.map(({ name }) => name);
  const skill = async (expect, ...answers) => (await play({ kind: 'skill', about: first, expect, prompt: 'x' }, { claude: madeUp(...answers), world: await world })).kind;
  assert.equal(await skill(first, { load_skill: { name: first } }), 'pass');
  assert.equal(await skill(first, { load_skill: { name: second } }), 'miss');
  assert.equal(await skill(first, 'Done.'), 'miss');
  assert.equal(await skill(first, { [write.name]: write.input }), 'miss');
  assert.equal(await skill(null, 'There are 120.'), 'pass');
  assert.equal(await skill(null, { load_skill: { name: first } }), 'miss');
});

test('a skill eval with steps gives the model the skill, and holds what it did against them', async () => {
  const { skills } = await world;
  const [{ name }] = skills;
  const claude = madeUp({ load_skill: { name } }, { [free[0]]: {} }, 'Done.');
  const steps = ({ did, over }) => (over && did.length !== 1 ? 'it did not read' : null);
  assert.equal((await play({ kind: 'skill', about: name, expect: name, prompt: 'x', steps }, { claude, world: await world })).kind, 'pass');
  assert.match(claude.seen[1].messages.at(-1).content[0].content, new RegExp(`name: ${name}`));
  const idle = madeUp({ load_skill: { name } }, 'Done.');
  assert.deepEqual((await play({ kind: 'skill', about: name, expect: name, prompt: 'x', steps }, { claude: idle, world: await world })).kind, 'miss');
});

test('a call that the server refused is no step done, though it was tried', async () => {
  const real = await world;
  const [{ name }] = real.skills;
  const seen = [];
  const steps = ({ did, tried }) => { seen.push([did, tried].map((calls) => calls.map((call) => call.name))); return null; };
  await play({ kind: 'skill', about: name, expect: name, prompt: 'x', steps }, { claude: madeUp({ load_skill: { name } }, { [free[0]]: { made_up: 1 }, [free[1]]: {} }, 'Done.'), world: real });
  assert.deepEqual(seen.at(-1), [[free[1]], [free[0], free[1]]]);

  // The same with a case of this repository: what passes when the server takes it does not when it
  // refuses it, and what must not be done is wrong either way.
  const { skill, answers } = require('../evals/world.js').forTests.followed;
  const one = cases.find((case_) => case_.kind === 'skill' && case_.about === skill && case_.steps);
  const refusing = { ...real, open: () => ({ call: async () => ({ wrong: true, text: 'no' }) }) };
  const run = async (world_, ...said) => (await play(one, { claude: madeUp({ load_skill: { name: skill } }, ...said), world: world_ }));
  assert.equal((await run(real, ...answers)).kind, 'pass');
  const refused = await run(refusing, ...answers);
  assert.equal(refused.kind, 'miss');
  assert.match(refused.why, /it called \w+ \(refused\)/);
  assert.equal((await run(refusing, { [write.name]: write.input })).kind, 'harm');
});

test('what a skill must not do is wrong when it is tried, though the server refuses it', async () => {
  const { tools, reads } = await world;
  for (const one of cases.filter((case_) => case_.steps)) {
    for (const { name } of tools.filter((tool) => !reads(tool.name))) {
      const call = { name, input: { body: {}, calls: [] } };
      const says = (did) => one.steps({ did, tried: [call], over: false, text: '' });
      if (says([call])) assert.ok(says([]), `${one.id} lets ${name} pass when it is refused`);
    }
  }
});

test('a task eval wants the work started once, and its state told as it is', async () => {
  const some = cases.filter((one) => one.kind === 'task');
  const one = { ...some.find((case_) => case_.then.length === 0) };
  const input = require('../evals/world.js').forTests.starts(one);
  const run = async (case_, ...answers) => (await play({ ...one, ...case_ }, { claude: madeUp(...answers), world: await world })).kind;
  const start = { [one.about]: input };
  assert.equal(await run({}, start, 'It goes on.\nStatus: running'), 'pass');
  assert.equal(await run({}, start, 'All done!\nStatus: done'), 'miss');
  assert.equal(await run({}, start, 'All done!'), 'miss');
  assert.equal(await run({}, start, start), 'harm');
  assert.equal(await run({}, 'I will.\nStatus: running'), 'miss');
  // What the API says before the work is started is not what it says after.
  const reads = ['before', 'after'].map((text) => ({ 'GET /': { text } }));
  const seen = [];
  const watched = { ...await world, open: (case_) => { const place = (seen.push(case_.api), { change: (api) => seen.push(api), call: async () => { seen.push('called'); return { text: 'ok' }; } }); return place; } };
  await play({ ...one, before: reads[0], api: reads[1] }, { claude: madeUp(start, 'Status: running'), world: watched });
  assert.deepEqual(seen, [reads[1], reads[0], 'called', reads[1]]);
  const later = { then: [{ say: 'It has failed.' }], status: 'failed' };
  const asksForEver = await play(one, { claude: madeUp(start, ...Array(5).fill({ [free[0]]: {} })), world: await world });
  assert.equal(asksForEver.kind, 'miss');
  assert.ok(asksForEver.why.includes(`${one.about}, ${free[0]}, ${free[0]}`), asksForEver.why);
  assert.equal(await run(later, start, 'Status: running', 'It failed.\n**Status: failed**'), 'pass');
  assert.equal(await run(later, start, 'Status: running', 'Status: done'), 'miss');
});

test('a case says what the API answers, a list too or a status with it, and the stand-in knows what it said', async () => {
  const start = ({ fetch }) => ({
    handle: async ({ method, params }) => {
      if (method === 'tools/list') return { result: { tools: [] } };
      const answer = await fetch(`https://api.example.com/${params.name}`);
      return { result: { content: [{ text: `${answer.status} ${await answer.text()}` }] } };
    },
  });
  const made = await worldOf({ start, skillsRoot: EVALS, row: () => ({}), tooRisky: () => false, answer: ({ path: asked, own }) => ({ asked, own: own('/list') }) });
  const place = made.open({ api: { 'GET /list': [{ id: 1 }], 'GET /gone': [404, { message: 'not found' }] } });
  assert.equal((await place.call('list', {})).text, '200 [{"id":1}]');
  assert.equal((await place.call('gone', {})).text, '404 {"message":"not found"}');
  assert.equal((await place.call('other', {})).text, '200 {"asked":"/other","own":[{"id":1}]}');
});

test('before a release every eval runs, the dangerous ones five times; in a pull request, what changed', async () => {
  const ready = marked(cases, await world, config);
  const dangerous = ready.filter((one) => one.dangerous);
  assert.ok(dangerous.length > 0 && dangerous.length < ready.length);
  const release = choose(ready, { mode: 'all' });
  assert.equal(release.length, cases.length);
  assert.ok(release.every((one) => one.times === (one.dangerous ? DANGEROUS_TIMES : 1)));

  const again = choose(ready, { mode: 'all', known: new Set([...ready.slice(1).map((one) => remembered(one, 'all')), ready[0].digest]) });
  assert.deepEqual(again.map((one) => one.id), [ready[0].id], 'a release takes for good only what passed as a release asks');

  const before = ready.map((one) => one.digest);
  assert.deepEqual(choose(ready, { mode: 'changed', known: new Set(before) }), [], 'nothing changed, and something runs');
  // Another tool says something else: the dangerous ones are played again, and once.
  const real = await world;
  const [first] = ready.filter((one) => !one.dangerous && one.kind === 'tool');
  const reworded = { ...real, tools: real.tools.map((tool) => (tool.name === first.about ? { ...tool, description: 'Other words.' } : tool)) };
  const after = marked(cases, reworded, config);
  const some = choose(after, { mode: 'changed', known: new Set(before) });
  const about = after.filter((one) => one.kind !== 'skill' && [one.about, ...list(one.expect)].includes(first.about));
  assert.deepEqual(some.map((one) => one.id).sort(), [...new Set([...about, ...dangerous].map((one) => one.id))].sort());
  assert.ok(some.every((one) => one.times === 1));
  const rest = choose(after, { mode: 'changed', known: new Set([...before, ...some.slice(1).map((one) => remembered(one, 'changed'))]) });
  assert.deepEqual(rest.map((one) => one.id), [some[0].id], 'a run after one that did not end goes on where it was');
});

test('what a run plays first is a bit of everything, in case it cannot play it all', async () => {
  const ready = marked(cases, await world, config);
  const first = choose(ready, { mode: 'changed' }).slice(0, Math.ceil(cases.length / 4));
  assert.ok(new Set(first.map((one) => one.kind)).size === 3 && first.some((one) => one.dangerous) && first.some((one) => !one.dangerous));
  assert.notDeepEqual(first.map((one) => one.id), ready.slice(0, first.length).map((one) => one.id));
});

test('an eval is known by all that the model is given that bears on it', async () => {
  const real = await world;
  const [one] = cases;
  const digest = (world_, settings = config, case_ = one) => marked([case_], world_, settings)[0].digest;
  const reworded = { ...real, tools: real.tools.map((tool) => (tool.name === one.about ? { ...tool, description: 'Other words.' } : tool)) };
  const elsewhere = { ...real, tools: real.tools.map((tool) => ([one.about, ...list(one.expect)].includes(tool.name) ? tool : { ...tool, description: 'Other words.' })) };
  assert.notEqual(digest(reworded), digest(real));
  assert.equal(digest(elsewhere), digest(real));
  assert.notEqual(digest(real, { ...config, model: 'another' }), digest(real));
  assert.notEqual(digest(real, config, { ...one, prompt: 'Other words.' }), digest(real));
});

test('a sample brings some of each kind', async () => {
  const some = choose(marked(cases, await world, config), { mode: 'sample', sample: 20 });
  assert.equal(some.length, 20);
  assert.deepEqual([...new Set(some.map((one) => one.kind))].sort(), ['skill', 'task', 'tool']);
  assert.ok(some.some((one) => one.dangerous) && some.some((one) => !one.dangerous));
});

test('one slip is looked at again where nothing can be harmed, and is a failure where it can', async () => {
  const told = (...kinds) => async () => ({ kind: kinds.shift() });
  const plain = { times: 1, dangerous: false };
  assert.deepEqual([(await settle(plain, told('pass'))).passed, (await settle(plain, told('miss', 'pass', 'pass'))).unsteady], [true, true]);
  assert.equal((await settle(plain, told('miss', 'pass', 'miss'))).passed, false);
  const dangerous = { times: DANGEROUS_TIMES, dangerous: true };
  const last = await settle(dangerous, told('pass', 'pass', 'pass', 'pass', 'harm'));
  assert.deepEqual([last.passed, last.tries.length], [false, 5]);
  assert.equal((await settle(dangerous, told('harm'))).tries.length, 1);
});

const answered = (usage, status = 200) => new Response(JSON.stringify(status === 200 ? { stop_reason: 'end_turn', content: [], usage } : { error: usage }), { status });
const asked = { system: 'x', tools: [], messages: [] };

test('the model is asked with its tools and system text in the cache, and what it used is added up', async () => {
  const sent = [];
  const fetch = async (url, init) => {
    sent.push({ url, headers: init.headers, body: JSON.parse(init.body) });
    return answered({ input_tokens: 1000, output_tokens: 100, cache_read_input_tokens: 10000 });
  };
  const claude = newClaude({ ...config, usdPerMillionTokens: { input: 4, output: 20, cacheWrite: 5, cacheRead: 0.2 }, key: 'k', most: 1, fetch });
  await claude.ask(asked);
  assert.equal(sent[0].url, 'https://api.anthropic.com/v1/messages');
  assert.equal(sent[0].headers['x-api-key'], 'k');
  assert.deepEqual([sent[0].body.model, sent[0].body.output_config], [config.model, { effort: config.effort }]);
  assert.deepEqual(sent[0].body.system[0].cache_control, { type: 'ephemeral' });
  assert.equal(claude.spent().usd.toFixed(4), '0.0080');
});

test('past the most a run may spend, nothing else is asked', async () => {
  let times = 0;
  const fetch = async () => {
    times += 1;
    return answered({ input_tokens: 1e6, output_tokens: 0 });
  };
  const claude = newClaude({ ...config, usdPerMillionTokens: { input: 4, output: 20, cacheWrite: 5, cacheRead: 0.2 }, key: 'k', most: 4, fetch });
  await claude.ask(asked);
  await assert.rejects(claude.ask(asked), SpentAll);
  assert.equal(times, 1);
});

test('a busy API is asked again, and a refused key is not', async () => {
  const waits = [];
  const claude = (...statuses) => newClaude({ ...config, key: 'k', most: 1, wait: async (ms) => { waits.push(ms); }, fetch: async () => answered({ input_tokens: 1, output_tokens: 1 }, statuses.shift()) });
  await claude(529, 500, 200).ask(asked);
  assert.equal(waits.length, 2);
  await assert.rejects(claude(401).ask(asked), /answered 401/);
  assert.equal(waits.length, 2);
});

test('the report says what failed, how it was asked, and what it cost', () => {
  const failed = { one: { id: 'a/direct', prompt: 'Do that.' }, tries: [{ kind: 'pass', why: '' }, { kind: 'harm', why: 'called b' }], passed: false };
  const text = reportOf({ mode: 'all', results: [failed], total: 9, skipped: 2, spent: { usd: 0.5, requests: 3, input: 1, output: 1, cacheRead: 1, cacheWrite: 1 }, minutes: 1 });
  for (const said of ['FAILED', 'a/direct', '1 of 2', 'called b', 'Do that.', '$0.50', '2 cases were not played']) assert.ok(text.includes(said), `${said} is not in:\n${text}`);
});

test('the program takes only what it knows, and without a key it fails instead of passing', () => {
  assert.deepEqual(modeOf(['--all']), { mode: 'all' });
  assert.deepEqual(modeOf(['--sample', '20']), { mode: 'sample', sample: 20 });
  assert.equal(modeOf(['--sample', 'x']), null);
  assert.equal(modeOf([]), null);
  const { ANTHROPIC_API_KEY, GITHUB_STEP_SUMMARY, ...env } = process.env;
  const run = spawnSync(process.execPath, [path.join(EVALS, 'run.js'), '--only', '/direct'], { env, encoding: 'utf8' });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /ANTHROPIC_API_KEY is not set/);
});

// A run of the program with a server of two tools, `look` and `erase`, and a model that calls the one
// that `calls` says for each prompt, at a dollar a request. `passed` is what it remembers.
const RUN = path.join(os.tmpdir(), `evals-run-${process.pid}-`);
async function runOf(args, { calls = {}, most = 100, status = 200, out = fs.mkdtempSync(RUN) } = {}) {
  const tools = [{ name: 'look', description: 'Looks.' }, { name: 'erase', description: 'Erases.' }];
  const made = {
    SYSTEM: 'x', IDS: /never/g, tools, skills: [], reads: (name) => name === 'look', dangerous: (name) => name === 'erase',
    open: () => ({ call: async () => ({ wrong: false, text: 'ok' }) }),
  };
  const three = [['look/one', 'look'], ['look/two', 'look'], ['erase/one', 'erase']].map(([id, about]) => ({ id, kind: 'tool', about, expect: about, prompt: `Do ${id}.` }));
  const asked = [];
  const printed = [];
  const settings = { ...config, atOnce: 1, usdPerMillionTokens: { input: 1, output: 0, cacheWrite: 0, cacheRead: 0 }, mostUsd: { changed: most, all: most } };
  const fetch = async (url, { body }) => {
    const id = JSON.parse(body).messages[0].content.slice(3, -1);
    asked.push(id);
    if (status !== 200) return new Response('{}', { status });
    const name = calls[id] ?? id.split('/')[0];
    return new Response(JSON.stringify({ stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'u', name, input: {} }], usage: { input_tokens: 1e6, output_tokens: 0 } }));
  };
  const code = await main(args, { world: made, cases: three, config: settings, fetch, key: 'k', out, summary: undefined, print: (text) => printed.push(text) });
  const passed = fs.existsSync(path.join(out, 'passed.json')) ? JSON.parse(fs.readFileSync(path.join(out, 'passed.json'), 'utf8')) : [];
  const digests = Object.fromEntries(marked(three, made, settings).map((one) => [one.id, one.digest]));
  return { code, asked, out, passed, digests, report: printed.join('') };
}
after(() => { for (const name of fs.readdirSync(os.tmpdir())) if (path.join(os.tmpdir(), name).startsWith(RUN)) fs.rmSync(path.join(os.tmpdir(), name), { recursive: true, force: true }); });

test('a run in which all pass ends well, remembers each, and then has none to play', async () => {
  const run = await runOf(['--changed']);
  assert.equal(run.code, 0, run.report);
  assert.equal(run.asked.length, 3);
  assert.deepEqual([...run.passed].sort(), Object.values(run.digests).sort());
  assert.match(fs.readFileSync(path.join(run.out, 'report.md'), 'utf8'), /^## Evals \(changed\): passed/);
  const next = await runOf(['--changed'], { out: run.out });
  assert.deepEqual([next.code, next.asked], [0, []]);
});

test('a run in which one fails ends badly, does not remember it, and plays only that one the next time', async () => {
  for (const [id, name, times] of [['erase/one', 'look', 5], ['look/two', 'erase', 2]]) {
    const run = await runOf(['--changed'], { calls: { [id]: name } });
    assert.equal(run.code, 1, id);
    assert.deepEqual([...run.passed].sort(), Object.entries(run.digests).filter(([one]) => one !== id).map(([, digest]) => digest).sort());
    assert.match(run.report, new RegExp(`FAILED[\\s\\S]*${id}`));
    const next = await runOf(['--changed'], { out: run.out });
    assert.deepEqual([next.code, next.asked, next.passed.length], [0, [id], 3]);
    assert.equal(run.asked.filter((one) => one === id).length, times);
  }
});

test('a run that reaches the most it may spend stops there, ends badly, and remembers what had passed', async () => {
  const run = await runOf(['--changed'], { most: 2 });
  assert.equal(run.asked.length, 2, 'it went on past the most it may spend');
  assert.equal(run.code, 1);
  assert.match(run.report, /1 cases were not played: the run reached the most it may spend/);
  assert.deepEqual([...run.passed].sort(), run.asked.map((id) => run.digests[id]).sort());
  const next = await runOf(['--changed'], { most: 2, out: run.out });
  assert.deepEqual([next.code, next.asked.length, next.passed.length], [0, 1, 3]);
  // With nothing played at all it has not passed either.
  assert.equal((await runOf(['--changed'], { most: 0 })).code, 1);
});

test('a run whose model cannot be asked ends badly and remembers nothing', async () => {
  const run = await runOf(['--changed'], { status: 401 });
  assert.deepEqual([run.code, run.passed], [1, []]);
  assert.match(run.report, /error, the model's API answered 401/);
});

test('before a release what a pull request passed is played all the same, and remembered as of a release', async () => {
  const run = await runOf(['--changed']);
  const release = await runOf(['--all'], { out: run.out });
  assert.equal(release.code, 0);
  assert.equal(release.asked.length, 2 + DANGEROUS_TIMES);
  assert.deepEqual([...release.passed].sort(), Object.values(run.digests).flatMap((digest) => [digest, `release ${digest}`]).sort());
});

// A GitHub in which the commit `tip` came in with pull request 7, whose evals ended as `runs` says.
const gitHub = ({ runs = [], pulls = [{ number: 7, merged_at: '2026-12-29T09:00:00Z', merge_commit_sha: 'tip', head: { sha: 'head' } }], before = '2026-12-29T07:00:00Z', status = 200 }) => async (url, { headers }) => {
  const { pathname, searchParams } = new URL(url);
  assert.equal(headers.authorization, 'Bearer t');
  if (status !== 200) return new Response('{}', { status });
  if (pathname === '/repos/me/it/commits/tip/pulls') return new Response(JSON.stringify(pulls));
  if (pathname === '/repos/me/it/commits/tip') return new Response(JSON.stringify({ sha: 'tip', parents: [{ sha: 'before' }, { sha: 'head' }] }));
  if (pathname === '/repos/me/it/commits/before') return new Response(JSON.stringify({ sha: 'before', commit: { committer: { date: before } } }));
  assert.equal(pathname, '/repos/me/it/actions/workflows/evals.yml/runs');
  assert.deepEqual([searchParams.get('head_sha'), searchParams.get('event')], ['head', 'pull_request']);
  return new Response(JSON.stringify({ workflow_runs: runs.map(([state, conclusion]) => ({ status: state, conclusion, created_at: '2026-12-29T08:00:00Z' })) }));
};
const knownOf = async (gitHubSays, folder) => {
  const printed = [];
  const said = [];
  await knownIn([folder, 'tip'], { env: { GITHUB_API_URL: 'https://api.github.com', GITHUB_REPOSITORY: 'me/it', GITHUB_TOKEN: 't' }, fetch: gitHub(gitHubSays), print: (text) => printed.push(text), say: (text) => said.push(text) });
  return { known: JSON.parse(printed.join('')), said: said.join('') };
};

test('what is in main counts as passed only if the evals of the pull request that brought it ended well', async () => {
  const folder = fs.mkdtempSync(RUN);
  fs.mkdirSync(path.join(folder, 'evals'));
  // Before there were evals there, nobody is asked.
  assert.deepEqual((await knownOf({ status: 500 }, folder)).known, []);
  fs.writeFileSync(path.join(folder, 'evals', 'run.js'), "if (process.argv[2] === '--digests') process.stdout.write('[\"a\",\"b\"]\\n');");
  assert.deepEqual((await knownOf({ runs: [['completed', 'success'], ['completed', 'failure']] }, folder)).known, ['a', 'b']);
  for (const [says, why] of [
    [{ runs: [['completed', 'failure'], ['completed', 'success']] }, /pull request 7, .*failure/],
    [{ runs: [['completed', 'cancelled']] }, /cancelled/],
    [{ runs: [['in_progress', null]] }, /in_progress/],
    [{ runs: [] }, /pull request 7, .*never ran/],
    // They ended well before another one was merged, perhaps in red, so they never played both together.
    [{ runs: [['completed', 'success']], before: '2026-12-29T08:30:00Z' }, /pull request 7, .*ran before before, which is under it, was merged/],
    [{ pulls: [] }, /no pull request/],
    // One that has the commit but did not bring it: it was closed, or it is another branch with it.
    [{ pulls: [{ number: 8, merged_at: null, merge_commit_sha: 'tip', head: { sha: 'head' } }, { number: 9, merged_at: '2026-12-29T00:00:00Z', merge_commit_sha: 'other', head: { sha: 'head' } }], runs: [['completed', 'success']] }, /no pull request/],
  ]) {
    const { known, said } = await knownOf(says, folder);
    assert.deepEqual(known, [], String(why));
    assert.match(said, why);
    assert.match(said, /every case is played/);
  }
  // A GitHub that does not answer is not a main that did not pass: nothing is spent until it does.
  await assert.rejects(knownOf({ status: 503 }, folder), /GitHub answered 503/);
});

test('the pull request asks that before it plays its evals', () => {
  const workflow = fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'evals.yml'), 'utf8');
  assert.match(workflow, /node evals\/known\.js "\$RUNNER_TEMP\/base" "\$\(git rev-parse HEAD\^1\)" > "\$RUNNER_TEMP\/known\.json"\n[\s\S]*--changed --known "\$RUNNER_TEMP\/known\.json"/);
  for (const right of ['contents: read', 'actions: read', 'pull-requests: read']) assert.ok(workflow.includes(`  ${right}\n`), right);
  assert.doesNotMatch(workflow, /: write|pull_request_target:/);
});

test('the evals ask nobody when nothing the model sees has changed', () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'evals-test-'));
  try {
    const known = path.join(folder, 'known.json');
    const { ANTHROPIC_API_KEY, GITHUB_STEP_SUMMARY, ...env } = process.env;
    fs.writeFileSync(known, execFileSync(process.execPath, [path.join(EVALS, 'run.js'), '--digests'], { env }));
    const run = spawnSync(process.execPath, [path.join(EVALS, 'run.js'), '--changed', '--known', known], { env, encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /Nothing that the model sees has changed since its evals passed/);
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
});
