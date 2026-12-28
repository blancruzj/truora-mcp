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

test('an argument on the command line is refused with the usage: there is one environment', () => {
  const run = spawnSync(process.execPath, [SERVER, 'sandbox'], { input: '', encoding: 'utf8', env: withoutTruora });
  assert.equal(run.status, 2);
  assert.match(run.stderr, /usage: truora-mcp/);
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
  test(`in ${file} each verb a write starts with has an ask rule, and the reads have their allow rules`, () => {
    const { allow, ask } = SETTINGS.permissions;
    assert.deepEqual([...allow].sort(), [`${prefix}get_*`, `${prefix}list_*`]);
    for (const op of OPERATIONS.filter((candidate) => candidate.method !== 'GET')) {
      const verb = op.name.split('_')[0];
      assert.ok(ask.includes(`${prefix}${verb}_*`), `${op.name}: no ask rule for ${verb}_*`);
    }
    for (const rule of ask) {
      assert.ok(rule.startsWith(prefix), `${rule} is not for this server`);
      const verb = rule.slice(prefix.length, -2);
      assert.ok(OPERATIONS.some((op) => op.method !== 'GET' && op.name.startsWith(`${verb}_`)), `${rule} asks for no tool`);
    }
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
  assert.deepEqual(spec.env, { TRUORA_API_KEY: '${TRUORA_API_KEY:-}', TRUORA_ALLOW_WRITES: '${TRUORA_ALLOW_WRITES:-}' });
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

test('with TRUORA_ALLOW_WRITES=1, Claude Code is offered all 177 tools', async () => {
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
  assert.match(text(r), /only to a client that has the user approve each such call: Claude Code, or a client that can show the user a form/);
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
    actions: [{ action_id: ACTION_ID, type: 'http_request', status: 'enabled', signing_key: 'sk-9f8e7d',
      config: { url: 'https://abc.execute-api.us-east-1.amazonaws.com/prod/truora/webhook', http_method: 'POST' } }],
    self: `/v1/bre/rules/${RULE_ID}/actions`,
  };
  const seen = text(await tool(quiet({ readKey: () => 'k-123456789', fetch: reply(200, actions) }), 'list_rule_actions', { rule_id: RULE_ID }));
  assert.ok(!seen.includes('sk-9f8e7d'), 'the signing key is in the answer');
  for (const kept of ['"signing_key": "[hidden]"', '"status": "enabled"', '"http_request"', 'https://abc.execute-api.us-east-1.amazonaws.com/prod/truora/webhook']) {
    assert.ok(seen.includes(kept), `${kept} is missing from the answer`);
  }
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
test('server.json describes this package, at its version, with its two variables', () => {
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
    [['TRUORA_API_KEY', true, false], ['TRUORA_ALLOW_WRITES', false, false]]);
});

test('package.json: the name, the command, the files, Node 22, no dependencies, and the tests', () => {
  assert.equal(PACKAGE.name, 'truora-mcp');
  assert.match(PACKAGE.description, /^Unofficial /);
  assert.match(PACKAGE.mcpName, /^io\.github\.[^/]+\/truora-mcp$/);
  assert.match(PACKAGE.repository.url, /^git\+https:\/\/github\.com\/[^/]+\/truora-mcp\.git$/);
  assert.equal(PACKAGE.mcpName.split('/')[0].slice('io.github.'.length), PACKAGE.repository.url.split('/')[3]);
  assert.equal(PACKAGE.license, 'MIT');
  assert.deepEqual(PACKAGE.bin, { 'truora-mcp': 'bin/truora-mcp.js' });
  assert.deepEqual(PACKAGE.files, ['bin/', 'lib/', 'examples/']);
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
  const counts = new Map(AREAS.map(([area]) => [area, [0, 0]]));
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
  assert.deepEqual(total.split('|').slice(2, 4).map((cell) => Number(cell.replace(/\*/g, '').trim())), [84, 93]);
  assert.match(readme, /\*\*177 tools\*\*/);
});

// What is published names no person and no folder of one computer.
test('the published files, server.json and glama.json name neither the copyright holder nor a home folder', () => {
  const files = [
    SERVER, path.join(ROOT, 'lib', 'operations.js'), path.join(ROOT, 'lib', 'response-filter.js'),
    path.join(ROOT, 'examples', 'claude-settings.json'), path.join(ROOT, 'examples', 'claude-settings-plugin.json'),
    path.join(ROOT, 'examples', 'cursor-sandbox.json'), path.join(ROOT, '.claude-plugin', 'plugin.json'), path.join(ROOT, '.claude-plugin', 'marketplace.json'),
    path.join(ROOT, '.cursor-plugin', 'plugin.json'), path.join(ROOT, 'mcp.json'),
    path.join(ROOT, 'README.md'), path.join(ROOT, 'package.json'),
    path.join(ROOT, 'server.json'), path.join(ROOT, 'glama.json'),
    // Not published on npm, but public in the repository.
    __filename, path.join(ROOT, '.github', 'workflows', 'publish.yml'), path.join(ROOT, '.github', 'workflows', 'test.yml'),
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
const settle = () => new Promise((resolve) => setImmediate(resolve));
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
  assert.equal((await call(server, 'tools/list')).result.tools.length, OPERATIONS.length);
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
  assert.deepEqual(asked, [], 'something left before the user answered');
  assert.match(form.params.message, /truora-mcp wants to send delete_check to Truora, on your live account/);
  assert.ok(form.params.message.includes(CHECK_ID));
  assert.deepEqual(form.params.requestedSchema.required, ['confirm']);
  assert.equal(form.params.requestedSchema.properties.confirm.type, 'boolean');
  // A client that fills the field in for you (VS Code shows Yes/No) starts at No, so submitting
  // the form unchanged sends nothing.
  assert.equal(form.params.requestedSchema.properties.confirm.default, false);
  await answer(server, form, { action: 'accept', content: { confirm: true } });
  const r = await pending;
  assert.equal(r.result.isError, undefined);
  assert.deepEqual(asked, [`DELETE https://api.checks.truora.com/v1/checks/${CHECK_ID}`]);
});

test('the form comes before the copy a change keeps; approved, the copy is still taken first', async () => {
  const declined = await formClient();
  const first = tool(declined.server, 'delete_rule', { rule_id: RULE_ID });
  await settle();
  await answer(declined.server, forms(declined.out)[0], { action: 'decline' });
  assert.equal((await first).result.isError, true);
  assert.deepEqual(declined.asked, []);
  const approved = await formClient();
  const second = tool(approved.server, 'delete_rule', { rule_id: RULE_ID });
  await settle();
  await answer(approved.server, forms(approved.out)[0], { action: 'accept', content: { confirm: true } });
  assert.equal((await second).result.isError, undefined);
  assert.deepEqual(approved.asked.map((line) => line.split(' ')[0]), ['GET', 'DELETE']);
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
    assert.deepEqual(asked, []);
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
  assert.deepEqual([...failing.asked, ...silent.asked], []);
});

test('a call the client cancels drops its form: an accept that comes after sends nothing', async () => {
  const { server, out, asked } = await formClient();
  const pending = server.handle({ jsonrpc: '2.0', id: 41, method: 'tools/call', params: { name: 'delete_check', arguments: { check_id: CHECK_ID } } });
  await settle();
  assert.equal(await server.handle({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 41 } }), null);
  assert.match(text(await pending), /the call was cancelled/);
  await answer(server, forms(out)[0], { action: 'accept', content: { confirm: true } });
  await settle();
  assert.deepEqual(asked, []);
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

test('a long text is cut short in the form', async () => {
  const { server, out } = await formClient();
  const pending = tool(server, 'create_flow', { body: { name: 'Big', steps: 'A'.repeat(50000) } });
  await settle();
  const { message } = forms(out)[0].params;
  assert.ok(message.length < 4000, `${message.length} characters`);
  assert.match(message, /more characters/);
  await answer(server, forms(out)[0], { action: 'decline' });
  await pending;
});

test('Claude Code gets no form, even when it declares elicitation: its own prompt asks', async () => {
  const { server, out, asked } = await formClient({}, { name: 'claude-code' });
  const r = await tool(server, 'delete_check', { check_id: CHECK_ID });
  assert.equal(r.result.isError, undefined);
  assert.deepEqual(forms(out), []);
  assert.equal(asked.length, 1);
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
  // Declined, so nothing goes to Truora: the test never reaches the network.
  write({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'delete_check', arguments: { check_id: CHECK_ID } } });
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
    assert.deepEqual(r.result.capabilities, { tools: {} });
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
  assert.equal(r.result.tools.length, OPERATIONS.length);
  assert.ok(Number.isInteger(r.result.ttlMs) && r.result.ttlMs > 0);
  assert.equal(r.result.cacheScope, 'private');
  assert.equal(r.result._meta[SERVER_INFO].name, 'truora-mcp');
});

test('a modern list offers what the client can approve, with writes on, in the order the legacy list has', async () => {
  const names = async (meta, over = { allowWrites: true }) => (await modernCall(quiet(over), 'tools/list', {}, meta)).result.tools.map((row) => row.name);
  const legacy = (await call(await claude(), 'tools/list')).result.tools.map((row) => row.name);
  const reads = READS.map((op) => op.name).sort((a, b) => legacy.indexOf(a) - legacy.indexOf(b));
  assert.deepEqual(await names({}), legacy);
  assert.deepEqual(await names({ capabilities: { elicitation: {} } }), legacy);
  assert.deepEqual(await names({ capabilities: {}, name: 'claude-code' }), legacy);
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
  assert.match(form.params.message, /truora-mcp wants to send delete_check to Truora, on your live account/);
  assert.ok(form.params.message.includes(CHECK_ID));
  assert.deepEqual(form.params.requestedSchema.required, ['confirm']);
  assert.equal(form.params.requestedSchema.properties.confirm.type, 'boolean');
  assert.equal(form.params.requestedSchema.properties.confirm.default, false);
  assert.equal(r.result.ttlMs, undefined);
  assert.deepEqual(asked, []);
  assert.deepEqual(out, []);
});

test('called again with Yes and its state, the write goes once', async () => {
  const { server, asked } = modernServer();
  const args = { check_id: CHECK_ID };
  const first = await modernTool(server, 'delete_check', args);
  const r = await modernTool(server, 'delete_check', args, { inputResponses: approve, requestState: first.result.requestState }, {}, 2);
  assert.equal(r.result.resultType, 'complete');
  assert.equal(r.result.isError, undefined);
  assert.deepEqual(asked, [DELETE_CHECK]);
});

test('the same arguments in another order are the same call', async () => {
  const { server, asked } = modernServer();
  const first = await modernTool(server, 'update_rule', { rule_id: RULE_ID, body: { name: 'x', tags: { a: 1, b: 2 } } });
  const r = await modernTool(server, 'update_rule', { body: { tags: { b: 2, a: 1 }, name: 'x' }, rule_id: RULE_ID }, { inputResponses: approve, requestState: first.result.requestState }, {}, 2);
  assert.equal(r.result.isError, undefined, text(r));
  assert.deepEqual(asked.map((line) => line.split(' ')[0]), ['GET', 'PUT']);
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
    assert.deepEqual(asked, []);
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
  assert.deepEqual(asked, [DELETE_CHECK]);
});

test('an approval for other arguments, another tool, a forged one or one from another process sends nothing', async () => {
  const { server, asked } = modernServer();
  const args = { check_id: CHECK_ID };
  const { requestState } = (await modernTool(server, 'delete_check', args)).result;
  const [payload, mac] = requestState.split('.');
  const forged = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  forged.lapses += 60 * 60 * 1000;
  const otherState = (await modernTool(modernServer().server, 'delete_check', args)).result.requestState;
  for (const [name, callArgs, state, said] of [
    ['delete_check', { check_id: 'CHKffffffffffffffffffffffffffffffff' }, requestState, /another call/],
    ['delete_rule', { rule_id: RULE_ID }, requestState, /another call/],
    ['delete_check', args, `${Buffer.from(JSON.stringify(forged)).toString('base64url')}.${mac}`, /does not come from this server/],
    ['delete_check', args, 'not-a-state', /does not come from this server/],
    ['delete_check', args, otherState, /does not come from this server/],
  ]) {
    const r = await modernTool(server, name, callArgs, { inputResponses: approve, requestState: state }, {}, 2);
    assert.equal(r.result.isError, true, said.source);
    assert.match(text(r), said);
  }
  assert.deepEqual(asked, []);
});

test('an approval older than the form may wait sends nothing', async () => {
  let time = Date.parse('2026-12-28T12:00:00Z');
  const { server, asked } = modernServer({ now: () => new Date(time) });
  const args = { check_id: CHECK_ID };
  const { requestState } = (await modernTool(server, 'delete_check', args)).result;
  time += 10 * 60 * 1000 + 1;
  const r = await modernTool(server, 'delete_check', args, { inputResponses: approve, requestState }, {}, 2);
  assert.match(text(r), /older than 10 minutes/);
  assert.deepEqual(asked, []);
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
  assert.deepEqual(asked, []);
});

test('modern: the form comes before the copy a change keeps, and an approved change still keeps it', async () => {
  const { server, asked } = modernServer();
  const args = { rule_id: RULE_ID };
  const { requestState } = (await modernTool(server, 'delete_rule', args)).result;
  assert.deepEqual(asked, []);
  const r = await modernTool(server, 'delete_rule', args, { inputResponses: approve, requestState }, {}, 2);
  assert.equal(r.result.isError, undefined, text(r));
  assert.deepEqual(asked.map((line) => line.split(' ')[0]), ['GET', 'DELETE']);
});

test('modern: Claude Code asks with its own prompt, so its write goes without a form', async () => {
  const { server, asked } = modernServer();
  const r = await modernTool(server, 'delete_check', { check_id: CHECK_ID }, {}, { name: 'claude-code' });
  assert.equal(r.result.resultType, 'complete');
  assert.equal(r.result.isError, undefined);
  assert.deepEqual(asked, [DELETE_CHECK]);
  const listed = (await modernCall(server, 'tools/list', {}, { name: 'claude-code' })).result.tools.find((row) => row.name === 'delete_check');
  assert.equal(listed._meta['anthropic/requiresUserInteraction'], true);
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
    { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { _meta: meta, name: 'delete_check', arguments: { check_id: CHECK_ID } } },
  ].map((message) => `${JSON.stringify(message)}\n`).join('');
  const root = temp('tr-state-');
  const run = spawnSync(process.execPath, [SERVER], {
    cwd: temp('tr-cwd-'), input, encoding: 'utf8', env: { ...withoutTruora, XDG_STATE_HOME: root, TRUORA_API_KEY: 'k-not-a-real-key', TRUORA_ALLOW_WRITES: '1' },
  });
  const lines = run.stdout.trim().split('\n').map((line) => JSON.parse(line));
  assert.deepEqual(lines.map((line) => line.id), [1, 2, 3]);
  assert.deepEqual(lines[0].result.supportedVersions, [MODERN]);
  assert.equal(lines[1].result.tools.length, OPERATIONS.length);
  assert.equal(lines[2].result.resultType, 'input_required');
  assert.deepEqual(fs.readdirSync(root), []);
});

