'use strict';
// response-filter — what an agent is shown of a Truora answer. truora-mcp keeps the whole
// answer in the user's log and hands the agent this filtered copy.
//
// An answer is one of two kinds, set per tool in operations.js.
//
// Configuration (shows: 'config'): flows, rules and their actions, roles and permissions, the
// settings of validators and checks, WhatsApp lines and templates. It says how Truora is set up,
// not who a person is, so it is shown whole, links included, except what opens a door: a key, a
// token, a password, a secret, a credential, and the headers of a request (often an
// Authorization). A CURP, an RFC or an IP address written in it is still masked by its shape.
//
// A record (shows: 'record'): a process, a validation, an enrollment, a check, a customer, a
// user. The agent sees what the user debugs with: ids, states and the reasons for them, steps,
// retries, scores, dates, and who it is about by name and email. It never sees a CURP or an RFC
// (an account_id often is one), a date of birth, an address, a photo, a video or a file
// link, an IP address, a device or a location, a whole phone number, what a person answered in a
// step, or what a background check found.
//
// In a record, SHOWN lists the keys the agent may see, not the ones it may not: a key Truora adds
// tomorrow keeps its name and shows [hidden], so the agent can still say that the log holds it.
// Every text that is shown has its links, IP addresses, CURPs and RFCs masked by their shape.
// true, false and null always pass: they say how something is set, not who someone is.
const HIDDEN = '[hidden]';

const SHOWN = new Set([
  // Ids. account_id is shown so that the agent can tell it is there, and comes out as [curp] or
  // [rfc] when it is one.
  'id', 'process_id', 'flow_id', 'client_id', 'account_id', 'validation_id', 'verification_id', 'step_id',
  'identity_process_id', 'enrollment_id', 'check_id', 'report_id', 'batch_id', 'rule_id', 'action_id',
  'customer_id', 'transaction_id', 'segment_id', 'risk_evaluation_id', 'test_case_id', 'inbound_id',
  'outbound_id', 'campaign_id', 'key_name', 'database_id', 'continuous_check_id',
  // How it went, and why
  'status', 'validation_status', 'failure_status', 'declined_reason', 'expired_reason', 'override_status',
  'current_status', 'enrollment_status', 'risk_evaluation_status', 'risk_evaluation_result', 'result', 'score',
  'severity', 'similarity_status', 'passive_liveness_status', 'speech_match_status', 'confidence_score',
  'attachment_status', 'file_status', 'manually_reviewed', 'validation_name', 'validation_type', 'type',
  'reason_category', 'reason_description', 'message', 'reason', 'error', 'code', 'http_code', 'detail', 'hint',
  'check_type', 'database_name', 'data_set', 'check_status', 'variables_status', 'lifecycle_status', 'retry_status',
  'user_status', 'id_score', 'name_score',
  // How far a batch is, and its report
  'size', 'invalid_inputs_counter', 'finished_units_counter', 'progress_percentage', 'report_status',
  'report_error', 'report_generated_at',
  // The process and its steps
  'country', 'channel', 'created_via', 'flow_version', 'version', 'lang', 'current_step_index',
  'current_step_id', 'current_step_type', 'identity_verification_names',
  'allowed_retries', 'remaining_retries', 'retries', 'threshold', 'face_threshold', 'time_to_live',
  'async_step', 'name', 'event_type', 'grant', 'key_type',
  // When
  'creation_date', 'update_date', 'start_date', 'finish_date', 'processing_start_date', 'processing_finish_date',
  'date', 'created_at', 'updated_at', 'expiration_date', 'expires_at', 'expected_expiration_date', 'user_creation_date',
  // Pages and counts
  'next', 'self', 'start_key', 'count', 'total', 'total_count', 'limit', 'open_conversations',
  // Who it is about: the user debugs with these
  'first_name', 'last_name', 'email', 'username', 'role', 'role_name', 'document_type', 'document_number',
  // Links: masked to their host
  'check_url', 'url',
]);
// Hidden whole, whatever it holds: what a person answered or uploaded in a step, and where they
// were and on what.
const HIDDEN_WHOLE = new Set([
  'verification_output', 'user_response', 'validation_inputs', 'input_files', 'devices_info', 'ip_address',
  'geolocation', 'location', 'document_details', 'address',
]);
const PHONES = new Set(['cell_phone', 'phone', 'phone_number']);
// A link to the next page is shown whole when it points at Truora's own API, so the agent can
// ask for that page; any other link there is masked like the rest.
const PAGING = new Set(['next', 'self']);
const API_LINK = /^(?:https:\/\/api\.[a-z]+\.truora\.com)?\/v1\//i;
// In configuration: what opens a door, a number included. A flag (true, false) still passes: it
// says whether something is secret, not what it is.
const SECRET = /api_?key|signing_?key|token|secret|password|passwd|credential|authorization|private_?key/i;
const HIDDEN_IN_CONFIG = new Set(['headers']);
// A tool can name keys that read like a secret and list what has one (`reveal`, in
// operations.js): the databases that have credentials. Of each entry only the database and its
// state show; a login, a password, a complement, or anything Truora adds there, is hidden.
const REVEALED = new Set(['database_id', 'database_name', 'country', 'dataset', 'data_set', 'status', 'type', 'creation_date', 'update_date']);

const LINK = /\b(?:https?:\/\/|data:)[^\s"'<>]+/gi;
const IPV4 = /\b(?:\d{1,3}\.){3}\d{1,3}\b/g;
// Five groups or more, or a "::": a time of day such as 10:00:00 is not an address.
const IPV6 = /\b(?:[0-9a-f]{1,4}:){4,7}[0-9a-f]{1,4}\b|\b(?:[0-9a-f]{1,4}:)+:(?:[0-9a-f]{1,4}(?::[0-9a-f]{1,4})*)?/gi;
// A CURP or an RFC is masked wherever it is written, glued to punctuation or to a lowercase word
// too ("curpPEGJ…", "…09ine.pdf"): only a capital letter or a digit may not touch it. A Truora
// id (IPF123456789d3ff…) starts like an RFC and goes on in lowercase, so after an RFC no letter
// of either case may follow. Its hex is lowercase, so no id holds a CURP.
const CURP = /(?<![A-Z0-9])[A-Z]{4}\d{6}[HMX][A-Z]{5}[A-Z0-9]\d(?![A-Z0-9])/g;
const RFC = /(?<![A-ZÑ&0-9])[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}(?![A-Za-z0-9])/g;
// In an error, a text in a list is shown when it reads as a message ("invalid flow"): two words
// of letters, and no run of three digits (a date, an id, a number in an address).
const readsAsMessage = (text) => /\p{L}{2,}\s+\p{L}{2,}/u.test(text) && !/\d{3}/.test(text);

const maskLink = (link) => {
  try {
    const { protocol, host } = new URL(link);
    return protocol === 'data:' ? HIDDEN : `[url: ${host}]`;
  } catch {
    return HIDDEN;
  }
};
const maskPhone = (phone) => (phone.replace(/\D/g, '').length > 4 ? `${'*'.repeat(6)}${phone.replace(/\D/g, '').slice(-4)}` : phone);
// Any mark left where a value was taken out: the ones above, and [key], which truora-mcp writes
// in place of its own key. A body that carries one was copied from a filtered answer.
const MARKS = /\[(?:hidden|ip|curp|rfc|key|url: [^\]]*|in get_[a-z_]+)\]|\*{6}\d{4}/;

// An IP address goes before the ids.
function maskShapes(text, links = true) {
  const linked = links ? text.replace(LINK, maskLink) : text;
  return linked.replace(IPV4, '[ip]').replace(IPV6, '[ip]').replace(CURP, '[curp]').replace(RFC, '[rfc]');
}

// A text of an error's list: what Truora says is wrong with a field.
function message(text, key) {
  if (PHONES.has(key)) return maskPhone(text);
  return SHOWN.has(key) || readsAsMessage(text) ? maskShapes(text) : HIDDEN;
}

function walkRecord(value, key, error) {
  if (value === null || value === '') return value;
  if (HIDDEN_WHOLE.has(key)) return HIDDEN;
  if (Array.isArray(value)) {
    return value.map((item) => (error && typeof item === 'string' ? message(item, key) : walkRecord(item, key, error)));
  }
  if (typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([name, inner]) => [name, walkRecord(inner, name, error)]));
  }
  if (typeof value === 'boolean') return value;
  // A bare text or number is a message, not a record.
  if (key === '') return typeof value === 'string' ? maskShapes(value) : value;
  if (PHONES.has(key)) return maskPhone(String(value));
  if (!SHOWN.has(key)) return HIDDEN;
  if (typeof value !== 'string') return value;
  return maskShapes(value, !(PAGING.has(key) && API_LINK.test(value)));
}

function walkRevealed(value, key) {
  if (value === null || value === '' || typeof value === 'boolean') return value;
  if (Array.isArray(value)) return value.map((item) => walkRevealed(item, key));
  if (typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([name, inner]) => [name, walkRevealed(inner, name)]));
  }
  if (!REVEALED.has(key)) return HIDDEN;
  return typeof value === 'number' ? value : maskShapes(String(value), false);
}

function walkConfig(value, key, reveal) {
  if (value === null || value === '' || typeof value === 'boolean') return value;
  if (key && reveal.has(key)) return walkRevealed(value, key);
  if (key && (SECRET.test(key) || HIDDEN_IN_CONFIG.has(key))) return HIDDEN;
  if (typeof value === 'number') return value;
  if (Array.isArray(value)) return value.map((item) => walkConfig(item, key, reveal));
  if (typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([name, inner]) => [name, walkConfig(inner, name, reveal)]));
  }
  return maskShapes(String(value), false);
}

// The copy of an answer that the agent is shown. An error answer goes through the same filter;
// in a record, only the messages in it stay readable.
const filter = (body, { shows = 'record', error = false, reveal = [] } = {}) => (
  shows === 'config' ? walkConfig(body, '', new Set(reveal)) : walkRecord(body, '', error)
);

// A list whose items are long (a process carries its steps, a check what each database said)
// does not fit in what an agent can read. Each item keeps its own fields; what it nests comes out
// as [in <read>], the tool that gives that item whole. Plain values and lists of them stay.
const plain = (value) => value === null || typeof value !== 'object'
  || (Array.isArray(value) && value.every((item) => item === null || typeof item !== 'object'));
function listed(body, read) {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return body;
  const mark = `[in ${read}]`;
  const short = (item) => (item === null || typeof item !== 'object' || Array.isArray(item) ? item
    : Object.fromEntries(Object.entries(item).map(([name, inner]) => [name, plain(inner) ? inner : mark])));
  return Object.fromEntries(Object.entries(body).map(([name, value]) => [name, Array.isArray(value) ? value.map(short) : value]));
}

module.exports = { filter, listed, maskShapes, HIDDEN, MARKS, SHOWN };
