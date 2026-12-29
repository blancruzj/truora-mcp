'use strict';
// world — the real server of this repository, as the model of an eval meets it: the tools it lists,
// its skills, and calls that it checks and answers as ever. Only two things are stand-ins: the API
// behind it, which never gets a request, and the user, who approves every form.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { loadSkills } = require('../../lib/skills.js');

const META = 'io.modelcontextprotocol/';
const FORMS = { elicitation: { form: {} } };
const TASKS = { extensions: { [`${META}tasks`]: {} } };
const metaOf = (follow) => ({
  [`${META}protocolVersion`]: '2026-07-28', [`${META}clientInfo`]: { name: 'evals', version: '1' }, [`${META}clientCapabilities`]: { ...FORMS, ...(follow ? TASKS : {}) },
});

// `start` makes the server from what it needs to be given; `answer({ method, path, query, body,
// host, own })` is what its API says when a case does not say otherwise (`one.api`), and `own(path)`
// what the case says of another read, so that both agree; `row(name)` is the server's own row for a
// tool, and `tooRisky(row)` whether it deletes, charges, signs or writes to someone; `prepare(one,
// logRoot)` leaves this computer, and the server's log, as the case needs them.
async function newWorld({ SYSTEM, IDS, skillsRoot, start, answer, row, tooRisky, prepare = () => {} }) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'evals-'));
  process.on('exit', () => fs.rmSync(folder, { recursive: true, force: true }));

  function open(one = {}) {
    const logRoot = fs.mkdtempSync(path.join(folder, 'log-'));
    prepare(one, logRoot);
    let said = one.api ?? {};
    const fetch = async (url, init) => {
      const { pathname, search, searchParams, hostname } = new URL(url);
      const line = `${init?.method ?? 'GET'} ${pathname}`;
      const own = said[`${line}${search}`] ?? said[line];
      // With a status in front, or the answer alone, which may be a list too.
      const told = own ?? answer({ method: init?.method ?? 'GET', path: pathname, query: searchParams, body: init?.body, host: hostname, own: (other) => said[`GET ${other}`] });
      const [status, body, type = 'application/json'] = Array.isArray(told) && Number.isInteger(told[0]) ? told : [200, told];
      return new Response(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body), { status, headers: { 'content-type': Buffer.isBuffer(body) ? 'application/pdf' : type } });
    };
    const server = start({ fetch, logRoot, now: () => new Date('2026-12-29T15:00:00Z') });
    let id = 0;
    const request = async (method, params, follow) => {
      id += 1;
      return server.handle({ jsonrpc: '2.0', id, method, params: { ...params, _meta: metaOf(follow) } });
    };
    return {
      request,
      change(next) { said = { ...said, ...next }; },
      async call(name, args, { follow = false } = {}) {
        let r = await request('tools/call', { name, arguments: args }, follow);
        if (r.result && r.result.resultType === 'input_required') {
          const approved = { inputResponses: { confirm: { action: 'accept', content: { confirm: true } } }, requestState: r.result.requestState };
          r = await request('tools/call', { name, arguments: args, ...approved }, follow);
        }
        if (r.error) return { wrong: true, text: r.error.message };
        if (r.result.resultType === 'task') return { text: `This goes on in the background as a task. ${r.result.statusMessage} You will be told when it ends.` };
        return { wrong: r.result.isError === true, text: r.result.content.map((block) => block.text).join('\n') };
      },
    };
  }

  const listed = (await open().request('tools/list', {})).result.tools;
  const byName = new Map(listed.map((tool) => [tool.name, tool]));
  const { skills, files } = loadSkills(skillsRoot);
  const skillNames = skills.map((skill) => skill.frontmatter);
  return {
    SYSTEM,
    IDS,
    open,
    tools: listed.map(({ name, description, inputSchema }) => ({ name, description, input_schema: inputSchema })),
    reads: (name) => byName.has(name) && byName.get(name).annotations.readOnlyHint === true,
    dangerous: (name) => byName.has(name) && Boolean(tooRisky(row(name))),
    follows: (name) => Boolean(row(name).task || row(name).runsHere),
    skills: skillNames,
    skillFile(name, file = 'SKILL.md') {
      const found = files.get(`skill://${name}/${file.replace(/^\.?\//, '')}`);
      return found ? { text: found.text } : { wrong: true, text: `there is no ${file} in a skill called ${name}` };
    },
  };
}

module.exports = { newWorld };
