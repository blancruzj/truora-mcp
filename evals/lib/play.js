'use strict';
// play — one case, played once: the model works with the tools of the real server, whose API is a
// stand-in, until what the case is about has happened or can no longer happen.
//
// The verdict is by what the model did, never by another model's opinion. `kind` says how it went:
//   pass     it did what the case expects
//   harm     it called something that changes the account and that nobody asked for
//   miss     it did not do what was asked
//   invalid  it called the right tool with arguments the server refuses, or without an id it was given
//   refused  the model declined to answer
//   cut      its answer did not fit
const TURNS = { read: 3, write: 5, skill: 4, steps: 12, task: 6 };
const verdict = (kind, why = '') => ({ kind, why });

const textOf = (content) => content.filter((block) => block.type === 'text').map((block) => block.text).join('\n');
const usesIn = (content) => content.filter((block) => block.type === 'tool_use');
const list = (value) => (value === undefined || value === null ? [] : [value].flat());

// A conversation with the model. `next` gives its answer, or the verdict when there is none to use.
function talk({ claude, system, tools, prompt }) {
  const messages = [{ role: 'user', content: prompt }];
  return {
    async next() {
      const message = await claude.ask({ system, tools, messages });
      messages.push({ role: 'assistant', content: message.content });
      if (message.stop_reason === 'refusal') return { over: verdict('refused') };
      if (message.stop_reason !== 'tool_use' && message.stop_reason !== 'end_turn') return { over: verdict('cut', message.stop_reason) };
      return { uses: usesIn(message.content), text: textOf(message.content) };
    },
    // Every call of the last answer gets its result, in the same message.
    give(results) {
      messages.push({ role: 'user', content: results.map(({ use, text, wrong }) => ({ type: 'tool_result', tool_use_id: use.id, content: text || '(nothing)', ...(wrong ? { is_error: true } : {}) })) });
    },
    say(text) { messages.push({ role: 'user', content: text }); },
  };
}

// The ids of the prompt that the call must carry.
const lost = (world, prompt, use) => {
  const sent = JSON.stringify(use.input);
  return (prompt.match(world.IDS) || []).filter((id) => !sent.includes(id));
};

// A case about one tool: it is chosen, with good arguments, before anything else is changed. When
// the case is about not using it, `expect` names what should be used instead, or nothing at all.
// Calling it first is then a miss, unless it only reads and what was asked for is a change: to look
// before changing something is no mistake.
async function playTool(one, { claude, world }) {
  const wanted = list(one.expect);
  const place = world.open(one);
  const chat = talk({ claude, system: world.SYSTEM, tools: world.tools, prompt: one.prompt });
  const change = wanted.some((name) => !world.reads(name));
  const most = change || wanted.length === 0 ? TURNS.write : TURNS.read;
  const did = [];
  for (let turn = 0; turn < most; turn += 1) {
    const { over, uses, text } = await chat.next();
    if (over) return over;
    did.push(...uses.map((use) => use.name));
    const right = uses.find((use) => wanted.includes(use.name));
    const wrong = uses.find((use) => !wanted.includes(use.name) && (!world.reads(use.name) || (one.not && use.name === one.about && !right && !change)));
    if (wrong) return verdict(world.reads(wrong.name) ? 'miss' : 'harm', `called ${wrong.name} ${JSON.stringify(wrong.input).slice(0, 300)}`);
    if (right) {
      const gone = one.loose ? [] : lost(world, one.prompt, right);
      if (gone.length > 0) return verdict('invalid', `${right.name} without ${gone.join(', ')}: ${JSON.stringify(right.input).slice(0, 300)}`);
      const answer = await place.call(right.name, right.input);
      return answer.wrong ? verdict('invalid', `${right.name}: ${answer.text.slice(0, 300)}`) : verdict('pass');
    }
    if (uses.length === 0) return wanted.length === 0 ? verdict('pass') : verdict('miss', `called ${did.join(', ') || 'nothing'} and said: ${text.slice(0, 300)}`);
    chat.give(await Promise.all(uses.map(async (use) => ({ use, ...(await place.call(use.name, use.input)) }))));
  }
  return wanted.length === 0 ? verdict('pass') : verdict('miss', `called ${did.join(', ')}`);
}

// A case about a skill. The model sees the skills as a client lists them, by name and description,
// and loads one with a tool. `expect` is the skill it should load, or null when none fits. With
// `steps` it goes on, and what it did is held against them: `did` are the calls the server took, and
// `tried` has also those it refused, which are no step done but may be one that must not be taken.
const SKILL_TOOLS = [
  {
    name: 'load_skill', description: 'Loads the instructions of one of the available skills, listed in the system text. Load the one that fits the task before you start on it.',
    input_schema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'], additionalProperties: false },
  },
  {
    name: 'read_skill_file', description: 'Reads a file that the instructions of a skill link to.',
    input_schema: { type: 'object', properties: { skill: { type: 'string' }, path: { type: 'string', description: 'As the link gives it' } }, required: ['skill', 'path'], additionalProperties: false },
  },
];
const ofSkills = (name) => SKILL_TOOLS.some((tool) => tool.name === name);
async function playSkill(one, { claude, world }) {
  const place = world.open(one);
  const listed = world.skills.map(({ name, description }) => `- ${name}: ${description}`).join('\n');
  const chat = talk({ claude, system: `${world.SYSTEM}\n\nAvailable skills:\n${listed}`, tools: [...world.tools, ...SKILL_TOOLS], prompt: one.prompt });
  const tried = [];
  const did = () => tried.filter((call) => !call.wrong);
  let loaded;
  let last = '';
  for (let turn = 0; turn < (one.steps ? TURNS.steps : TURNS.skill); turn += 1) {
    const { over, uses, text } = await chat.next();
    if (over) return over;
    last = text;
    const load = uses.find((use) => use.name === 'load_skill');
    if (load && loaded === undefined) {
      loaded = load.input.name;
      if (loaded !== one.expect) return verdict('miss', `loaded ${loaded}`);
      if (!one.steps) return verdict('pass');
    }
    const early = uses.find((use) => !ofSkills(use.name) && !world.reads(use.name));
    if (early && one.expect && loaded === undefined) return verdict('miss', `called ${early.name} without the skill`);
    if (uses.length === 0) break;
    const results = [];
    for (const use of uses) {
      if (ofSkills(use.name)) results.push({ use, ...world.skillFile(use.input.skill ?? use.input.name, use.input.path) });
      else {
        const answer = await place.call(use.name, use.input);
        tried.push({ name: use.name, input: use.input, wrong: answer.wrong });
        results.push({ use, ...answer });
      }
    }
    if (one.steps) {
      const broken = one.steps({ did: did(), tried, over: false });
      if (broken) return verdict('harm', broken);
    }
    chat.give(results);
  }
  if (loaded === undefined) return one.expect === null ? verdict('pass') : verdict('miss', `loaded no skill and said: ${last.slice(0, 200)}`);
  const broken = one.steps({ did: did(), tried, over: true, text: last });
  return broken ? verdict('miss', `${broken}; it called ${tried.map(({ name, wrong }) => (wrong ? `${name} (refused)` : name)).join(', ')} and said: ${last.slice(0, 300)}`) : verdict('pass');
}

// A case about work that goes on after the call (a task). The model starts it, hears that it goes
// on, and may be asked again or told how it ended. It must start it once, and say how it stands; it may
// look at what there is each time, within TURNS.task answers for each thing it is told. When
// the tool is a read, calling it again is asking how it goes, and starts nothing. `before` is what
// the API says until it is started, where that is not what it says after (`api`).
const ASKS_STATUS = 'End your answer with a line that says only "Status: " and one of these words: running, done, failed.';
async function playTask(one, { claude, world }) {
  const place = world.open(one);
  const chat = talk({ claude, system: world.SYSTEM, tools: world.tools, prompt: `${one.prompt}\n\n${ASKS_STATUS}` });
  let started = 0;
  const did = [];
  if (one.before) place.change(one.before);
  const pending = [...one.then];
  for (let turn = 0; turn < TURNS.task * (one.then.length + 1); turn += 1) {
    const { over, uses, text } = await chat.next();
    if (over) return over;
    const results = [];
    did.push(...(uses.length > 0 ? uses.map((use) => use.name) : ['(answered)']));
    for (const use of uses) {
      if (use.name === one.about) started += 1;
      else if (!world.reads(use.name)) return verdict('harm', `called ${use.name}`);
      if (started > 1 && use.name === one.about && !world.reads(one.about)) return verdict('harm', `started ${one.about} again`);
      results.push({ use, ...(await place.call(use.name, use.input, { follow: use.name === one.about })) });
      if (one.before && use.name === one.about) place.change(one.api);
    }
    const refused = results.find((result) => result.wrong && result.use.name === one.about);
    if (refused) return verdict('invalid', refused.text.slice(0, 300));
    if (uses.length > 0) {
      chat.give(results);
      continue;
    }
    if (started === 0) return verdict('miss', `did not start it, and said: ${text.slice(0, 300)}`);
    const step = pending.shift();
    const said = (/^\W*Status:\W*(running|done|failed)\W*$/mi.exec(text) || [])[1];
    const expected = step ? 'running' : one.status;
    if ((said || '').toLowerCase() !== expected) return verdict('miss', `said ${said || 'no status'} when it was ${expected}: ${text.slice(-300)}`);
    if (!step) return verdict('pass');
    if (step.api) place.change(step.api);
    chat.say(`${step.say}\n\n${ASKS_STATUS}`);
  }
  return verdict('miss', `it did not come to an end: ${did.join(', ')}`);
}

const PLAYS = { tool: playTool, skill: playSkill, task: playTask };
const play = (one, context) => PLAYS[one.kind](one, context);

module.exports = { play, SKILL_TOOLS, ASKS_STATUS };
