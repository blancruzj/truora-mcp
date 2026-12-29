#!/usr/bin/env node
'use strict';
// truora-mcp — an unofficial MCP server (stdio) through which an agent works with Truora.
//
// Truora has a single environment, production, and every tool here acts on it. A GET (the
// tools named get_… and list_…) is a read and runs freely. Every other request changes something
// at Truora, and is off unless the server is started with TRUORA_ALLOW_WRITES=1: until then it
// is not offered, and a call to it is refused with how to turn writes on. Turned on, such a
// request runs only after the user approves that very call, in a form that sums it up in four
// lines (MCP elicitation: Claude Code, VS Code and Cursor show it). A Claude Code too old to show
// forms gets the mark that makes it ask each time itself, in any permission mode. No other client
// is offered a write. Such a tool is named for what it does, starting with a verb (create_,
// update_, delete_, send_…), so that a settings file can name tools per verb too.
//
// Whoever turns writes on may ask to be asked less, with TRUORA_APPROVAL: `all` (the default) asks
// before every write, `destructive` only before those that cannot be undone, `none` before none.
// It is read once, when the server starts: no tool and no argument changes it.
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
// settings should deny reading it: the unfiltered answers are the user's to read, one entry at a
// time with `truora-mcp log <id>` (../lib/log-entry.js), which prints only to a terminal. Starting
// the server sends nothing, reads no key and writes no file.
//
// Besides its tools the server gives a modern client skills (../skills, ../lib/skills.js): how to
// do a whole job with these tools. And what Truora goes on with after it answers (a check, a
// batch, a report, a PDF, a recording) is answered to a client that can follow it with a task
// (../lib/tasks.js, `task` in ../lib/operations.js) that ends with the result.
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
const { LINE, cut, fields, fitting, plain, quoted, summary } = require('../lib/form.js');
const { loadSkills, EXTENSION: SKILLS_EXTENSION } = require('../lib/skills.js');
const tasks = require('../lib/tasks.js');
const { showEntry } = require('../lib/log-entry.js');
const { pooled } = require('../lib/pool.js');
const { formOfMany, partsOf, placesOf } = require('../lib/repeat.js');
const PACKAGE_VERSION = require('../package.json').version;

// Where the key comes from: this variable when the client sets it, else, on macOS, this
// Keychain item.
const KEY_VARIABLE = 'TRUORA_API_KEY';
const KEYCHAIN_ITEM = 'truora-mcp';
// Writes are offered only when the server is started with this variable set to 1.
const WRITES_VARIABLE = 'TRUORA_ALLOW_WRITES';
// Which of them ask the user first: all, destructive or none.
const APPROVAL_VARIABLE = 'TRUORA_APPROVAL';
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
// How long the form of a write waits for the name of what the write acts on.
const LOOK_UP_MS = 10000;
// How many calls of one write a single approval may cover, if they fit in its form, and how many
// requests for the names of what they act on are under way at once.
const MOST_REPEATED = 20;
const AT_ONCE = 5;
// How long a task whose read does not say how the work goes is taken to be going on.
const PATIENCE_MS = 30 * 60 * 1000;
const SKILLS_ROOT = path.join(__dirname, '..', 'skills');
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

// Tools that are not one request of Truora's API: what each does is written in createServer
// (`localCalls`). They take the arguments listed here. One that is not a read (`reads`) is off with
// the writes and asks as they do, but only in a form of this server, since nothing else would say
// what it does.
const local = (name, properties, required, description, options = {}) => ({ name, local: true, properties, required, description, ...options });
const LOCAL_TOOLS = [
  local('repeat_write', {
    tool: { type: 'string', description: 'Name of the write to repeat' },
    calls: { type: 'array', items: { type: 'object' }, minItems: 2, maxItems: MOST_REPEATED, description: 'The arguments of each call, as that write takes them, in the order to send them' },
  }, ['tool', 'calls'],
  `Sends several calls of one write of this server, 2 to ${MOST_REPEATED}, one by one and in order, with a single approval of the whole list. Use it instead of calling the same write many times. All are checked before the user is asked: with one wrong, none is sent. It stops at the first that fails, and says which were done, which failed and which were not sent. The user must see every call whole in the form, so fewer may fit: the answer then says how many. To check many people start a batch (create_batch) instead.`, {
    repeats: true,
    asking: { all: 'Runs only after the user approves the whole list, in one form.', destructive: 'Asks the user, once for the whole list, when the write it repeats asks.' },
    form: { title: 'Send all these calls to Truora', yes: 'Yes sends all of them. No, or no answer, sends none.', does: 'send them all' },
  }),
];

const reads = (op) => (op.local ? Boolean(op.reads) : op.method === 'GET');
const pathNames = (op) => [...op.template.matchAll(/\{(\w+)\}/g)].map((found) => found[1]);
const BODY_HELP = {
  json: 'The JSON body of the request, sent to Truora as it is',
  form: 'The fields of the request, sent form-encoded as Truora expects: a nested object goes as dotted names (electronic_signature_config.document_type) and a list as the same name repeated',
};
const takesBody = (op) => Object.hasOwn(BODY_HELP, op.body);
function properties(op) {
  if (op.local) return op.properties;
  const result = {};
  for (const name of pathNames(op)) {
    result[name] = { type: 'string', pattern: SEGMENT, description: (op.params && op.params[name]) || name.replace(/_/g, ' ') };
  }
  Object.assign(result, op.query);
  if (takesBody(op)) result.body = { type: 'object', description: BODY_HELP[op.body] };
  return result;
}
// The path values, the query parameters Truora answers 400 without, and the body.
const required = (op) => (op.local ? op.required : [
  ...pathNames(op), ...(op.requiredQuery || []), ...(takesBody(op) && op.bodyRequired !== false ? ['body'] : []),
]);

// What a write warns of, in its description.
const WARNINGS = {
  billed: 'Truora charges for it.',
  notifies: 'It sends a message to a person.',
  destructive: 'It cannot be undone.',
};
// Which writes wait for the user's approval, by what the installer chose: a read never does.
const LEVELS = ['all', 'destructive', 'none'];
const asksFor = (op, level) => !reads(op) && (level === 'all' || (level === 'destructive' && Boolean(op.destructive)));

function describe(op, asks, level) {
  if (reads(op) && op.item) return `${op.description} Each item shows its own fields; what it nests (steps, settings…) reads [in ${op.item}], the tool that gives that item whole.`;
  if (reads(op)) return op.description;
  if (op.asking && op.asking[level]) return `${op.description} ${op.asking[level]}`;
  const notes = Object.keys(WARNINGS).filter((flag) => op[flag]).map((flag) => WARNINGS[flag]);
  if (op.backup) notes.push("The version before the change is kept in the user's log.");
  return [
    op.description, ...notes,
    asks ? 'Runs only after the user approves the call.' : 'Runs at once: this server was set up not to ask for it.',
  ].join(' ');
}

// What a client is told about a tool. `asks` says whether it waits for the user's approval, and
// `marked` whether it carries the mark that makes Claude Code ask on every call, whatever its
// permission mode.
const definition = (op, asks, marked, level) => ({
  name: op.name,
  description: describe(op, asks, level),
  inputSchema: { type: 'object', properties: properties(op), required: required(op), additionalProperties: false },
  annotations: reads(op) ? { readOnlyHint: true } : { readOnlyHint: false, destructiveHint: Boolean(op.destructive || op.repeats) },
  ...(marked ? { _meta: { 'anthropic/requiresUserInteraction': true } } : {}),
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
      if (rule.items && rule.items.type === 'object') {
        if (!Array.isArray(value) || value.length < rule.minItems || value.length > rule.maxItems) {
          return `must hold ${rule.minItems} to ${rule.maxItems} items${Array.isArray(value) ? `, not ${value.length}` : ''}`;
        }
        return value.every(isObject) ? null : 'must hold only objects';
      }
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
// An .xlsx has "xml" in the middle of its type and is no text.
const isText = (type) => type === '' || /json|^text\/|[/+]xml$|javascript/.test(type);
const EXTENSIONS = {
  'application/pdf': 'pdf', 'video/mp4': 'mp4', 'application/zip': 'zip', 'text/csv': 'csv',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
};

// What an answer of 403 that names a permission means, which Truora does not say. Any other 403 (a
// path it does not know, for one) is told as it came.
const LACKS_PERMISSION = 'That permission is the key\'s: it is given in Truora\'s dashboard, by the user, and no tool here can give it. list_permissions with list: "user" shows the ones this key has. Calling again is no use until the key is changed.';
const aboutPermission = (status, text = '') => (status === 403 && /permission|permiso/i.test(text) ? ` ${LACKS_PERMISSION}` : '');

// Which writes ask first, as the installer set it. A value that is not one of the levels asks for
// all of them, and is reported (`unknown`).
function levelFor(env = process.env) {
  const value = given(env[APPROVAL_VARIABLE]) ? env[APPROVAL_VARIABLE].trim().toLowerCase() : 'all';
  return LEVELS.includes(value) ? { level: value } : { level: 'all', unknown: env[APPROVAL_VARIABLE] };
}

// What a write acts on, when the call names it by its id: what it is called, and the read that
// tells its name for the form.
const ACTS_ON = {
  flow_id: { called: 'Flow', reader: 'get_flow' },
  flow: { called: 'Flow', reader: 'get_flow' },
  rule_id: { called: 'Rule', reader: 'get_rule' },
  check_id: { called: 'Check', reader: 'get_check' },
  continuous_check_id: { called: 'Continuous check', reader: 'get_continuous_check' },
  batch_id: { called: 'Batch', reader: 'get_batch' },
  process_id: { called: 'Process', reader: 'get_process_result' },
  validation_id: { called: 'Validation', reader: 'get_validation' },
  inbound_flow_id: { called: 'Inbound flow', reader: 'get_whatsapp_inbound' },
  outbound_id: { called: 'Outbound message', reader: 'get_whatsapp_outbound' },
  waba_line: { called: 'WhatsApp line', reader: 'get_waba_line' },
  catalog_id: { called: 'Catalog', reader: 'get_catalog' },
  contact_id: { called: 'Contact', reader: 'get_contact' },
  segment_id: { called: 'Segment', reader: 'get_segment' },
};
function targetOf(args) {
  for (const [name, about] of Object.entries(ACTS_ON)) {
    for (const holder of [args, isObject(args.body) ? args.body : {}]) {
      if (typeof holder[name] === 'string' && new RegExp(SEGMENT).test(holder[name])) return { ...about, name, id: holder[name] };
    }
  }
  return null;
}
// A field of an answer, at its top or one level in: Truora wraps some records ({ check: {…} }).
const pick = (body, name) => (isObject(body) ? [body, ...Object.values(body)] : [])
  .filter(isObject).find((holder) => Object.hasOwn(holder, name))?.[name];

// The record itself, in an answer that may wrap it ({ check: {…} }): the part that holds the id.
const recordIn = (body, target) => (isObject(body) ? [body, ...Object.values(body)] : [])
  .find((holder) => isObject(holder) && holder[target.name] === target.id);

// Every object in a value, itself and what it nests.
const objectsIn = (value) => (Array.isArray(value) ? value.flatMap(objectsIn)
  : isObject(value) ? [value, ...Object.values(value).flatMap(objectsIn)] : []);
// Whether a change left a secret of Truora's as it was (`keeps` in ../lib/operations.js): told
// without it, by the copy from before and the answer, and only when both bring it. Each is searched
// for the very record that was changed, by its id, and the secret is wherever that record has it:
// an action has its `signing_key` in its `config`.
function aboutSecret(op, args, before, body) {
  const { field, id } = op.keeps;
  const brought = (answer) => objectsIn(answer).filter((holder) => holder[id] === args[id]).flatMap(objectsIn)
    .map((holder) => holder[field]).find((value) => typeof value === 'string' && value !== '');
  const was = brought(before && before.response);
  const is = brought(body);
  if (was && is) {
    return was === is ? `The ${field} is the same as before this change.`
      : `The ${field} changed: what checks it must be given the new one, which is in the user's log and not here.`;
  }
  const lacking = was ? "Truora's answer does not bring it" : is ? 'the copy from before does not bring it' : "neither the copy from before nor Truora's answer brings it";
  return `It is not known whether the ${field} changed: ${lacking}.`;
}

// What a change changes, against how Truora has it now: the fields that differ, those of an object
// one by one, and the fields it leaves out where the body stands for all of them (`whole`). A list
// is told by how many it held and holds, and the names of what is not the same in it.
function changesOf(now, sent, whole) {
  const changed = {};
  const lists = [];
  const gone = [];
  const listed = (name, before, after) => {
    const [had, has] = [before, after].map((items) => new Set(items.map(canonical)));
    const other = [...after.filter((item) => !had.has(canonical(item))), ...before.filter((item) => !has.has(canonical(item)))];
    const names = [...new Set(other.filter((item) => isObject(item) && typeof item.name === 'string').map((item) => quoted(item.name, 40)))];
    const order = other.length === 0 ? ', in another order' : '';
    const told = (most) => `${cut(plain(name), 40)} (${before.length} before, ${after.length} now${names.length > 0 ? ': ' : ''}`
      + `${[...names.slice(0, most), ...(names.length > most ? [`${names.length - most}${most > 0 ? ' more' : ' differ'}`] : [])].join(', ')}${order})`;
    // As many names as leave room for the start of the line, and how many there are besides.
    let most = names.length;
    while (most > 0 && told(most).length > LINE - 'Changes (1): '.length) most -= 1;
    return told(most);
  };
  const compare = (before, after, prefix, all) => {
    for (const [name, value] of Object.entries(after)) {
      const old = Object.hasOwn(before, name) ? before[name] : undefined;
      if (old !== undefined && canonical(old) === canonical(value)) continue;
      if (prefix === '' && isObject(old) && isObject(value)) compare(old, value, `${name}.`, true);
      else if (Array.isArray(old) && Array.isArray(value) && [...old, ...value].some(isObject)) lists.push(listed(prefix + name, old, value));
      else changed[prefix + name] = value;
    }
    if (all) gone.push(...Object.keys(before).filter((name) => !Object.hasOwn(after, name)).map((name) => cut(plain(prefix + name), 40)));
  };
  compare(now, sent, '', whole);
  return { changed, lists, gone };
}

// The summary a write is approved by (../lib/form.js says why it is four lines): what is sent and
// what that means, what it acts on, and every other field; of a change to something Truora has,
// only what is not already so (`now`, when it could be read).
function summaryOf(op, args, target, found, now) {
  const { body, ...others } = args;
  const rest = { ...others };
  if (target && rest[target.name] === target.id) delete rest[target.name];
  // A field of the body that names again what the call says is told only when it says otherwise.
  const said = { ...others, ...(target ? { [target.name]: target.id } : {}) };
  const sent = Object.fromEntries(Object.entries(isObject(body) ? body : {})
    .filter(([name, value]) => !Object.hasOwn(said, name) || canonical(said[name]) !== canonical(value))
    .map(([name, value]) => [Object.hasOwn(said, name) ? `body.${name}` : name, value]));
  const means = [
    op.destructive ? ' DESTRUCTIVE.' : '', op.billed ? ' Billed.' : '', op.notifies ? ' Messages a person.' : '',
    op.publishes && now && now.type === op.publishes ? ' Publishes at once.' : '',
  ].join('');
  const head = `Send ${op.name} to Truora, on your live account?${means}`;
  if (!now) return summary([head, found], (rows) => fields(target ? 'Also' : 'With', { ...rest, ...sent }, [], rows));
  const { [target.name]: id, ...held } = now;
  const { changed, lists, gone } = changesOf(held, sent, op.whole);
  const told = { ...rest, ...changed };
  if (Object.keys(told).length + lists.length + gone.length === 0) return summary([head, found], () => ['Changes nothing: Truora has it like this already']);
  return summary([head, found, ...(gone.length > 0 ? fitting('Leaves out', gone) : [])], (rows) => fields('Changes', told, lists, rows));
}

// One call of several as their form tells it (../lib/repeat.js): what it acts on, by the name that
// `found` has for it, how that stands, and every field, each with its place in the call (`at`).
function callIn(args, target, found, standing) {
  const { body, ...others } = args;
  const aboutTarget = ([name, value]) => target && name === target.name && value === target.id;
  const parts = [
    ...Object.entries(others).filter((field) => !aboutTarget(field)).flatMap(([name, value]) => partsOf({ [name]: value })),
    ...Object.entries(isObject(body) ? body : {}).filter((field) => !aboutTarget(field))
      .flatMap(([name, value]) => partsOf({ [name]: value }, Object.hasOwn(others, name) ? 'body.' : '', ['body'])),
  ];
  if (!target) return { parts };
  const facts = standing ? Object.entries(found.facts ?? {}) : [];
  return {
    called: target.called,
    about: found.name || (found.facts ? target.id : `${target.id} (not read)`),
    id: target.id,
    parts: [...facts.map(([name, text]) => ({ name: `its ${name}`, at: ['found', name], text, same: text })), ...parts],
  };
}

function createServer({
  fetch, readKey, logRoot, now, allowWrites = false, level = 'all', toClient, skillsRoot = SKILLS_ROOT, approvalMs = APPROVAL_MS, progressMs = PROGRESS_MS,
}) {
  const byName = new Map([...OPERATIONS, ...LOCAL_TOOLS].map((op) => [op.name, op]));

  const serverInfo = { name: 'truora-mcp', version: PACKAGE_VERSION };

  // Who is on the other end: a modern client says it in each request, a legacy one said it once,
  // in initialize (`session`). A client that declared form elicitation can show the user a form,
  // so this server asks there. A Claude Code that did not is older than that: it asks by itself
  // before a tool that carries the asks-first mark. Another client has neither, so it is offered
  // no write that must be approved, and one it calls anyway is refused.
  const session = { modern: false, client: '', showsForms: false, version: '' };
  const isClaudeCode = (who) => who.client === 'claude-code';
  const confirmsInForm = (who) => who.showsForms && (who.modern || typeof toClient === 'function');
  const asksByItself = (who) => isClaudeCode(who) && !confirmsInForm(who);
  const asks = (op) => asksFor(op, level);
  // A write is offered when writes were turned on (TRUORA_ALLOW_WRITES=1) and, unless the
  // installer chose not to be asked for it, the user can approve the call.
  const writesOn = allowWrites === true;
  const offered = (op, who) => reads(op)
    || (writesOn && (!asks(op) || confirmsInForm(who) || (asksByItself(who) && !op.local)));

  // The form that asks the user to approve one write, the same in both eras. Claude Code shows
  // Accept and Decline under every form, so there it asks for nothing else; another client gets
  // one Yes or No to answer.
  function formFor(op, message, who) {
    const bare = isClaudeCode(who);
    const { title, yes, does } = op.form ?? { title: `Send ${op.name} to Truora`, yes: 'Yes sends this call. No, or no answer, sends nothing.', does: 'send it' };
    return {
      ...(who.version >= MODES_SINCE ? { mode: 'form' } : {}),
      message: bare ? message : `${message}\n\nAnswer Yes (or tick the box) and submit to ${does}. No, declining or closing this sends nothing.`,
      requestedSchema: bare ? { type: 'object', properties: {} } : {
        type: 'object',
        properties: { confirm: { type: 'boolean', title, description: yes, default: false } },
        required: ['confirm'],
      },
    };
  }
  const refusal = (op) => (why) => failure(`${op.name} was not approved: ${why}, so nothing was sent.`);
  // What the user answered, as the agent is told it. Null when the user said Yes.
  // `bare` says the form had nothing to answer but Accept or Decline.
  function verdict(op, result, bare) {
    const refused = refusal(op);
    if (result.action === 'accept' && bare) return null;
    if (result.action === 'accept' && isObject(result.content) && result.content.confirm === true) return null;
    if (result.action === 'accept') return refused('the user accepted its form without ticking the box');
    if (result.action === 'decline') return refused('the user declined it');
    return refused('the user closed its form');
  }

  // Requests this server sends the client (elicitation/create), each waiting for its answer, and
  // the approval each tools/call is waiting for, so that a call the client cancels drops it.
  const answers = new Map();
  const approvals = new Map();
  // What stops a call that goes on after its approval, by the id of its request.
  const running = new Map();
  let asked = 0;

  // Says to the client how a call goes, when the call brought a token for it.
  function tellerFor(params) {
    const meta = params._meta;
    const progressToken = meta && (typeof meta.progressToken === 'string' || typeof meta.progressToken === 'number') ? meta.progressToken : undefined;
    if (progressToken === undefined || typeof toClient !== 'function') return null;
    let progress = 0;
    return (message) => {
      progress += 1;
      toClient({ jsonrpc: '2.0', method: 'notifications/progress', params: { progressToken, progress, message } });
    };
  }

  // Asks the user, in a form the client shows, to approve one write. Resolves to null when the
  // user said Yes, else to the failure to answer: a decline, a dismissal, an accept without the
  // Yes, an error from the client, a cancelled call or no answer in time all send nothing.
  // `sumUp` writes the form's message, which may ask Truora for the name of what is changed; it may
  // find there what keeps the call from being asked for at all (`wrong`, the failure to answer).
  async function approval(op, sumUp, params, requestId) {
    const refused = refusal(op);
    const cancelled = new Promise((resolve) => { if (requestId !== undefined) approvals.set(requestId, () => resolve({ cancelled: true })); });
    const message = await Promise.race([sumUp(), cancelled]);
    if (message.cancelled || message.wrong) {
      approvals.delete(requestId);
      return message.wrong || refused('the call was cancelled');
    }
    asked += 1;
    const id = `truora-mcp-approval-${asked}`;
    const answered = new Promise((resolve) => answers.set(id, resolve));
    toClient({ jsonrpc: '2.0', id, method: 'elicitation/create', params: formFor(op, message, session) });
    // While the user reads the form, the client hears every so often that the call is alive.
    const say = tellerFor(params);
    const ticker = say && setInterval(() => say(`Waiting for the user to approve ${op.name}`), progressMs);
    if (ticker) ticker.unref();
    let timer;
    const outcome = await Promise.race([
      answered,
      new Promise((resolve) => { timer = setTimeout(() => resolve({ expired: true }), approvalMs); }),
      cancelled,
    ]);
    clearInterval(ticker);
    clearTimeout(timer);
    answers.delete(id);
    approvals.delete(requestId);
    if (outcome.expired) return refused(`the user did not answer its form within ${Math.round(approvalMs / 60000)} minutes`);
    if (outcome.cancelled) return refused('the call was cancelled');
    if (outcome.error) return refused(`the client could not show its form (${outcome.error.message || 'error'})`);
    return verdict(op, isObject(outcome.result) ? outcome.result : {}, isClaudeCode(session));
  }

  // The same approval for a modern client, which this server never sends a request: the call is
  // answered with the form (input_required) and a state that is only a random name for what the
  // form showed (this tool, these arguments, when it lapses), which stays here. The client calls
  // again with the user's answer and that state. An approval is good for one call, the one it
  // names, for as long as a legacy form waits; a state this process did not give, for another
  // call, lapsed or already used sends nothing.
  const asking = new Map();
  const spent = new Map();
  const forget = (time) => {
    for (const [name, lapses] of spent) if (lapses < time) spent.delete(name);
    for (const [name, held] of asking) if (held.lapses < time) asking.delete(name);
  };
  function stateFor(op, args, bare) {
    const time = now().getTime();
    forget(time);
    const name = crypto.randomBytes(24).toString('base64url');
    asking.set(name, { tool: op.name, args: canonical(args), bare, lapses: time + approvalMs });
    return name;
  }
  async function approvalInRetry(op, args, sumUp, params, who) {
    const ask = async () => {
      const message = await sumUp();
      if (message.wrong) return message.wrong;
      return {
        resultType: 'input_required',
        inputRequests: { confirm: { method: 'elicitation/create', params: formFor(op, message, who) } },
        requestState: stateFor(op, args, isClaudeCode(who)),
      };
    };
    if (params.requestState === undefined) return ask();
    const refused = refusal(op);
    const name = params.requestState;
    if (typeof name === 'string' && spent.has(name)) return refused('its approval was already used once');
    const held = typeof name === 'string' ? asking.get(name) : undefined;
    if (!held) return refused('its approval does not come from this server, or has lapsed (call the tool again for a new form)');
    if (held.tool !== op.name || held.args !== canonical(args)) return refused('its approval was given for another call');
    const time = now().getTime();
    if (!(time <= held.lapses)) return refused(`its approval is older than ${Math.round(approvalMs / 60000)} minutes (call the tool again for a new form)`);
    const result = isObject(params.inputResponses) ? params.inputResponses.confirm : undefined;
    // An answer that is missing is asked for again, with a new form.
    if (!isObject(result)) return ask();
    forget(time);
    asking.delete(name);
    spent.set(name, held.lapses);
    return verdict(op, result, held.bare);
  }

  // One request. A GET that Truora redirects within its own host is asked once more; a GET
  // redirected anywhere else is a file waiting at that link, which is kept, not followed, so the
  // key stays with its host. Anything that is not a GET is sent once and never again: its
  // redirect is an error.
  async function send(op, url, key, body, timeout = TIMEOUT_MS) {
    const headers = { 'Truora-API-Key': key };
    let payload;
    if (body !== undefined && op.body === 'json') {
      headers['Content-Type'] = 'application/json';
      payload = JSON.stringify(body);
    } else if (body !== undefined && op.body === 'form') {
      headers['Content-Type'] = 'application/x-www-form-urlencoded';
      payload = formFields(body, '', new URLSearchParams()).toString();
    }
    const init = { method: op.method, headers, body: payload, redirect: 'manual', signal: AbortSignal.timeout(timeout) };
    const first = await fetch(url, init);
    if (first.status < 300 || first.status >= 400) return first;
    if (!reads(op)) throw new Error(`Truora answered ${first.status}, a redirect; a request that changes something is never sent again`);
    const location = first.headers.get('location');
    if (!location) return first;
    const next = new URL(location, url);
    if (next.origin !== new URL(url).origin) return first;
    return fetch(next.href, { ...init, signal: AbortSignal.timeout(timeout) });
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

  // The key, read when a tool is called. '' when there is none.
  function keyNow() {
    try {
      return String(readKey()).trim();
    } catch {
      return '';
    }
  }
  // Should Truora ever echo the key, it is taken out of what is answered and kept. A real key is
  // long; a short one would only chop ordinary words.
  const without = (key) => (text) => (key.length < 8 ? text : text.split(key).join('[key]'));

  // What a write acts on, as its form names it: its name when it has one, its id when not, and how
  // it stands. The user sees the id alone when Truora cannot say in time what it is; the write
  // itself still reads it first where a copy is kept.
  async function lookUp(target, key) {
    const reader = byName.get(target.reader);
    let why;
    let missing = false;
    try {
      const answer = await readAnswer(await send(reader, urlFor(reader, { [pathNames(reader)[0]]: target.id }), key, undefined, LOOK_UP_MS), without(key));
      const body = parsed(answer);
      if (answer.status === 200 && isObject(body)) {
        const name = [pick(body, 'name')].find((value) => typeof value === 'string' && value !== '')
          || ['first_name', 'last_name'].map((part) => pick(body, part)).filter((value) => typeof value === 'string').join(' ');
        const facts = Object.fromEntries(['type', 'country', 'status'].map((part) => [part, pick(body, part)])
          .filter(([, value]) => typeof value === 'string' && value !== '').map(([part, value]) => [part, cut(plain(value), 20)]));
        const told = Object.values(facts);
        return {
          name: name ? quoted(name) : '',
          facts,
          said: `${target.called} ${name ? quoted(name) : target.id}${told.length > 0 ? ` (${told.join(', ')})` : ''}`,
          now: recordIn(body, target),
        };
      }
      why = `Truora answered ${answer.status}`;
      missing = answer.status === 404;
    } catch {
      why = 'Truora did not answer';
    }
    return { missing, said: `${target.called} ${target.id} (its name could not be read: ${why})` };
  }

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
    if (!offered(op, who)) return cannotAsk(op.name, who);
    const args = params.arguments === undefined ? {} : params.arguments;
    const wrong = problem(op, args);
    if (wrong) return failure(`${op.name}: ${wrong}.`);
    if (op.local) return localCalls[op.name](op, args, { params, requestId, who });

    const key = keyNow();
    const unusable = wrongWith(key);
    if (unusable) return failure(unusable);
    // The user approves this very call in a form before it leaves, the copy kept before a change
    // included. Only the name of what it acts on is read before, to say it in the form.
    if (asks(op) && !asksByItself(who)) {
      const sumUp = async () => {
        const target = targetOf(args);
        if (!target) return summaryOf(op, args, null, '');
        const { said, now: held } = await lookUp(target, key);
        // What it was is told against what it will be only when the read is of that very thing.
        return summaryOf(op, args, target, said, takesBody(op) && op.backup === target.reader ? held : undefined);
      };
      const refused = await approvalOf(op, args, sumUp, params, requestId, who);
      if (refused) return refused;
    }
    const sent = await perform(op, args, key);
    if (sent.state !== 'answered') return failure(sent.kept ? `${sent.said}\n\n${sent.kept.note}` : sent.said);
    return taskFor(op, args, sent.answer, sent.entry, who) || deliver(op, sent.answer, sent.entry);
  }
  // What keeps a key from being used, or null. A Truora key is a token of three parts separated by
  // dots. One that starts like a token and has fewer parts was cut, most likely by macOS's password
  // prompt, and Truora would answer 401 to it.
  function wrongWith(key) {
    if (!key) return `There is no Truora key, so nothing was sent. ${HOW_TO_SET_THE_KEY}`;
    if (key.startsWith('eyJ') && key.split('.').length < 3) {
      return `The Truora key is cut: ${key.length} characters and ${key.split('.').length} of the 3 parts of a Truora key (macOS's password prompt keeps only 128). Nothing was sent. To give it whole: ${HOW_TO_SET_THE_KEY}`;
    }
    return null;
  }
  // A write that must be approved, called by a client that cannot ask the user. A modern client is
  // told, as the protocol has it, which capability it did not declare.
  function cannotAsk(name, who) {
    const why = `${name} must be approved by the user, so it is offered only to a client that can ask them: one that shows forms (MCP elicitation), as Claude Code, VS Code and Cursor do. This client did not say it can.`;
    if (who.modern) throw new ProtocolError(-32021, why, { requiredCapabilities: { elicitation: { form: {} } } });
    return failure(why);
  }
  const approvalOf = (op, args, sumUp, params, requestId, who) => (
    who.modern ? approvalInRetry(op, args, sumUp, params, who) : approval(op, sumUp, params, requestId));

  // Sends one call that nothing keeps from leaving any more, the copy of what it changes first.
  // `state` says how it went: `answered`, with Truora's answer still to be delivered and what its
  // line of the log says (`entry`); else with what to tell the agent (`said`): `unsent`, when
  // nothing left, or `lost`, when it left and got no answer, with its entry of the log (`kept`).
  // `also` are fields its lines there carry besides.
  async function perform(op, args, key, also = {}) {
    const withoutKey = without(key);
    // A change to a flow, a rule, an action or another setting waits for a copy of how it stands
    // now.
    let before;
    if (op.backup) {
      const unsent = (why, more = '') => ({ state: 'unsent', said: `${op.name}: ${why}, so nothing was sent.${more}` });
      const reader = byName.get(op.backup);
      const readArgs = Object.fromEntries(pathNames(reader).map((name) => [name, args[name]]));
      let copy;
      try {
        copy = await readAnswer(await send(reader, urlFor(reader, readArgs), key), withoutKey);
      } catch (error) {
        return unsent(`what it would change could not be read first (${withoutKey(error.message)})`);
      }
      if (!(copy.status >= 200 && copy.status < 300)) {
        const lacks = aboutPermission(copy.status, copy.text);
        const why = lacks ? ` Truora said: ${JSON.stringify(filter(parsed(copy), { shows: reader.shows, error: true }))}.${lacks}` : '';
        return unsent(`what it would change could not be read first (Truora answered ${copy.status} to ${reader.name})`, why);
      }
      before = { tool: reader.name, status: copy.status, response: parsed(copy) };
      // The copy is kept before the change leaves, in a line of its own. Kept only with the
      // result, it would be lost exactly when the log cannot be written, with the change
      // already made. The line of the result holds it too.
      const copyKept = record({ tool: op.name, arguments: args, before, sent: false, status: null, ...also });
      if (copyKept.id === null) return unsent(`the copy of what it would change could not be saved to the user's log (${copyKept.why})`);
    }

    const entry = { tool: op.name, arguments: args, ...(reads(op) || asks(op) ? {} : { asked: false }), ...(before ? { before } : {}), ...also };
    try {
      return { state: 'answered', answer: await readAnswer(await send(op, urlFor(op, args), key, args.body), withoutKey), entry };
    } catch (error) {
      const why = withoutKey(error.message);
      if (reads(op)) return { state: 'unsent', said: `Truora could not be asked: ${why}` };
      // A write that got no answer may already have left: it is kept, so nobody sends it again
      // without looking first.
      const kept = record({ ...entry, status: null, response: why });
      return { state: 'lost', kept, said: `${op.name} got no answer from Truora: ${why}. It may have reached Truora all the same: check with a read before sending it again.` };
    }
  }

  // An answer of Truora, kept whole for the user: whether it was good (`fine`), what the agent is
  // told of it, filtered (`said`), and its entry of the log (`kept`).
  function receive(op, answer, entry, indent = 2) {
    const { status } = answer;
    const fine = status >= 200 && status < 400;
    if (answer.location !== undefined) {
      return { fine, kept: record({ ...entry, status, location: answer.location }), said: `Truora answered ${status}: what was asked for waits at a link, kept for the user.` };
    }
    if (answer.file) {
      return {
        fine, kept: record({ ...entry, status, file: answer.file }),
        said: `Truora answered ${status} with a file (${answer.file.type || 'no type'}, ${answer.file.data.length} bytes), kept for the user.`,
      };
    }
    const body = parsed(answer);
    const kept = record({ ...entry, status, response: body === undefined ? null : body });
    const secret = fine && op.keeps ? `${indent ? '\n' : ' '}${aboutSecret(op, entry.arguments, entry.before, body)}` : '';
    if (body === undefined || typeof body === 'string') {
      // Text that is not JSON is not shown. A 2xx still means it was done: a write is not to be
      // sent again.
      return { fine, kept, said: `Truora answered ${status} ${body === undefined ? 'with no content' : 'with something that is not JSON'}.${secret}` };
    }
    if (!fine) {
      const lacks = aboutPermission(status, answer.text);
      return { fine, kept, said: `Truora answered ${status}: ${JSON.stringify(filter(body, { shows: op.shows, error: true }))}${lacks && `.${lacks}`}` };
    }
    const seen = filter(body, { shows: op.shows, reveal: op.reveal });
    return { fine, kept, said: `${JSON.stringify(op.item ? listed(seen, op.item) : seen, null, indent)}${secret}` };
  }
  function deliver(op, answer, entry) {
    const { fine, said, kept } = receive(op, answer, entry);
    const text = `${said}\n\n${kept.note}`;
    return fine ? { content: [{ type: 'text', text }] } : failure(text);
  }

  // Several calls of one write with a single approval, which is for that very list: every call is
  // checked before the user is asked, the form shows them all, and they go one by one, each with
  // the copy it keeps and a line of the log of its own, until one fails.
  async function repeatWrite(tool, args, { params, requestId, who }) {
    const { calls } = args;
    const op = byName.get(args.tool);
    const wrongly = (why) => failure(`${tool.name}: ${why}. Nothing was sent.`);
    if (!op) return wrongly(`there is no tool '${cut(plain(args.tool), 60)}' here`);
    if (reads(op)) return wrongly(`${op.name} only reads, and a read needs no approval: call it once for each`);
    if (op.local) return wrongly(`${op.name} cannot be repeated: call it on its own`);
    if (op.whole) return wrongly(`${op.name} cannot be repeated: what its body leaves out is lost, and only its own form says what that is. Call it on its own`);
    if (asks(op) && !confirmsInForm(who)) return cannotAsk(`${tool.name} of ${op.name}`, who);
    const wrong = [];
    const first = new Map();
    for (const [i, one] of calls.entries()) {
      const why = problem(op, one);
      const same = canonical(one);
      if (why) wrong.push(`call ${i + 1}: ${why}`);
      else if (first.has(same)) wrong.push(`calls ${first.get(same) + 1} and ${i + 1} are the same`);
      else first.set(same, i);
    }
    if (wrong.length > 0) return wrongly(wrong.join('; '));
    const key = keyNow();
    const unusable = wrongWith(key);
    if (unusable) return failure(unusable);

    if (asks(op)) {
      const sumUp = async () => {
        const targets = calls.map(targetOf);
        const names = new Map(targets.filter(Boolean).map((target) => [`${target.name} ${target.id}`, target]));
        await pooled([...names], AT_ONCE, async ([id, target]) => { names.set(id, await lookUp(target, key)); });
        const found = targets.map((target) => target && names.get(`${target.name} ${target.id}`));
        const missing = found.flatMap((it, i) => (it && it.missing ? [`call ${i + 1}: Truora has no ${targets[i].called.toLowerCase()} ${targets[i].id}`] : []));
        if (missing.length > 0) return { wrong: wrongly(missing.join('; ')) };
        const means = [
          op.destructive ? 'DESTRUCTIVE.' : '', op.billed ? 'Billed.' : '', op.notifies ? 'Messages people.' : '',
        ].filter(Boolean);
        const head = (many) => [`Send ${many} × ${op.name} to Truora, on your live account?`, ...means];
        const form = (standing) => formOfMany(head, calls.map((one, i) => callIn(one, targets[i], found[i], standing)));
        // Many records of Truora have no name, and its ids are long. When how each stands leaves no
        // room for all the calls, the calls are what the user needs to see.
        const whole = form(true);
        const { message, fits, alike, twice } = whole.message || whole.twice ? whole : form(false);
        if (message) return message;
        if (twice) return { wrong: wrongly(`two different fields would read as '${twice}' in the form, so the user could not tell which one is sent: take out the one that ${op.name} does not take, or send each call on its own`) };
        if (alike) return { wrong: wrongly(`calls ${alike[0] + 1} and ${alike[1] + 1} would read the same in the form, so the user could not tell them apart: send one of them on its own`) };
        return { wrong: wrongly(fits > 1
          ? `the user must see every call whole in one form, and only the first ${fits} fit: send them in lots of about that many`
          : `the user must see every call whole in one form, and not even two fit: send them one at a time with ${op.name}`) };
      };
      const refused = await approvalOf(tool, args, sumUp, params, requestId, who);
      if (refused) return refused;
    }

    const say = tellerFor(params);
    const told = [];
    let done = 0;
    let stopped = '';
    let cancelled = false;
    if (requestId !== undefined) running.set(requestId, () => { cancelled = true; });
    for (const [i, one] of calls.entries()) {
      if (cancelled) break;
      const sent = await perform(op, one, key, { repeat: { call: i + 1, of: calls.length } });
      const { fine, said, kept } = sent.state === 'answered' ? receive(op, sent.answer, sent.entry, 0) : sent;
      const entry = kept ? ` (${kept.id === null ? `not kept in the user's log: ${kept.why}` : `log entry ${kept.id}`})` : '';
      told.push(`call ${i + 1}: ${said}${entry}`);
      if (say) say(`${i + 1} of ${calls.length} sent`);
      if (!fine) {
        stopped = { answered: 'failed', lost: 'got no answer and may have arrived', unsent: 'could not be sent' }[sent.state];
        break;
      }
      done += 1;
    }
    running.delete(requestId);
    const note = "Fields marked [hidden] are not shown here. The full answers are kept in the user's log, each in the entry beside it.";
    if (done === calls.length) return { content: [{ type: 'text', text: `All ${done} calls of ${op.name} were done.\n\n${told.join('\n')}\n\n${note}` }] };
    const next = done + (stopped ? 2 : 1);
    const outcome = [
      done === 0 ? `None of the ${calls.length} calls of ${op.name} was done` : `${done} of ${calls.length} calls of ${op.name} ${done === 1 ? 'was' : 'were'} done`,
      ...(stopped ? [`call ${done + 1} ${stopped}`] : []),
      ...(next <= calls.length ? [`${placesOf(next, calls.length)} ${next === calls.length ? 'was' : 'were'} not sent${cancelled ? ': the call was cancelled' : ''}`] : []),
    ].join('; ');
    return failure(`${outcome}. Do not send again the ones that were done.\n\n${told.join('\n')}\n\n${note}`);
  }
  const localCalls = { repeat_write: repeatWrite };

  // Tasks: work that Truora goes on with after it answers (`task` in ../lib/operations.js). A
  // client that said it can follow a task gets one in place of the first answer, asks how it goes,
  // and is given at the end what the read of that work answers. Any other client gets the first
  // answer, as ever. What is kept here is only what a client dropped and the last results, so
  // that asking again for a finished task neither asks Truora nor writes to the log again.
  const dropped = new Set();
  const finished = new Map();
  // How work goes by an answer: `going`, with what Truora says of it, or the read that ends it.
  function progressOf(task, answer, waited) {
    const body = parsed(answer);
    const { status } = answer;
    if (status === 429 || status >= 500) return { going: true };
    const file = pick(body, 'file_status');
    if (status === 202 || file === 'requested' || file === 'in_progress') return { going: true, said: file };
    if ((task.notYet || []).includes(status)) return waited < PATIENCE_MS ? { going: true } : { reader: task.asks };
    if (status >= 300 || !task.ended) return { reader: task.asks };
    const said = pick(body, task.state);
    if (typeof said === 'string' && Object.hasOwn(task.ended, said)) return { reader: task.ended[said] };
    if (said === undefined && waited >= PATIENCE_MS) return { reader: task.asks };
    return { going: true, said };
  }
  function taskFor(op, args, answer, entry, who) {
    if (!op.task || !who.tasks || answer.status < 200 || answer.status >= 300) return null;
    if (reads(op) && !progressOf(op.task, answer, 0).going) return null;
    const body = parsed(answer);
    if (op.task.ended && Object.hasOwn(op.task.ended, String(pick(body, op.task.state)))) return null;
    const id = args[op.task.id] ?? pick(body, op.task.id);
    const started = now();
    const taskId = typeof id === 'string' && id !== '' ? tasks.taskId(op.name, id, started) : null;
    if (!taskId) return null;
    record({ ...entry, status: answer.status, response: body === undefined ? null : body, task: taskId });
    return { resultType: 'task', ...tasks.told({ taskId, started }, 'working', `Truora is working on ${id}; ${op.task.asks} says how it goes at any time.`, started) };
  }
  // The task a client names. Its id is read, never trusted: it can only lead to a read.
  function taskOf(params, who) {
    if (!who.tasks) {
      throw new ProtocolError(-32021, 'This client did not say it can follow tasks', { requiredCapabilities: { extensions: { [tasks.EXTENSION]: {} } } });
    }
    const task = tasks.partsOf(params.taskId);
    const op = task && byName.get(task.tool);
    if (!op || !op.task) throw new ProtocolError(-32602, 'There is no such task');
    return { ...op.task, taskId: task.taskId, started: task.started, args: { [op.task.id]: task.id } };
  }
  async function getTask(params, id, who) {
    const task = taskOf(params, who);
    const at = now();
    if (dropped.has(task.taskId)) return tasks.told(task, 'cancelled', 'No longer followed here; Truora may still finish it.', at);
    if (!finished.has(task.taskId)) {
      const key = keyNow();
      if (!key) return { ...tasks.told(task, 'completed', '', at), result: failure(`There is no Truora key any more, so the result could not be read. ${HOW_TO_SET_THE_KEY}`) };
      const asked = async (name) => {
        const reader = byName.get(name);
        return readAnswer(await send(reader, urlFor(reader, task.args), key), without(key));
      };
      let progress;
      let answer;
      try {
        answer = await asked(task.asks);
        progress = progressOf(task, answer, at.getTime() - task.started.getTime());
        if (!progress.going && progress.reader !== task.asks) {
          answer = await asked(progress.reader);
          if (answer.status === 429 || answer.status >= 500) progress = { going: true };
        }
      } catch {
        // No answer is not the end of the work.
        progress = { going: true };
      }
      if (progress.going) return tasks.told(task, 'working', typeof progress.said === 'string' ? `Truora says ${cut(plain(progress.said), 40)}` : 'Truora has not said how it goes', at);
      while (finished.size >= 50) finished.delete(finished.keys().next().value);
      finished.set(task.taskId, deliver(byName.get(progress.reader), answer, { tool: progress.reader, arguments: task.args, task: task.taskId }));
    }
    return { ...tasks.told(task, 'completed', '', at), result: finished.get(task.taskId) };
  }
  function cancelTask(params, id, who) {
    dropped.add(taskOf(params, who).taskId);
    return {};
  }

  // The skills, read from the package the first time a client asks for them.
  let loaded;
  const skills = () => {
    loaded ??= loadSkills(skillsRoot);
    return loaded;
  };
  const publicly = { ttlMs: LIST_TTL_MS, cacheScope: 'public' };
  const found = (thing, uri) => {
    if (!thing) throw new ProtocolError(-32602, `There is no '${cut(plain(uri), 200)}' here`);
    return thing;
  };

  const listFor = (who) => [...byName.values()].filter((op) => offered(op, who))
    .map((op) => definition(op, asks(op), asks(op) && !confirmsInForm(who), level));
  // What this server speaks, for a modern client that asks before anything else (or probes to
  // learn whether this server is modern at all).
  const discover = () => ({
    supportedVersions: MODERN_VERSIONS,
    capabilities: { tools: {}, resources: {}, extensions: { [SKILLS_EXTENSION]: {}, [tasks.EXTENSION]: {} } },
    ...publicly,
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
    'skills/list': () => ({ skills: skills().skills, ...publicly }),
    'skills/get': ({ uri }) => ({ skill: found(skills().skills.find((skill) => skill.uri === uri), uri), ...publicly }),
    // The files of the skills are the only resources, and skills/list already lists them.
    'resources/list': () => ({ resources: [], ...publicly }),
    'resources/templates/list': () => ({ resourceTemplates: [], ...publicly }),
    'resources/read': ({ uri }) => ({ contents: [found(skills().files.get(uri), uri)], ...publicly }),
    'tasks/get': getTask,
    'tasks/cancel': cancelTask,
    // A task here never asks the client for anything, so there is nothing to take in.
    'tasks/update': (params, id, who) => { taskOf(params, who); return {}; },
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
      modern: true, version, client: isObject(info) && typeof info.name === 'string' ? info.name : '', showsForms: offersForms(capabilities.elicitation), tasks: tasks.takesTasks(capabilities),
    };
    const method = Object.hasOwn(modernMethods, message.method) ? modernMethods[message.method] : undefined;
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
      // A call the client cancels no longer waits for its form, and one that goes on stops.
      if (message.method === 'notifications/cancelled' && message.params) {
        const cancel = approvals.get(message.params.requestId) || running.get(message.params.requestId);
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
  const showing = argv[2] === 'log' && argv.length === 4;
  if (argv.length > 2 && !showing) {
    process.stderr.write('usage: truora-mcp\n       truora-mcp log <id>\n');
    process.exit(2);
  }
  if (showing) {
    process.exitCode = showEntry({ dir: logRootFor(process.env, os.homedir()), id: argv[3], out: process.stdout, err: process.stderr });
    return;
  }
  const { level, unknown } = levelFor();
  if (unknown !== undefined) {
    process.stderr.write(`truora-mcp: ${APPROVAL_VARIABLE} is ${JSON.stringify(unknown)}, not one of ${LEVELS.join(', ')}; every write will ask first\n`);
  }
  const server = createServer({
    level,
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
  createServer, keychainKey, keyFor, levelFor, writesAllowedBy, logRootFor, KEY_VARIABLE, KEYCHAIN_ITEM, WRITES_VARIABLE, APPROVAL_VARIABLE, SKILLS_ROOT, OPERATIONS, LOCAL_TOOLS, HOSTS,
};
if (require.main === module) main(process.argv);
