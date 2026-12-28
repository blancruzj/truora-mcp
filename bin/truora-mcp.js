#!/usr/bin/env node
'use strict';
// truora-mcp — an unofficial MCP server (stdio) through which an agent works with Truora.
//
// Truora has a single environment, production, and every tool here acts on it. A GET (the
// tools named get_… and list_…) is a read and runs freely. Every other request changes something
// at Truora, and is off unless the server is started with TRUORA_ALLOW_WRITES=1: until then it
// is not offered, and a call to it is refused with how to turn writes on. Turned on, such a
// request runs only after the user approves that very call. In Claude Code it carries the mark
// that makes Claude Code ask each time, in any permission mode. A client that can show the user
// a form (MCP elicitation, as Cursor and VS Code do) is sent one for each such call, and only a
// form the user accepts with its box ticked lets the call go. No other client is offered a
// write. Such a tool is named for what it does, starting with a verb (create_, update_,
// delete_, send_…), so that a settings file can ask per verb too (examples/claude-settings.json).
//
// Before a tool changes or deletes a flow, a rule, a rule's action or another setting that a read
// can give (`backup` in ../lib/operations.js), the server reads it as it stands and writes that
// copy to the log before the change leaves, so the change can be undone. When that read fails,
// or the copy cannot be written, nothing is sent.
//
// The key is read when a tool is called: from TRUORA_API_KEY when the client sets it, else, on
// macOS, from the Keychain item stored once, from the clipboard, with:
//     security add-generic-password -s truora-mcp -a "$USER" -U -w "$(pbpaste)"
//
// The agent receives a filtered copy of every answer (../lib/response-filter.js says what it
// shows). The full answer is kept for the user in the XDG state folder, truora-mcp/ under
// $XDG_STATE_HOME or ~/.local/state, one file per day, 30 days; a file Truora answers with (a
// PDF, a report) is kept there too. No answer says where that folder is, and the agent's
// settings should deny reading it: the unfiltered answers are the user's to read. Starting the
// server sends nothing, reads no key and writes no file.
//
// MCP is spoken by hand (JSON-RPC, one object per line): there is no package to install or
// build, and nothing but Node. Both eras of the protocol are served. A modern client (protocol
// 2026-07-28) says its version, capabilities and name in each request's _meta and is answered
// statelessly; it can ask server/discover what this server speaks, and its form comes back as
// the call's result (input_required), the client calling again with the user's answer. A legacy
// client (2024-11-05 to 2025-11-25) opens with initialize, and its form is a request this server
// sends while the call waits.
const { execFileSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const readline = require('node:readline');
// Found next to the real file, also through the link npm puts on the PATH.
const { filter, listed, MARKS } = require('../lib/response-filter.js');
const { OPERATIONS, HOSTS } = require('../lib/operations.js');
const PACKAGE_VERSION = require('../package.json').version;

// Where the key comes from: this variable when the client sets it, else, on macOS, this
// Keychain item.
const KEY_VARIABLE = 'TRUORA_API_KEY';
const KEYCHAIN_ITEM = 'truora-mcp';
// Writes are offered only when the server is started with this variable set to 1.
const WRITES_VARIABLE = 'TRUORA_ALLOW_WRITES';
// The log folder: in XDG_STATE_HOME when it is set to an absolute path, else in ~/.local/state.
const logRootFor = (env, home) => path.join(
  env.XDG_STATE_HOME && path.isAbsolute(env.XDG_STATE_HOME) ? env.XDG_STATE_HOME : path.join(home, '.local', 'state'), 'truora-mcp',
);
// The protocol versions served: modern ones per request, legacy ones after initialize.
const MODERN_VERSIONS = ['2026-07-28'];
const LEGACY_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const META = 'io.modelcontextprotocol/';
// How long a modern client may keep the list of tools, or this server's description, before
// asking again: they change only with a new version of the server.
const LIST_TTL_MS = 60 * 60 * 1000;
const TIMEOUT_MS = 30000;
const LOG_DAYS = 30;
// How long a write waits for the user to answer its form, and how often meanwhile the client
// hears that the call is still alive (some clients give up on a silent call after a minute).
const APPROVAL_MS = 10 * 60 * 1000;
const PROGRESS_MS = 10 * 1000;
// Elicitation came with this version of the protocol, and its `mode` field with the next.
const FORMS_SINCE = '2025-06-18';
const MODES_SINCE = '2025-11-25';
// `elicitation: {}` means forms; a client that lists its modes must list `form`.
const offersForms = (offered) => offered !== null && typeof offered === 'object' && !Array.isArray(offered)
  && (Object.hasOwn(offered, 'form') || !Object.hasOwn(offered, 'url'));
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

// A JSON value written with its keys in order, so that the same arguments read the same.
function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (isObject(value)) return `{${Object.keys(value).sort().map((name) => `${JSON.stringify(name)}:${canonical(value[name])}`).join(',')}}`;
  return JSON.stringify(value) ?? 'null';
}

// An error answered as a JSON-RPC error rather than as a tool result.
class ProtocolError extends Error {
  constructor(code, message, data) {
    super(message);
    this.code = code;
    this.data = data;
  }
}

// What goes into the path of a request. Truora's ids are letters, digits and underscores
// (IDP…, IPF…, RUL…); an account id may be a CURP, a user is named by an email, a role or a
// variable by a name. None of them holds a slash, a question mark, a hash or a space, so a value
// cannot name another path, a query or a fragment.
const SEGMENT = '^[A-Za-z0-9][A-Za-z0-9_.@+:-]{0,127}$';

const reads = (op) => op.method === 'GET';
const pathNames = (op) => [...op.template.matchAll(/\{(\w+)\}/g)].map((found) => found[1]);
const BODY_HELP = {
  json: 'The JSON body of the request, sent to Truora as it is',
  form: 'The fields of the request, sent form-encoded as Truora expects: a nested object goes as dotted names (electronic_signature_config.document_type) and a list as the same name repeated',
};
const takesBody = (op) => Object.hasOwn(BODY_HELP, op.body);
function properties(op) {
  const result = {};
  for (const name of pathNames(op)) {
    result[name] = { type: 'string', pattern: SEGMENT, description: (op.params && op.params[name]) || name.replace(/_/g, ' ') };
  }
  Object.assign(result, op.query);
  if (takesBody(op)) result.body = { type: 'object', description: BODY_HELP[op.body] };
  return result;
}
// The path values, the query parameters Truora answers 400 without, and the body.
const required = (op) => [
  ...pathNames(op), ...(op.requiredQuery || []), ...(takesBody(op) && op.bodyRequired !== false ? ['body'] : []),
];

// What a write warns of, in its description.
const WARNINGS = {
  billed: 'Truora charges for it.',
  notifies: 'It sends a message to a person.',
  destructive: 'It cannot be undone.',
};
function describe(op) {
  if (reads(op) && op.item) return `${op.description} Each item shows its own fields; what it nests (steps, settings…) reads [in ${op.item}], the tool that gives that item whole.`;
  if (reads(op)) return op.description;
  const notes = Object.keys(WARNINGS).filter((flag) => op[flag]).map((flag) => WARNINGS[flag]);
  if (op.backup) notes.push("The version before the change is kept in the user's log.");
  return [op.description, ...notes, 'Runs only after the user approves the call.'].join(' ');
}

// What a client is told about a tool. A tool that is not a read carries the mark that makes
// Claude Code ask on every call, whatever its permission mode.
const definition = (op) => ({
  name: op.name,
  description: describe(op),
  inputSchema: { type: 'object', properties: properties(op), required: required(op), additionalProperties: false },
  annotations: reads(op) ? { readOnlyHint: true } : { readOnlyHint: false, destructiveHint: Boolean(op.destructive) },
  ...(reads(op) ? {} : { _meta: { 'anthropic/requiresUserInteraction': true } }),
});

const failure = (text) => ({ content: [{ type: 'text', text }], isError: true });

// What is wrong with one value, or null.
function unfit(rule, value) {
  switch (rule.type) {
    case 'integer':
      return Number.isInteger(value) && value >= (rule.minimum ?? value) ? null : `must be a whole number${rule.minimum === undefined ? '' : `, ${rule.minimum} or more`}`;
    case 'boolean':
      return typeof value === 'boolean' ? null : 'must be true or false';
    case 'object':
      return value !== null && typeof value === 'object' && !Array.isArray(value) ? null : 'must be an object';
    case 'array': {
      const allowed = rule.items && rule.items.enum;
      const fits = Array.isArray(value) && value.length > 0
        && value.every((item) => typeof item === 'string' && (!allowed || allowed.includes(item)));
      return fits ? null : `must be a list of ${allowed ? `values among: ${allowed.join(', ')}` : 'texts'}`;
    }
    case 'string':
      if (typeof value !== 'string') return 'must be text';
      if (rule.pattern && !new RegExp(rule.pattern).test(value)) return 'is not something Truora takes in a path (letters, digits and _ . @ + : -)';
      if (rule.enum && !rule.enum.includes(value)) return `must be one of: ${rule.enum.join(', ')}`;
      return null;
    default:
      return null;
  }
}

// What is wrong with the arguments of a call, or null. Nothing a tool does not document is
// ever passed on to Truora.
function problem(op, args) {
  if (args === null || typeof args !== 'object' || Array.isArray(args)) return 'the arguments must be an object';
  const rules = properties(op);
  for (const name of Object.keys(args)) {
    if (!Object.hasOwn(rules, name)) return `'${name}' is not an argument of ${op.name}`;
  }
  for (const name of required(op)) {
    if (args[name] === undefined) return `'${name}' is missing`;
  }
  for (const [name, value] of Object.entries(args)) {
    if (value === undefined) continue;
    const wrong = unfit(rules[name], value);
    if (wrong) return `'${name}' ${wrong}`;
  }
  // An answer read back and sent whole would carry the marks the filter left in place of a
  // header, a secret, a CURP or a phone, and Truora would store the mark instead of the value.
  const mark = args.body === undefined ? null : JSON.stringify(args.body).match(MARKS);
  if (mark) {
    return `'body' carries ${mark[0]}, which stands for a value the filter kept from the agent; sent, it would replace the real one in Truora. Nothing was sent`;
  }
  return null;
}

// A form body: Truora reads nested settings as dotted names, and a list as the name repeated.
function formFields(value, prefix, fields) {
  if (value === undefined || value === null) return fields;
  if (Array.isArray(value)) {
    for (const item of value) formFields(item, prefix, fields);
  } else if (typeof value === 'object') {
    for (const [name, inner] of Object.entries(value)) formFields(inner, prefix ? `${prefix}.${name}` : name, fields);
  } else {
    fields.append(prefix, String(value));
  }
  return fields;
}

function urlFor(op, args) {
  const route = op.template.replace(/\{(\w+)\}/g, (_, name) => encodeURIComponent(args[name]));
  const search = new URLSearchParams();
  for (const name of Object.keys(op.query)) {
    const value = args[name];
    if (value === undefined) continue;
    for (const item of Array.isArray(value) ? value : [value]) search.append(name, String(item));
  }
  const query = search.toString();
  return `${HOSTS[op.host]}${route}${query ? `?${query}` : ''}`;
}

const keychainKey = (item) => execFileSync(
  'security', ['find-generic-password', '-s', item, '-a', os.userInfo().username, '-w'],
  { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
);
// The key: TRUORA_API_KEY when the client sets it, else, on macOS, the Keychain item. Elsewhere
// there is no Keychain to ask. A client that does not expand ${VAR:-} passes it as it is written,
// and that is no key.
const given = (value) => typeof value === 'string' && value !== '' && !/^\$\{[^}]*\}$/.test(value);
const keyFor = (env = process.env, platform = process.platform, keychain = keychainKey) => {
  if (given(env[KEY_VARIABLE])) return env[KEY_VARIABLE];
  return platform === 'darwin' ? keychain(KEYCHAIN_ITEM) : '';
};
// Writes are on only when the variable says 1: any other value, or none, leaves them off.
const writesAllowedBy = (env = process.env) => env[WRITES_VARIABLE] === '1';
// How to give the server its key, said whenever there is none or it is cut. macOS's password
// prompt keeps 128 characters and a Truora key is longer, so the Keychain item is stored from
// the clipboard.
const HOW_TO_SET_THE_KEY = `Set ${KEY_VARIABLE} in this server's environment, or on macOS copy the key and store it in the Keychain with: security add-generic-password -s ${KEYCHAIN_ITEM} -a "$USER" -U -w "$(pbpaste)"`;

// The kind of an answer by its content type: JSON or text is read as text, anything else (a
// PDF, a video, a spreadsheet) is a file.
const isText = (type) => type === '' || /json|^text\/|xml|javascript/.test(type);
const EXTENSIONS = { 'application/pdf': 'pdf', 'video/mp4': 'mp4', 'application/zip': 'zip', 'text/csv': 'csv' };

// What the form of a write shows: the call's arguments, with each long text cut short and the
// whole cut at a size a dialog can show.
const SHOWN_TEXT = 200;
const SHOWN_ALL = 3000;
function shownArguments(args) {
  const text = JSON.stringify(args, (name, value) => (typeof value === 'string' && value.length > SHOWN_TEXT
    ? `${value.slice(0, SHOWN_TEXT)}… [${value.length - SHOWN_TEXT} more characters]`
    : value), 2);
  return text.length > SHOWN_ALL ? `${text.slice(0, SHOWN_ALL)}\n… [${text.length - SHOWN_ALL} more characters]` : text;
}

function createServer({
  fetch, readKey, logRoot, now, allowWrites = false, toClient, approvalMs = APPROVAL_MS, progressMs = PROGRESS_MS,
}) {
  const byName = new Map(OPERATIONS.map((op) => [op.name, op]));

  const serverInfo = { name: 'truora-mcp', version: PACKAGE_VERSION };

  // Who is on the other end: a modern client says it in each request, a legacy one said it once,
  // in initialize (`session`). Claude Code asks the user before a tool that carries the
  // asks-first mark or matches an ask rule. A client that declared form elicitation can show the
  // user a form, so this server asks there itself. Another client has neither, so it is offered
  // the reads only and a write it calls anyway is refused.
  const session = { modern: false, client: '', showsForms: false, version: '' };
  const asksFirst = (who) => who.client === 'claude-code';
  const confirmsInForm = (who) => !asksFirst(who) && who.showsForms && (who.modern || typeof toClient === 'function');
  // A write is offered only when writes were turned on (TRUORA_ALLOW_WRITES=1) and the user
  // approves each such call: in Claude Code's prompt, or in this server's form.
  const writesOn = allowWrites === true;
  const writesAllowed = (who) => writesOn && (asksFirst(who) || confirmsInForm(who));

  // The form that asks the user to approve one write, the same in both eras.
  function formFor(op, args, version) {
    const summary = op.description.split(/(?<=\.)\s/)[0];
    return {
      ...(version >= MODES_SINCE ? { mode: 'form' } : {}),
      message: `truora-mcp wants to send ${op.name} to Truora, on your live account. ${summary}\n\n${shownArguments(args)}\n\nAnswer Yes (or tick the box) and submit to send it. No, declining or closing this sends nothing.`,
      requestedSchema: {
        type: 'object',
        properties: { confirm: { type: 'boolean', title: `Send ${op.name} to Truora`, description: 'Yes sends this call. No, or no answer, sends nothing.', default: false } },
        required: ['confirm'],
      },
    };
  }
  const refusal = (op) => (why) => failure(`${op.name} was not approved: ${why}, so nothing was sent.`);
  // What the user answered, as the agent is told it. Null when the user said Yes.
  function verdict(op, result) {
    const refused = refusal(op);
    if (result.action === 'accept' && isObject(result.content) && result.content.confirm === true) return null;
    if (result.action === 'accept') return refused('the user accepted its form without ticking the box');
    if (result.action === 'decline') return refused('the user declined it');
    return refused('the user closed its form');
  }

  // Requests this server sends the client (elicitation/create), each waiting for its answer, and
  // the approval each tools/call is waiting for, so that a call the client cancels drops it.
  const answers = new Map();
  const approvals = new Map();
  let asked = 0;

  // Asks the user, in a form the client shows, to approve one write. Resolves to null when the
  // user accepted with the box ticked, else to the failure to answer: a decline, a dismissal, an
  // accept without the box, an error from the client, a cancelled call or no answer in time all
  // send nothing.
  async function approval(op, args, params, requestId) {
    asked += 1;
    const id = `truora-mcp-approval-${asked}`;
    const answered = new Promise((resolve) => answers.set(id, resolve));
    toClient({ jsonrpc: '2.0', id, method: 'elicitation/create', params: formFor(op, args, session.version) });
    // While the user reads the form, the client hears every so often that the call is alive.
    const meta = params._meta;
    const progressToken = meta && (typeof meta.progressToken === 'string' || typeof meta.progressToken === 'number') ? meta.progressToken : undefined;
    let progress = 0;
    const ticker = progressToken === undefined ? null : setInterval(() => {
      progress += 1;
      toClient({ jsonrpc: '2.0', method: 'notifications/progress', params: { progressToken, progress, message: `Waiting for the user to approve ${op.name}` } });
    }, progressMs);
    if (ticker) ticker.unref();
    let timer;
    const outcome = await Promise.race([
      answered,
      new Promise((resolve) => { timer = setTimeout(() => resolve({ expired: true }), approvalMs); }),
      new Promise((resolve) => { if (requestId !== undefined) approvals.set(requestId, () => resolve({ cancelled: true })); }),
    ]);
    clearInterval(ticker);
    clearTimeout(timer);
    answers.delete(id);
    approvals.delete(requestId);
    const refused = refusal(op);
    if (outcome.expired) return refused(`the user did not answer its form within ${Math.round(approvalMs / 60000)} minutes`);
    if (outcome.cancelled) return refused('the call was cancelled');
    if (outcome.error) return refused(`the client could not show its form (${outcome.error.message || 'error'})`);
    return verdict(op, isObject(outcome.result) ? outcome.result : {});
  }

  // The same approval for a modern client, which this server never sends a request: the call is
  // answered with the form (input_required) and a state that only this process can have signed,
  // naming this tool, a nonce and when it lapses; the arguments the form showed stay here, under
  // that nonce, and never travel in the state. The client calls again with the user's answer
  // and that state. An approval is good for one call, the one it names, for as long as a legacy
  // form waits; a state that is forged, for another call, lapsed or already used sends nothing.
  const stateKey = crypto.randomBytes(32);
  const asking = new Map();
  const spent = new Map();
  const sign = (payload) => crypto.createHmac('sha256', stateKey).update(payload).digest('base64url');
  const forget = (time) => {
    for (const [nonce, lapses] of spent) if (lapses < time) spent.delete(nonce);
    for (const [nonce, held] of asking) if (held.lapses < time) asking.delete(nonce);
  };
  function stateFor(op, args) {
    const time = now().getTime();
    forget(time);
    const nonce = crypto.randomBytes(16).toString('base64url');
    const lapses = time + approvalMs;
    asking.set(nonce, { args: canonical(args), lapses });
    const payload = Buffer.from(JSON.stringify({ tool: op.name, server: serverInfo.name, lapses, nonce })).toString('base64url');
    return `${payload}.${sign(payload)}`;
  }
  function readState(text) {
    if (typeof text !== 'string') return null;
    const [payload, mac, ...rest] = text.split('.');
    if (!payload || !mac || rest.length > 0) return null;
    const expected = Buffer.from(sign(payload));
    const given = Buffer.from(mac);
    if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;
    try {
      const state = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
      return isObject(state) ? state : null;
    } catch {
      return null;
    }
  }
  function approvalInRetry(op, args, params, who) {
    const ask = () => ({
      resultType: 'input_required',
      inputRequests: { confirm: { method: 'elicitation/create', params: formFor(op, args, who.version) } },
      requestState: stateFor(op, args),
    });
    if (params.requestState === undefined) return ask();
    const refused = refusal(op);
    const state = readState(params.requestState);
    if (!state) return refused('its approval does not come from this server (call the tool again for a new form)');
    if (state.tool !== op.name || state.server !== serverInfo.name) return refused('its approval was given for another call');
    const time = now().getTime();
    if (!(time <= state.lapses)) return refused(`its approval is older than ${Math.round(approvalMs / 60000)} minutes (call the tool again for a new form)`);
    if (spent.has(state.nonce)) return refused('its approval was already used once');
    const held = asking.get(state.nonce);
    if (!held || held.args !== canonical(args)) return refused('its approval was given for another call');
    const result = isObject(params.inputResponses) ? params.inputResponses.confirm : undefined;
    // An answer that is missing is asked for again, with a new form.
    if (!isObject(result)) return ask();
    forget(time);
    asking.delete(state.nonce);
    spent.set(state.nonce, state.lapses);
    return verdict(op, result);
  }

  // One request. A GET that Truora redirects within its own host is asked once more; a GET
  // redirected anywhere else is a file waiting at that link, which is kept, not followed, so the
  // key stays with its host. Anything that is not a GET is sent once and never again: its
  // redirect is an error.
  async function send(op, url, key, body) {
    const headers = { 'Truora-API-Key': key };
    let payload;
    if (body !== undefined && op.body === 'json') {
      headers['Content-Type'] = 'application/json';
      payload = JSON.stringify(body);
    } else if (body !== undefined && op.body === 'form') {
      headers['Content-Type'] = 'application/x-www-form-urlencoded';
      payload = formFields(body, '', new URLSearchParams()).toString();
    }
    const init = { method: op.method, headers, body: payload, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS) };
    const first = await fetch(url, init);
    if (first.status < 300 || first.status >= 400) return first;
    if (!reads(op)) throw new Error(`Truora answered ${first.status}, a redirect; a request that changes something is never sent again`);
    const location = first.headers.get('location');
    if (!location) return first;
    const next = new URL(location, url);
    if (next.origin !== new URL(url).origin) return first;
    return fetch(next.href, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  }

  // An answer, read whole: its status, and its text, a file, or the link it points at.
  async function readAnswer(response, withoutKey) {
    const answer = { status: response.status };
    if (response.status >= 300 && response.status < 400) {
      answer.location = response.headers.get('location') || '';
      return answer;
    }
    const type = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (isText(type)) {
      answer.text = withoutKey(await response.text());
    } else {
      answer.file = { type, data: Buffer.from(await response.arrayBuffer()) };
    }
    return answer;
  }
  const parsed = (answer) => {
    if (answer.text === undefined || answer.text.trim() === '') return undefined;
    try {
      return JSON.parse(answer.text);
    } catch {
      return answer.text;
    }
  };

  // The full answer, for the user: one line per call in the day's file. A file Truora answered
  // with goes beside it, named after the entry.
  function record(entry) {
    const at = now();
    const id = crypto.randomBytes(4).toString('hex');
    const file = path.join(logRoot, `${at.toISOString().slice(0, 10)}.jsonl`);
    try {
      fs.mkdirSync(logRoot, { recursive: true, mode: 0o700 });
      fs.chmodSync(logRoot, 0o700);
      const line = { time: at.toISOString(), id, ...entry };
      if (entry.file) {
        const name = `${at.toISOString().slice(0, 10)}-${id}.${EXTENSIONS[entry.file.type] || 'bin'}`;
        fs.writeFileSync(path.join(logRoot, name), entry.file.data, { mode: 0o600 });
        line.file = { name, type: entry.file.type, bytes: entry.file.data.length };
      }
      fs.appendFileSync(file, `${JSON.stringify(line)}\n`, { mode: 0o600 });
      const oldest = new Date(at.getTime() - LOG_DAYS * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
      for (const name of fs.readdirSync(logRoot)) {
        if (/^\d{4}-\d{2}-\d{2}[.-]/.test(name) && name.slice(0, 10) < oldest) fs.unlinkSync(path.join(logRoot, name));
      }
      return { id, note: `Fields marked [hidden] are not shown here. The full answer is kept in the user's log, entry ${id}.` };
    } catch (error) {
      const why = error.code || error.name;
      return { id: null, why, note: `Fields marked [hidden] are not shown here. The full answer could not be saved to the user's log (${why}).` };
    }
  }

  async function callTool(params, requestId, who = session) {
    const op = byName.get(params.name);
    if (!op) return failure(`There is no tool '${params.name}' here.`);
    if (!reads(op) && !writesOn) {
      return failure(`${op.name} changes something at Truora, and writes are off: only the reads are available. To turn writes on, start this server with ${WRITES_VARIABLE}=1 in its environment (with Claude Code: claude mcp add ... -e ${WRITES_VARIABLE}=1 ...); each write then runs only after the user approves that call, in Claude Code or in a form from a client that can show one.`);
    }
    if (!reads(op) && !writesAllowed(who)) {
      const why = `${op.name} is not a read, so it is offered only to a client that has the user approve each such call: Claude Code, or a client that can show the user a form (MCP elicitation). From this client only the reads are available.`;
      // A modern client is told, as the protocol has it, which capability it did not declare.
      if (who.modern) throw new ProtocolError(-32021, why, { requiredCapabilities: { elicitation: { form: {} } } });
      return failure(why);
    }
    const args = params.arguments === undefined ? {} : params.arguments;
    const wrong = problem(op, args);
    if (wrong) return failure(`${op.name}: ${wrong}.`);

    let key = '';
    try {
      key = String(readKey()).trim();
    } catch {
      key = '';
    }
    if (!key) {
      return failure(`There is no Truora key, so nothing was sent. ${HOW_TO_SET_THE_KEY}`);
    }
    // A Truora key is a token of three parts separated by dots. One that starts like a token and
    // has fewer parts was cut, most likely by macOS's password prompt, and Truora would answer
    // 401 to it.
    if (key.startsWith('eyJ') && key.split('.').length < 3) {
      return failure(`The Truora key is cut: ${key.length} characters and ${key.split('.').length} of the 3 parts of a Truora key (macOS's password prompt keeps only 128). Nothing was sent. To give it whole: ${HOW_TO_SET_THE_KEY}`);
    }
    // Should Truora ever echo the key, it is taken out of what is answered and kept. A real key
    // is long; a short one would only chop ordinary words.
    const withoutKey = (text) => (key.length < 8 ? text : text.split(key).join('[key]'));

    // Outside Claude Code, the user approves this very call in a form before anything leaves,
    // the copy below included.
    if (!reads(op) && !asksFirst(who)) {
      const refused = who.modern ? approvalInRetry(op, args, params, who) : await approval(op, args, params, requestId);
      if (refused) return refused;
    }

    // A change to a flow, a rule, an action or another setting waits for a copy of how it stands
    // now.
    let before;
    if (op.backup) {
      const reader = byName.get(op.backup);
      const readArgs = Object.fromEntries(pathNames(reader).map((name) => [name, args[name]]));
      let copy;
      try {
        copy = await readAnswer(await send(reader, urlFor(reader, readArgs), key), withoutKey);
      } catch (error) {
        return failure(`${op.name}: what it would change could not be read first (${withoutKey(error.message)}), so nothing was sent.`);
      }
      if (!(copy.status >= 200 && copy.status < 300)) {
        return failure(`${op.name}: what it would change could not be read first (Truora answered ${copy.status} to ${reader.name}), so nothing was sent.`);
      }
      before = { tool: reader.name, status: copy.status, response: parsed(copy) };
      // The copy is kept before the change leaves, in a line of its own. Kept only with the
      // result, it would be lost exactly when the log cannot be written, with the change
      // already made. The line of the result holds it too.
      const copyKept = record({ tool: op.name, arguments: args, before, sent: false, status: null });
      if (copyKept.id === null) {
        return failure(`${op.name}: the copy of what it would change could not be saved to the user's log (${copyKept.why}), so nothing was sent.`);
      }
    }

    const entry = { tool: op.name, arguments: args, ...(before ? { before } : {}) };
    let answer;
    try {
      answer = await readAnswer(await send(op, urlFor(op, args), key, args.body), withoutKey);
    } catch (error) {
      const why = withoutKey(error.message);
      if (reads(op)) return failure(`Truora could not be asked: ${why}`);
      // A write that got no answer may already have left: it is kept, so nobody sends it again
      // without looking first.
      const kept = record({ ...entry, status: null, response: why });
      return failure(`${op.name} got no answer from Truora: ${why}. It may have reached Truora all the same: check with a read before sending it again.\n\n${kept.note}`);
    }

    const { status } = answer;
    const fine = status >= 200 && status < 400;
    if (answer.location !== undefined) {
      const kept = record({ ...entry, status, location: answer.location });
      return { content: [{ type: 'text', text: `Truora answered ${status}: what was asked for waits at a link, kept for the user.\n\n${kept.note}` }] };
    }
    if (answer.file) {
      const kept = record({ ...entry, status, file: answer.file });
      const said = `Truora answered ${status} with a file (${answer.file.type || 'no type'}, ${answer.file.data.length} bytes), kept for the user.\n\n${kept.note}`;
      return fine ? { content: [{ type: 'text', text: said }] } : failure(said);
    }
    const body = parsed(answer);
    const kept = record({ ...entry, status, response: body === undefined ? null : body });
    if (body === undefined || typeof body === 'string') {
      // Text that is not JSON is not shown. A 2xx still means it was done: a write is not to be
      // sent again.
      const said = `Truora answered ${status} ${body === undefined ? 'with no content' : 'with something that is not JSON'}.\n\n${kept.note}`;
      return fine ? { content: [{ type: 'text', text: said }] } : failure(said);
    }
    if (!fine) return failure(`Truora answered ${status}: ${JSON.stringify(filter(body, { shows: op.shows, error: true }))}\n\n${kept.note}`);
    const seen = filter(body, { shows: op.shows, reveal: op.reveal });
    return { content: [{ type: 'text', text: `${JSON.stringify(op.item ? listed(seen, op.item) : seen, null, 2)}\n\n${kept.note}` }] };
  }

  const listFor = (who) => OPERATIONS.filter((op) => reads(op) || writesAllowed(who)).map(definition);
  // What this server speaks, for a modern client that asks before anything else (or probes to
  // learn whether this server is modern at all).
  const discover = () => ({
    supportedVersions: MODERN_VERSIONS,
    capabilities: { tools: {} },
    ttlMs: LIST_TTL_MS,
    cacheScope: 'public',
  });
  const methods = {
    initialize: (params) => {
      session.client = isObject(params.clientInfo) && typeof params.clientInfo.name === 'string' ? params.clientInfo.name : '';
      const protocolVersion = LEGACY_VERSIONS.includes(params.protocolVersion) ? params.protocolVersion : LEGACY_VERSIONS[0];
      session.version = protocolVersion;
      session.showsForms = protocolVersion >= FORMS_SINCE && offersForms(params.capabilities && params.capabilities.elicitation);
      return { protocolVersion, capabilities: { tools: {} }, serverInfo };
    },
    ping: () => ({}),
    'tools/list': () => ({ tools: listFor(session) }),
    'tools/call': callTool,
  };
  // A modern request: every result says what it is (complete, or input_required for a form) and
  // which server answered it. The list depends on what the client can approve, so it is kept
  // per client (private).
  const modernMethods = {
    'tools/list': (params, id, who) => ({ tools: listFor(who), ttlMs: LIST_TTL_MS, cacheScope: 'private' }),
    'tools/call': callTool,
  };
  const answered = (id, result) => ({
    jsonrpc: '2.0', id, result: { resultType: 'complete', ...result, _meta: { ...(isObject(result._meta) ? result._meta : {}), [`${META}serverInfo`]: serverInfo } },
  });
  const rejected = (id, code, message, data) => ({ jsonrpc: '2.0', id, error: { code, message, ...(data === undefined ? {} : { data }) } });
  async function modern(message, params, meta) {
    const version = meta[`${META}protocolVersion`];
    if (!MODERN_VERSIONS.includes(version)) return rejected(message.id, -32022, 'Unsupported protocol version', { supported: MODERN_VERSIONS, requested: version });
    const capabilities = meta[`${META}clientCapabilities`];
    if (!isObject(capabilities)) return rejected(message.id, -32602, `Invalid params: _meta must carry ${META}clientCapabilities`);
    const info = meta[`${META}clientInfo`];
    const who = {
      modern: true, version, client: isObject(info) && typeof info.name === 'string' ? info.name : '', showsForms: offersForms(capabilities.elicitation),
    };
    const method = modernMethods[message.method];
    if (!method) return rejected(message.id, -32601, `Method not found: ${message.method}`);
    return answered(message.id, await method(params, message.id, who));
  }

  async function handle(message) {
    const object = message !== null && typeof message === 'object' && !Array.isArray(message);
    // The client's answer to a request of this server: it goes to what waits for it, and is not
    // answered. One that nothing waits for is dropped.
    if (object && message.method === undefined && ('result' in message || 'error' in message)) {
      const resolve = answers.get(message.id);
      if (resolve) resolve(message);
      return null;
    }
    const valid = object && typeof message.method === 'string';
    if (!valid) return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request' } };
    if (!('id' in message)) {
      // A call the client cancels no longer waits for its form.
      if (message.method === 'notifications/cancelled' && message.params) {
        const cancel = approvals.get(message.params.requestId);
        if (cancel) cancel();
      }
      return null;
    }
    const params = isObject(message.params) ? message.params : {};
    try {
      // Asked in either era, before anything else or not at all.
      if (message.method === 'server/discover') return answered(message.id, discover());
      if (isObject(params._meta) && Object.hasOwn(params._meta, `${META}protocolVersion`)) return await modern(message, params, params._meta);
      const method = methods[message.method];
      if (!method) return rejected(message.id, -32601, `Method not found: ${message.method}`);
      return { jsonrpc: '2.0', id: message.id, result: await method(params, message.id) };
    } catch (error) {
      if (error instanceof ProtocolError) return rejected(message.id, error.code, error.message, error.data);
      return rejected(message.id, -32603, error.message);
    }
  }

  return { handle };
}

function main(argv) {
  if (argv.length > 2) {
    process.stderr.write('usage: truora-mcp\n');
    process.exit(2);
  }
  const server = createServer({
    fetch: globalThis.fetch,
    readKey: () => keyFor(),
    logRoot: logRootFor(process.env, os.homedir()),
    now: () => new Date(),
    allowWrites: writesAllowedBy(process.env),
    toClient: (message) => process.stdout.write(`${JSON.stringify(message)}\n`),
  });
  const send = (answer) => { if (answer) process.stdout.write(`${JSON.stringify(answer)}\n`); };
  readline.createInterface({ input: process.stdin, crlfDelay: Infinity }).on('line', (line) => {
    if (!line.trim()) return;
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
      return;
    }
    server.handle(message).then(send);
  });
}

module.exports = {
  createServer, keychainKey, keyFor, writesAllowedBy, logRootFor, KEY_VARIABLE, KEYCHAIN_ITEM, WRITES_VARIABLE, OPERATIONS, HOSTS,
};
if (require.main === module) main(process.argv);
