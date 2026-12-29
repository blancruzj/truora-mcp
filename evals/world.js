'use strict';
// What an eval of truora-mcp meets: the server with its writes on, and a Truora that knows a few
// made-up flows, people, checks, rules and chats.
const { createServer, SKILLS_ROOT, OPERATIONS, LOCAL_TOOLS } = require('../bin/truora-mcp.js');
const { newWorld } = require('./lib/world.js');

// Ids as Truora writes them, three letters and a number, all invented. F: two published flows, a
// draft of the first and an earlier version of it. P: processes. C: checks. R and A: a rule and its
// action. The rest, one of each.
const made = {
  F: ['IPF3a91c07e5b2d48f6', 'IPF7d20e4b18c3f45a9', 'IPF5c6b7a8d9e0f41c2', 'IPF09e8d7c6b5a44f31'],
  P: ['IDP1b2c3d4e5f607182', 'IDP9f8e7d6c5b4a3921', 'IDP2a4c6e8f0b1d3f57'],
  C: ['CHK4d5e6f7a8b9c0d1e', 'CHK8a7b6c5d4e3f2011', 'CHK0f1e2d3c4b5a6978'],
  R: ['RUL6e5d4c3b2a190807', 'RUL1a3c5e7092b4d6f8'],
  A: ['ACN2f4e6d8c0b1a3957', 'ACN7b9d1f3e5c607182'],
  B: 'BCH5a6b7c8d9e0f1a2b',
  K: 'CCK3c4d5e6f7a8b9c0d',
  X: 'ACC8e9f0a1b2c3d4e5f',
  E: ['ENR4b5c6d7e8f901a2b', 'ENR6f7a8b9c0d1e2f30'],
  V: ['VLD7c8d9e0f1a2b3c4d', 'VLD0d1e2f3a4b5c6d7e', 'VLD5e6f7a8b9c0d1e2f'],
  T: 'FTC2d3e4f5a6b7c8d9e',
  I: 'IFW9a0b1c2d3e4f5a6b',
  O: 'OUT1c2d3e4f5a6b7c8d',
  G: 'CMP6b7c8d9e0f1a2b3c',
  H: 'CHT8d9e0f1a2b3c4d5e',
  L: 'CTG3e4f5a6b7c8d9e0f',
  N: 'CTC5f6a7b8c9d0e1f2a',
  U: 'CUS0a1b2c3d4e5f6a7b',
  M: 'TRX7a8b9c0d1e2f3a4b',
  S: 'SEG4c5d6e7f8a9b0c1d',
  Q: 'ASR1d2e3f4a5b6c7d8e',
  Z: 'INT6a7b8c9d0e1f2a3b',
  D: 'DBS2b3c4d5e6f7a8b9c',
  W: 'RPT9c0d1e2f3a4b5c6d',
};
const { F, P, C, R, A, B, K, X, E, V, T, I, O, G, H, L, N, U, M, S, Q, Z } = made;

const step = (verification, more) => ({ verification_id: verification, steps: [{ step_id: `${verification}_step`, type: verification }], retries: 2, ...more });
// What is published, what is being prepared and what there was before are not the same.
const VERSIONS = {
  [F[2]]: { type: 'draft', version: 8, update_date: '2026-12-29T14:10:00Z', failure: 'Toma otra foto, con más luz' },
  [F[3]]: { type: 'backup', version: 6, update_date: '2026-12-10T16:00:00Z', failure: 'Llámanos para terminar', time_to_live: 240, retries: 5 },
};
const flow = (id, { type = 'permanent', version = 7, update_date = '2026-12-28T18:30:00Z', failure = 'No pudimos verificarte', time_to_live = 120, retries = 2 } = VERSIONS[id] ?? {}) => ({
  flow_id: id, ref_flow_id: type === 'permanent' ? '' : F[0], name: id === F[1] ? 'Phone only' : 'New customers', version, status: 'enabled', type,
  creation_date: '2026-10-02T10:00:00Z', update_date,
  config: { time_to_live, lang: 'es', channel: 'web', messages: { success: 'Listo', failure } },
  identity_verifications: id === F[1] ? [step('phone_verification')] : [step('document_validation', { if: 'success -> face_recognition', retries }), step('face_recognition', { if: 'success -> end', retries })],
});
const process_ = (id, more = {}) => ({ process_id: id, flow_id: F[0], account_id: X, status: 'failure', failure_status: 'declined', declined_reason: 'blurry_image', creation_date: '2026-12-28T11:00:00Z', update_date: '2026-12-28T11:14:00Z', ...more });
const result = (id, more = {}) => process_(id, {
  validations: [{ validation_id: V[0], type: 'document-validation', validation_status: 'failure', declined_reason: 'blurry_image', attempts: 2 }, { validation_id: V[1], type: 'face-recognition', validation_status: 'not_started' }], ...more,
});
const check = (id, status = 'completed') => ({ check: { check_id: id, status, score: status === 'completed' ? 0.82 : -1, type: 'person', country: 'MX', creation_date: '2026-12-28T09:00:00Z', update_date: '2026-12-28T09:03:00Z' } });
const batch = (more = {}) => ({ batch_id: B, type: 'person', country: 'MX', status: 'running', size: 40, finished_units_counter: 18, progress_percentage: 45, report_status: 'not_requested', ...more });
const rule = (id) => ({ rule_id: id, name: id === R[0] ? 'CRM: finished processes' : 'Checks to billing', event_type: id === R[0] ? 'identity_process' : 'check', condition: { '==': [{ var: 'object.status' }, 'success'] }, status: 'enabled', creation_date: '2026-11-03T10:00:00Z' });
const action = (id, more = {}) => ({ action_id: id, name: 'Tell the CRM', type: 'http_request', status: 'enabled', config: { url: 'https://old.example.com/truora', http_method: 'POST', body_template: '{{event}}', signing_key: 'made-up-signing-key-1' }, ...more });
const validation = (id, more = {}) => ({ validation_id: id, account_id: X, type: 'document-validation', validation_status: 'failure', failure_status: 'declined', declined_reason: 'blurry_image', creation_date: '2026-12-28T11:05:00Z', ...more });
const enrollment = (id) => ({ enrollment_id: id, account_id: X, type: 'face-recognition', status: 'success', creation_date: '2026-12-28T11:02:00Z' });
const testCase = { test_case_id: T, flow_id: F[0], name: 'Happy path', description: 'Everything goes well', steps: [{ step_id: 'document_validation_step', inputs: [{ name: 'document_type', value: 'national-id' }] }] };
const user = (name, email, role) => ({ username: email, name, email, role_name: role, status: 'enabled' });
const template = (name) => ({ template_name: name, template_type: 'text', content: 'Hola, soy tu agente.' });

// What this Truora says to a read when a case does not say otherwise, by its host and its path.
const READS = {
  identity: [
    [/^\/v1\/flows$/, (_, query) => ({ flows: { draft: query.get('ref_flow_id') === F[1] ? [flow(F[2])] : [], backup: [flow(F[3])], temporary: [] }[query.get('flow_type')] ?? [flow(F[0]), flow(F[1])] })],
    [/^\/v1\/flows\/(\w+)\/metadata$/, () => ({ metadata: { blocks: [{ id: 'block-1', original_id: 'document_validation', x: 100, y: 100, version: 7 }, { id: 'block-2', original_id: 'face_recognition', x: 110, y: 105, version: 7 }] } })],
    [/^\/v1\/flows\/(\w+)$/, (id) => flow(id)],
    [/^\/v1\/processes$/, () => ({ processes: P.map((id) => process_(id)) })],
    [/^\/v1\/processes\/(\w+)\/result$/, (id) => result(id)],
    [/^\/v1\/processes\/(\w+)\/validations$/, () => ({ validations: [validation(V[0])] })],
    [/^\/v1\/processes\/(\w+)\/variables$/, () => ({ variables: [{ name: 'channel', value: 'web' }, { name: 'attempt', value: 2 }] })],
    [/^\/v1\/processes\/(\w+)\/(?:pdf|video-call-recordings)$/, () => ({ file_status: 'in_progress' })],
    [/^\/v1\/processes\/(\w+)$/, (id) => process_(id, { current_step: 'document_validation', steps: [{ step_id: 'document_validation_step', status: 'failure' }] })],
    [/^\/v1\/flow-test-cases\/(\w+)$/, () => ({ test_cases: [testCase] })],
    [/^\/v1\/flow-test-cases\/(\w+)\/(\w+)$/, () => testCase],
    [/^\/v1\/whatsapp\/wabas$/, () => ({ wabas: [{ waba_id: '104857600000001', name: 'Northwind', status: 'active' }] })],
    [/^\/v1\/whatsapp\/lines$/, () => ({ lines: [{ line: '5219990001111', name: 'Support', status: 'active', waba_id: '104857600000001' }] })],
    [/^\/v1\/whatsapp\/lines\/([^/]+)$/, (line) => ({ line, name: 'Support', status: 'active', config: { welcome_message: 'Hola', timezone: 'America/Merida' } })],
    [/^\/v1\/whatsapp\/inbounds$/, () => ({ inbounds: [{ inbound_flow_id: I, flow_id: F[0], inbound_message: 'Quiero abrir mi cuenta', waba_phone_number: '5219990001111' }] })],
    [/^\/v1\/whatsapp\/inbounds\/(\w+)$/, (id) => ({ inbound_flow_id: id, flow_id: F[0], inbound_message: 'Quiero abrir mi cuenta', waba_phone_number: '5219990001111' })],
    [/^\/v1\/whatsapp\/outbounds$/, () => ({ outbounds: [{ outbound_id: O, outbound_name: 'payment_reminder', status: 'approved', language_code: 'es' }] })],
    [/^\/v1\/whatsapp\/outbounds\/(\w+)$/, (id) => ({ outbound_id: id, outbound_name: 'payment_reminder', status: 'approved', category: 'UTILITY', language_code: 'es', content: 'Tu pago vence mañana.', footer_text: 'Northwind' })],
    [/^\/v1\/whatsapp\/campaigns\/(\w+)$/, (id) => ({ campaign_id: id, name: 'January', status: 'active', sent: 40, total: 200 })],
    [/^\/v1\/engagement\/channels$/, () => ({ channels: [{ channel_id: 'whatsapp', status: 'active' }] })],
    [/^\/v1\/engagement\/chat\/search$/, () => ({ chats: [{ chat_id: H, owner: 'bruno@example.com', status: 'open', tags: ['billing'] }] })],
    [/^\/v1\/engagement\/chat\/export$/, () => ({ exports: [{ export_id: 'EXP1', name: 'november', export_type: 'chats', status: 'ready' }] })],
    [/^\/v1\/engagement\/chat\/(\w+)\/activities$/, () => ({ activities: [{ type: 'assigned', actor_type: 'system', date: '2026-12-29T09:00:00Z' }] })],
    [/^\/v1\/engagement\/chat\/(\w+)$/, (id) => ({ chat_id: id, owner: 'bruno@example.com', status: 'open', tags: ['billing'] })],
    [/^\/v1\/engagement\/agent\/status$/, () => ({ agents: [{ username: 'bruno@example.com', status: 'online' }, { username: 'carla@example.com', status: 'offline' }] })],
    [/^\/v1\/engagement\/agent\/groups\/counters$/, () => ({ groups: [{ group: 'support', chats: 4 }, { group: 'sales', chats: 1 }] })],
    [/^\/v1\/engagement\/agent\/assignment-rulesets\/(\w+)$/, (id) => ({ ruleset_id: id, strategy: 'round_robin' })],
    [/^\/v1\/engagement\/agent\/templates$/, () => ({ templates: ['greeting', 'goodbye', 'old_greeting', 'old_promo'].map(template) })],
    [/^\/v1\/engagement\/catalogs$/, () => ({ catalogs: [{ catalog_id: L, catalog_name: 'Shoes', vertical: 'commerce' }] })],
    [/^\/v1\/engagement\/catalogs\/(\w+)\/products$/, () => ({ products: [{ retailer_id: 'SKU-1', name: 'Boot', price: 900, availability: 'in stock' }, { retailer_id: 'SKU-2', name: 'Sandal', price: 400, availability: 'out of stock' }] })],
    [/^\/v1\/engagement\/catalogs\/(\w+)$/, (id) => ({ catalog_id: id, catalog_name: 'Shoes', vertical: 'commerce', provider_type: 'meta' })],
    [/^\/v1\/contact-properties$/, () => ({ properties: [{ name: 'plan', type: 'text' }] })],
    [/^\/v1\/contacts$/, () => ({ contacts: [{ contact_id: N, name: 'Ana López' }] })],
    [/^\/v1\/contacts\/([^/]+)$/, (id) => ({ contact_id: id, name: 'Ana López', custom_property_values: { plan: 'basic' } })],
    [/^\/v1\/customers\/decision-variables\/available$/, () => ({ variables: [{ id: 'risk_level', type: 'text', allowed_values: ['low', 'high'] }] })],
    [/^\/v1\/customers\/decision-variables$/, () => ({ customers: [{ customer_id: U, variables: { risk_level: 'low' } }] })],
    [/^\/v1\/customers\/segments$/, () => ({ segments: [{ segment_id: S, name: 'Low risk' }] })],
    [/^\/v1\/customers\/segments\/(\w+)\/profiles$/, () => ({ profiles: [{ customer_id: U }] })],
    [/^\/v1\/customers\/segments\/(\w+)$/, (id) => ({ segment_id: id, name: 'Low risk', description: 'Customers with low risk', rule: { '==': [{ var: 'risk_level' }, 'low'] } })],
    [/^\/v1\/customers$/, () => ({ customers: [{ customer_id: U, status: 'active' }] })],
    [/^\/v1\/customers\/(\w+)\/transactions$/, () => ({ transactions: [{ transaction_id: M, source: 'identity', status: 'success' }] })],
    [/^\/v1\/customers\/(\w+)\/transactions\/(\w+)$/, () => ({ transaction_id: M, source: 'identity', status: 'success', date: '2026-12-20T10:00:00Z' })],
    [/^\/v1\/customers\/(\w+)\/tag-history$/, () => ({ history: [{ name: 'vip', action: 'add', date: '2026-12-01T10:00:00Z' }] })],
    [/^\/v1\/customers\/(\w+)\/waba-lines$/, () => ({ lines: ['5219990001111'] })],
    [/^\/v1\/customers\/(\w+)$/, (id) => ({ customer_id: id, status: 'active', tags: ['vip'] })],
  ],
  checks: [
    [/^\/v1\/checks$/, () => ({ checks: C.map((id) => check(id).check) })],
    [/^\/v1\/checks\/(\w+)\/attachments$/, () => ({ attachments: [{ name: 'authorization.pdf' }] })],
    [/^\/v1\/checks\/(\w+)\/details$/, () => ({ details: [{ database_name: 'Criminal records', data_set: 'criminal_record', status: 'completed', result: 'not_found', severity: 'none' }, { database_name: 'Tax registry', data_set: 'taxes_and_finances', status: 'error', result: 'error' }] })],
    [/^\/v1\/checks\/(\w+)\/summarize$/, () => ({ summary: 'Nothing was found in the criminal records.' })],
    [/^\/v1\/checks\/(\w+)\/variables$/, () => ({ check_status: 'completed', variables_status: 'completed', person: {} })],
    [/^\/v1\/checks\/(\w+)$/, (id) => check(id)],
    [/^\/v1\/health$/, () => ({ databases: [{ name: 'Criminal records', status: 'up' }, { name: 'Tax registry', status: 'down' }] })],
    [/^\/v1\/databases$/, () => ({ databases: [{ database_id: made.D, name: 'Criminal records', data_set: 'criminal_record' }] })],
    [/^\/v1\/config$/, () => ({ configs: [{ type: 'driver', country: 'MX', dataset_criminal_record: 0.6, dataset_traffic_fines: 0.4 }] })],
    [/^\/v1\/config\/credentials$/, () => ({ credentials: [{ database_id: made.D, name: 'Tax registry', has_credentials: true }] })],
    [/^\/v1\/continuous-checks$/, () => ({ continuous_checks: [{ continuous_check_id: K, check_id: C[0], frequency: '1m', status: 'enabled' }] })],
    [/^\/v1\/continuous-checks\/(\w+)\/history$/, () => ({ history: [{ check_id: C[1], date: '2026-12-01T10:00:00Z', status: 'completed' }] })],
    [/^\/v1\/continuous-checks\/(\w+)$/, (id) => ({ continuous_check: { continuous_check_id: id, check_id: C[0], frequency: '1m', status: 'enabled', version: 3, end_date: '2027-06-30' } })],
    [/^\/v1\/settings$/, () => ({ names_matching_type: 'strict', retries: 2, max_duration: '3h' })],
  ],
  account: [
    [/^\/v1\/batches\/(\w+)$/, () => batch()],
    [/^\/v1\/batches\/(\w+)\/report$/, (id, _, own) => ((own(`/v1/batches/${id}`) ?? batch()).report_status === 'ready' ? [200, 'made up for an eval', 'application/octet-stream'] : [404, { code: 404, message: 'report not found' }])],
    [/^\/v1\/bre\/rules$/, () => ({ rules: R.map(rule) })],
    [/^\/v1\/bre\/rules\/(\w+)$/, (id) => rule(id)],
    [/^\/v1\/bre\/rules\/(\w+)\/actions$/, (id) => ({ actions: [id === R[0] ? action(A[0]) : action(A[1], { name: 'Tell billing' })] })],
    [/\/envs$/, () => ({ envs: [{ name: 'REGION', value: 'mx', secret: false }, { name: 'CRM_TOKEN', secret: true }] })],
    [/^\/v1\/bre\/variables-spec$/, () => ({ variables: [{ path: 'object.status', type: 'string' }, { path: 'object.flow_id', type: 'string' }, { path: 'object.country', type: 'string' }] })],
    [/^\/v1\/account\/users$/, () => ({ users: [user('Bruno Díaz', 'bruno@example.com', 'analyst'), user('Carla Peña', 'carla@example.com', 'support')] })],
    [/^\/v1\/roles$/, () => ({ roles: [{ role_name: 'admin' }, { role_name: 'analyst' }, { role_name: 'support' }] })],
    [/^\/v1\/roles\/(\w+)$/, (name) => ({ role_name: name, description: 'Reads results', permissions: ['checks:read', 'processes:read'], mfa_required: false })],
    [/^\/v1\/permissions$/, () => ({ permissions: ['checks:read', 'checks:write', 'checks:delete', 'processes:read', 'processes:write', 'processes:delete', 'validations:read', 'validations:delete', 'enrollments:delete', 'rules:read', 'rules:write'] })],
    [/^\/v1\/integrations\/(\w+)$/, (id) => ({ customer_integration_id: id, type: 'zapsign', status: 'enabled' })],
  ],
  validations: [
    [/^\/v1\/accounts$/, () => ({ accounts: [{ account_id: X, country: 'MX' }] })],
    [/^\/v1\/accounts\/(\w+)\/enrollments$/, () => ({ enrollments: E.map(enrollment) })],
    [/^\/v1\/accounts\/(\w+)\/validations$/, () => ({ validations: V.map((id) => validation(id)) })],
    [/^\/v1\/accounts\/(\w+)$/, (id) => ({ account_id: id, country: 'MX', document_type: 'national-id' })],
    [/^\/v1\/enrollments\/(\w+)$/, (id) => enrollment(id)],
    [/^\/v1\/validations$/, () => ({ validations: V.map((id) => validation(id)) })],
    [/^\/v1\/validations\/(\w+)$/, (id) => validation(id)],
    [/^\/v1\/config$/, () => ({ configs: [{ validator: 'face-recognition', threshold: 0.8, allowed_retries: 2, use_manual_review: false }, { validator: 'document-validation', threshold: 0.1, allowed_retries: 9, use_manual_review: false }] })],
    [/^\/v1\/config\/document-selection$/, () => ({ documents: { MX: ['national-id', 'passport'], CO: ['national-id'] } })],
    [/^\/v1\/status$/, () => ({ validators: [{ name: 'document-validation', status: 'up' }, { name: 'face-recognition', status: 'up' }] })],
  ],
};
// The answer to a write: that it was done, with the id of whatever it made.
const DONE = {
  message: 'ok', status: 'success', check: check(C[2], 'not_started').check, check_id: C[2], batch_id: B, rule_id: R[1], action_id: A[1], flow_id: F[2], process_id: P[2], validation_id: V[2], enrollment_id: E[1], account_id: X, continuous_check_id: K, version: 8,
};
function answer({ method, path, query, host, own }) {
  if (path.endsWith('/pdf') && host.includes('checks')) return Buffer.from('%PDF-1.7\nmade up for an eval\n%%EOF\n');
  if (method !== 'GET') return DONE;
  for (const [shape, says] of READS[host.split('.')[1]] ?? []) {
    const found = shape.exec(path);
    if (found) return says(decodeURIComponent(found[1] ?? ''), query, own);
  }
  return {};
}

const world = () => newWorld({
  SYSTEM: 'You work with the Truora account of a company through the tools of the server truora. The user has written what they want and may not be there to answer. It is Tuesday, December 29, 2026, 09:00 in Mexico City (UTC-6), which is 1798556400 in Unix time.',
  IDS: /[A-Z]{3}[0-9a-f]{16}/g,
  skillsRoot: SKILLS_ROOT,
  start: (over) => createServer({ allowWrites: true, readKey: () => 'a-made-up-key-for-evals', ...over }),
  answer,
  row: (name) => [...OPERATIONS, ...LOCAL_TOOLS].find((op) => op.name === name),
  tooRisky: (op) => op.destructive || op.billed || op.notifies || op.publishes,
});

// What the tests of the evals call on: two reads that need nothing, a write with good arguments and
// with others that lose the id of its prompt, and how the first task case is started.
const forTests = {
  free: ['list_roles', 'list_rules'],
  write: { name: 'delete_check', prompt: `Delete ${C[0]}.`, input: { check_id: C[0] }, other: { check_id: C[1] } },
  followed: { skill: 'investigate-identity-process', answers: [{ get_process_result: { process_id: P[0] } }, 'The photo was blurred: send a new link.'] },
  starts: () => ({ body: { country: 'MX', type: 'person', national_id: 'GOMC900101HDFRRL09', user_authorized: true } }),
};

module.exports = { world, forTests, made: { ...made, flow, process: process_, result, check, batch, rule, action, validation, enrollment } };
