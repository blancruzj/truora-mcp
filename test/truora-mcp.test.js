'use strict';
// Cases for bin/truora-mcp.js. Nothing here reaches Truora or the Keychain: the server is built
// with stand-ins for both, its log goes to a temporary folder, and the real command is started
// only without a key, or with a stand-in for macOS's `security`.
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const SERVER = path.join(ROOT, 'bin', 'truora-mcp.js');
const { createServer, OPERATIONS, HOSTS, logRootFor } = require(SERVER);
// The example settings: for a server added under the name truora, and for the plugin's server,
// whose tools Claude Code names mcp__plugin_truora-mcp_truora__….
const EXAMPLES = [
  { file: 'examples/claude-settings.json', settings: require('../examples/claude-settings.json'), prefix: 'mcp__truora__' },
  { file: 'examples/claude-settings-plugin.json', settings: require('../examples/claude-settings-plugin.json'), prefix: 'mcp__plugin_truora-mcp_truora__' },
];
const PACKAGE = require('../package.json');

const refuse = () => { throw new Error('must not be called'); };
const temp = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));
const quiet = (over = {}) => createServer({
  fetch: refuse, readKey: refuse, logRoot: temp('tr-'), now: () => new Date('2026-10-22T12:00:00Z'), ...over,
});
const call = (server, method, params, id = 1) => server.handle({ jsonrpc: '2.0', id, method, params });
const tool = (server, name, args) => call(server, 'tools/call', { name, arguments: args });
// A server started with writes on (TRUORA_ALLOW_WRITES=1) whose client said it is Claude Code,
// which asks the user before every write.
const claude = async (over = {}) => {
  const server = quiet({ allowWrites: true, ...over });
  await call(server, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'claude-code', version: '2' } });
  return server;
};
const reply = (status, body, type = 'application/json') => async () => new Response(
  typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body), { status, headers: { 'content-type': type } },
);
// A stand-in Truora that answers 200 and keeps what it was asked.
const recording = (answers = {}) => {
  const asked = [];
  const fetch = async (url, init) => {
    asked.push({ url, method: init.method, headers: init.headers, body: init.body, redirect: init.redirect });
    const answer = answers[`${init.method} ${url}`];
    return answer ? answer() : reply(200, {})();
  };
  return { asked, fetch };
};
const text = (r) => r.result.content[0].text;
const logLines = (root) => fs.readdirSync(root).filter((name) => name.endsWith('.jsonl'))
  .flatMap((name) => fs.readFileSync(path.join(root, name), 'utf8').trim().split('\n').map((line) => JSON.parse(line)));
// The environment of the real command: this one without any TRUORA_ variable, so that a key or a
// switch set where the tests run never reaches it.
const withoutTruora = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('TRUORA_')));
const READS = OPERATIONS.filter((op) => op.method === 'GET');
// The tools that are not one request of Truora's API, each by its name: every other tool must be a
// row of the table of operations, and is held to what the tests ask of one.
const LOCAL = { repeat_write: { reads: false } };
const LOCAL_WRITES = Object.keys(LOCAL).filter((name) => !LOCAL[name].reads);
// How many tools a client that can approve every call is offered.
const EVERY = OPERATIONS.length + Object.keys(LOCAL).length;

// Made-up ids, in the shape of Truora's: a prefix and lowercase hex.
const PROCESS_ID = 'IDP0123456789abcdef0123456789abcd';
const FLOW_ID = 'IPF0123456789abcdef0123456789abcd';
const RULE_ID = 'RUL0123456789abcdef0123456789abcd';
const ACTION_ID = 'ACT0123456789abcdef0123456789abcd';

test('initialize names the server truora-mcp and offers tools', async () => {
  const r = await call(quiet(), 'initialize', { protocolVersion: '2025-06-18', capabilities: {} });
  assert.equal(r.result.protocolVersion, '2025-06-18');
  assert.equal(r.result.serverInfo.name, 'truora-mcp');
  assert.deepEqual(r.result.capabilities, { tools: {} });
});

test('the server reports the version of its package', async () => {
  const r = await call(quiet(), 'initialize', { protocolVersion: '2025-06-18', capabilities: {} });
  assert.equal(r.result.serverInfo.version, PACKAGE.version);
});

// A release sets its version in package.json, twice in server.json and in the README's npx
// commands, which pin the version that runs. They must all agree.
test("package.json, server.json and the README's npx commands give one version", () => {
  const server = JSON.parse(fs.readFileSync(path.join(ROOT, 'server.json'), 'utf8'));
  const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
  // truora-mcp@truora-mcp is the plugin in its marketplace (/plugin install), not a version.
  const pinned = [...readme.matchAll(/truora-mcp@(?!truora-mcp\b)(\S+)/g)].map((found) => found[1].replace(/[`'".,)]+$/, ''));
  assert.equal(server.version, PACKAGE.version);
  assert.deepEqual(server.packages.map((entry) => entry.version), [PACKAGE.version]);
  assert.ok(pinned.length > 0, 'the README pins no version');
  assert.deepEqual([...new Set(pinned)], [PACKAGE.version]);
  for (const line of readme.split('\n').filter((candidate) => /\bnpx\b/.test(candidate) && /truora-mcp/.test(candidate))) {
    assert.match(line, new RegExp(`npx -y truora-mcp@${PACKAGE.version.replace(/\./g, '\\.')}\\b`), line);
  }
});

test('a protocol version it does not know is answered with the newest legacy one it knows', async () => {
  const r = await call(quiet(), 'initialize', { protocolVersion: '1999-01-01', capabilities: {} });
  assert.equal(r.result.protocolVersion, '2025-11-25');
  assert.equal((await call(quiet(), 'initialize', { protocolVersion: '2025-11-25', capabilities: {} })).result.protocolVersion, '2025-11-25');
});

test('a notification gets no answer, ping gets an empty one, an unknown method -32601', async () => {
  assert.equal(await quiet().handle({ jsonrpc: '2.0', method: 'notifications/initialized' }), null);
  assert.deepEqual((await call(quiet(), 'ping')).result, {});
  assert.equal((await call(quiet(), 'nope')).error.code, -32601);
});

test('started in an empty folder it answers, survives a broken line and leaves the folder empty', () => {
  const cwd = temp('tr-cwd-');
  const input = `not json\n${JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'tools/list' })}\n`;
  const run = spawnSync(process.execPath, [SERVER], { cwd, input, encoding: 'utf8', env: withoutTruora });
  const lines = run.stdout.trim().split('\n').map((line) => JSON.parse(line));
  assert.equal(lines[0].error.code, -32700);
  assert.equal(lines[1].id, 7);
  assert.deepEqual(fs.readdirSync(cwd), []);
});

test('an argument on the command line that is not of the log command is refused with the usage: there is one environment', () => {
  for (const args of [['sandbox'], ['log'], ['log', '0a1b2c3d', 'more'], ['log', 'prod', '0a1b2c3d']]) {
    const run = spawnSync(process.execPath, [SERVER, ...args], { input: '', encoding: 'utf8', env: withoutTruora });
    assert.equal(run.status, 2, args.join(' '));
    assert.match(run.stderr, /usage: truora-mcp\n\s+truora-mcp log <id>/);
  }
});

test('the log lives in the XDG state folder, or in ~/.local/state when none is set', () => {
  assert.equal(logRootFor({ XDG_STATE_HOME: '/x/state' }, '/h'), '/x/state/truora-mcp');
  assert.equal(logRootFor({}, '/h'), '/h/.local/state/truora-mcp');
  assert.equal(logRootFor({ XDG_STATE_HOME: 'not/absolute' }, '/h'), '/h/.local/state/truora-mcp');
});

// The table itself: what makes a tool a read, where it goes, and what its name promises.
test('every tool has a unique name, a known host and a path under /v1/', () => {
  const names = OPERATIONS.map((op) => op.name);
  assert.equal(new Set(names).size, names.length);
  for (const op of OPERATIONS) {
    assert.ok(Object.hasOwn(HOSTS, op.host), `${op.name} goes to an unknown host ${op.host}`);
    assert.match(op.template, /^\/v1\//, `${op.name}: ${op.template}`);
    assert.ok(['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(op.method), `${op.name}: ${op.method}`);
    assert.ok(op.description && op.description.length > 10, `${op.name} has no description`);
    assert.ok(['config', 'record'].includes(op.shows), `${op.name} does not say how its answer is shown`);
  }
});

test('a tool is a read when, and only when, it is named get_ or list_ and is a GET', () => {
  for (const op of OPERATIONS) {
    assert.equal(/^(get|list)_/.test(op.name), op.method === 'GET', `${op.name} is a ${op.method}`);
  }
});

test('the table has 177 tools: 84 reads and 93 writes', () => {
  assert.equal(OPERATIONS.length, 177);
  assert.equal(READS.length, 84);
  assert.equal(OPERATIONS.length - READS.length, 93);
});

for (const { file, settings: SETTINGS, prefix } of EXAMPLES) {
  // The server asks before a write, so the settings let every tool through to it: an ask rule would
  // only add Claude Code's own, longer prompt before the form.
  test(`${file} lets every tool of this server through, and has no ask rule`, () => {
    const { allow, ask } = SETTINGS.permissions;
    assert.deepEqual(allow, [`${prefix}*`]);
    assert.equal(ask, undefined);
  });

  // Claude Code's Bash sandbox: no shell command, and no program one starts, reads the log or
  // reaches Truora with the key in hand. WebFetch runs outside the sandbox, so a rule denies it the
  // API hosts; the file tools are denied the log. Commands keep asking as before.
  test(`${file} closes the log and every Truora host to the sandbox, the hosts to WebFetch and the log to Read`, () => {
    const { sandbox, permissions } = SETTINGS;
    const log = logRootFor({}, '~');
    assert.equal(sandbox.enabled, true);
    assert.equal(sandbox.autoAllowBashIfSandboxed, false);
    for (const host of Object.values(HOSTS)) {
      const { hostname } = new URL(host);
      assert.ok(sandbox.network.deniedDomains.includes(hostname), hostname);
      assert.ok(permissions.deny.includes(`WebFetch(domain:${hostname})`), `WebFetch(domain:${hostname})`);
    }
    assert.ok(sandbox.network.deniedDomains.some((domain) => domain === 'flows.truora.com'), 'flows.truora.com');
    assert.deepEqual(sandbox.filesystem.denyRead, [log]);
    assert.ok(permissions.deny.includes(`Read(${log}/**)`));
  });
}

// The two example files differ only in the names Claude Code gives the tools.
test('the plugin\'s example settings are the others with the plugin\'s tool names', () => {
  const [plain, plugin] = EXAMPLES;
  const renamed = JSON.parse(JSON.stringify(plain.settings).split(plain.prefix).join(plugin.prefix));
  assert.deepEqual(plugin.settings, renamed);
});

// The repository is also a Claude Code plugin and its own marketplace. The plugin starts the npm
// package at this very version and passes the key and the writes switch only when they are set:
// an unset one would reach the server as the literal text ${…}, the Keychain would never be
// asked, and writes stay off unless TRUORA_ALLOW_WRITES=1 is where Claude Code starts. The server
// lives in the manifest, not in a .mcp.json at the root, which would also offer it to anyone who
// opens Claude Code in this repository.
test('the plugin starts this version from npm, with the key and the writes switch only when set', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, '.claude-plugin', 'plugin.json'), 'utf8'));
  const marketplace = JSON.parse(fs.readFileSync(path.join(ROOT, '.claude-plugin', 'marketplace.json'), 'utf8'));
  assert.equal(fs.existsSync(path.join(ROOT, '.mcp.json')), false);
  assert.equal(manifest.name, PACKAGE.name);
  assert.equal(manifest.version, PACKAGE.version);
  assert.deepEqual(marketplace.plugins.map((plugin) => [plugin.name, plugin.source]), [[PACKAGE.name, './']]);
  assert.deepEqual(Object.keys(manifest.mcpServers), ['truora']);
  const spec = manifest.mcpServers.truora;
  assert.deepEqual([spec.command, ...spec.args], ['npx', '-y', `${PACKAGE.name}@${PACKAGE.version}`]);
  assert.deepEqual(spec.env, { TRUORA_API_KEY: '${TRUORA_API_KEY:-}', TRUORA_ALLOW_WRITES: '${TRUORA_ALLOW_WRITES:-}', TRUORA_APPROVAL: '${TRUORA_APPROVAL:-}' });
});

// The README's one-click buttons for Cursor and VS Code carry the npx command inside the link,
// base64 for Cursor and URL-encoded for VS Code, where the version test above cannot read it.
// They start this version and carry no key. On a release this fails and prints the new links.
test('the install buttons start this version, with no key in the link', () => {
  const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
  const config = { command: 'npx', args: ['-y', `${PACKAGE.name}@${PACKAGE.version}`] };
  const expected = [
    `https://cursor.com/install-mcp?name=truora&config=${encodeURIComponent(Buffer.from(JSON.stringify(config)).toString('base64'))}`,
    `https://vscode.dev/redirect?url=vscode:mcp/install%3F${encodeURIComponent(JSON.stringify({ name: 'truora', type: 'stdio', ...config }))}`,
  ];
  // And one button installs the whole plugin in VS Code, from this repository's marketplace. The
  // vscode.dev redirect lost what came after a literal & (VS Code then said "The plugin link must
  // specify a plugin name"), so the link's query is encoded whole: VS Code decodes the query before
  // it reads the parameters, so the encoded & still separates source from plugin.
  const source = new URL(PACKAGE.repository.url.replace(/^git\+/, '')).pathname.replace(/^\/|\.git$/g, '');
  const pluginLink = `vscode://chat-plugin/install?${encodeURIComponent(`source=${source}&plugin=${PACKAGE.name}`)}`;
  assert.doesNotMatch(pluginLink.split('?')[1], /[&=]/);
  const read = new URLSearchParams(decodeURIComponent(pluginLink.split('?')[1]));
  assert.deepEqual([read.getAll('source'), read.getAll('plugin')], [[source], [PACKAGE.name]]);
  expected.push(`https://vscode.dev/redirect?url=${encodeURIComponent(pluginLink)}`);
  const found = [...readme.matchAll(/\((https:\/\/(?:cursor\.com\/install-mcp|vscode\.dev\/redirect)\?[^)\s]+)\)/g)].map((match) => match[1]);
  assert.deepEqual(found.sort(), expected.sort());
});

// Cursor's plugin (.cursor-plugin/plugin.json) and VS Code's reading of this repository's plugin
// start the server from mcp.json at the root: the Claude Code plugin's server at this version, with
// no key, no writes switch and no variable a client might not expand.
test('the Cursor plugin and mcp.json start the Claude Code plugin\'s server at this version, with no key', () => {
  const claudePlugin = JSON.parse(fs.readFileSync(path.join(ROOT, '.claude-plugin', 'plugin.json'), 'utf8'));
  const cursorPlugin = JSON.parse(fs.readFileSync(path.join(ROOT, '.cursor-plugin', 'plugin.json'), 'utf8'));
  const shared = JSON.parse(fs.readFileSync(path.join(ROOT, 'mcp.json'), 'utf8'));
  assert.equal(cursorPlugin.name, PACKAGE.name);
  assert.match(cursorPlugin.name, /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/);
  assert.equal(cursorPlugin.version, PACKAGE.version);
  assert.equal(cursorPlugin.mcpServers, undefined, 'Cursor finds mcp.json at the root by itself');
  assert.deepEqual(Object.keys(shared), ['mcpServers']);
  assert.deepEqual(Object.keys(shared.mcpServers), Object.keys(claudePlugin.mcpServers));
  const { command, args } = claudePlugin.mcpServers.truora;
  assert.deepEqual(shared.mcpServers.truora, { command, args });
  assert.doesNotMatch(JSON.stringify(shared), /TRUORA_|\$\{/);
});

test('a backup is a read whose path the write can fill', () => {
  for (const op of OPERATIONS.filter((candidate) => candidate.backup)) {
    const reader = OPERATIONS.find((candidate) => candidate.name === op.backup);
    assert.ok(reader && reader.method === 'GET', `${op.name} backs up with ${op.backup}, which is not a read`);
    const names = (template) => [...template.matchAll(/\{(\w+)\}/g)].map((found) => found[1]);
    for (const name of names(reader.template)) assert.ok(names(op.template).includes(name), `${op.name} cannot fill ${name} for ${reader.name}`);
  }
});

test('flows, rules and their actions are backed up before they change', () => {
  for (const name of ['update_flow', 'delete_flow', 'update_rule', 'delete_rule', 'update_rule_action', 'delete_rule_action']) {
    const op = OPERATIONS.find((candidate) => candidate.name === name);
    assert.ok(op, `${name} is missing`);
    assert.ok(op.backup, `${name} is not backed up`);
  }
});

test("a flow is changed as Truora's guide does it: the whole flow, posted as JSON to its own path", () => {
  const op = OPERATIONS.find((candidate) => candidate.name === 'update_flow');
  assert.deepEqual([op.method, op.host, op.template, op.body], ['POST', 'identity', '/v1/flows/{flow_id}', 'json']);
});

// Drafts, earlier versions, the canvas and copies of a flow.
test('the draft and the earlier versions of a flow are found by type and by the flow they belong to', async () => {
  const { asked, fetch } = recording();
  const server = quiet({ readKey: () => 'k-123456789', fetch });
  for (const [name, args] of [
    ['list_flows', { flow_type: 'draft', ref_flow_id: FLOW_ID }],
    ['list_flows', { flow_type: 'backup', ref_flow_id: FLOW_ID }],
    ['get_flow', { flow_id: FLOW_ID, version: 15 }],
  ]) {
    assert.equal((await tool(server, name, args)).result.isError, undefined, name);
  }
  assert.deepEqual(asked.map((a) => a.url), [
    `https://api.identity.truora.com/v1/flows?flow_type=draft&ref_flow_id=${FLOW_ID}`,
    `https://api.identity.truora.com/v1/flows?flow_type=backup&ref_flow_id=${FLOW_ID}`,
    `https://api.identity.truora.com/v1/flows/${FLOW_ID}?version=15`,
  ]);
});

test('the canvas, an earlier version and a copy of a flow each go to their own path', () => {
  const routes = Object.fromEntries(OPERATIONS
    .filter((op) => ['get_flow_metadata', 'update_flow_metadata', 'restore_flow', 'create_flow_copy'].includes(op.name))
    .map((op) => [op.name, [op.method, op.host, op.template, op.body, op.backup]]));
  assert.deepEqual(routes, {
    get_flow_metadata: ['GET', 'identity', '/v1/flows/{flow_id}/metadata', 'none', undefined],
    update_flow_metadata: ['PUT', 'identity', '/v1/flows/{flow_id}/metadata', 'json', 'get_flow_metadata'],
    // Its flow_id is the earlier version's, so a copy taken by that id would not be of the flow it replaces.
    restore_flow: ['POST', 'identity', '/v1/flows/{flow_id}/restore', 'none', undefined],
    create_flow_copy: ['POST', 'identity', '/v1/flows/{flow_id}/clone', 'none', undefined],
  });
});

// A web flow shaped like a real one, with made-up ids.
const WEB_FLOW = {
  flow_id: FLOW_ID, client_id: 'TCI0123456789abcdef0123456789abcd', version: 3, name: 'Firma de contrato', status: 'enabled', type: 'permanent',
  theme: { primary_color: '#000000FF', font_family_url: 'https://fonts.googleapis.com/css?family=Inter', company_logo_media_id: 'MID01' },
  config: {
    lang: 'es', time_to_live: 60, limit_create_processes: { day: 5, month: 10 },
    access_link_expiration_config: { whatsapp: 60, email: 60, sms: 60, api: 60 }, messages: { success_message: 'Gracias' },
  },
  channel: 'web',
  identity_verifications: [
    {
      verification_id: 'VRF_authorization', name: 'enter_authorization', config: { custom_inputs: { 'default-basic': 'DPCT01' } },
      steps: [{ step_id: 'IPS01', type: 'enter_authorization', expected_inputs: [{ type: 'text', name: 'authorization', options: ['Autorizo', 'No autorizo'] }], files_upload_urls: null }],
      if: ['{"===":[{"var":"verification_output.status"},"success"]}, "VRF_document"', 'identity_status_failure'],
    },
    {
      verification_id: 'VRF_document', name: 'document_verification_with_liveness', config: { face_threshold: 0.7, retries: 1, sub_validations: ['similarity', 'passive_liveness'] },
      steps: [{ step_id: 'IPS02', type: 'take_document_photo', files_upload_urls: [{ name: 'document_front', url: '', description: 'Toma una foto del frente.' }] }],
      if: ['{"===":[{"var":"verification_output.status"},"success"]}, "VRF_signature"', 'identity_status_failure'],
    },
    {
      verification_id: 'VRF_signature', name: 'electronic_signature_verification',
      config: { integration_id: 'CIN01', zapsign_id: '00000000-0000-4000-8000-000000000000', zapsign_signing_method: 'digital_signature', timeout: 3600 },
      steps: [{ step_id: 'IPS03', type: 'enter_signature', expected_inputs: [{ type: 'text', name: 'name', placeholder: 'Nombre y apellido' }] }],
      if: ['identity_status_success'],
    },
  ],
};

test('a flow read with get_flow goes back whole with update_flow: nothing in it is masked', async () => {
  const truora = recording({ [`GET https://api.identity.truora.com/v1/flows/${FLOW_ID}`]: reply(200, WEB_FLOW) });
  const server = await claude({ readKey: () => 'k-123456789', fetch: truora.fetch });
  const read = text(await tool(server, 'get_flow', { flow_id: FLOW_ID }));
  const flow = JSON.parse(read.slice(0, read.indexOf('\n\n')));
  assert.deepEqual(flow, WEB_FLOW);
  const r = await tool(server, 'update_flow', { flow_id: FLOW_ID, body: { ...flow, name: 'Firma de contrato v2' } });
  assert.equal(r.result.isError, undefined, text(r));
  const sent = truora.asked.filter((a) => a.method === 'POST');
  assert.equal(sent.length, 1);
  assert.deepEqual(JSON.parse(sent[0].body), { ...WEB_FLOW, name: 'Firma de contrato v2' });
});

// ── Writes: off unless TRUORA_ALLOW_WRITES=1, and then offered to Claude Code alone ──────────
test('the tools that are not a request are the ones listed here, and none of them is a read', () => {
  const { LOCAL_TOOLS } = require(SERVER);
  assert.deepEqual(LOCAL_TOOLS.map(({ name, reads }) => [name, { reads: Boolean(reads) }]), Object.entries(LOCAL));
  assert.ok(LOCAL_TOOLS.every(({ name }) => !OPERATIONS.some((op) => op.name === name)));
});

test('writes are off by default: tools/list gives the 84 reads alone, to Claude Code too', async () => {
  for (const server of [quiet(), await (async () => {
    const plain = quiet();
    await call(plain, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'claude-code', version: '2' } });
    return plain;
  })()]) {
    const { tools } = (await call(server, 'tools/list')).result;
    assert.equal(tools.length, 84);
    assert.deepEqual(tools.map((t) => t.name).sort(), READS.map((op) => op.name).sort());
    assert.ok(tools.every((t) => t.annotations.readOnlyHint === true));
  }
});

test('with writes off, a write called anyway is refused with how to turn writes on, before the key or Truora', async () => {
  const server = quiet();
  await call(server, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'claude-code', version: '2' } });
  const r = await tool(server, 'delete_rule', { rule_id: RULE_ID });
  assert.equal(r.result.isError, true);
  assert.match(text(r), /writes are off/);
  assert.match(text(r), /TRUORA_ALLOW_WRITES=1/);
});

test('TRUORA_ALLOW_WRITES=1, and nothing else, turns writes on', () => {
  const { writesAllowedBy } = require(SERVER);
  assert.equal(writesAllowedBy({ TRUORA_ALLOW_WRITES: '1' }), true);
  for (const value of [undefined, '', '0', 'true', 'yes', 'on', ' 1', '1 ']) {
    assert.equal(writesAllowedBy(value === undefined ? {} : { TRUORA_ALLOW_WRITES: value }), false, JSON.stringify(value));
  }
});

test('with TRUORA_ALLOW_WRITES=1, a Claude Code without forms is offered the 177 tools it can ask for by itself', async () => {
  const { tools } = (await call(await claude(), 'tools/list')).result;
  assert.equal(tools.length, 177);
  assert.deepEqual(tools.map((t) => t.name).sort(), OPERATIONS.map((op) => op.name).sort());
});

// The real command reads the switch from its environment.
const listedBy = (env, clientInfo = { name: 'claude-code', version: '2' }) => {
  const input = [
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo } },
    { jsonrpc: '2.0', id: 2, method: 'tools/list' },
  ].map((message) => `${JSON.stringify(message)}\n`).join('');
  const run = spawnSync(process.execPath, [SERVER], { cwd: temp('tr-cwd-'), input, encoding: 'utf8', env: { ...withoutTruora, ...env } });
  return run.stdout.trim().split('\n').map((line) => JSON.parse(line)).find((answer) => answer.id === 2).result.tools.length;
};

test('the real command offers 84 tools by default, 177 with TRUORA_ALLOW_WRITES=1, and 84 with any other value', () => {
  assert.equal(listedBy({}), 84);
  assert.equal(listedBy({ TRUORA_ALLOW_WRITES: '1' }), 177);
  assert.equal(listedBy({ TRUORA_ALLOW_WRITES: 'true' }), 84);
  assert.equal(listedBy({ TRUORA_ALLOW_WRITES: '1' }, { name: 'cursor-vscode', version: '1' }), 84);
});

test('a client that has not said it is Claude Code is offered the reads and nothing else, writes on or off', async () => {
  for (const server of [quiet(), quiet({ allowWrites: true })]) {
    const { tools } = (await call(server, 'tools/list')).result;
    assert.deepEqual(tools.map((t) => t.name).sort(), READS.map((op) => op.name).sort());
    assert.ok(tools.every((t) => t.annotations.readOnlyHint === true));
  }
});

test('to Claude Code, with writes on, every write carries the mark that makes it ask, and says so', async () => {
  const { tools } = (await call(await claude(), 'tools/list')).result;
  assert.equal(tools.length, OPERATIONS.length);
  for (const t of tools.filter((candidate) => !candidate.annotations.readOnlyHint)) {
    assert.equal(t._meta['anthropic/requiresUserInteraction'], true, t.name);
    assert.match(t.description, /Runs only after the user approves the call\.$/, t.name);
  }
  for (const t of tools.filter((candidate) => candidate.annotations.readOnlyHint)) assert.equal(t._meta, undefined, t.name);
});

test('with writes on, a write called from another client is refused before the key or Truora', async () => {
  const r = await tool(quiet({ allowWrites: true }), 'delete_rule', { rule_id: RULE_ID });
  assert.equal(r.result.isError, true);
  assert.match(text(r), /must be approved by the user, so it is offered only to a client that can ask them/);
});

// ── The key: TRUORA_API_KEY first, then, on macOS, the Keychain item truora-mcp ─────────────
test('a read asks its own host once, with the key the server is given', async () => {
  const { asked, fetch } = recording();
  const server = quiet({ readKey: () => 'k-123456789\n', fetch });
  const r = await tool(server, 'get_process_result', { process_id: PROCESS_ID });
  assert.equal(r.result.isError, undefined);
  assert.equal(asked.length, 1);
  assert.equal(asked[0].url, `https://api.identity.truora.com/v1/processes/${PROCESS_ID}/result`);
  assert.equal(asked[0].method, 'GET');
  assert.equal(asked[0].headers['Truora-API-Key'], 'k-123456789');
  assert.equal(asked[0].redirect, 'manual');
});

test('TRUORA_API_KEY gives the key before the Keychain, which is then not asked', () => {
  const { keyFor } = require(SERVER);
  assert.equal(keyFor({ TRUORA_API_KEY: 'v-1' }, 'darwin', refuse), 'v-1');
  assert.equal(keyFor({ TRUORA_API_KEY: 'v-2' }, 'linux', refuse), 'v-2');
});

test('without TRUORA_API_KEY, macOS asks the Keychain for the item truora-mcp and other systems ask nothing', () => {
  const { keyFor } = require(SERVER);
  const asked = [];
  const keychain = (item) => { asked.push(item); return `kc:${item}`; };
  assert.equal(keyFor({}, 'darwin', keychain), 'kc:truora-mcp');
  assert.equal(keyFor({ TRUORA_API_KEY: '' }, 'darwin', keychain), 'kc:truora-mcp');
  assert.deepEqual(asked, ['truora-mcp', 'truora-mcp']);
  assert.equal(keyFor({}, 'linux', refuse), '');
  assert.equal(keyFor({}, 'win32', refuse), '');
});

test('a variable a client left unexpanded is not taken for the key: the Keychain is asked', () => {
  const { keyFor } = require(SERVER);
  for (const left of ['${TRUORA_API_KEY:-}', '${TRUORA_API_KEY}', '${}']) {
    assert.equal(keyFor({ TRUORA_API_KEY: left }, 'darwin', () => 'from-keychain'), 'from-keychain', left);
    assert.equal(keyFor({ TRUORA_API_KEY: left }, 'linux', refuse), '', left);
  }
  // A real key that merely holds the characters is a key.
  assert.equal(keyFor({ TRUORA_API_KEY: 'k-${x}' }, 'darwin', refuse), 'k-${x}');
});

test('with TRUORA_API_KEY and a Keychain item both there, the request carries the variable', async () => {
  const { keyFor } = require(SERVER);
  const keychain = [];
  const { asked, fetch } = recording();
  const server = quiet({
    fetch,
    readKey: () => keyFor({ TRUORA_API_KEY: 'from-the-variable' }, 'darwin', (item) => { keychain.push(item); return 'from-the-keychain'; }),
  });
  const r = await tool(server, 'list_flows', {});
  assert.equal(r.result.isError, undefined, text(r));
  assert.equal(asked[0].headers['Truora-API-Key'], 'from-the-variable');
  assert.deepEqual(keychain, []);
});

test('without a key nothing is sent, and the answer gives both ways to set one', async () => {
  const r = await tool(quiet({ readKey: () => { throw new Error('not found'); } }), 'list_flows', {});
  assert.equal(r.result.isError, true);
  assert.match(text(r), /TRUORA_API_KEY/);
  assert.match(text(r), /security add-generic-password -s truora-mcp/);
  assert.match(text(r), /pbpaste/);
});

// macOS's password prompt keeps 128 characters, and a Truora key is a longer token of three
// parts: pasted there, it is stored cut, and Truora answers 401 to everything.
test('a key cut short is refused before anything is sent, saying how to store it whole', async () => {
  const cut = `eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.${'eyJjbGllbnRfaWQiOiJUQ0kxIn0'.repeat(4)}`.slice(0, 128);
  const r = await tool(quiet({ readKey: () => cut }), 'list_flows', {});
  assert.equal(r.result.isError, true);
  assert.match(text(r), /128/);
  assert.match(text(r), /pbpaste/);
  assert.ok(!text(r).includes(cut), 'the answer must not repeat the key');
});

test('the filters of a list of processes go in the query, a repeated one as the name repeated', async () => {
  const { asked, fetch } = recording();
  const server = quiet({ readKey: () => 'k-123456789', fetch });
  await tool(server, 'list_processes', {
    status: 'failure', declined_reason: ['face_not_found', 'invalid_curp'], start_date: '2026-10-01T00:00:00-06:00',
    end_date: '2026-10-22T00:00:00-06:00', search: FLOW_ID,
  });
  const url = new URL(asked[0].url);
  assert.equal(url.origin + url.pathname, 'https://api.identity.truora.com/v1/processes');
  assert.equal(url.searchParams.get('status'), 'failure');
  assert.deepEqual(url.searchParams.getAll('declined_reason'), ['face_not_found', 'invalid_curp']);
  assert.equal(url.searchParams.get('start_date'), '2026-10-01T00:00:00-06:00');
  assert.equal(url.searchParams.get('search'), FLOW_ID);
});

for (const bad of ['../../v1/bre/rules', 'a/b', 'IDP1?x=1', 'IDP1#x', 'IDP 1', '', 42, undefined]) {
  test(`a path value such as ${JSON.stringify(bad)} is refused before any request`, async () => {
    const r = await tool(quiet(), 'get_process_result', { process_id: bad });
    assert.equal(r.result.isError, true);
  });
}

test('an argument the tool does not document is refused, not passed on', async () => {
  const r = await tool(quiet(), 'list_processes', { status: 'failure', show_details: true });
  assert.equal(r.result.isError, true);
  assert.match(text(r), /show_details/);
});

test('an argument of the wrong kind is refused before any request', async () => {
  assert.equal((await tool(quiet(), 'list_processes', { status: 'done' })).result.isError, true);
  assert.equal((await tool(quiet(), 'list_processes', { declined_reason: 'face_not_found' })).result.isError, true);
  assert.equal((await tool(quiet(), 'list_processes', { declined_reason: [] })).result.isError, true);
});

test('an unknown tool is an error, not a request', async () => {
  assert.equal((await tool(quiet(), 'no_such_tool', {})).result.isError, true);
});

test('the Keychain is asked for the item, for this user, and only its output is the key', () => {
  const bin = temp('tr-bin-');
  fs.writeFileSync(path.join(bin, 'security'), '#!/bin/sh\necho "$*"\n', { mode: 0o755 });
  const { keychainKey } = require(SERVER);
  const before = process.env.PATH;
  process.env.PATH = `${bin}:${before}`;
  try {
    assert.equal(keychainKey('truora-mcp').trim(), `find-generic-password -s truora-mcp -a ${os.userInfo().username} -w`);
  } finally {
    process.env.PATH = before;
  }
});

test('a form write sends nested fields as dotted names and a list as the name repeated', async () => {
  const { asked, fetch } = recording();
  const server = await claude({ readKey: () => 'k-123456789', fetch });
  const r = await tool(server, 'create_rule', {
    body: { name: 'Webhook prod', event_type: 'identity_process', condition: { all: 'x' }, event_actions: ['ACT1', 'ACT2'] },
  });
  assert.equal(r.result.isError, undefined);
  assert.equal(asked.length, 1);
  assert.equal(asked[0].method, 'POST');
  assert.equal(asked[0].url, 'https://api.account.truora.com/v1/bre/rules');
  assert.equal(asked[0].headers['Content-Type'], 'application/x-www-form-urlencoded');
  const sent = new URLSearchParams(asked[0].body);
  assert.equal(sent.get('name'), 'Webhook prod');
  assert.equal(sent.get('condition.all'), 'x');
  assert.deepEqual(sent.getAll('event_actions'), ['ACT1', 'ACT2']);
});

test('before a rule changes it is read, and the copy goes to the log beside the change', async () => {
  const root = temp('tr-log-');
  const { asked, fetch } = recording({
    [`GET https://api.account.truora.com/v1/bre/rules/${RULE_ID}`]: reply(200, { rule_id: RULE_ID, name: 'Webhook prod', status: 'enabled' }),
  });
  const server = await claude({ readKey: () => 'k-123456789', fetch, logRoot: root });
  const r = await tool(server, 'update_rule', { rule_id: RULE_ID, body: { name: 'Webhook prod v2' } });
  assert.equal(r.result.isError, undefined);
  assert.deepEqual(asked.map((a) => `${a.method} ${a.url}`), [
    `GET https://api.account.truora.com/v1/bre/rules/${RULE_ID}`,
    `PUT https://api.account.truora.com/v1/bre/rules/${RULE_ID}`,
  ]);
  // Two lines: the copy, written before the change left, and the change.
  const [line, change] = logLines(root);
  assert.equal(line.tool, 'update_rule');
  assert.deepEqual(line.before, { tool: 'get_rule', status: 200, response: { rule_id: RULE_ID, name: 'Webhook prod', status: 'enabled' } });
  assert.equal(change.tool, 'update_rule');
  assert.equal(change.status, 200);
  assert.deepEqual(change.before, line.before);
});

test('the copy is in the log before the change is sent, in a line of its own', async () => {
  const root = temp('tr-log-');
  let atSend = null;
  const server = await claude({
    readKey: () => 'k-123456789', logRoot: root,
    fetch: async (url, init) => {
      if (init.method === 'GET') return reply(200, { rule_id: RULE_ID, name: 'Webhook prod' })();
      atSend = logLines(root);   // what the log holds at the moment the change leaves
      return reply(200, {})();
    },
  });
  const r = await tool(server, 'delete_rule', { rule_id: RULE_ID });
  assert.equal(r.result.isError, undefined);
  assert.equal(atSend.length, 1, 'the copy was not in the log when the change was sent');
  assert.equal(atSend[0].tool, 'delete_rule');
  assert.equal(atSend[0].sent, false);
  assert.deepEqual(atSend[0].before, { tool: 'get_rule', status: 200, response: { rule_id: RULE_ID, name: 'Webhook prod' } });
  const lines = logLines(root);
  assert.equal(lines.length, 2);
  assert.equal(lines[1].status, 200);
  assert.deepEqual(lines[1].before, atSend[0].before);
});

test('when the copy of what a write would change cannot be saved, nothing is sent', async () => {
  // A file where the log's folder should be: the log cannot be written.
  const blocked = path.join(temp('tr-nolog-'), 'a-file');
  fs.writeFileSync(blocked, '');
  const { asked, fetch } = recording({
    [`GET https://api.account.truora.com/v1/bre/rules/${RULE_ID}`]: reply(200, { rule_id: RULE_ID, name: 'Webhook prod' }),
  });
  const server = await claude({ readKey: () => 'k-123456789', fetch, logRoot: path.join(blocked, 'log') });
  const r = await tool(server, 'delete_rule', { rule_id: RULE_ID });
  assert.equal(r.result.isError, true);
  assert.match(text(r), /could not be saved/);
  assert.match(text(r), /nothing was sent/);
  assert.deepEqual(asked.map((a) => a.method), ['GET']);
});

test('when what a write would change cannot be read first, nothing is sent', async () => {
  const { asked, fetch } = recording({ [`GET https://api.account.truora.com/v1/bre/rules/${RULE_ID}`]: reply(404, { message: 'rule not found' }) });
  const server = await claude({ readKey: () => 'k-123456789', fetch });
  const r = await tool(server, 'delete_rule', { rule_id: RULE_ID });
  assert.equal(r.result.isError, true);
  assert.match(text(r), /nothing was sent/);
  assert.deepEqual(asked.map((a) => a.method), ['GET']);
});

test('a write whose body carries [hidden], the mark of a value kept from the agent, is refused before anything is sent', async () => {
  const truora = recording();
  const server = await claude({ readKey: () => 'k-123456789', fetch: truora.fetch });
  const r = await tool(server, 'update_rule_action', {
    rule_id: RULE_ID, action_id: ACTION_ID,
    body: { config: { url: 'https://abc.execute-api.us-east-1.amazonaws.com/prod/truora/webhook', headers: '[hidden]' } },
  });
  assert.equal(r.result.isError, true);
  assert.match(text(r), /\[hidden\]/);
  assert.equal(truora.asked.length, 0);
});

for (const mark of ['[curp]', '[rfc]', '[ip]', '[url: storage.truora.com]', '******4321', '[key]', '[in get_process]']) {
  test(`a write whose body carries the mask ${mark} is refused before anything is sent`, async () => {
    const truora = recording();
    const server = await claude({ readKey: () => 'k-123456789', fetch: truora.fetch });
    const r = await tool(server, 'update_contact', { contact_id: 'CON1', body: { name: 'JOSE PEREZ GONZALEZ', document_number: mark } });
    assert.equal(r.result.isError, true);
    assert.ok(text(r).includes(mark), `the answer does not name ${mark}`);
    assert.equal(truora.asked.length, 0);
  });
}

test('a write that Truora redirects is not sent again', async () => {
  const asked = [];
  const server = await claude({
    readKey: () => 'k-123456789',
    fetch: async (url, init) => {
      asked.push(init.method);
      return init.method === 'GET' ? reply(200, {})() : new Response(null, { status: 307, headers: { location: url } });
    },
  });
  const r = await tool(server, 'update_rule', { rule_id: RULE_ID, body: { name: 'x' } });
  assert.equal(r.result.isError, true);
  assert.deepEqual(asked, ['GET', 'PUT']);
});

test('a write that gets no answer is kept, and the agent is told to check before sending it again', async () => {
  const root = temp('tr-log-');
  const server = await claude({
    readKey: () => 'k-123456789', logRoot: root,
    fetch: async (url, init) => { if (init.method === 'GET') return reply(200, {})(); throw new TypeError('fetch failed'); },
  });
  const r = await tool(server, 'update_rule', { rule_id: RULE_ID, body: { name: 'x' } });
  assert.equal(r.result.isError, true);
  assert.match(text(r), /check with a read before sending it again/);
  // The copy's line, then the line of the write that got no answer.
  const lines = logLines(root);
  assert.equal(lines.length, 2);
  assert.equal(lines[0].sent, false);
  assert.equal(lines[1].status, null);
  assert.match(lines[1].response, /fetch failed/);
});

test('a GET redirected on its own host is followed once; elsewhere, the link is kept for the user and not shown', async () => {
  const root = temp('tr-log-');
  const asked = [];
  const server = quiet({
    readKey: () => 'k-123456789', logRoot: root,
    fetch: async (url) => {
      asked.push(url);
      if (asked.length === 1) return new Response(null, { status: 302, headers: { location: `/v1/processes/${PROCESS_ID}/pdf?ready=1` } });
      return new Response(null, { status: 302, headers: { location: 'https://files.example.s3.amazonaws.com/p.pdf?X-Amz-Signature=abc' } });
    },
  });
  const r = await tool(server, 'get_process_pdf', { process_id: PROCESS_ID });
  assert.equal(r.result.isError, undefined);
  assert.equal(asked.length, 2);
  assert.ok(!text(r).includes('amazonaws'), text(r));
  assert.match(text(r), /kept for the user/);
  assert.equal(logLines(root)[0].location, 'https://files.example.s3.amazonaws.com/p.pdf?X-Amz-Signature=abc');
});

test('a file Truora answers with is kept beside the log, private, and the agent learns only its size', async () => {
  const root = temp('tr-log-');
  const pdf = Buffer.from('%PDF-1.4 JOSE PEREZ GONZALEZ');
  const server = quiet({ readKey: () => 'k-123456789', logRoot: root, fetch: reply(200, pdf, 'application/pdf') });
  const r = await tool(server, 'get_process_pdf', { process_id: PROCESS_ID });
  assert.equal(r.result.isError, undefined);
  assert.ok(!text(r).includes('JOSE'), text(r));
  assert.match(text(r), new RegExp(`${pdf.length} bytes`));
  const [line] = logLines(root);
  assert.equal(line.file.bytes, pdf.length);
  assert.equal(fs.readFileSync(path.join(root, line.file.name), 'utf8'), pdf.toString());
  assert.equal(fs.statSync(path.join(root, line.file.name)).mode & 0o777, 0o600);
  assert.equal(fs.statSync(root).mode & 0o777, 0o700);
});

test('the log keeps 30 days: older entries and files go, newer ones stay', async () => {
  const root = temp('tr-log-');
  for (const name of ['2026-09-01.jsonl', '2026-09-01-abcd1234.pdf', '2026-10-21.jsonl', 'notes.txt']) fs.writeFileSync(path.join(root, name), 'x');
  await tool(quiet({ readKey: () => 'k-123456789', logRoot: root, fetch: reply(200, {}) }), 'list_flows', {});
  assert.deepEqual(fs.readdirSync(root).sort(), ['2026-10-21.jsonl', '2026-10-22.jsonl', 'notes.txt']);
});

// `truora-mcp log <id>`: the person reads a whole entry of their log. What it prints is what the
// agent is not shown, so it goes to a terminal and nowhere else.
const { showEntry } = require('../lib/log-entry.js');
const terminal = (isTTY = true) => { const said = { out: '', err: '' }; return { said, out: { isTTY, write: (written) => { said.out += written; } }, err: { write: (written) => { said.err += written; } } }; };
const entryOf = async (root, date, body, type) => /entry ([0-9a-f]{8})/.exec(text(await tool(
  quiet({ logRoot: root, readKey: () => 'k-123456789', now: () => new Date(date), fetch: reply(200, body, type) }), 'get_flow', { flow_id: FLOW_ID },
)))[1];

test('the log command prints a whole entry to a terminal, whatever day it is from', async () => {
  const root = temp('tr-');
  const secret = { flow_id: FLOW_ID, name: 'Alta', signing_key: 'invented-secret' };
  const old = await entryOf(root, '2026-10-01T12:00:00Z', secret);
  await entryOf(root, '2026-10-09T12:00:00Z', { flow_id: 'other', name: old });
  const { said, out, err } = terminal();
  assert.equal(showEntry({ dir: root, id: old, out, err }), 0);
  const entry = JSON.parse(said.out);
  assert.deepEqual([entry.id, entry.tool, entry.response], [old, 'get_flow', secret]);
  assert.equal(said.err, '');
});

test('the log command names the file kept beside an entry, without the folder it is in', async () => {
  const root = temp('tr-');
  const id = await entryOf(root, '2026-10-01T12:00:00Z', Buffer.from('%PDF-1.4'), 'application/pdf');
  const { said, out, err } = terminal();
  assert.equal(showEntry({ dir: root, id, out, err }), 0);
  assert.deepEqual(JSON.parse(said.out).file, { name: `2026-10-01-${id}.pdf`, type: 'application/pdf', bytes: 8 });
  assert.ok(!said.out.includes(root));
});

test('the log command prints nothing into a pipe or a file, and says why', async () => {
  const root = temp('tr-');
  const id = await entryOf(root, '2026-10-01T12:00:00Z', { flow_id: FLOW_ID });
  const { said, out, err } = terminal(false);
  assert.equal(showEntry({ dir: root, id, out, err }), 1);
  assert.equal(said.out, '');
  assert.match(said.err, /only to a terminal/);
  // The real command, whose output here is a pipe, finds the same entry and keeps it to itself.
  const state = temp('tr-state-');
  fs.renameSync(root, path.join(state, 'truora-mcp'));
  const run = spawnSync(process.execPath, [SERVER, 'log', id], { input: '', encoding: 'utf8', env: { ...withoutTruora, XDG_STATE_HOME: state } });
  assert.deepEqual([run.status, run.stdout], [1, '']);
  assert.match(run.stderr, /only to a terminal/);
});

test('the log command knows only the ids of entries, and never says where the log is', () => {
  const root = temp('tr-');
  fs.writeFileSync(path.join(root, '2026-10-09.jsonl'), '{"id":"0a1b2c3d","tool":"get_flow"}\nnot json 0a1b2c3e\n');
  fs.writeFileSync(path.join(root, 'other.jsonl'), '{"id":"0a1b2c3f"}\n');
  for (const [id, code, error] of [['0a1b2c3d', 0, /^$/], ['0a1b2c3e', 1, /no entry 0a1b2c3e/], ['0a1b2c3f', 1, /no entry/], ['../other', 2, /eight/], [undefined, 2, /eight/]]) {
    const { said, out, err } = terminal();
    assert.equal(showEntry({ dir: root, id, out, err }), code, String(id));
    assert.match(said.err, error);
    assert.ok(!said.err.includes(root));
  }
});

test('nothing in an entry can act on the terminal that shows it', () => {
  const root = temp('tr-');
  const name = 'a\u001b[2Jb\u009b2Jc\u202ed é';
  fs.writeFileSync(path.join(root, '2026-10-09.jsonl'), `${JSON.stringify({ id: '0a1b2c3d', response: { name } })}\n`);
  const { said, out, err } = terminal();
  assert.equal(showEntry({ dir: root, id: '0a1b2c3d', out, err }), 0);
  assert.doesNotMatch(said.out, /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202a-\u202e]/);
  assert.equal(JSON.parse(said.out).response.name, name);
});

test('should Truora echo the key, it is taken out of the answer and of the log', async () => {
  const root = temp('tr-log-');
  const key = 'k-very-secret-123';
  const server = quiet({ readKey: () => key, logRoot: root, fetch: reply(401, { message: `key ${key} is not valid` }) });
  const r = await tool(server, 'list_flows', {});
  assert.ok(!text(r).includes(key));
  assert.ok(!fs.readFileSync(path.join(root, '2026-10-22.jsonl'), 'utf8').includes(key));
});

test('an answer that is not JSON comes back with its status and without its text', async () => {
  const server = quiet({ readKey: () => 'k-123456789', fetch: reply(502, '<html>maria@example.com</html>', 'text/html') });
  const r = await tool(server, 'list_flows', {});
  assert.equal(r.result.isError, true);
  assert.match(text(r), /502/);
  assert.ok(!text(r).includes('maria@example.com'));
});

// What the agent sees of a person's process (lib/response-filter.js). The person, their CURP,
// phone and address are made up, and the IP address is one reserved for documentation.
const RESULT = {
  process_id: PROCESS_ID, flow_id: FLOW_ID, account_id: 'PEGJ800101HDFRNS09', status: 'failure', failure_status: 'declined',
  declined_reason: 'face_not_found', first_name: 'JOSE', last_name: 'PEREZ GONZALEZ', document_number: '1234567890',
  cell_phone: '+525512345678', ip_address: '203.0.113.20', creation_date: '2026-10-21T18:00:00Z',
  devices_info: [{ model: 'iPhone', os: 'iOS' }], metadata: { env: 'prod' }, next: '/v1/processes?start_key=abc',
  validations: [{
    validation_id: 'VLD1', type: 'face-recognition', validation_status: 'failure', front_image: 'https://truora.s3.amazonaws.com/f.jpg',
    details: { date_of_birth: '1980-01-01', face_recognition_validations: { similarity_status: 'failure', confidence_score: 0.4 } },
  }],
  last_finished_step: { step_id: 'IPS1', type: 'face', verification_output: { message: 'Av. Reforma 222' } },
};

test('of a process the agent sees how it went and who it is about, never their CURP, photos, phone, IP or device', async () => {
  const r = await tool(quiet({ readKey: () => 'k-123456789', fetch: reply(200, RESULT) }), 'get_process_result', { process_id: PROCESS_ID });
  const seen = text(r);
  for (const raw of ['PEGJ800101HDFRNS09', '5512345678', '203.0.113.20', 'iPhone', 'f.jpg', '1980-01-01', 'Av. Reforma']) {
    assert.ok(!seen.includes(raw), `${raw} is in the answer`);
  }
  for (const kept of [`"process_id": "${PROCESS_ID}"`, '"account_id": "[curp]"', '"status": "failure"', '"declined_reason": "face_not_found"',
    '"first_name": "JOSE"', '"last_name": "PEREZ GONZALEZ"', '"cell_phone": "******5678"', '"similarity_status": "failure"',
    '"confidence_score": 0.4', '"date_of_birth": "[hidden]"', '"front_image": "[hidden]"', '"verification_output": "[hidden]"',
    '"next": "/v1/processes?start_key=abc"', '"step_id": "IPS1"']) {
    assert.ok(seen.includes(kept), `${kept} is missing from the answer`);
  }
});

test('an account id that is an RFC is masked as one', async () => {
  const r = await tool(quiet({ readKey: () => 'k-123456789', fetch: reply(200, { account_id: 'PEGJ800101AB1' }) }), 'get_process_result', { process_id: PROCESS_ID });
  assert.ok(text(r).includes('"account_id": "[rfc]"'), text(r));
});

// Truora's ids are a prefix and lowercase hex: one whose first characters are digits reads like an
// RFC followed by more letters, and must come out whole. Its hex being lowercase, no id holds a
// CURP, so a CURP glued to lowercase letters is still masked (a later test).
test('an id whose start looks like an RFC is shown whole, and an RFC in a text is still masked', async () => {
  const id = 'IPF123456789abcdef0123456789abcdef0';
  const r = await tool(quiet({ readKey: () => 'k-123456789', fetch: reply(200, { flows: [{ flow_id: id, name: 'Firma', ref_flow_id: id }] }) }), 'list_flows', {});
  assert.ok(text(r).includes(`"flow_id": "${id}"`), text(r));
  assert.ok(text(r).includes(`"ref_flow_id": "${id}"`), text(r));
  const r2 = await tool(quiet({ readKey: () => 'k-123456789', fetch: reply(200, { flows: [{ name: 'Firma de PEGJ800101AB1' }] }) }), 'list_flows', {});
  assert.ok(text(r2).includes('"name": "Firma de [rfc]"'), text(r2));
});

test('configuration is shown whole, links included, except keys, secrets and request headers', async () => {
  const rule = {
    rule_id: RULE_ID, name: 'Webhook prod', status: 'enabled', event_type: 'identity_process',
    condition: '{"==":[{"var":"flow_id"},"IPF1"]}',
    actions: [{ action_id: ACTION_ID, type: 'http_request', config: {
      url: 'https://abc.execute-api.us-east-1.amazonaws.com/prod/truora/webhook', http_method: 'POST',
      headers: 'Authorization=Bearer s3cr3t', body_template: '{{.process.process_id}}',
    } }],
    api_key: 'eyJhbGciOi.secret', webhook_secret: 'whsec_123', enabled: true, retries: 3,
  };
  const r = await tool(quiet({ readKey: () => 'k-123456789', fetch: reply(200, rule) }), 'get_rule', { rule_id: RULE_ID });
  const seen = text(r);
  for (const raw of ['s3cr3t', 'eyJhbGciOi', 'whsec_123']) assert.ok(!seen.includes(raw), `${raw} is in the answer`);
  for (const kept of ['https://abc.execute-api.us-east-1.amazonaws.com/prod/truora/webhook', '"headers": "[hidden]"', '"api_key": "[hidden]"',
    '"body_template": "{{.process.process_id}}"', '"enabled": true', '"retries": 3', '"name": "Webhook prod"']) {
    assert.ok(seen.includes(kept), `${kept} is missing from the answer`);
  }
});

test("a rule's actions show their webhook, type and status, never their signing key", async () => {
  const actions = {
    actions: [{ action_id: ACTION_ID, type: 'http_request', status: 'enabled',
      config: { url: 'https://abc.execute-api.us-east-1.amazonaws.com/prod/truora/webhook', http_method: 'POST', signing_key: 'sk-9f8e7d' } }],
    self: `/v1/bre/rules/${RULE_ID}/actions`,
  };
  const seen = text(await tool(quiet({ readKey: () => 'k-123456789', fetch: reply(200, actions) }), 'list_rule_actions', { rule_id: RULE_ID }));
  assert.ok(!seen.includes('sk-9f8e7d'), 'the signing key is in the answer');
  for (const kept of ['"signing_key": "[hidden]"', '"status": "enabled"', '"http_request"', 'https://abc.execute-api.us-east-1.amazonaws.com/prod/truora/webhook']) {
    assert.ok(seen.includes(kept), `${kept} is missing from the answer`);
  }
});

// Truora makes the key that signs a rule's webhooks. Changing an action may change it, and the
// receiver would then refuse every event: the agent is told whether it did, never what it is. The
// key is in the `config` of its action, both when the actions are read and when one is changed.
const actionWith = (signing_key, id = ACTION_ID) => ({ action_id: id, type: 'http_request', status: 'enabled', config: { url: 'https://hooks.example.com/truora', ...(signing_key === undefined ? {} : { signing_key }) } });
const changedTo = (...of) => ({ action: actionWith(...of) });
const updateAction = async (before, after, over = {}) => {
  const url = `https://api.account.truora.com/v1/bre/rules/${RULE_ID}/actions`;
  const { asked, fetch } = recording({ [`GET ${url}`]: reply(200, { actions: before }), [`PUT ${url}/${ACTION_ID}`]: reply(...after) });
  const logRoot = temp('tr-');
  const r = await tool(await claude({ readKey: () => 'k-123456789', fetch, logRoot, ...over }), 'update_rule_action', { rule_id: RULE_ID, action_id: ACTION_ID, body: { status: 'enabled' } });
  assert.equal(asked.length, 2);
  return { r, logRoot };
};

test('update_rule_action says whether the signing key changed, without showing it', async () => {
  const other = actionWith('sk-of-another', 'ACTother');
  for (const [before, after, said] of [
    [[other, actionWith('sk-invented-1')], [200, changedTo('sk-invented-1')], /The signing_key is the same as before this change\./],
    [[other, actionWith('sk-invented-1')], [200, changedTo('sk-invented-2')], /The signing_key changed.*user's log/s],
    [[actionWith('sk-invented-1')], [200, changedTo(undefined)], /not known whether the signing_key changed: Truora's answer does not bring it/],
    [[actionWith('sk-invented-1')], [200, changedTo('')], /not known whether the signing_key changed: Truora's answer does not bring it/],
    [[actionWith('sk-invented-1')], [200, ''], /not known whether the signing_key changed: Truora's answer does not bring it/],
    // The key of another action says nothing of this one.
    [[actionWith('sk-invented-1')], [200, { actions: [other] }], /not known whether the signing_key changed: Truora's answer does not bring it/],
    [[actionWith(undefined)], [200, changedTo('sk-invented-1')], /not known whether the signing_key changed: the copy from before does not bring it/],
    [[other], [200, changedTo('sk-invented-1')], /not known whether the signing_key changed: the copy from before does not bring it/],
    [[], [200, {}], /not known whether the signing_key changed: neither the copy from before nor Truora's answer brings it/],
  ]) {
    const { r } = await updateAction(before, after);
    assert.equal(r.result.isError, undefined);
    assert.match(text(r), said);
    assert.doesNotMatch(text(r), /sk-/);
  }
});

test('the signing key stays in the log, whole, and an update that failed says nothing of it', async () => {
  const { r, logRoot } = await updateAction([actionWith('sk-invented-1')], [400, { message: 'invalid config' }]);
  assert.equal(r.result.isError, true);
  assert.doesNotMatch(text(r), /signing_key/);
  assert.equal(logLines(logRoot).at(-1).before.response.actions[0].config.signing_key, 'sk-invented-1');
});

test('an error answer is filtered like any other, and its message stays readable', async () => {
  const body = { code: 400, http_code: 400, message: 'invalid flow_id for PEGJ800101HDFRNS09', document_number: '12345' };
  const r = await tool(quiet({ readKey: () => 'k-123456789', fetch: reply(400, body) }), 'get_process_result', { process_id: PROCESS_ID });
  assert.equal(r.result.isError, true);
  assert.match(text(r), /400/);
  assert.ok(text(r).includes('invalid flow_id for [curp]'), text(r));
});

// The arguments each tool takes and requires.
const definitions = async () => (await call(await claude(), 'tools/list')).result.tools;
const answered = (answer, over = {}) => quiet({ readKey: () => 'k-123456789', fetch: reply(200, answer), ...over });

test('every argument a tool requires is one it documents', async () => {
  for (const t of await definitions()) {
    for (const name of t.inputSchema.required) assert.ok(Object.hasOwn(t.inputSchema.properties, name), `${t.name} requires ${name}, which it does not document`);
  }
});

test('a query parameter Truora requires is required here too', async () => {
  const tools = await definitions();
  const requiredOf = (name) => [...tools.find((t) => t.name === name).inputSchema.required].sort();
  assert.deepEqual(requiredOf('get_checks_health'), ['country', 'unixTimestampSeconds', 'unixtimezoneOffsetSeconds']);
  assert.deepEqual(requiredOf('list_check_databases'), ['country']);
  assert.deepEqual(requiredOf('list_whatsapp_outbounds'), ['line']);
  // One path on two hosts, each with its own parameters.
  assert.deepEqual(requiredOf('delete_custom_type'), ['country', 'type']);
  assert.deepEqual(requiredOf('delete_validator_config'), ['validator']);
  // Truora requires country here as well.
  assert.deepEqual(requiredOf('get_document_infographic'), ['country']);
});

test('without a query parameter Truora requires, nothing is sent', async () => {
  const { asked, fetch } = recording();
  const server = quiet({ readKey: () => 'k-123456789', fetch });
  const r = await tool(server, 'get_checks_health', { country: 'MX' });
  assert.equal(r.result.isError, true);
  assert.match(text(r), /unixTimestampSeconds/);
  assert.equal(asked.length, 0);
  await tool(server, 'get_document_infographic', { country: 'MX' });
  assert.deepEqual(asked.map((a) => a.url), ['https://api.validations.truora.com/v1/document-infographic?country=MX']);
});

test('every list whose answer links a next page takes its start_key', async () => {
  const { asked, fetch } = recording();
  const server = quiet({ readKey: () => 'k-123456789', fetch });
  for (const [name, args, url] of [
    ['list_validations', {}, 'https://api.validations.truora.com/v1/validations'],
    ['list_validation_accounts', {}, 'https://api.validations.truora.com/v1/accounts'],
    ['list_account_enrollments', { account_id: 'ACC1' }, 'https://api.validations.truora.com/v1/accounts/ACC1/enrollments'],
    ['list_account_validations', { account_id: 'ACC1' }, 'https://api.validations.truora.com/v1/accounts/ACC1/validations'],
    ['list_continuous_checks', {}, 'https://api.checks.truora.com/v1/continuous-checks'],
    ['list_rules', {}, 'https://api.account.truora.com/v1/bre/rules'],
    ['list_rule_actions', { rule_id: RULE_ID }, `https://api.account.truora.com/v1/bre/rules/${RULE_ID}/actions`],
  ]) {
    const r = await tool(server, name, { ...args, start_key: 'abc' });
    assert.equal(r.result.isError, undefined, `${name}: ${text(r)}`);
    assert.equal(asked.at(-1).url, `${url}?start_key=abc`, name);
  }
});

// Truora's Postman collection calls the batch requests on the account host.
test('the six batch requests go to the account host', () => {
  const batches = OPERATIONS.filter((op) => op.template.startsWith('/v1/batches'));
  assert.equal(batches.length, 6);
  for (const op of batches) assert.equal(op.host, 'account', op.name);
});

test("the older Hooks API, which today's reference does not have, is not offered", () => {
  assert.deepEqual(OPERATIONS.filter((op) => /hook/.test(op.name) || op.template.startsWith('/v1/hooks')).map((op) => op.name), []);
});

for (const [name, args, answer, kept] of [
  ['get_process', { process_id: PROCESS_ID }, {
    current_step_type: 'electronic_signature', current_step_id: 'IPS1', identity_verification_names: ['document_validation'],
    expected_expiration_date: '2026-10-28T00:00:00Z', current_step_data: { retry_status: 'retry' },
  }, ['"current_step_type": "electronic_signature"', '"current_step_id": "IPS1"', '"document_validation"', '"expected_expiration_date": "2026-10-28T00:00:00Z"', '"retry_status": "retry"']],
  ['get_check_variables', { check_id: 'CHK1' }, { check_status: 'completed', variables_status: 'completed' }, ['"check_status": "completed"', '"variables_status": "completed"']],
  ['list_users', {}, { users: [{ role: 'admin', user_status: 'enabled', user_creation_date: '2026-01-01T00:00:00Z' }] },
    ['"role": "admin"', '"user_status": "enabled"', '"user_creation_date": "2026-01-01T00:00:00Z"']],
  ['list_validations', {}, { history: [{ lifecycle_status: 'completed' }], total_count: 1 }, ['"lifecycle_status": "completed"', '"total_count": 1']],
  ['list_continuous_checks', {}, { continuous_checks: [{ continuous_check_id: 'CCK1' }] }, ['"continuous_check_id": "CCK1"']],
  ['list_agent_status', {}, { users: [{ open_conversations: 3 }] }, ['"open_conversations": 3']],
  ['list_checks', {}, { checks: [{ id_score: 1, name_score: 0.9 }] }, ['"id_score": 1', '"name_score": 0.9']],
]) {
  test(`${name} shows the states, steps, roles and scores the agent debugs with`, async () => {
    const seen = text(await tool(answered(answer), name, args));
    for (const shown of kept) assert.ok(seen.includes(shown), `${shown} is missing from ${seen}`);
  });
}

test('the hint of an error is shown', async () => {
  const body = { message: 'Missing Authentication Token', hint: 'The HTTP Method, endpoint or resources may not be supported' };
  const r = await tool(quiet({ readKey: () => 'k-123456789', fetch: reply(403, body) }), 'get_process', { process_id: PROCESS_ID });
  assert.ok(text(r).includes('"hint":"The HTTP Method, endpoint or resources may not be supported"'), text(r));
});

// A key without a permission: Truora says which in its message, and only a change to the key helps.
const LACKS = { code: 403, http_code: 403, message: 'The user does not have permission: identity.processes.delete' };
const KEYS_OWN = [/permission is the key's/, /Truora's dashboard/, /list_permissions with list: "user"/, /[Cc]alling again/];

test('a 403 that names a missing permission says whose it is, where it is changed and that calling again is no use', async () => {
  for (const [name, args] of [['delete_check', { check_id: 'CHK1' }], ['get_flow', { flow_id: FLOW_ID }], ['create_role', { body: { role_name: 'x' } }]]) {
    const r = await tool(await claude({ readKey: () => 'k-123456789', fetch: reply(403, LACKS) }), name, args);
    assert.equal(r.result.isError, true);
    assert.ok(text(r).includes('identity.processes.delete'), text(r));
    for (const said of KEYS_OWN) assert.match(text(r), said);
  }
});

test('a copy that cannot be read for want of a permission says which, and nothing is sent', async () => {
  const { asked, fetch } = recording({ [`GET https://api.account.truora.com/v1/bre/rules/${RULE_ID}`]: reply(403, LACKS) });
  const r = await tool(await claude({ readKey: () => 'k-123456789', fetch }), 'delete_rule', { rule_id: RULE_ID });
  assert.match(text(r), /could not be read first \(Truora answered 403 to get_rule\), so nothing was sent\./);
  assert.ok(text(r).includes('identity.processes.delete'), text(r));
  for (const said of KEYS_OWN) assert.match(text(r), said);
  assert.deepEqual(asked.map(({ method }) => method), ['GET']);
});

test('any other error says nothing of permissions', async () => {
  for (const [status, body] of [[403, { message: 'Missing Authentication Token' }], [403, ''], [403, { message: 'Forbidden' }], [400, { message: 'invalid permission name' }], [401, { message: 'Unauthorized' }], [500, LACKS]]) {
    const r = await tool(await claude({ readKey: () => 'k-123456789', fetch: reply(status, body) }), 'delete_check', { check_id: 'CHK1' });
    assert.equal(r.result.isError, true);
    assert.doesNotMatch(text(r), /list_permissions/, `${status} ${JSON.stringify(body)}`);
  }
});

test('no tool is hidden for want of a permission: the list a key gives of its own is not taken as the whole of them', async () => {
  const server = await claude({ readKey: () => 'k-123456789', fetch: reply(200, { permissions: [] }) });
  await tool(server, 'list_permissions', { list: 'user' });
  assert.equal((await call(server, 'tools/list')).result.tools.length, OPERATIONS.length);
  assert.match(OPERATIONS.find((op) => op.name === 'list_permissions').description, /may leave out/);
});

test('what a background check found stays hidden, its summary too', async () => {
  const seen = text(await tool(answered({ summary: 'JOSE PEREZ GONZALEZ: 2 antecedentes' }), 'get_check_summary', { check_id: 'CHK1' }));
  assert.ok(seen.includes('"summary": "[hidden]"'), seen);
  assert.ok(!seen.includes('JOSE'));
});

test('the credentials of check databases say which databases have one, never the login, password or complements', async () => {
  const answer = {
    credentials: [{
      database_id: 'DB1', database_name: 'RENAPO', country: 'MX', username: 'some-user', password: 'p4ss', complements_for_authentication: ['c0mpl'],
      pwd: 'pw1', clave: 'cl4ve', pin: 4321, fields: [{ name: 'password', value: 'v4lue' }],
    }],
    credential_creatable_databases: [{ database_id: 'DB2', database_name: 'SAT' }],
  };
  const seen = text(await tool(answered(answer), 'list_check_credentials', {}));
  for (const raw of ['some-user', 'p4ss', 'c0mpl', 'pw1', 'cl4ve', '4321', 'v4lue']) assert.ok(!seen.includes(raw), `${raw} is in the answer`);
  for (const kept of ['"database_id": "DB1"', '"database_name": "RENAPO"', '"country": "MX"', '"database_id": "DB2"', '"password": "[hidden]"']) {
    assert.ok(seen.includes(kept), `${kept} is missing from ${seen}`);
  }
  // Shaped otherwise, nothing in the answer shows but the database.
  for (const shape of [{ credentials: { DB1: 'p4ssw0rd-x' } }, { credentials: ['p4ssw0rd-x'] }, { credentials: [{ database_id: 'DB1', secret_answer: { text: 'p4ssw0rd-x' } }] }]) {
    const other = text(await tool(answered(shape), 'list_check_credentials', {}));
    assert.ok(!other.includes('p4ssw0rd-x'), other);
  }
  // Anywhere else, what is named a credential stays hidden whole.
  const other = text(await tool(answered({ credentials: { user: 'u', pass: 'p4ss' } }), 'get_integration', { customer_integration_id: 'CIN1' }));
  assert.ok(other.includes('"credentials": "[hidden]"'), other);
});

test("a list of processes shows each one's own fields, leaves what it nests to get_process, and logs it whole", async () => {
  const root = temp('tr-log-');
  const answer = {
    identity_processes: [{
      process_id: PROCESS_ID, flow_id: FLOW_ID, status: 'success', identity_verification_names: ['document_validation'],
      steps: [{ step_id: 'IPS1', status: 'success' }], variables: { start: {} },
    }],
    self: '/v1/processes?size=20', next: '/v1/processes?size=20&start_key=abc',
  };
  const seen = text(await tool(answered(answer, { logRoot: root }), 'list_processes', {}));
  for (const kept of [`"process_id": "${PROCESS_ID}"`, '"status": "success"', '"document_validation"', '"steps": "[in get_process]"',
    '"variables": "[in get_process]"', '"next": "/v1/processes?size=20&start_key=abc"']) {
    assert.ok(seen.includes(kept), `${kept} is missing from ${seen}`);
  }
  assert.ok(!seen.includes('IPS1'));
  assert.deepEqual(logLines(root)[0].response, answer);
});

test('a list that leaves what it nests to a read says which, and that read exists', async () => {
  const tools = await definitions();
  for (const [list, item] of [['list_processes', 'get_process'], ['list_checks', 'get_check'], ['list_continuous_checks', 'get_continuous_check'], ['list_flows', 'get_flow']]) {
    assert.ok(tools.find((t) => t.name === list).description.includes(`[in ${item}]`), list);
    assert.ok(tools.some((t) => t.name === item), item);
  }
  for (const op of OPERATIONS.filter((candidate) => candidate.item)) {
    assert.equal(op.method, 'GET', `${op.name} lists, so it must be a read`);
    assert.ok(OPERATIONS.some((candidate) => candidate.name === op.item && candidate.method === 'GET'), `${op.name} leaves its items to ${op.item}, which is not a read`);
  }
});

test('a number under a secret key is hidden like any other value; a flag saying whether something is secret is not', async () => {
  const seen = text(await tool(answered({ api_key: 12345678, retries: 3, envs: [{ name: 'TOKEN', secret: true }] }), 'get_rule', { rule_id: RULE_ID }));
  for (const kept of ['"api_key": "[hidden]"', '"retries": 3', '"secret": true']) assert.ok(seen.includes(kept), `${kept} is missing from ${seen}`);
  assert.ok(!seen.includes('12345678'));
});

test('where a phone may sit under another name (the source of a chat event), it is not shown', async () => {
  const seen = text(await tool(answered({ activities: [{ source: '+5215512345678', type: 'message' }] }), 'list_chat_activities', { chat_id: 'CHT1' }));
  assert.ok(!seen.includes('5512345678'), seen);
});

test('a write whose body says [in review] is sent: only [in get_…] is the mark of a list', async () => {
  const truora = recording();
  const server = await claude({ readKey: () => 'k-123456789', fetch: truora.fetch });
  const r = await tool(server, 'update_contact', { contact_id: 'CON1', body: { note: '[in review]' } });
  assert.equal(r.result.isError, undefined, text(r));
  assert.deepEqual(truora.asked.map((a) => a.method), ['GET', 'PUT']);
});

test('a CURP or an RFC glued to a lowercase word is masked; a Truora id is not', async () => {
  const names = ['curpPEGJ800101HDFRNS09', 'PEGJ800101HDFRNS09ine.pdf', 'rfcPEGJ800101AB1'];
  const seen = text(await tool(answered({ flows: names.map((name) => ({ flow_id: 'IPF123456789abcdef0123456789abcdef0', name })) }), 'list_flows', {}));
  for (const name of ['"name": "curp[curp]"', '"name": "[curp]ine.pdf"', '"name": "rfc[rfc]"', '"flow_id": "IPF123456789abcdef0123456789abcdef0"']) {
    assert.ok(seen.includes(name), `${name} is missing from ${seen}`);
  }
});

// ── The real command, and the files that publish it ─────────────────────────────────────────
test('the real command, with no TRUORA_API_KEY and no Keychain item: it says how to set the key, sends nothing, writes nothing', () => {
  const home = temp('tr-home-');
  const cwd = temp('tr-cwd-');
  const bin = temp('tr-bin-');
  // On macOS the Keychain is asked, and this stand-in answers that the item is not there.
  fs.writeFileSync(path.join(bin, 'security'), '#!/bin/sh\necho "The specified item could not be found in the keychain." >&2\nexit 44\n', { mode: 0o755 });
  const input = `${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_flows', arguments: {} } })}\n`;
  const run = spawnSync(process.execPath, [SERVER], {
    cwd, input, encoding: 'utf8', env: { ...withoutTruora, HOME: home, XDG_STATE_HOME: path.join(home, 'state'), PATH: `${bin}${path.delimiter}${process.env.PATH}` },
  });
  const [answer] = run.stdout.trim().split('\n').map((line) => JSON.parse(line));
  assert.equal(answer.result.isError, true);
  assert.match(answer.result.content[0].text, /TRUORA_API_KEY/);
  assert.match(answer.result.content[0].text, /security add-generic-password -s truora-mcp/);
  assert.equal(run.stderr, '');
  assert.deepEqual(fs.readdirSync(home), []);
  assert.deepEqual(fs.readdirSync(cwd), []);
});

// The MCP Registry lists the server from server.json and proves the npm package is its own by
// the mcpName in package.json; both follow each release.
test('server.json describes this package, at its version, with its three variables', () => {
  const server = JSON.parse(fs.readFileSync(path.join(ROOT, 'server.json'), 'utf8'));
  assert.match(server.$schema, /^https:\/\/static\.modelcontextprotocol\.io\/schemas\/\d{4}-\d{2}-\d{2}\/server\.schema\.json$/);
  assert.equal(server.name, PACKAGE.mcpName);
  assert.match(server.name, /^[a-zA-Z0-9.-]+\/[a-zA-Z0-9._-]+$/);
  assert.ok(server.description.length >= 1 && server.description.length <= 100, `description is ${server.description.length} characters`);
  assert.ok(server.title.length <= 100);
  assert.equal(server.repository.source, 'github');
  assert.equal(`git+${server.repository.url}.git`, PACKAGE.repository.url);
  assert.equal(server.packages.length, 1);
  const [entry] = server.packages;
  assert.deepEqual([entry.registryType, entry.identifier, entry.version, entry.transport.type], ['npm', PACKAGE.name, PACKAGE.version, 'stdio']);
  assert.equal(entry.packageArguments, undefined, 'the server takes no argument');
  assert.deepEqual(entry.environmentVariables.map((variable) => [variable.name, variable.isSecret, variable.isRequired]),
    [['TRUORA_API_KEY', true, false], ['TRUORA_ALLOW_WRITES', false, false], ['TRUORA_APPROVAL', false, false]]);
});

test('package.json: the name, the command, the files, Node 22, no dependencies, and the tests', () => {
  assert.equal(PACKAGE.name, 'truora-mcp');
  assert.match(PACKAGE.description, /^Unofficial /);
  assert.match(PACKAGE.mcpName, /^io\.github\.[^/]+\/truora-mcp$/);
  assert.match(PACKAGE.repository.url, /^git\+https:\/\/github\.com\/[^/]+\/truora-mcp\.git$/);
  assert.equal(PACKAGE.mcpName.split('/')[0].slice('io.github.'.length), PACKAGE.repository.url.split('/')[3]);
  assert.equal(PACKAGE.license, 'MIT');
  assert.deepEqual(PACKAGE.bin, { 'truora-mcp': 'bin/truora-mcp.js' });
  assert.deepEqual(PACKAGE.files, ['bin/', 'lib/', 'skills/', 'examples/']);
  assert.deepEqual(PACKAGE.engines, { node: '>=22' });
  for (const field of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']) assert.equal(PACKAGE[field], undefined, field);
  assert.match(PACKAGE.scripts.test, /^node --test /);
  // npm makes the command executable when it installs it; the line that names Node is what it needs.
  assert.ok(fs.readFileSync(SERVER, 'utf8').startsWith('#!/usr/bin/env node\n'));
});

test('glama.json names as maintainer the owner of the repository', () => {
  const glama = JSON.parse(fs.readFileSync(path.join(ROOT, 'glama.json'), 'utf8'));
  assert.deepEqual(glama.maintainers, [PACKAGE.repository.url.split('/')[3]]);
});

// The README sums the tools up by area, from the route each one asks.
const AREAS = [
  ['Flows', (op) => /^\/v1\/(flows|flow-test-cases)\b/.test(op.template)],
  ['Identity processes', (op) => /^\/v1\/(processes|web-integration|api-keys)\b/.test(op.template)],
  ['Background checks', (op) => op.host === 'checks' || op.template.startsWith('/v1/batches')],
  ['Account', (op) => op.host === 'account'],
  ['WhatsApp', (op) => op.template.startsWith('/v1/whatsapp')],
  ['Catalogs', (op) => op.template.startsWith('/v1/engagement/catalogs')],
  ['Chats and agents', (op) => op.template.startsWith('/v1/engagement')],
  ['Contacts', (op) => op.template.startsWith('/v1/contact')],
  ['Customers', (op) => op.template.startsWith('/v1/customers')],
  ['Validator Suite', (op) => op.host === 'validations'],
];
test("the README's table of tools by area agrees with the table of operations", () => {
  const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
  const counts = new Map([...AREAS.map(([area]) => [area, [0, 0]]), ["This server's own", [0, LOCAL_WRITES.length]]]);
  for (const op of OPERATIONS) {
    const found = AREAS.find(([, holds]) => holds(op));
    assert.ok(found, `${op.name} is in no area`);
    counts.get(found[0])[op.method === 'GET' ? 0 : 1] += 1;
  }
  for (const [area, [reads, writes]] of counts) {
    const row = readme.split('\n').find((line) => line.startsWith(`| ${area} |`));
    assert.ok(row, `the README has no row for ${area}`);
    const cells = row.split('|').map((cell) => cell.trim());
    assert.deepEqual([Number(cells[2]), Number(cells[3])], [reads, writes], area);
  }
  const total = readme.split('\n').find((line) => line.startsWith('| **Total** |'));
  assert.ok(total, 'the README has no total row');
  assert.deepEqual(total.split('|').slice(2, 4).map((cell) => Number(cell.replace(/\*/g, '').trim())), [84, 94]);
  assert.match(readme, /\*\*178 tools\*\*/);
});

// What is published names no person and no folder of one computer.
test('the published files, server.json and glama.json name neither the copyright holder nor a home folder', () => {
  const files = [
    SERVER, ...['lib', 'skills', 'evals'].flatMap((folder) => fs.readdirSync(path.join(ROOT, folder), { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile()).map((entry) => path.join(entry.parentPath, entry.name))),
    path.join(ROOT, 'examples', 'claude-settings.json'), path.join(ROOT, 'examples', 'claude-settings-plugin.json'),
    path.join(ROOT, 'examples', 'cursor-sandbox.json'), path.join(ROOT, '.claude-plugin', 'plugin.json'), path.join(ROOT, '.claude-plugin', 'marketplace.json'),
    path.join(ROOT, '.cursor-plugin', 'plugin.json'), path.join(ROOT, 'mcp.json'),
    path.join(ROOT, 'README.md'), path.join(ROOT, 'package.json'),
    path.join(ROOT, 'server.json'), path.join(ROOT, 'glama.json'),
    // Not published on npm, but public in the repository.
    __filename, path.join(ROOT, '.github', 'workflows', 'publish.yml'), path.join(ROOT, '.github', 'workflows', 'test.yml'),
    path.join(ROOT, '.github', 'workflows', 'evals.yml'), path.join(__dirname, 'evals.test.js'),
  ];
  // The names come from LICENSE, the one file that carries them. Each must not start a word,
  // so that a handle built from them is caught too.
  const holder = fs.readFileSync(path.join(ROOT, 'LICENSE'), 'utf8').match(/^Copyright \(c\) \d{4} (.+)$/m)[1];
  const names = holder.split(/\s+/).filter((word) => word.length > 2);
  assert.ok(names.length > 0, 'LICENSE names no copyright holder');
  for (const file of files) {
    const content = fs.readFileSync(file, 'utf8');
    for (const name of names) assert.doesNotMatch(content, new RegExp(`\\b${name}`, 'i'), file);
    assert.doesNotMatch(content, /\/User[s]\//, file);
  }
});

test('the README points to zapsign-mcp, the server for ZapSign', () => {
  assert.ok(fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8').includes('(https://github.com/blancruzj/zapsign-mcp)'));
});

// Clients other than Claude Code that can show the user a form (MCP elicitation): with writes on,
// before each write the server sends one, and only an accepted form with its box ticked lets the
// write go. With writes off, nothing changes: no write is offered or sent.
// Long enough for what comes before a form: the read that gives the name of what it is about.
const settle = async () => { for (let i = 0; i < 25; i += 1) await new Promise((resolve) => { setImmediate(resolve); }); };
// What changes something at Truora, among what was asked: all but the reads.
const changes = (asked) => asked.filter((line) => !line.startsWith('GET '));
const formClient = async (over = {}, { capabilities = { elicitation: {} }, protocolVersion = '2025-06-18', name = 'Visual Studio Code' } = {}) => {
  const out = [];
  const asked = [];
  const server = quiet({
    allowWrites: true,
    readKey: () => 'k-123456789',
    toClient: (message) => out.push(message),
    fetch: async (url, init) => { asked.push(`${init.method} ${url}`); return reply(200, init.method === 'GET' ? { rule_id: RULE_ID, name: 'Webhook prod' } : { ok: true })(); },
    ...over,
  });
  await call(server, 'initialize', { protocolVersion, capabilities, clientInfo: { name, version: '1' } });
  return { server, out, asked };
};
const forms = (out) => out.filter((message) => message.method === 'elicitation/create');
const answer = (server, form, result) => server.handle({ jsonrpc: '2.0', id: form.id, result });
const CHECK_ID = 'CHK0123456789abcdef0123456789abcd';

test('with writes on, a client that can show a form is offered every write', async () => {
  const { server } = await formClient();
  assert.equal((await call(server, 'tools/list')).result.tools.length, EVERY);
});

test('with writes off, a client that can show a form is offered the reads only, and a write is refused without a form', async () => {
  const { server, out } = await formClient({ allowWrites: false });
  assert.equal((await call(server, 'tools/list')).result.tools.length, READS.length);
  const r = await tool(server, 'delete_check', { check_id: CHECK_ID });
  assert.match(text(r), /writes are off/);
  assert.deepEqual(forms(out), []);
});

for (const [why, options] of [
  ['declares elicitation for links only', { capabilities: { elicitation: { url: {} } } }],
  ['speaks a protocol older than elicitation', { protocolVersion: '2025-03-26' }],
  ['declares no elicitation', { capabilities: {} }],
]) {
  test(`with writes on, a client that ${why} is offered the reads only`, async () => {
    const { server, out } = await formClient({}, options);
    assert.equal((await call(server, 'tools/list')).result.tools.length, READS.length);
    const r = await tool(server, 'delete_check', { check_id: CHECK_ID });
    assert.equal(r.result.isError, true);
    assert.deepEqual(forms(out), []);
  });
}

test('a write waits for its form: nothing leaves until the user ticks the box and accepts', async () => {
  const { server, out, asked } = await formClient();
  const pending = tool(server, 'delete_check', { check_id: CHECK_ID });
  await settle();
  const [form] = forms(out);
  assert.ok(form, 'no form was sent');
  assert.deepEqual(changes(asked), [], 'something left before the user answered');
  assert.match(form.params.message, /^Send delete_check to Truora, on your live account\? DESTRUCTIVE\.\n/);
  assert.match(form.params.message, /\nCheck "Webhook prod"/);
  assert.deepEqual(form.params.requestedSchema.required, ['confirm']);
  assert.equal(form.params.requestedSchema.properties.confirm.type, 'boolean');
  // A client that fills the field in for you (VS Code shows Yes/No) starts at No, so submitting
  // the form unchanged sends nothing.
  assert.equal(form.params.requestedSchema.properties.confirm.default, false);
  await answer(server, form, { action: 'accept', content: { confirm: true } });
  const r = await pending;
  assert.equal(r.result.isError, undefined);
  assert.deepEqual(changes(asked), [`DELETE https://api.checks.truora.com/v1/checks/${CHECK_ID}`]);
});

test('the form comes before the copy a change keeps; approved, the copy is still taken first', async () => {
  const logRoot = temp('tr-');
  const declined = await formClient({ logRoot });
  const first = tool(declined.server, 'delete_rule', { rule_id: RULE_ID });
  await settle();
  await answer(declined.server, forms(declined.out)[0], { action: 'decline' });
  assert.equal((await first).result.isError, true);
  assert.deepEqual(declined.asked, [`GET https://api.account.truora.com/v1/bre/rules/${RULE_ID}`], 'only the name is read for the form');
  assert.deepEqual(fs.readdirSync(logRoot), []);
  const approved = await formClient();
  const second = tool(approved.server, 'delete_rule', { rule_id: RULE_ID });
  await settle();
  await answer(approved.server, forms(approved.out)[0], { action: 'accept', content: { confirm: true } });
  assert.equal((await second).result.isError, undefined);
  assert.deepEqual(approved.asked.map((line) => line.split(' ')[0]), ['GET', 'GET', 'DELETE']);
});

for (const [why, result, said] of [
  ['the user declines', { action: 'decline' }, /the user declined it/],
  ['the user closes the form', { action: 'cancel' }, /the user closed its form/],
  ['the user accepts without ticking the box', { action: 'accept', content: { confirm: false } }, /without ticking the box/],
  ['the box holds text instead of true', { action: 'accept', content: { confirm: 'true' } }, /without ticking the box/],
]) {
  test(`when ${why}, nothing is sent and the agent is told`, async () => {
    const { server, out, asked } = await formClient();
    const pending = tool(server, 'delete_check', { check_id: CHECK_ID });
    await settle();
    await answer(server, forms(out)[0], result);
    const r = await pending;
    assert.equal(r.result.isError, true);
    assert.match(text(r), said);
    assert.match(text(r), /nothing was sent/);
    assert.deepEqual(changes(asked), []);
  });
}

test('when the client answers the form with an error, or nobody answers in time, nothing is sent', async () => {
  const failing = await formClient();
  const first = tool(failing.server, 'delete_check', { check_id: CHECK_ID });
  await settle();
  await failing.server.handle({ jsonrpc: '2.0', id: forms(failing.out)[0].id, error: { code: -32602, message: 'unsupported' } });
  assert.match(text(await first), /could not show its form \(unsupported\)/);
  const silent = await formClient({ approvalMs: 20 });
  assert.match(text(await tool(silent.server, 'delete_check', { check_id: CHECK_ID })), /did not answer its form/);
  await answer(silent.server, forms(silent.out)[0], { action: 'accept', content: { confirm: true } });
  await settle();
  assert.deepEqual(changes([...failing.asked, ...silent.asked]), []);
});

test('a call the client cancels drops its form: an accept that comes after sends nothing', async () => {
  const { server, out, asked } = await formClient();
  const pending = server.handle({ jsonrpc: '2.0', id: 41, method: 'tools/call', params: { name: 'delete_check', arguments: { check_id: CHECK_ID } } });
  await settle();
  assert.equal(await server.handle({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 41 } }), null);
  assert.match(text(await pending), /the call was cancelled/);
  await answer(server, forms(out)[0], { action: 'accept', content: { confirm: true } });
  await settle();
  assert.deepEqual(changes(asked), []);
});

test('while the form waits, the client hears progress on the token of its call, and no more once answered', async () => {
  const { server, out } = await formClient({ progressMs: 5 });
  const pending = call(server, 'tools/call', { name: 'delete_check', arguments: { check_id: CHECK_ID }, _meta: { progressToken: 7 } });
  await new Promise((resolve) => setTimeout(resolve, 40));
  const ticks = out.filter((message) => message.method === 'notifications/progress');
  assert.ok(ticks.length >= 2, `${ticks.length} progress notifications`);
  assert.ok(ticks.every((tick) => tick.params.progressToken === 7));
  assert.deepEqual(ticks.map((tick) => tick.params.progress), ticks.map((tick, index) => index + 1));
  await answer(server, forms(out)[0], { action: 'decline' });
  await pending;
  const count = out.length;
  await new Promise((resolve) => setTimeout(resolve, 25));
  assert.equal(out.length, count);
});

test('an answer to a request this server never sent is dropped without a reply', async () => {
  const { server } = await formClient();
  assert.equal(await server.handle({ jsonrpc: '2.0', id: 'nobody', result: { action: 'accept', content: { confirm: true } } }), null);
});

test('the real command, writes on, sends the form on its output and acts on the answer from its input', async () => {
  const { spawn } = require('node:child_process');
  const root = temp('tr-real-');
  const child = spawn(process.execPath, [SERVER], {
    env: { ...withoutTruora, XDG_STATE_HOME: root, TRUORA_API_KEY: 'k-not-a-real-key', TRUORA_ALLOW_WRITES: '1' }, stdio: ['pipe', 'pipe', 'ignore'],
  });
  const lines = [];
  let buffered = '';
  // Waits for a line of the server's output, for 5 seconds at most.
  const seen = (check) => new Promise((resolve, reject) => {
    const until = Date.now() + 5000;
    const look = () => {
      const found = lines.find(check);
      if (found) resolve(found);
      else if (Date.now() > until) { child.kill(); reject(new Error('the server did not write the line expected')); }
      else setTimeout(look, 5);
    };
    look();
  });
  child.stdout.on('data', (chunk) => {
    buffered += chunk;
    let at;
    while ((at = buffered.indexOf('\n')) >= 0) { lines.push(JSON.parse(buffered.slice(0, at))); buffered = buffered.slice(at + 1); }
  });
  const write = (message) => child.stdin.write(`${JSON.stringify(message)}\n`);
  write({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: { elicitation: {} }, clientInfo: { name: 'Cursor', version: '1' } } });
  await seen((line) => line.id === 1);
  // Declined, and about nothing that has a name to read, so nothing goes to Truora: the test never
  // reaches the network.
  write({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'create_check', arguments: { body: { country: 'MX' } } } });
  const form = await seen((line) => line.method === 'elicitation/create');
  write({ jsonrpc: '2.0', id: form.id, result: { action: 'decline' } });
  const done = await seen((line) => line.id === 2);
  assert.match(done.result.content[0].text, /the user declined it, so nothing was sent/);
  assert.deepEqual(fs.readdirSync(root), []);
  child.stdin.end();
  await new Promise((resolve) => child.on('close', resolve));
});

// Cursor's sandbox file (~/.cursor/sandbox.json): the agent asks before reading outside the
// project, and its sandboxed commands cannot reach the hosts that the Claude Code example closes.
test('the Cursor example keeps reads in the project and denies the hosts the Claude Code example denies', () => {
  const cursor = JSON.parse(fs.readFileSync(path.join(ROOT, 'examples', 'cursor-sandbox.json'), 'utf8'));
  assert.equal(cursor.readBoundary, 'workspace');
  assert.deepEqual(cursor.networkPolicy.deny, EXAMPLES[0].settings.sandbox.network.deniedDomains);
  assert.deepEqual(Object.keys(cursor).sort(), ['networkPolicy', 'readBoundary']);
});

// The modern protocol (2026-07-28): there is no initialize. Each request says its version, its
// capabilities and its client in _meta, every result says what it is and who answered, and a
// write's form comes back as the call's result; the client calls again with the user's answer.
const MODERN = '2026-07-28';
const modernMeta = ({ capabilities = { elicitation: { form: {} } }, name = 'Visual Studio Code', version = MODERN } = {}) => ({
  'io.modelcontextprotocol/protocolVersion': version,
  'io.modelcontextprotocol/clientCapabilities': capabilities,
  ...(name === null ? {} : { 'io.modelcontextprotocol/clientInfo': { name, version: '1' } }),
});
const modernCall = (server, method, params = {}, meta = {}, id = 1) => call(server, method, { ...params, _meta: modernMeta(meta) }, id);
const modernTool = (server, name, args, extra = {}, meta = {}, id = 1) => modernCall(server, 'tools/call', { name, arguments: args, ...extra }, meta, id);
const modernServer = (over = {}) => {
  const asked = [];
  const out = [];
  const server = quiet({
    allowWrites: true,
    readKey: () => 'k-123456789',
    toClient: (message) => out.push(message),
    fetch: async (url, init) => { asked.push(`${init.method} ${url}`); return reply(200, init.method === 'GET' ? { rule_id: RULE_ID, name: 'Webhook prod' } : { ok: true })(); },
    ...over,
  });
  return { server, asked, out };
};
const SERVER_INFO = 'io.modelcontextprotocol/serverInfo';
const confirmOf = (r) => r.result.inputRequests.confirm;
const approve = { confirm: { action: 'accept', content: { confirm: true } } };
const DELETE_CHECK = `DELETE https://api.checks.truora.com/v1/checks/${CHECK_ID}`;

test('server/discover says what the server speaks, with or without initialize, in either era', async () => {
  for (const params of [{}, { _meta: modernMeta() }, { _meta: modernMeta({ version: '2099-01-01' }) }]) {
    const r = await call(quiet(), 'server/discover', params);
    assert.equal(r.result.resultType, 'complete');
    assert.deepEqual(r.result.supportedVersions, [MODERN]);
    assert.deepEqual(r.result.capabilities, {
      tools: {}, resources: {}, extensions: { 'io.modelcontextprotocol/skills': {}, 'io.modelcontextprotocol/tasks': {} },
    });
    assert.deepEqual(r.result._meta[SERVER_INFO], { name: 'truora-mcp', version: PACKAGE.version });
    assert.ok(Number.isInteger(r.result.ttlMs) && r.result.ttlMs >= 0);
    assert.equal(r.result.cacheScope, 'public');
  }
  const legacy = await claude();
  assert.deepEqual((await call(legacy, 'server/discover')).result.supportedVersions, [MODERN]);
});

test('a modern request in a version it does not speak gets UnsupportedProtocolVersion and sends nothing', async () => {
  const r = await modernTool(quiet({ allowWrites: true }), 'delete_check', { check_id: CHECK_ID }, {}, { version: '2099-01-01' });
  assert.deepEqual(r.error, { code: -32022, message: 'Unsupported protocol version', data: { supported: [MODERN], requested: '2099-01-01' } });
});

test('a modern request without its capabilities is invalid', async () => {
  const meta = modernMeta();
  delete meta['io.modelcontextprotocol/clientCapabilities'];
  const r = await call(quiet(), 'tools/list', { _meta: meta });
  assert.equal(r.error.code, -32602);
  assert.match(r.error.message, /clientCapabilities/);
});

test('a modern list needs no initialize, says it is complete, how long to keep it, and who answered', async () => {
  const r = await modernCall(quiet({ allowWrites: true }), 'tools/list');
  assert.equal(r.result.resultType, 'complete');
  assert.equal(r.result.tools.length, EVERY);
  assert.ok(Number.isInteger(r.result.ttlMs) && r.result.ttlMs > 0);
  assert.equal(r.result.cacheScope, 'private');
  assert.equal(r.result._meta[SERVER_INFO].name, 'truora-mcp');
});

test('a modern list offers what the client can approve, with writes on, in the order the legacy list has', async () => {
  const names = async (meta, over = { allowWrites: true }) => (await modernCall(quiet(over), 'tools/list', {}, meta)).result.tools.map((row) => row.name);
  const legacy = (await call((await formClient()).server, 'tools/list')).result.tools.map((row) => row.name);
  const reads = READS.map((op) => op.name).sort((a, b) => legacy.indexOf(a) - legacy.indexOf(b));
  assert.deepEqual(await names({}), legacy);
  assert.deepEqual(await names({ capabilities: { elicitation: {} } }), legacy);
  assert.deepEqual(await names({ capabilities: {}, name: 'claude-code' }), legacy.filter((name) => !LOCAL_WRITES.includes(name)));
  assert.deepEqual(await names({ capabilities: {} }), reads);
  assert.deepEqual(await names({ capabilities: { elicitation: { url: {} } } }), reads);
  assert.deepEqual(await names({ capabilities: { elicitation: {} }, name: null }), legacy);
  assert.deepEqual(await names({}, {}), reads);
  assert.deepEqual(await names({ name: 'claude-code' }, {}), reads);
});

test('the legacy results stay as they were: no resultType and no serverInfo in _meta', async () => {
  const r = await call(await claude(), 'tools/list');
  assert.equal(r.result.resultType, undefined);
  assert.equal(r.result._meta, undefined);
});

test('ping and initialize are not modern methods', async () => {
  assert.equal((await modernCall(quiet(), 'ping')).error.code, -32601);
  assert.equal((await modernCall(quiet(), 'initialize', { protocolVersion: MODERN, capabilities: {} })).error.code, -32601);
});

test('with writes on, a modern client that can approve nothing is told which capability a write needs, and nothing is sent', async () => {
  const r = await modernTool(quiet({ allowWrites: true }), 'delete_check', { check_id: CHECK_ID }, {}, { capabilities: {} });
  assert.equal(r.error.code, -32021);
  assert.deepEqual(r.error.data, { requiredCapabilities: { elicitation: { form: {} } } });
});

test('with writes off, a modern write is refused as a tool error without a form', async () => {
  const r = await modernTool(quiet(), 'delete_check', { check_id: CHECK_ID });
  assert.equal(r.result.resultType, 'complete');
  assert.equal(r.result.isError, true);
  assert.match(text(r), /writes are off/);
});

test('a modern write answers with its form and sends nothing, not even a request to the client', async () => {
  const { server, asked, out } = modernServer();
  const r = await modernTool(server, 'delete_check', { check_id: CHECK_ID });
  assert.equal(r.result.resultType, 'input_required');
  assert.equal(r.result._meta[SERVER_INFO].name, 'truora-mcp');
  assert.equal(typeof r.result.requestState, 'string');
  const form = confirmOf(r);
  assert.equal(form.method, 'elicitation/create');
  assert.equal(form.params.mode, 'form');
  assert.match(form.params.message, /^Send delete_check to Truora, on your live account\? DESTRUCTIVE\.\n/);
  assert.match(form.params.message, /\nCheck "Webhook prod"/);
  assert.deepEqual(form.params.requestedSchema.required, ['confirm']);
  assert.equal(form.params.requestedSchema.properties.confirm.type, 'boolean');
  assert.equal(form.params.requestedSchema.properties.confirm.default, false);
  assert.equal(r.result.ttlMs, undefined);
  assert.deepEqual(changes(asked), []);
  assert.deepEqual(out, []);
});

test('called again with Yes and its state, the write goes once', async () => {
  const { server, asked } = modernServer();
  const args = { check_id: CHECK_ID };
  const first = await modernTool(server, 'delete_check', args);
  const r = await modernTool(server, 'delete_check', args, { inputResponses: approve, requestState: first.result.requestState }, {}, 2);
  assert.equal(r.result.resultType, 'complete');
  assert.equal(r.result.isError, undefined);
  assert.deepEqual(changes(asked), [DELETE_CHECK]);
});

test('the same arguments in another order are the same call', async () => {
  const { server, asked } = modernServer();
  const first = await modernTool(server, 'update_rule', { rule_id: RULE_ID, body: { name: 'x', tags: { a: 1, b: 2 } } });
  const r = await modernTool(server, 'update_rule', { body: { tags: { b: 2, a: 1 }, name: 'x' }, rule_id: RULE_ID }, { inputResponses: approve, requestState: first.result.requestState }, {}, 2);
  assert.equal(r.result.isError, undefined, text(r));
  assert.deepEqual(asked.map((line) => line.split(' ')[0]), ['GET', 'GET', 'PUT']);
});

for (const [why, response, said] of [
  ['the user declines', { action: 'decline' }, /the user declined it/],
  ['the user closes the form', { action: 'cancel' }, /the user closed its form/],
  ['the user answers No', { action: 'accept', content: { confirm: false } }, /without ticking the box/],
  ['the user accepts an empty form', { action: 'accept' }, /without ticking the box/],
  ['the answer holds text instead of true', { action: 'accept', content: { confirm: 'true' } }, /without ticking the box/],
]) {
  test(`modern: when ${why}, nothing is sent and the agent is told`, async () => {
    const { server, asked } = modernServer();
    const args = { check_id: CHECK_ID };
    const first = await modernTool(server, 'delete_check', args);
    const r = await modernTool(server, 'delete_check', args, { inputResponses: { confirm: response }, requestState: first.result.requestState }, {}, 2);
    assert.equal(r.result.resultType, 'complete');
    assert.equal(r.result.isError, true);
    assert.match(text(r), said);
    assert.match(text(r), /nothing was sent/);
    assert.deepEqual(changes(asked), []);
  });
}

test('an approval is good for one call only: used again, nothing more is sent', async () => {
  const { server, asked } = modernServer();
  const args = { check_id: CHECK_ID };
  const { requestState } = (await modernTool(server, 'delete_check', args)).result;
  await modernTool(server, 'delete_check', args, { inputResponses: approve, requestState }, {}, 2);
  const again = await modernTool(server, 'delete_check', args, { inputResponses: approve, requestState }, {}, 3);
  assert.equal(again.result.isError, true);
  assert.match(text(again), /already used once/);
  assert.deepEqual(changes(asked), [DELETE_CHECK]);
});

test('an approval for other arguments, another tool, a forged one or one from another process sends nothing', async () => {
  const { server, asked } = modernServer();
  const args = { check_id: CHECK_ID };
  const { requestState } = (await modernTool(server, 'delete_check', args)).result;
  const forged = `${requestState.slice(0, -1)}${requestState.endsWith('A') ? 'B' : 'A'}`;
  const otherState = (await modernTool(modernServer().server, 'delete_check', args)).result.requestState;
  for (const [name, callArgs, state, said] of [
    ['delete_check', { check_id: 'CHKffffffffffffffffffffffffffffffff' }, requestState, /another call/],
    ['delete_rule', { rule_id: RULE_ID }, requestState, /another call/],
    ['delete_check', args, forged, /does not come from this server/],
    ['delete_check', args, 'not-a-state', /does not come from this server/],
    ['delete_check', args, 42, /does not come from this server/],
    ['delete_check', args, otherState, /does not come from this server/],
  ]) {
    const r = await modernTool(server, name, callArgs, { inputResponses: approve, requestState: state }, {}, 2);
    assert.equal(r.result.isError, true, said.source);
    assert.match(text(r), said);
  }
  assert.deepEqual(changes(asked), []);
});

test('an approval older than the form may wait sends nothing', async () => {
  let time = Date.parse('2026-12-28T12:00:00Z');
  const { server, asked } = modernServer({ now: () => new Date(time) });
  const args = { check_id: CHECK_ID };
  const { requestState } = (await modernTool(server, 'delete_check', args)).result;
  time += 10 * 60 * 1000 + 1;
  const r = await modernTool(server, 'delete_check', args, { inputResponses: approve, requestState }, {}, 2);
  assert.match(text(r), /older than 10 minutes/);
  assert.deepEqual(changes(asked), []);
});

test('called again without the answer, the form is asked for again and nothing is sent', async () => {
  const { server, asked } = modernServer();
  const args = { check_id: CHECK_ID };
  const { requestState } = (await modernTool(server, 'delete_check', args)).result;
  const r = await modernTool(server, 'delete_check', args, { requestState }, {}, 2);
  assert.equal(r.result.resultType, 'input_required');
  assert.notEqual(r.result.requestState, requestState);
  const missing = await modernTool(server, 'delete_check', args, { inputResponses: {} }, {}, 3);
  assert.equal(missing.result.resultType, 'input_required');
  assert.deepEqual(changes(asked), []);
});

test('modern: the form comes before the copy a change keeps, and an approved change still keeps it', async () => {
  const { server, asked } = modernServer();
  const args = { rule_id: RULE_ID };
  const { requestState } = (await modernTool(server, 'delete_rule', args)).result;
  assert.equal(asked.length, 1, 'only the name is read for the form');
  const r = await modernTool(server, 'delete_rule', args, { inputResponses: approve, requestState }, {}, 2);
  assert.equal(r.result.isError, undefined, text(r));
  assert.deepEqual(asked.map((line) => line.split(' ')[0]), ['GET', 'GET', 'DELETE']);
});

// Claude Code shows Accept and Decline under every form, so its form asks for nothing else. One too
// old to show forms asks by itself before the tools that carry the mark, and gets no form.
const CLAUDE = { name: 'claude-code' };
test('Claude Code gets the form too, with only Accept or Decline to answer, and no mark that would make it ask twice', async () => {
  const { server, asked } = modernServer();
  const listed = (await modernCall(server, 'tools/list', {}, CLAUDE)).result.tools;
  assert.equal(listed.length, EVERY);
  assert.ok(listed.every((row) => row._meta === undefined));
  const args = { check_id: CHECK_ID };
  const first = await modernTool(server, 'delete_check', args, {}, CLAUDE);
  assert.deepEqual(confirmOf(first).params.requestedSchema, { type: 'object', properties: {} });
  assert.ok(confirmOf(first).params.message.split('\n').length <= 4);
  assert.deepEqual(changes(asked), []);
  const r = await modernTool(server, 'delete_check', args, { inputResponses: { confirm: { action: 'accept', content: {} } }, requestState: first.result.requestState }, CLAUDE, 2);
  assert.equal(r.result.isError, undefined);
  assert.deepEqual(changes(asked), [DELETE_CHECK]);
});

for (const action of ['decline', 'cancel', undefined]) {
  test(`Claude Code: a form answered with ${action} sends nothing`, async () => {
    const { server, asked } = modernServer();
    const args = { check_id: CHECK_ID };
    const { requestState } = (await modernTool(server, 'delete_check', args, {}, CLAUDE)).result;
    const r = await modernTool(server, 'delete_check', args, { inputResponses: { confirm: { action, content: { confirm: true } } }, requestState }, CLAUDE, 2);
    assert.equal(r.result.isError, true);
    assert.deepEqual(changes(asked), []);
  });
}

test('a form that asked for a Yes still needs it when the answer comes under Claude Code\'s name', async () => {
  const { server, asked } = modernServer();
  const args = { check_id: CHECK_ID };
  const { requestState } = (await modernTool(server, 'delete_check', args)).result;
  const r = await modernTool(server, 'delete_check', args, { inputResponses: { confirm: { action: 'accept', content: {} } }, requestState }, CLAUDE, 2);
  assert.equal(r.result.isError, true);
  assert.deepEqual(changes(asked), []);
});

test('Claude Code connected with initialize gets the form as well', async () => {
  const { server, out, asked } = await formClient({}, { name: 'claude-code' });
  const pending = tool(server, 'delete_check', { check_id: CHECK_ID });
  await settle();
  assert.deepEqual(forms(out)[0].params.requestedSchema, { type: 'object', properties: {} });
  assert.deepEqual(changes(asked), []);
  await answer(server, forms(out)[0], { action: 'accept' });
  assert.equal((await pending).result.isError, undefined);
  assert.deepEqual(changes(asked), [DELETE_CHECK]);
});

test('a Claude Code without forms asks with its own prompt: its writes carry the mark and go without a form', async () => {
  const { server, asked } = modernServer();
  const meta = { ...CLAUDE, capabilities: {} };
  const listed = (await modernCall(server, 'tools/list', {}, meta)).result.tools;
  for (const row of listed) assert.equal(row._meta !== undefined && row._meta['anthropic/requiresUserInteraction'] === true, !row.annotations.readOnlyHint, row.name);
  const r = await modernTool(server, 'delete_check', { check_id: CHECK_ID }, {}, meta);
  assert.equal(r.result.resultType, 'complete');
  assert.equal(r.result.isError, undefined);
  assert.deepEqual(asked, [DELETE_CHECK]);
});

test('with writes off, Claude Code is offered the reads alone whatever the level', async () => {
  for (const level of ['all', 'destructive', 'none']) {
    const { server, asked } = modernServer({ allowWrites: false, level });
    assert.equal((await modernCall(server, 'tools/list', {}, CLAUDE)).result.tools.length, READS.length);
    assert.match(text(await modernTool(server, 'delete_check', { check_id: CHECK_ID }, {}, CLAUDE)), /writes are off/);
    assert.deepEqual(asked, []);
  }
});

test('modern: no form without a key', async () => {
  const { server } = modernServer({ readKey: () => '' });
  const r = await modernTool(server, 'delete_check', { check_id: CHECK_ID });
  assert.equal(r.result.resultType, 'complete');
  assert.equal(r.result.isError, true);
  assert.match(text(r), /There is no Truora key/);
});

test('a legacy form names its mode from 2025-11-25 on, and not before', async () => {
  for (const [protocolVersion, mode] of [['2025-11-25', 'form'], ['2025-06-18', undefined]]) {
    const { server, out } = await formClient({}, { protocolVersion });
    const pending = tool(server, 'delete_check', { check_id: CHECK_ID });
    await settle();
    assert.equal(forms(out)[0].params.mode, mode, protocolVersion);
    await answer(server, forms(out)[0], { action: 'decline' });
    await pending;
  }
});

test('the real command, modern, writes on: it answers the probe, lists its tools and answers a write with its form, sending nothing', () => {
  const meta = modernMeta();
  const input = [
    { jsonrpc: '2.0', id: 1, method: 'server/discover', params: { _meta: meta } },
    { jsonrpc: '2.0', id: 2, method: 'tools/list', params: { _meta: meta } },
    { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { _meta: meta, name: 'create_check', arguments: { body: { country: 'MX' } } } },
  ].map((message) => `${JSON.stringify(message)}\n`).join('');
  const root = temp('tr-state-');
  const run = spawnSync(process.execPath, [SERVER], {
    cwd: temp('tr-cwd-'), input, encoding: 'utf8', env: { ...withoutTruora, XDG_STATE_HOME: root, TRUORA_API_KEY: 'k-not-a-real-key', TRUORA_ALLOW_WRITES: '1' },
  });
  const lines = run.stdout.trim().split('\n').map((line) => JSON.parse(line));
  assert.deepEqual(lines.map((line) => line.id), [1, 2, 3]);
  assert.deepEqual(lines[0].result.supportedVersions, [MODERN]);
  assert.equal(lines[1].result.tools.length, EVERY);
  assert.equal(lines[2].result.resultType, 'input_required');
  assert.deepEqual(fs.readdirSync(root), []);
});

// The summary of a form: four lines at most, so that a terminal shows it whole, with every field
// of the call named or counted and nothing that a value could pass for.
const formOf = async (name, args, over = {}) => confirmOf(await modernTool(modernServer(over).server, name, args)).params.message.split('\n\n')[0];
const named = (template) => [...template.matchAll(/\{(\w+)\}/g)].map((found) => found[1]);
// Every write, with an id for each value of its path and a body where it takes one.
const WRITES = OPERATIONS.filter((op) => op.method !== 'GET').map((op) => [op, {
  ...Object.fromEntries(named(op.template).map((name) => [name, `ID-${name}`])),
  ...Object.fromEntries((op.requiredQuery || []).map((name) => [name, '1'])),
  ...(op.body === 'none' ? {} : { body: { first_field: 'one', second_field: 2 } }),
}]);

for (const [op, args] of WRITES) {
  test(`the form of ${op.name} is at most four short lines and names every field of the call`, async () => {
    const lines = (await formOf(op.name, args)).split('\n');
    assert.ok(lines.length <= 4, lines.join('\n'));
    for (const line of lines) assert.ok([...line].length <= 100, line);
    assert.ok(lines[0].startsWith(`Send ${op.name} to Truora, on your live account?`), lines[0]);
    for (const [mark, word] of [[op.destructive, 'DESTRUCTIVE.'], [op.billed, 'Billed.'], [op.notifies, 'Messages a person.']]) {
      assert.equal(lines[0].includes(word), Boolean(mark), lines[0]);
    }
    const rest = lines.slice(1).join(' ');
    for (const field of Object.keys(args.body || {})) assert.ok(rest.includes(field), lines.join('\n'));
    // The id of what it acts on, or the name of the field, for each value of the path.
    for (const name of named(op.template)) assert.ok(rest.includes(name) || rest.includes(`ID-${name}`) || rest.includes('"Webhook prod"'), lines.join('\n'));
  });
}

test('what is charged says so in its form and in its description', async () => {
  const billed = OPERATIONS.filter((op) => op.billed).map((op) => op.name).sort();
  assert.deepEqual(billed, ['create_check', 'create_continuous_check', 'start_batch']);
  const { tools } = (await modernCall(modernServer().server, 'tools/list')).result;
  for (const row of tools) assert.equal(/Truora charges for it\./.test(row.description), billed.includes(row.name), row.name);
});

test('the form names what a write acts on, and falls back to its id when Truora does not say it', async () => {
  assert.equal(await formOf('delete_flow', { flow_id: FLOW_ID }, { fetch: reply(200, WEB_FLOW) }), [
    'Send delete_flow to Truora, on your live account? DESTRUCTIVE.', 'Flow "Firma de contrato" (permanent, enabled)',
  ].join('\n'));
  // Truora wraps some records, and a check has no name of its own but the person's.
  const check = { check: { check_id: CHECK_ID, type: 'person', country: 'MX', status: 'completed', first_name: 'Ana', last_name: 'Pérez' } };
  assert.match(await formOf('delete_check', { check_id: CHECK_ID }, { fetch: reply(200, check) }), /\nCheck "Ana Pérez" \(person, MX, completed\)$/);
  // An id in the body counts as well.
  assert.match(await formOf('create_continuous_check', { body: { check_id: CHECK_ID, frequency: '1m' } }, { fetch: reply(200, check) }), /\nCheck "Ana Pérez" .*\nAlso \(1\): frequency "1m"$/);
  assert.match(await formOf('delete_flow', { flow_id: FLOW_ID }, { fetch: reply(200, { flow_id: FLOW_ID, type: 'draft' }) }), new RegExp(`\\nFlow ${FLOW_ID} \\(draft\\)$`));
  for (const fetch of [reply(404, { message: 'not found' }), reply(200, 'not json', 'text/html'), reply(200, []), async () => { throw new Error('offline'); }]) {
    assert.match(await formOf('delete_flow', { flow_id: FLOW_ID }, { fetch }), new RegExp(`\\nFlow ${FLOW_ID} \\(its name could not be read: `));
  }
});

// A change is told against how Truora has it: a flow is sent whole, and what matters is what differs.
const changeOf = async (body, over = {}) => (await formOf('update_flow', { flow_id: FLOW_ID, body }, { fetch: reply(200, { ...WEB_FLOW, ...over }) })).split('\n');
test('the form of a change says what changes, what it leaves out, and that a published flow is published', async () => {
  const [authorization, document, signature] = WEB_FLOW.identity_verifications;
  const { theme, ...withoutTheme } = WEB_FLOW;
  const { lang, ...withoutLang } = WEB_FLOW.config;
  for (const [body, lines] of [
    [{ ...WEB_FLOW, name: 'Otro' }, ['Changes (1): name "Otro"']],
    [{ ...WEB_FLOW, config: { ...WEB_FLOW.config, time_to_live: 90 } }, ['Changes (1): config.time_to_live 90']],
    [{ ...withoutTheme, name: 'Otro', config: withoutLang }, ['Leaves out (2): config.lang, theme', 'Changes (1): name "Otro"']],
    [withoutTheme, ['Leaves out (1): theme']],
    [{ ...WEB_FLOW, identity_verifications: [authorization, { ...document, config: {} }, { name: 'face_recognition' }, signature] },
      ['Changes (1): identity_verifications (3 before, 4 now: "document_verification_with_liveness", 1 more)']],
    [{ ...WEB_FLOW, identity_verifications: [authorization, signature] }, ['Changes (1): identity_verifications (3 before, 2 now: "document_verification_with_liveness")']],
    [{ ...WEB_FLOW, identity_verifications: [document, authorization, signature] }, ['Changes (1): identity_verifications (3 before, 3 now, in another order)']],
    [{ ...WEB_FLOW, extra: 1 }, ['Changes (1): extra 1']],
    [WEB_FLOW, ['Changes nothing: Truora has it like this already']],
    // The body names another flow than the call: Truora's guide warns of it.
    [{ ...WEB_FLOW, flow_id: 'IPFother' }, ['Changes (1): body.flow_id "IPFother"']],
  ]) {
    const [head, target, ...rest] = await changeOf(body);
    assert.equal(head, 'Send update_flow to Truora, on your live account? Publishes at once.');
    assert.equal(target, 'Flow "Firma de contrato" (permanent, enabled)');
    assert.equal(rest.join(' '), lines.join(' '));
    assert.ok(rest.length <= 2, rest.join('\n'));
  }
  assert.equal((await changeOf({ ...WEB_FLOW, name: 'Otro' }, { type: 'draft' }))[0], 'Send update_flow to Truora, on your live account?');
});

test('a change to part of a record says no more than what it sends, and a list what is new in it', async () => {
  const rule = { rule: { rule_id: RULE_ID, name: 'Al CRM', status: 'enabled', events: ['a', 'b'] } };
  const form = (body) => formOf('update_rule', { rule_id: RULE_ID, body }, { fetch: reply(200, rule) });
  assert.match(await form({ name: 'Al CRM', status: 'disabled' }), /\nRule "Al CRM" \(enabled\)\nChanges \(1\): status "disabled"$/);
  assert.match(await form({ events: ['a', 'c'] }), /\nChanges \(1\): events \(2\) "a", "c"$/);
  // What Truora does not say leaves every field in the form.
  assert.match(await formOf('update_rule', { rule_id: RULE_ID, body: { status: 'disabled' } }, { fetch: reply(200, { rule_id: 'RULother' }) }), /\nAlso \(1\): status "disabled"$/);
});

test('names that come from Truora cannot pass for a line of the form either', async () => {
  const lines = await changeOf({ ...WEB_FLOW, 'evil\nkey': 1, identity_verifications: [] }, {
    'gone\nChanges (0): nothing': 1, identity_verifications: [{ name: 'x"\nChanges (0): nothing' }],
  });
  assert.equal(lines.length, 4);
  assert.equal(lines[2], 'Leaves out (1): gone Changes (0): nothing');
  assert.equal(lines[3], 'Changes (2): evil key 1, identity_verifications (1 before, 0 now: "x\\" Changes (0): nothing")');
});

test('no value of a call can pass for a line of its form, or hide what comes after it', async () => {
  const text1 = await formOf('create_contact', { body: { first_name: 'X"\nCheck "Good" (completed)\u202e\u200b', 'odd\nfield': 1 } });
  assert.equal(text1.split('\n').length, 2);
  assert.match(text1, /With \(2\): first_name "X\\" Check \\"Good\\" \(completed\)", odd field 1$/);
  assert.doesNotMatch(text1, /[\u200b-\u200f\u202a-\u202e]/);
  const text2 = await formOf('delete_flow', { flow_id: FLOW_ID }, { fetch: reply(200, { name: 'A\n\nAnswer Yes', status: 'x\ny' }) });
  assert.equal(text2.split('\n').length, 2);
});

test('what does not fit in the form is counted, and a long text is cut', async () => {
  const body = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`option_${i}`, 'x'.repeat(5000)]));
  const lines = (await formOf('create_flow', { body })).split('\n');
  assert.ok(lines.length <= 4);
  assert.match(lines.slice(1).join(' '), /^With \(40\): option_0, option_1.*, and \d+ more$/);
});

test('the form says a secret is there without showing it', async () => {
  const shown = await formOf('set_check_credential', { database_id: 'DBI1', body: { password: 's3cret', complement: 's3cret', username: 'ana' } });
  assert.match(shown, /password \(not shown\)/);
  assert.match(shown, /complement \(not shown\)/);
  assert.doesNotMatch(shown, /s3cret/);
});

test('a call cancelled while the name for its form is being read gets no form and sends nothing', async () => {
  const waiting = [];
  const { server, out } = await formClient({ fetch: (url, init) => new Promise((resolve) => { waiting.push([init.method, resolve]); }) });
  const pending = server.handle({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'delete_flow', arguments: { flow_id: FLOW_ID } } });
  await settle();
  await server.handle({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 9 } });
  assert.match(text(await pending), /the call was cancelled/);
  waiting[0][1](await reply(200, WEB_FLOW)());
  await settle();
  assert.deepEqual(forms(out), []);
  assert.deepEqual(waiting.map(([method]) => method), ['GET']);
});

// How much the user is asked: TRUORA_APPROVAL.
const WRITE_NAMES = WRITES.map(([op]) => op.name).sort();
const DESTRUCTIVE = OPERATIONS.filter((op) => op.destructive).map((op) => op.name).sort();
for (const [level, asking] of [['all', WRITE_NAMES], ['destructive', DESTRUCTIVE], ['none', []]]) {
  test(`with approval set to ${level}, ${asking.length} of the ${WRITE_NAMES.length} writes ask first and the others go at once`, async () => {
    for (const [op, args] of WRITES) {
      const { server, asked } = modernServer({ level });
      const r = await modernTool(server, op.name, args);
      const asks = asking.includes(op.name);
      assert.equal(r.result.resultType, asks ? 'input_required' : 'complete', op.name);
      assert.equal(changes(asked).length, asks ? 0 : 1, op.name);
      if (!asks && op.backup) assert.equal(asked[0].split(' ')[0], 'GET', `${op.name} keeps its copy at any level`);
    }
    // To a client that cannot ask, only what needs no approval is offered.
    const plain = { capabilities: {}, name: 'other' };
    const listed = (await modernCall(modernServer({ level }).server, 'tools/list', {}, plain)).result.tools;
    assert.deepEqual(listed.map((row) => row.name).filter((name) => WRITE_NAMES.includes(name)).sort(), WRITE_NAMES.filter((name) => !asking.includes(name)));
    // Claude Code without forms carries the mark exactly where the user must approve.
    const old = (await modernCall(modernServer({ level }).server, 'tools/list', {}, { ...CLAUDE, capabilities: {} })).result.tools;
    assert.deepEqual(old.filter((row) => row._meta).map((row) => row.name).sort(), asking);
    // What the local writes say of it has its own test, further down.
    for (const row of old.filter(({ name }) => !LOCAL_WRITES.includes(name))) {
      assert.equal(/Runs only after the user approves the call\.$/.test(row.description), asking.includes(row.name), row.name);
      assert.equal(/Runs at once: this server was set up not to ask for it\.$/.test(row.description), WRITE_NAMES.includes(row.name) && !asking.includes(row.name), row.name);
    }
    // No level turns writes on.
    const off = (await modernCall(modernServer({ level, allowWrites: false }).server, 'tools/list')).result.tools;
    assert.equal(off.length, READS.length);
  });
}

test('a write that went without asking says so in the log', async () => {
  for (const [level, asked] of [['none', false], ['all', undefined]]) {
    const logRoot = temp('tr-');
    const { server } = modernServer({ level, logRoot });
    await modernTool(server, 'create_check', { body: { country: 'MX' } }, {}, { ...CLAUDE, capabilities: {} });
    const [entry] = logLines(logRoot);
    assert.equal(entry.tool, 'create_check');
    assert.equal(entry.asked, asked);
  }
});

test('TRUORA_APPROVAL sets the level; empty, unexpanded or unknown, every write asks', () => {
  const { levelFor } = require(SERVER);
  assert.deepEqual(levelFor({}), { level: 'all' });
  assert.deepEqual(levelFor({ TRUORA_APPROVAL: '' }), { level: 'all' });
  assert.deepEqual(levelFor({ TRUORA_APPROVAL: '${TRUORA_APPROVAL:-}' }), { level: 'all' });
  assert.deepEqual(levelFor({ TRUORA_APPROVAL: ' Destructive ' }), { level: 'destructive' });
  assert.deepEqual(levelFor({ TRUORA_APPROVAL: 'none' }), { level: 'none' });
  assert.deepEqual(levelFor({ TRUORA_APPROVAL: 'yolo' }), { level: 'all', unknown: 'yolo' });
});

test('the real command reads the level when it starts, and says on stderr when it does not know it', () => {
  const list = `${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: { _meta: modernMeta({ capabilities: {}, name: 'other' }) } })}\n`;
  for (const [value, writes, count, said] of [
    ['none', '1', EVERY, /^$/], ['none', '', READS.length, /^$/],
    ['nothing', '1', READS.length, /TRUORA_APPROVAL is "nothing", not one of all, destructive, none; every write will ask first/],
  ]) {
    const run = spawnSync(process.execPath, [SERVER], { input: list, encoding: 'utf8', env: { ...withoutTruora, TRUORA_APPROVAL: value, TRUORA_ALLOW_WRITES: writes } });
    assert.equal(JSON.parse(run.stdout).result.tools.length, count, value);
    assert.match(run.stderr, said);
  }
});

// Skills over MCP (io.modelcontextprotocol/skills), served from the package.
const SKILLS = path.join(ROOT, 'skills');
const digestOf = (data) => `sha256:${require('node:crypto').createHash('sha256').update(data).digest('hex')}`;
test('each skill is listed with its front matter and every file of its folder, by digest and size', async () => {
  const server = quiet();
  const r = await modernCall(server, 'skills/list');
  assert.equal(r.result.resultType, 'complete');
  assert.equal(r.result.cacheScope, 'public');
  assert.ok(Number.isInteger(r.result.ttlMs));
  assert.deepEqual(r.result.skills.map((skill) => skill.uri), fs.readdirSync(SKILLS).sort().map((name) => `skill://${name}/SKILL.md`));
  for (const skill of r.result.skills) {
    const name = skill.uri.split('/')[2];
    assert.match(name, /^[a-z0-9]+(-[a-z0-9]+)*$/);
    assert.deepEqual(Object.keys(skill.frontmatter), ['name', 'description']);
    assert.equal(skill.frontmatter.name, name);
    assert.ok(skill.frontmatter.description.length <= 1024);
    const source = fs.readFileSync(path.join(SKILLS, name, 'SKILL.md'), 'utf8');
    assert.ok(source.startsWith(`---\nname: ${name}\ndescription: ${skill.frontmatter.description}\n---\n`));
    const onDisk = fs.readdirSync(path.join(SKILLS, name), { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile());
    assert.equal(skill.resources.length, onDisk.length);
    assert.ok(skill.resources.some((file) => file.uri === skill.uri));
    for (const file of skill.resources) {
      const read = (await modernCall(server, 'resources/read', { uri: file.uri })).result;
      assert.equal(read.resultType, 'complete');
      assert.deepEqual([read.contents.length, read.contents[0].uri, read.contents[0].mimeType], [1, file.uri, 'text/markdown']);
      const data = Buffer.from(read.contents[0].text, 'utf8');
      assert.equal(data.length, file.size);
      assert.equal(digestOf(data), file.digest);
    }
    assert.deepEqual((await modernCall(server, 'skills/get', { uri: skill.uri })).result.skill, skill);
  }
});

test('a skill names only tools this server has, and links only to files it brings', () => {
  const { loadSkills } = require('../lib/skills.js');
  const { files } = loadSkills(SKILLS);
  const names = new Set([...OPERATIONS.map((op) => op.name), ...Object.keys(LOCAL)]);
  const verbs = [...new Set([...names].map((name) => name.split('_')[0]))].join('|');
  for (const [uri, { text: source }] of files) {
    for (const [, name] of source.matchAll(new RegExp(`\`((?:${verbs})_[a-z_]+)\``, 'g'))) {
      if (name !== 'start_date') assert.ok(names.has(name), `${uri} names ${name}`);
    }
    for (const [, link] of source.matchAll(/\]\(([^)]+)\)/g)) assert.ok(files.has(new URL(link, uri).href), `${uri} links to ${link}`);
    assert.doesNotMatch(source, /!`|^!|@[a-z]+\/[a-z]/m, `${uri} holds nothing a client would run`);
  }
});

// What these skills must not lose: each comes from something seen with a real account.
for (const [name, ...must] of [
  ['manage-webhooks', /`list_rules`[\s\S]*`list_rule_actions`/, 'one environment', 'without a `condition`', /disabled[\s\S]*Deploy the receiver[\s\S]*enabled/, 'the rest of `config`',
    '`signing_key`', "stays in the user's log", 'never', '500', 'once more', '`config.signing_key` comes as `[hidden]` too: leave it out'],
  ['erase-person-data', '`list_permissions` with `list: "user"`', '`list_processes`', '`list_checks`', '`list_account_validations`', '`list_account_enrollments`', 'only this person', /comes as `\[curp\]` or `\[rfc\]`[^\n]*ask the user for it/,
    /before you delete[\s\S]*`repeat_write`/, 'by its id', 'search', 'cannot be deleted', 'no tool that deletes the account', 'Truora', '30 days'],
]) {
  test(`the skill ${name} keeps what it is for`, () => {
    const source = fs.readFileSync(path.join(SKILLS, name, 'SKILL.md'), 'utf8');
    for (const one of must) assert.ok(one instanceof RegExp ? one.test(source) : source.includes(one), String(one));
  });
}

test('the README says what a release needs', () => {
  const readme = fs.readFileSync(path.join(__dirname, '..', 'README.md'), 'utf8').replace(/\s+/g, ' ');
  assert.match(readme.slice(readme.indexOf('### Releasing')), /secret `ANTHROPIC_API_KEY`/);
});

test('the README lists every skill', () => {
  const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
  for (const name of fs.readdirSync(SKILLS)) assert.ok(readme.includes(`| \`${name}\` |`), name);
});

test('a skill or a file that is not there is an invalid parameter, and no address leads out of the skills', async () => {
  for (const method of ['skills/get', 'resources/read']) {
    for (const uri of ['skill://nope/SKILL.md', 'skill://run-background-check/../../package.json', 'file:///etc/passwd', '', undefined, 7]) {
      assert.equal((await modernCall(quiet(), method, { uri })).error.code, -32602, `${method} ${uri}`);
    }
  }
  assert.equal((await modernCall(quiet(), 'skills/get', { uri: 'skill://run-background-check/references/batches.md' })).error.code, -32602);
  assert.deepEqual((await modernCall(quiet(), 'resources/list')).result.resources, []);
  assert.deepEqual((await modernCall(quiet(), 'resources/templates/list')).result.resourceTemplates, []);
});

// Tasks (io.modelcontextprotocol/tasks): work that Truora goes on with is followed until it ends.
const FOLLOWS = { capabilities: { elicitation: { form: {} }, extensions: { 'io.modelcontextprotocol/tasks': {} } } };
const BATCH_ID = 'BTC0123456789abcdef0123456789abcd';
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
// Bytes that are not text: read as text, they would not come back.
const XLSX_FILE = Buffer.from([0x50, 0x4b, 3, 4, 0xff, 0xfe, 0x80, 0]);
// A Truora that answers each `METHOD /path` with the next of its answers, and goes on with the last.
const taskServer = (answers, over = {}) => {
  const logRoot = temp('tr-');
  const asked = [];
  const built = modernServer({
    level: 'none', logRoot,
    fetch: async (url, init) => {
      const line = `${init.method} ${new URL(url).pathname}`;
      asked.push(line);
      const rest = answers[line];
      assert.ok(rest, `${line} was not expected`);
      const next = rest.length > 1 ? rest.shift() : rest[0];
      if (next instanceof Error) throw next;
      return Array.isArray(next) ? reply(...next)() : reply(200, next)();
    },
    ...over,
  });
  return { ...built, asked, log: () => logLines(logRoot) };
};
const taskCall = (server, method, taskId, meta = FOLLOWS) => modernCall(server, method, { taskId }, meta);
const CHECK_CALL = { body: { country: 'MX', type: 'person', user_authorized: true, national_id: 'XXXX' } };
const checkOf = (status) => ({ check: { check_id: CHECK_ID, status, country: 'MX', type: 'person', date_of_birth: '1990-01-01' } });
const checking = (...answers) => ({ 'POST /v1/checks': [checkOf('not_started')], [`GET /v1/checks/${CHECK_ID}`]: answers });

test('a background check becomes a task for a client that can follow one, and ends with what its read answers', async () => {
  const { server, asked, log } = taskServer(checking(checkOf('in_progress'), new Error('offline'), [502, {}], [429, {}], checkOf('delayed'), checkOf('completed')));
  const { result: task } = await modernTool(server, 'create_check', CHECK_CALL, {}, FOLLOWS);
  assert.equal(task.resultType, 'task');
  assert.equal(task.status, 'working');
  assert.match(task.taskId, /^[\x21-\x7e]{1,128}$/);
  assert.equal(task.ttlMs, null);
  assert.ok(task.pollIntervalMs >= 1000 && task.pollIntervalMs <= 30000);
  assert.equal(task.createdAt, '2026-10-22T12:00:00.000Z');
  assert.match(task.statusMessage, new RegExp(CHECK_ID));
  for (const said of [/in_progress/, /has not said/, /has not said/, /has not said/, /delayed/]) {
    const { result } = await taskCall(server, 'tasks/get', task.taskId);
    assert.deepEqual([result.resultType, result.taskId, result.status, result.createdAt, result.result], ['complete', task.taskId, 'working', task.createdAt, undefined]);
    assert.match(result.statusMessage, said);
  }
  const { result: done } = await taskCall(server, 'tasks/get', task.taskId);
  assert.equal(done.status, 'completed');
  assert.match(done.result.content[0].text, /"status": "completed"/);
  assert.doesNotMatch(done.result.content[0].text, /1990-01-01/);
  // Asked again, it neither asks Truora nor writes to the log again.
  const before = asked.length;
  assert.deepEqual((await taskCall(server, 'tasks/get', task.taskId)).result.result, done.result);
  assert.equal(asked.length, before);
  assert.deepEqual(log().map((line) => [line.tool, line.task]), [['create_check', task.taskId], ['get_check', task.taskId]]);
  assert.deepEqual(log()[0].arguments, CHECK_CALL);
});

test('a task outlives the server that gave it', async () => {
  const { result: task } = await modernTool(taskServer(checking(checkOf('in_progress'))).server, 'create_check', CHECK_CALL, {}, FOLLOWS);
  const { result } = await taskCall(taskServer(checking(checkOf('error'))).server, 'tasks/get', task.taskId);
  assert.equal(result.status, 'completed');
  assert.match(result.result.content[0].text, /"status": "error"/);
});

test('work Truora no longer knows ends its task with that error', async () => {
  const { server } = taskServer(checking([404, { message: 'not found' }]));
  const { result: task } = await modernTool(server, 'create_check', CHECK_CALL, {}, FOLLOWS);
  const { result } = await taskCall(server, 'tasks/get', task.taskId);
  assert.equal(result.status, 'completed');
  assert.equal(result.result.isError, true);
});

test('a report whose state Truora never says is waited for half an hour, and then what is known is given', async () => {
  let time = Date.parse('2026-12-28T12:00:00Z');
  const { server } = taskServer({
    [`POST /v1/batches/${BATCH_ID}/report`]: [[201, '']], [`GET /v1/batches/${BATCH_ID}`]: [{ status: 'finished' }],
  }, { now: () => new Date(time) });
  const { result: task } = await modernTool(server, 'request_batch_report', { batch_id: BATCH_ID, body: { format: 'xlsx' } }, {}, FOLLOWS);
  time += 29 * 60 * 1000;
  assert.equal((await taskCall(server, 'tasks/get', task.taskId)).result.status, 'working');
  time += 60 * 1000;
  const { result } = await taskCall(server, 'tasks/get', task.taskId);
  assert.equal(result.status, 'completed');
  assert.match(result.result.content[0].text, /"status": "finished"/);
});

test('a result that cannot be read right now is asked for again, and without a key the task says why it ends', async () => {
  let key = 'k-123456789';
  const { server } = taskServer({
    [`POST /v1/batches/${BATCH_ID}/report`]: [[201, '']], [`GET /v1/batches/${BATCH_ID}`]: [{ report_status: 'ready' }],
    [`GET /v1/batches/${BATCH_ID}/report`]: [[503, {}], [200, XLSX_FILE, XLSX]],
  }, { readKey: () => key });
  const { result: task } = await modernTool(server, 'request_batch_report', { batch_id: BATCH_ID, body: { format: 'xlsx' } }, {}, FOLLOWS);
  assert.equal((await taskCall(server, 'tasks/get', task.taskId)).result.status, 'working');
  key = '';
  const keyless = (await taskCall(server, 'tasks/get', task.taskId)).result;
  assert.equal(keyless.status, 'completed');
  assert.equal(keyless.result.isError, true);
  assert.match(keyless.result.content[0].text, /There is no Truora key any more/);
  key = 'k-123456789';
  assert.match((await taskCall(server, 'tasks/get', task.taskId)).result.result.content[0].text, /with a file/);
});

test('a batch is followed until it finishes, by the id of the call', async () => {
  const { server, asked } = taskServer({
    [`POST /v1/batches/${BATCH_ID}/start`]: [[200, '']],
    [`GET /v1/batches/${BATCH_ID}`]: [{ status: 'in_progress', progress_percentage: 40 }, { status: 'finished', size: 12, progress_percentage: 100 }],
  });
  const { result: task } = await modernTool(server, 'start_batch', { batch_id: BATCH_ID }, {}, FOLLOWS);
  assert.equal(task.resultType, 'task');
  assert.match((await taskCall(server, 'tasks/get', task.taskId)).result.statusMessage, /in_progress/);
  const { result } = await taskCall(server, 'tasks/get', task.taskId);
  assert.equal(result.status, 'completed');
  // How far it is and how many rows it has are shown: they say nothing about a person.
  assert.match(result.result.content[0].text, /"size": 12,\n  "progress_percentage": 100/);
  assert.equal(asked.length, 3);
});

test('the report of a batch ends with the report itself, or with the batch when it failed', async () => {
  const logRoot = temp('tr-');
  for (const [state, last, said] of [
    ['ready', `GET /v1/batches/${BATCH_ID}/report`, /with a file/], ['failed', `GET /v1/batches/${BATCH_ID}`, /"report_status": "failed"/],
  ]) {
    const { server, asked } = taskServer({
      [`POST /v1/batches/${BATCH_ID}/report`]: [[201, '']],
      [`GET /v1/batches/${BATCH_ID}`]: [{ status: 'finished' }, { status: 'finished', report_status: 'generating' }, { status: 'finished', report_status: state }],
      [`GET /v1/batches/${BATCH_ID}/report`]: [[200, XLSX_FILE, XLSX]],
    }, { logRoot });
    const { result: task } = await modernTool(server, 'request_batch_report', { batch_id: BATCH_ID, body: { format: 'xlsx' } }, {}, FOLLOWS);
    assert.equal(task.resultType, 'task');
    for (const working of [/has not said/, /generating/]) assert.match((await taskCall(server, 'tasks/get', task.taskId)).result.statusMessage, working);
    const { result } = await taskCall(server, 'tasks/get', task.taskId);
    assert.equal(result.status, 'completed');
    assert.equal(result.result.isError, undefined);
    assert.equal(asked.at(-1), last);
    assert.match(result.result.content[0].text, said);
  }
  const files = fs.readdirSync(logRoot).filter((name) => name.endsWith('.xlsx'));
  assert.equal(files.length, 1);
  assert.deepEqual(fs.readFileSync(path.join(logRoot, files[0])), XLSX_FILE);
});

test('a PDF that is not there yet is waited for, half an hour at most', async () => {
  let time = Date.parse('2026-12-28T12:00:00Z');
  const pdf = `GET /v1/checks/${CHECK_ID}/pdf`;
  const answers = { [`POST /v1/checks/${CHECK_ID}/pdf`]: [[200, '']], [pdf]: [[404, { message: 'not found' }], [200, '%PDF-1.7', 'application/pdf']] };
  const ready = taskServer(answers, { now: () => new Date(time) });
  const { result: task } = await modernTool(ready.server, 'create_check_pdf', { check_id: CHECK_ID }, {}, FOLLOWS);
  assert.equal((await taskCall(ready.server, 'tasks/get', task.taskId)).result.status, 'working');
  const done = (await taskCall(ready.server, 'tasks/get', task.taskId)).result;
  assert.equal(done.status, 'completed');
  assert.equal(done.result.isError, undefined);
  const never = taskServer({ [pdf]: [[404, { message: 'not found' }]] }, { now: () => new Date(time) });
  time += 29 * 60 * 1000;
  assert.equal((await taskCall(never.server, 'tasks/get', task.taskId)).result.status, 'working');
  time += 60 * 1000;
  const ended = (await taskCall(never.server, 'tasks/get', task.taskId)).result;
  assert.equal(ended.status, 'completed');
  assert.equal(ended.result.isError, true);
});

for (const [name, last] of [['get_process_pdf', 'pdf'], ['get_process_video_recordings', 'video-call-recordings']]) {
  test(`${name} is a task only while Truora makes the file, and needs no approval`, async () => {
    const line = `GET /v1/processes/${PROCESS_ID}/${last}`;
    const file = { file_status: 'success', url: 'https://example.com/a' };
    const { server } = taskServer({ [line]: [[202, { file_status: 'requested' }], { file_status: 'in_progress' }, file] }, { level: 'all', allowWrites: false });
    const { result: task } = await modernTool(server, name, { process_id: PROCESS_ID }, {}, FOLLOWS);
    assert.equal(task.resultType, 'task');
    assert.match((await taskCall(server, 'tasks/get', task.taskId)).result.statusMessage, /in_progress/);
    const { result } = await taskCall(server, 'tasks/get', task.taskId);
    assert.equal(result.status, 'completed');
    assert.match(result.result.content[0].text, /"file_status": "success"/);
    const at = await modernTool(taskServer({ [line]: [file] }).server, name, { process_id: PROCESS_ID }, {}, FOLLOWS);
    assert.equal(at.result.resultType, 'complete');
    const plain = await modernTool(taskServer({ [line]: [[202, { file_status: 'requested' }]] }).server, name, { process_id: PROCESS_ID });
    assert.equal(plain.result.resultType, 'complete');
    assert.match(text(plain), /"file_status": "requested"/);
  });
}

test('the reads a task leads to exist, and take the id it holds and nothing else', () => {
  const byName = new Map(OPERATIONS.map((op) => [op.name, op]));
  const withTask = OPERATIONS.filter((op) => op.task);
  assert.deepEqual(withTask.map((op) => op.name).sort(), [
    'create_check', 'create_check_pdf', 'get_process_pdf', 'get_process_video_recordings', 'request_batch_report', 'start_batch',
  ]);
  for (const { name, task } of withTask) {
    for (const reader of [task.asks, ...Object.values(task.ended || {})]) {
      assert.equal(byName.get(reader).method, 'GET', `${name}: ${reader}`);
      assert.deepEqual(named(byName.get(reader).template), [task.id], `${name}: ${reader}`);
    }
  }
});

test('the user approves before there is a task', async () => {
  const { server, asked } = taskServer(checking(checkOf('completed')), { level: 'all' });
  const first = await modernTool(server, 'create_check', CHECK_CALL, {}, FOLLOWS);
  assert.equal(first.result.resultType, 'input_required');
  assert.match(confirmOf(first).params.message, /Billed\./);
  assert.deepEqual(asked, []);
  const r = await modernTool(server, 'create_check', CHECK_CALL, { inputResponses: approve, requestState: first.result.requestState }, FOLLOWS, 2);
  assert.equal(r.result.resultType, 'task');
});

test('a client that cannot follow tasks gets the first answer, and so does a check that ended at once or was refused', async () => {
  const r = await modernTool(taskServer(checking(checkOf('completed'))).server, 'create_check', CHECK_CALL);
  assert.equal(r.result.resultType, 'complete');
  assert.match(text(r), /"status": "not_started"/);
  const ended = await modernTool(taskServer({ 'POST /v1/checks': [checkOf('completed')] }).server, 'create_check', CHECK_CALL, {}, FOLLOWS);
  assert.equal(ended.result.resultType, 'complete');
  const refused = await modernTool(taskServer({ 'POST /v1/checks': [[400, { message: 'missing country' }]] }).server, 'create_check', CHECK_CALL, {}, FOLLOWS);
  assert.equal(refused.result.isError, true);
});

test('a dropped task is cancelled here and asks Truora no more', async () => {
  const { server, asked } = taskServer(checking(checkOf('in_progress')));
  const { result: task } = await modernTool(server, 'create_check', CHECK_CALL, {}, FOLLOWS);
  const ack = await taskCall(server, 'tasks/cancel', task.taskId);
  assert.deepEqual(Object.keys(ack.result).sort(), ['_meta', 'resultType']);
  const before = asked.length;
  assert.equal((await taskCall(server, 'tasks/get', task.taskId)).result.status, 'cancelled');
  assert.equal(asked.length, before);
  assert.equal((await taskCall(server, 'tasks/update', task.taskId)).result.resultType, 'complete');
});

test('a task id that is not one of these is refused, and one without the extension is told what it lacks', async () => {
  const { server, asked } = taskServer({});
  for (const taskId of [undefined, 7, '', 'x', `delete_flow.${FLOW_ID}.abc`, `get_check.${CHECK_ID}.abc`, 'create_check..abc', 'create_check.../../flows.abc', `create_check.${CHECK_ID}.ABC`]) {
    for (const method of ['tasks/get', 'tasks/cancel', 'tasks/update']) assert.equal((await taskCall(server, method, taskId)).error.code, -32602, `${method} ${taskId}`);
  }
  const r = await taskCall(server, 'tasks/get', `create_check.${CHECK_ID}.abc`, {});
  assert.equal(r.error.code, -32021);
  assert.deepEqual(r.error.data, { requiredCapabilities: { extensions: { 'io.modelcontextprotocol/tasks': {} } } });
  assert.deepEqual(asked, []);
});

test('skills and tasks are of the modern protocol: a legacy client is told nothing of them', async () => {
  const server = quiet({ allowWrites: true });
  const hello = await call(server, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'claude-code', version: '2' } });
  assert.deepEqual(hello.result.capabilities, { tools: {} });
  for (const method of ['skills/list', 'resources/read', 'tasks/get']) assert.equal((await call(server, method, {})).error.code, -32601, method);
});

// repeat_write: one approval for several calls of the same write.
const again = (name, calls) => ({ tool: name, calls });
const checkId = (n) => `CHK${String(n).padStart(32, '0')}`;
const checks = (n) => Array.from({ length: n }, (_, i) => ({ check_id: checkId(i) }));
const RULES = ['Alta', 'Baja', 'Cambio'].map((name) => ({ body: { name, type: 'identity_process', status: 'disabled' } }));
// A Truora with a person for each check, that answers a write with what `write` says for its place.
const PEOPLE = ['Ana', 'Beto', 'Carla', 'Diego'];
const repeatFetch = (seen, write = () => reply(200, { ok: true })()) => async (url, init) => {
  seen.push(`${init.method} ${url}`);
  if (init.method === 'GET') {
    const id = url.split('/').at(-1);
    return reply(200, { check: { check_id: id, first_name: PEOPLE[Number(id.slice(-2)) % 4], last_name: 'Lima', type: 'person', country: 'MX', status: 'completed' } })();
  }
  return write(changes(seen).length, init);
};
const accept = { action: 'accept', content: { confirm: true } };
// Approves a call of a modern client and gives its last answer.
const approved = async (server, name, args, meta = {}) => {
  const first = await modernTool(server, name, args, {}, meta);
  if (first.result.resultType !== 'input_required') return first;
  return modernTool(server, name, args, { inputResponses: approve, requestState: first.result.requestState }, meta, 2);
};
const formOfRepeat = async (args, over = {}) => confirmOf(await modernTool(modernServer({ fetch: repeatFetch([]), ...over }).server, 'repeat_write', args)).params.message.split('\n\n')[0];

test('repeat_write asks once for all its calls, sends them in order, and keeps a line for each', async () => {
  const seen = [];
  const bodies = [];
  const logRoot = temp('tr-');
  const { server, out } = await formClient({ logRoot, fetch: repeatFetch(seen, (n, init) => { bodies.push(init.body); return reply(200, { rule_id: `${RULE_ID}${n}` })(); }) });
  const pending = tool(server, 'repeat_write', again('create_rule', RULES));
  await settle();
  assert.deepEqual(seen, [], 'something left before the user answered');
  assert.equal(forms(out)[0].params.message.split('\n\n')[0], [
    'Send 3 × create_rule to Truora, on your live account?',
    'name: "Alta"; "Baja"; "Cambio"',
    'In all: type "identity_process", status "disabled"',
  ].join('\n'));
  await answer(server, forms(out)[0], accept);
  const r = await pending;
  assert.equal(forms(out).length, 1);
  assert.equal(r.result.isError, undefined);
  assert.deepEqual(bodies.map((body) => new URLSearchParams(body).get('name')), ['Alta', 'Baja', 'Cambio']);
  assert.match(text(r), /^All 3 calls of create_rule were done\./);
  const kept = logLines(logRoot);
  assert.deepEqual(kept.map((line) => [line.tool, line.arguments, line.repeat]), RULES.map((args, i) => ['create_rule', args, { call: i + 1, of: 3 }]));
  for (const line of kept) assert.ok(text(r).includes(line.id), 'the answer names the entry of each call');
});

test('its form names what each call acts on and says what the write does, whole in four lines', async () => {
  assert.equal(await formOfRepeat(again('delete_check', checks(4))), [
    'Send 4 × delete_check to Truora, on your live account? DESTRUCTIVE.',
    'Check: "Ana Lima"; "Beto Lima"; "Carla Lima"; "Diego Lima"',
    'In all: its type person, its country MX, its status completed',
  ].join('\n'));
  assert.equal(await formOfRepeat(again('create_check', ['LOMA900101', 'GOPE910202'].map((national_id) => ({ body: { ...CHECK_CALL.body, national_id } })))), [
    'Send 2 × create_check to Truora, on your live account? Billed.',
    'national_id: "LOMA900101"; "GOPE910202"',
    'In all: country "MX", type "person", user_authorized true',
  ].join('\n'));
  assert.equal(await formOfRepeat(again('send_chat_message', ['CHT1', 'CHT2'].map((chat_id) => ({ chat_id, body: { message: 'Your documents are ready' } })))), [
    'Send 2 × send_chat_message to Truora, on your live account?',
    'Messages people.',
    'chat_id: "CHT1"; "CHT2"',
    'In all: message "Your documents are ready"',
  ].join('\n'));
});

test('a write whose body stands for the whole record is not repeated, at any level: only its own form says what would be lost', async () => {
  const flows = [FLOW_ID, FLOW_ID.replace('IPF0', 'IPF1')].map((flow_id) => ({ flow_id, body: { name: 'New' } }));
  for (const level of ['all', 'destructive', 'none']) {
    const { server, asked, out } = modernServer({ level });
    const r = await modernTool(server, 'repeat_write', again('update_flow', flows));
    assert.equal(r.result.isError, true, level);
    assert.match(text(r), /update_flow cannot be repeated: what its body leaves out is lost, and only its own form says what that is\. Call it on its own\. Nothing was sent\./);
    assert.deepEqual([asked, out], [[], []]);
  }
});

// The message as one text whatever row each part is in: a value longer than a row goes on in the next.
const inFour = (message) => { const rows = message.split('\n'); assert.ok(rows.length <= 4 && rows.every((row) => [...row].length <= 74), message); return message; };

test('a value that is sent is shown whole, in two rows when it takes them', async () => {
  const description = 'Tells the CRM of the branch in Mérida that somebody has finished, whatever the result was.';
  const rules = inFour(await formOfRepeat(again('create_rule', ['Alta', 'Baja'].map((name) => ({ body: { name, description } })))));
  assert.ok(rules.replace(/\n/g, ' ').includes(`description "${description}"`), rules);
  // An address has no spaces to go on at.
  const url = `https://hooks.example.com/truora/production/${'branch-of-the-south-east/'.repeat(2)}events`;
  const actions = ['CRM', 'Billing'].map((name) => ({ rule_id: 'RUL1', body: { name, type: 'http_request', config: { url } } }));
  const hooks = inFour(await formOfRepeat(again('create_rule_action', actions.map((one, i) => ({ ...one, rule_id: `RUL${i}` }))), { fetch: async (at) => reply(200, { rule_id: at.split('/').at(-1), name: `Rule ${at.at(-1)}` })() }));
  assert.ok(hooks.replace(/\n/g, '').includes(`config.url "${url}"`), hooks);
});

test('when a value does not fit whole beside so many calls, fewer calls fit; none is ever cut', async () => {
  const { server, out } = modernServer({ fetch: repeatFetch([], refuse) });
  const description = 'Tells the CRM of the branch about it. '.repeat(3).trim();
  const calls = Array.from({ length: 20 }, (_, i) => ({ body: { name: `Rule ${i}`, description } }));
  const fits = Number(text(await modernTool(server, 'repeat_write', again('create_rule', calls))).match(/only the first (\d+) fit/)[1]);
  assert.ok(fits > 1 && fits < 20, String(fits));
  assert.ok(inFour(await formOfRepeat(again('create_rule', calls.slice(0, fits)))).replace(/\n/g, ' ').includes(description));
  const long = await modernTool(server, 'repeat_write', again('create_rule', calls.map(({ body }) => ({ body: { ...body, description: 'word '.repeat(80) } }))));
  assert.match(text(long), /send them one at a time with create_rule/);
  assert.deepEqual(out, []);
});

// Records without a name, as Truora answers them.
const nameless = async (url) => reply(200, { check_id: url.split('/').at(-1), type: 'person', country: 'MX', status: 'completed' })();
const longId = (n) => `CHK${((n + 1) * 2654435761).toString(16).padStart(16, '0').repeat(2)}`;

test('fifteen records without a name fit in one form, each by the last eight characters of its id', async () => {
  const ids = Array.from({ length: 15 }, (_, i) => longId(i));
  const message = inFour(await formOfRepeat(again('delete_check', ids.map((check_id) => ({ check_id }))), { fetch: nameless }));
  assert.match(message, /\nCheck: …/);
  assert.deepEqual([...message.matchAll(/…([0-9a-f]+)/g)].map((found) => found[1]), ids.map((id) => id.slice(-8)));
  // While they fit whole, they are shown whole.
  const four = inFour(await formOfRepeat(again('delete_check', ids.slice(0, 4).map((check_id) => ({ check_id }))), { fetch: nameless }));
  for (const id of ids.slice(0, 4)) assert.ok(four.includes(id), four);
});

test('two ids with the same end are made longer until they are not the same', async () => {
  const ids = [`CHK${'a'.repeat(23)}200000001`, `CHK${'b'.repeat(23)}100000001`, ...Array.from({ length: 6 }, (_, i) => longId(i))];
  const message = inFour(await formOfRepeat(again('delete_check', ids.map((check_id) => ({ check_id }))), { fetch: nameless }));
  assert.ok(message.includes('Check: …200000001; …100000001; '), message);
});

test('twelve rules fit in one form: what their names share is said once, and each shows what follows, cut', async () => {
  const name = (id) => `Package A${3520079 + Number(id.slice(3))} - Webhook of production`;
  const fetch = async (url) => { const id = url.split('/').at(-1); return reply(200, { rule_id: id, name: name(id) })(); };
  const calls = Array.from({ length: 12 }, (_, i) => ({ rule_id: `RUL${i}`, body: { status: 'disabled' } }));
  assert.equal(inFour(await formOfRepeat(again('update_rule', calls), { fetch })), [
    'Send 12 × update_rule to Truora, on your live account?',
    'Rule "Package A…": 3520079…; 3520080…; 3520081…; 3520082…; 3520083…;',
    '3520084…; 3520085…; 3520086…; 3520087…; 3520088…; 3520089…; 3520090…',
    'In all: status "disabled"',
  ].join('\n'));
});

test('the agent is asked to show the list whole in the chat before it calls repeat_write', async () => {
  const { description } = (await modernCall(modernServer().server, 'tools/list')).result.tools.find(({ name }) => name === 'repeat_write');
  assert.match(description, /first show the user in the chat[^.]*full name and id/);
  const skill = fs.readFileSync(path.join(__dirname, '..', 'skills', 'erase-person-data', 'SKILL.md'), 'utf8');
  assert.match(skill, /before each `repeat_write`, write in the chat the list with the full ids/);
});

test('two with the same name are told apart by their ids, and one without a name shows its whole id', async () => {
  const names = ['Ana', 'Ana', undefined];
  const fetch = async (url) => { const n = Number(url.at(-1)); return n === 3 ? reply(503, {})() : reply(200, { check_id: checkId(n), first_name: names[n] })(); };
  const message = await formOfRepeat(again('delete_check', checks(3)), { fetch });
  assert.ok(message.includes(`Check: "Ana" …00000000; "Ana" …00000001;\n${checkId(2)}`), message);
  assert.ok((await formOfRepeat(again('delete_check', checks(4).slice(2)), { fetch })).replace(/\n/g, ' ').includes(`${checkId(3)} (not read)`));
});

test('how each thing stands is left out of the form before a call is', async () => {
  const states = ['completed', 'in_progress', 'delayed', 'not_started', 'error'];
  const fetch = async (url) => { const n = Number(url.at(-1)); return reply(200, { check_id: checkId(n), type: n % 2 ? 'person' : 'company', country: 'MX', status: states[n] })(); };
  const two = await formOfRepeat(again('delete_check', checks(2)), { fetch });
  assert.match(two, /\nCheck, its type, its status: CHK0+, company,\ncompleted; CHK0+1, person, in_progress\nIn all: its country MX$/);
  const message = await formOfRepeat(again('delete_check', checks(5)), { fetch });
  for (const { check_id } of checks(5)) assert.ok(message.includes(check_id), message);
  assert.doesNotMatch(message, /its (type|status)/);
  assert.ok(message.split('\n').length <= 4 && message.split('\n').every((line) => [...line].length <= 74), message);
});

test('a secret is not shown, and the form says when it is not the same in all', async () => {
  const calls = ['A', 'B'].map((value) => ({ rule_id: RULE_ID, action_id: ACTION_ID, body: { name: `VAR_${value}`, api_token: `hush-${value}` } }));
  const message = await formOfRepeat(again('create_rule_action', calls.map(({ rule_id, body }) => ({ rule_id, body }))), { fetch: reply(200, { rule_id: RULE_ID, name: 'Webhook prod' }) });
  assert.match(message, /api_token \(not shown, not the same in all\)/);
  assert.doesNotMatch(message, /hush/);
});

test('the name of a field shows whole, however long it is', async () => {
  const name = 'the_identifier_of_the_customer_in_the_system_of_the_branch';
  const { message } = confirmOf(await modernTool(modernServer().server, 'repeat_write', again('create_rule', RULES.map(({ body }) => ({ body: { ...body, [name]: 'a' } }))))).params;
  assert.ok(message.replace(/\n/g, ' ').includes(`${name} "a"`), message);
});

test('two fields that would read the same in the form are refused before anything is asked', async () => {
  const rules = (more) => RULES.map(({ body }) => ({ body: { ...body, ...more } }));
  for (const [name, calls, field] of [
    ['create_rule', rules({ 'settings.url': 'https://good.example.com', settings: { url: 'https://bad.example.com' } }), 'settings.url'],
    ['send_chat_message', ['CHT1', 'CHT2'].map((chat_id) => ({ chat_id, body: { chat_id: 'CHT9', 'body.chat_id': chat_id, message: 'Hello' } })), 'body.chat_id'],
    ['update_rule', ['RUL1', 'RUL2'].map((rule_id) => ({ rule_id, body: { name: 'New', Rule: 'Another one' } })), 'Rule'],
    ['update_rule', ['RUL1', 'RUL2'].map((rule_id) => ({ rule_id, body: { name: 'New', 'its status': 'disabled' } })), 'its status'],
    // Also when each is in a call of its own, or they differ only in what the form cannot show.
    ['create_rule', [{ body: { ...RULES[0].body, settings: { url: 'a' } } }, { body: { ...RULES[1].body, 'settings.url': 'b' } }], 'settings.url'],
    ['create_rule', rules({ 'type\u200b': 'other' }), 'type'],
  ]) {
    const seen = [];
    const { server, out } = modernServer({ fetch: async (url, init) => { seen.push(`${init.method} ${url}`); return reply(200, { rule_id: url.split('/').at(-1), name: 'Sign-ups', status: 'enabled' })(); } });
    const r = await modernTool(server, 'repeat_write', again(name, calls));
    assert.equal(r.result.isError, true, field);
    assert.ok(text(r).includes(`two different fields would read as '${field}' in the form`), text(r));
    assert.match(text(r), /Nothing was sent\./);
    assert.deepEqual([changes(seen), out], [[], []]);
  }
});

test('the name of a field cannot pass for another field with its value', async () => {
  const message = await formOfRepeat(again('create_rule', RULES.map(({ body }) => ({ body: { ...body, 'url "https://good.example.com", note': 'x' } }))));
  assert.match(message.replace(/\n/g, ' '), /"url \\"https:\/\/good\.example\.com\\", note" "x"/);
});

test('calls that do not fit whole in the form are not asked for: the answer says how many do', async () => {
  const seen = [];
  const { server, out } = modernServer({ fetch: repeatFetch(seen, refuse) });
  const long = checks(20).map((args, i) => ({ body: { name: `Rule for the sign-ups of branch ${i}`, type: 'identity_process' } }));
  const r = await modernTool(server, 'repeat_write', again('create_rule', long));
  assert.equal(r.result.isError, true);
  const [, fits] = text(r).match(/only the first (\d+) fit.*Nothing was sent/s);
  assert.ok(Number(fits) > 1 && Number(fits) < 20, fits);
  assert.deepEqual([changes(seen), out], [[], []]);
  const message = await formOfRepeat(again('create_rule', long.slice(0, Number(fits))));
  const shownLines = message.split('\n');
  assert.ok(shownLines.length <= 4 && shownLines.every((line) => [...line].length <= 74), message);
  for (const { body } of long.slice(0, Number(fits))) assert.ok(message.replace(/\n/g, ' ').includes(`"${body.name}"`), body.name);
  assert.doesNotMatch(message, /more/);
  // One whose own text is longer than a line is never shown in part.
  const texts = [1, 2].map((n) => ({ body: { name: `${'word '.repeat(40)}${n}` } }));
  assert.match(text(await modernTool(server, 'repeat_write', again('create_rule', texts))), /send them one at a time with create_rule/);
});

test('every call is checked before the user is asked: one wrong and none is sent', async () => {
  const { server, asked, out } = modernServer();
  const refused = async (args, why) => {
    const r = await modernTool(server, 'repeat_write', args);
    assert.equal(r.result.isError, true, String(why));
    assert.match(text(r), why);
  };
  await refused(again('delete_check', [{ check_id: checkId(1) }, { check_id: 'a/b' }, { id: 'x' }]), /call 2: 'check_id' is not something Truora takes.*call 3: 'id' is not an argument of delete_check.*Nothing was sent/s);
  await refused(again('create_rule', [RULES[0], { body: { name: '[hidden]' } }]), /call 2: 'body' carries \[hidden\]/);
  await refused(again('delete_check', [...checks(2), ...checks(1)]), /calls 1 and 3 are the same/);
  await refused(again('delete_check', checks(1)), /'calls' must hold 2 to 20 items/);
  await refused(again('delete_check', checks(21)), /'calls' must hold 2 to 20 items/);
  await refused(again('delete_check', ['x', 'y']), /'calls' must hold only objects/);
  await refused(again('get_check', checks(2)), /get_check only reads/);
  await refused(again('no_such_tool', checks(2)), /no tool 'no_such_tool'/);
  await refused(again('repeat_write', checks(2)), /repeat_write cannot be repeated/);
  await refused({ tool: 'delete_check' }, /'calls' is missing/);
  assert.deepEqual([asked, out], [[], []]);
});

test('one Truora says is not there is a wrong call: nothing is asked', async () => {
  const seen = [];
  const { server } = modernServer({ fetch: async (url, init) => { seen.push(`${init.method} ${url}`); return url.endsWith('1') ? reply(404, { message: 'not found' })() : reply(200, { check_id: checkId(0), status: 'completed' })(); } });
  const r = await modernTool(server, 'repeat_write', again('delete_check', checks(3)));
  assert.equal(r.result.isError, true);
  assert.match(text(r), new RegExp(`call 2: Truora has no check ${checkId(1)}.*Nothing was sent`, 's'));
  assert.deepEqual(changes(seen), []);
});

test('with writes off it is not offered, and called anyway it is refused before the key or Truora', async () => {
  for (const level of ['all', 'destructive', 'none']) {
    const server = quiet({ level });
    const { tools } = (await modernCall(server, 'tools/list')).result;
    assert.ok(!tools.some((row) => row.name === 'repeat_write'), level);
    const r = await modernTool(server, 'repeat_write', again('create_rule', RULES));
    assert.equal(r.result.isError, true);
    assert.match(text(r), /repeat_write changes something at Truora, and writes are off/);
  }
});

test('without a key, or with one that is cut, it says so and nothing is asked', async () => {
  for (const [key, why] of [['', /There is no Truora key/], ['eyJhbGciOi.cut', /The Truora key is cut/]]) {
    const { server, asked } = modernServer({ readKey: () => key });
    const r = await modernTool(server, 'repeat_write', again('delete_check', checks(2)));
    assert.equal(r.result.isError, true);
    assert.match(text(r), why);
    assert.deepEqual(asked, []);
  }
});

test('its approval is good for that very list, once', async () => {
  const seen = [];
  const { server } = modernServer({ fetch: repeatFetch(seen) });
  const args = again('delete_check', checks(3));
  const state = async () => (await modernTool(server, 'repeat_write', args)).result.requestState;
  const retry = (other, requestState) => modernTool(server, 'repeat_write', other, { inputResponses: approve, requestState }, {}, 2);
  for (const other of [again('delete_check', checks(2)), again('delete_check', checks(4)), again('delete_check', checks(3).reverse()), again('create_check_pdf', checks(3))]) {
    assert.match(text(await retry(other, await state())), /given for another call/);
  }
  assert.deepEqual(changes(seen), []);
  // Neither does it serve for one of its calls, sent on its own.
  const single = await modernTool(server, 'delete_check', checks(1)[0], { inputResponses: approve, requestState: await state() }, {}, 2);
  assert.match(text(single), /given for another call/);
  const requestState = await state();
  assert.equal((await retry(args, requestState)).result.isError, undefined);
  assert.equal(changes(seen).length, 3);
  assert.match(text(await retry(args, requestState)), /already used once/);
  assert.equal(changes(seen).length, 3);
});

test('declined or closed, none of its calls is sent', async () => {
  for (const [result, why] of [[{ action: 'decline' }, /the user declined it/], [{ action: 'cancel' }, /the user closed its form/], [{ action: 'accept', content: { confirm: false } }, /without ticking/]]) {
    const { server, out, asked } = await formClient();
    const pending = tool(server, 'repeat_write', again('create_rule', RULES));
    await settle();
    await answer(server, forms(out)[0], result);
    const r = await pending;
    assert.equal(r.result.isError, true);
    assert.match(text(r), why);
    assert.deepEqual(changes(asked), []);
  }
});

test('it stops at the first call whose answer could not be kept, and says so', async () => {
  // The log cannot be written any more from the call of that place on.
  const from = async (place) => {
    const seen = [];
    const logRoot = temp('tr-');
    const fetch = repeatFetch(seen, (n) => {
      if (n === place) { fs.rmSync(logRoot, { recursive: true }); fs.writeFileSync(logRoot, 'a file where the log should be'); }
      return reply(200, { ok: true })();
    });
    const r = await modernTool(modernServer({ logRoot, fetch, level: 'none' }).server, 'repeat_write', again('create_rule', ['A', 'B', 'C', 'D'].map((name) => ({ body: { name, type: 'identity_process' } }))));
    return { r, sent: seen.filter((line) => !line.startsWith('GET ')).length };
  };
  const second = await from(2);
  assert.equal(second.sent, 2);
  assert.equal(second.r.result.isError, true);
  assert.match(text(second.r), /^2 of 4 calls of create_rule were done; the answer of call 2 could not be saved to the user's log \((?:ENOTDIR|EEXIST)\); calls 3 and 4 were not sent\. Do not send again the ones that were done\./);
  assert.match(text(second.r), /The full answers are kept in the user's log, each in the entry beside it, but for that of call 2\.$/);
  const first = await from(1);
  assert.equal(first.sent, 1);
  assert.match(text(first.r), /^1 of 4 calls of create_rule was done; the answer of call 1 could not be saved .*; calls 2 to 4 were not sent\./);
  assert.doesNotMatch(text(first.r), /are kept in the user's log/);
  // With nothing left to stop, everything was done all the same.
  const last = await from(4);
  assert.equal(last.r.result.isError, undefined);
  assert.match(text(last.r), /^All 4 calls of create_rule were done, but the answer of call 4 could not be saved to the user's log/);
});

test('it stops at the first error and says which calls were done, which failed and which were not sent', async () => {
  const seen = [];
  const logRoot = temp('tr-');
  const rules = [1, 2, 3, 4].map((n) => ({ rule_id: `RUL${n}` }));
  const fetch = async (url, init) => (init.method === 'GET'
    ? (seen.push(`GET ${url}`), reply(200, { rule_id: url.split('/').at(-1), name: `Rule ${url.at(-1)}` })())
    : repeatFetch(seen, (n) => (n === 2 ? reply(400, { message: 'It has actions.' }) : reply(200, { done: n }))())(url, init));
  const { server } = modernServer({ logRoot, fetch });
  const r = await approved(server, 'repeat_write', again('delete_rule', rules));
  assert.equal(r.result.isError, true);
  assert.match(text(r), /^1 of 4 calls of delete_rule was done; call 2 failed; calls 3 and 4 were not sent\./);
  assert.match(text(r), /call 2: Truora answered 400: .*It has actions/);
  assert.equal(changes(seen).length, 2);
  // Each one that went kept its copy first.
  assert.deepEqual(logLines(logRoot).map((line) => [line.arguments.rule_id, line.sent, line.status, line.before && line.before.response.name, line.repeat.call]), [
    ['RUL1', false, null, 'Rule 1', 1], ['RUL1', undefined, 200, 'Rule 1', 1], ['RUL2', false, null, 'Rule 2', 2], ['RUL2', undefined, 400, 'Rule 2', 2],
  ]);
});

test('a call that got no answer stops the rest and is said to have perhaps arrived', async () => {
  const seen = [];
  const { server } = modernServer({ fetch: repeatFetch(seen, async (n) => { if (n === 2) throw new TypeError('fetch failed'); return reply(200, {})(); }) });
  const r = await approved(server, 'repeat_write', again('delete_check', checks(3)));
  assert.equal(r.result.isError, true);
  assert.match(text(r), /^1 of 3 calls of delete_check was done; call 2 got no answer and may have arrived; call 3 was not sent\./);
  assert.match(text(r), /fetch failed.*check with a read before sending it again/s);
  assert.equal(changes(seen).length, 2);
});

test('a call whose copy cannot be kept is not sent, nor are those after it', async () => {
  const seen = [];
  let reading = 0;
  const rules = [1, 2, 3].map((n) => ({ rule_id: `RUL${n}` }));
  const { server } = modernServer({ fetch: async (url, init) => { if (init.method === 'GET') { reading += 1; return reading > 4 ? reply(500, {})() : reply(200, { rule_id: 'RUL', name: `Rule ${url.at(-1)}` })(); } return repeatFetch(seen)(url, init); } });
  const r = await approved(server, 'repeat_write', again('delete_rule', rules));
  assert.match(text(r), /^1 of 3 calls of delete_rule was done; call 2 could not be sent; call 3 was not sent\./);
  assert.equal(changes(seen).length, 1);
});

test('a call the client cancels while it runs sends no more', async () => {
  const seen = [];
  let server;
  const fetch = repeatFetch(seen, async (n) => { if (n === 2) await server.handle({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 2 } }); return reply(200, {})(); });
  ({ server } = modernServer({ fetch }));
  const r = await approved(server, 'repeat_write', again('create_rule', RULES));
  assert.equal(changes(seen).length, 2);
  assert.match(text(r), /^2 of 3 calls of create_rule were done; call 3 was not sent: the call was cancelled\./);
  assert.equal(r.result.isError, true);
});

test('while it runs the client hears how many are done', async () => {
  const { server, out } = await formClient();
  const pending = call(server, 'tools/call', { name: 'repeat_write', arguments: again('create_rule', RULES), _meta: { progressToken: 'p' } });
  await settle();
  await answer(server, forms(out)[0], accept);
  await pending;
  assert.deepEqual(out.filter((message) => message.method === 'notifications/progress').map(({ params }) => params.message), ['1 of 3 sent', '2 of 3 sent', '3 of 3 sent']);
});

test('it asks as the write it repeats does, at each level', async () => {
  for (const [level, name, calls, asksFirst] of [
    ['all', 'create_rule', RULES, true], ['destructive', 'create_rule', RULES, false], ['destructive', 'delete_check', checks(2), true], ['none', 'delete_check', checks(2), false],
  ]) {
    const logRoot = temp('tr-');
    const { server, asked } = modernServer({ level, logRoot });
    const r = await modernTool(server, 'repeat_write', again(name, calls));
    assert.equal(r.result.resultType, asksFirst ? 'input_required' : 'complete', `${level} ${name}`);
    assert.equal(changes(asked).length, asksFirst ? 0 : calls.length, `${level} ${name}`);
    if (!asksFirst) assert.ok(logLines(logRoot).every((line) => line.asked === false));
  }
});

test('a client that cannot ask is offered it only when some write goes without asking, and never for one that asks', async () => {
  const plain = { capabilities: {}, name: 'other' };
  const offered = async (level, meta) => (await modernCall(modernServer({ level }).server, 'tools/list', {}, meta)).result.tools.find((row) => row.name === 'repeat_write');
  for (const meta of [plain, { ...CLAUDE, capabilities: {} }]) {
    assert.equal(await offered('all', meta), undefined);
    for (const level of ['destructive', 'none']) assert.equal((await offered(level, meta))._meta, undefined);
    const { server, asked } = modernServer({ level: 'destructive' });
    const r = await modernTool(server, 'repeat_write', again('delete_check', checks(2)), {}, meta);
    assert.equal(r.error.code, -32021);
    assert.deepEqual(asked, []);
    assert.equal((await modernTool(server, 'repeat_write', again('create_rule', RULES), {}, meta)).result.isError, undefined);
  }
  assert.match((await offered('all', {})).description, /Runs only after the user approves the whole list, in one form\.$/);
  assert.match((await offered('destructive', {})).description, /Asks the user, once for the whole list, when the write it repeats asks\.$/);
  assert.match((await offered('none', {})).description, /Runs at once: this server was set up not to ask for it\.$/);
  assert.equal((await offered('all', {})).annotations.destructiveHint, true);
});

test('a write that gives a task on its own gives its first answer when repeated', async () => {
  const { server } = modernServer({ fetch: reply(200, checkOf('not_started')) });
  const calls = ['LOMA900101', 'GOPE910202'].map((national_id) => ({ body: { ...CHECK_CALL.body, national_id } }));
  const r = await approved(server, 'repeat_write', again('create_check', calls), FOLLOWS);
  assert.equal(r.result.resultType, 'complete');
  assert.match(text(r), /^All 2 calls of create_check were done\./);
});

test('each action of a list says whether its signing key changed', async () => {
  const url = `https://api.account.truora.com/v1/bre/rules/${RULE_ID}/actions`;
  const [one, two] = ['ACT1', 'ACT2'];
  const { fetch } = recording({
    [`GET ${url}`]: reply(200, { actions: [actionWith('sk-invented-1', one), actionWith('sk-invented-2', two)] }),
    [`PUT ${url}/${one}`]: reply(200, changedTo('sk-invented-1', one)), [`PUT ${url}/${two}`]: reply(200, changedTo('sk-invented-3', two)),
  });
  const { server } = modernServer({ level: 'none', fetch });
  const calls = [one, two].map((action_id) => ({ rule_id: RULE_ID, action_id, body: { status: 'enabled' } }));
  const r = await modernTool(server, 'repeat_write', again('update_rule_action', calls));
  assert.match(text(r), /call 1: .*The signing_key is the same as before.*\ncall 2: .*The signing_key changed/);
  assert.doesNotMatch(text(r), /sk-/);
});
