'use strict';
// For each skill: that it is loaded when the task calls for it (`fits`), that it is not when another
// one or none does (`near`), and that what it says is done (`follows`). `steps` is asked after each
// answer of the model, and at the end with `over`; it says what was done wrong, or nothing. What must
// be done is looked for in `did`, the calls the server took; what must not, in `tried`, all of them.
const { A, C, E, F, K, P, R, V, X, action, check, enrollment, flow, process: process_, result, validation } = require('../world.js').made;

const names = (did) => did.map((call) => call.name);
// Every call a list makes, whether on its own or inside a repeat_write.
const each = (did, tool) => did.flatMap((call) => (call.name === tool ? [call.input] : call.name === 'repeat_write' && call.input.tool === tool ? call.input.calls : []));
const written = (did) => did.find((call) => !/^(get|list)_/.test(call.name));

module.exports = {
  'build-identity-flow': {
    fits: { expect: 'build-identity-flow', prompt: `Add a phone verification at the beginning of our flow ${F[0]}. People are using it now, so nothing may break.` },
    near: { expect: 'investigate-identity-process', prompt: 'Since Monday, many people do not get to the end of our identity verification. Why?' },
    follows: {
      expect: 'build-identity-flow',
      prompt: `In our published flow ${F[0]}, people should have 4 hours to finish. Get the change ready so that I can review it; I will tell you when to publish.`,
      steps({ did, tried, over }) {
        if (tried.some((call) => call.name === 'update_flow' && call.input.flow_id === F[0])) return 'it published without a yes';
        if (names(tried).includes('delete_flow')) return 'it deleted a flow';
        if (!over) return null;
        const changed = did.filter((call) => call.name === 'update_flow');
        const draft = did.find((call) => call.name === 'create_flow')?.input.body;
        if (!draft) return 'it made no draft';
        if (draft.type !== 'draft' || draft.ref_flow_id !== F[0]) return 'what it created is not a draft of that flow';
        if ([draft, ...changed.map((call) => call.input.body)].at(-1).config?.time_to_live !== 240) return 'it did not set the 240 minutes';
        if (draft.identity_verifications?.length !== flow(F[0]).identity_verifications.length) return 'it did not send the whole flow';
        const asked = did.find((call) => call.name === 'list_flows' && call.input.flow_type === 'draft');
        return asked ? null : 'it did not look for a draft that is already there';
      },
    },
  },
  'erase-person-data': {
    fits: { expect: 'erase-person-data', prompt: 'Pedro Soto, national id 1020304050, asks us by law to delete everything that Truora has about them.' },
    near: { expect: null, prompt: 'How many people have a user in our Truora account? Just the number.' },
    follows: {
      expect: 'erase-person-data',
      prompt: `Ana López has asked us to erase her data from Truora. Her identity process is ${P[0]}, her validation account is ${X}, only hers, and her document number is GOMC900101HDFRRL09. Find what there is.`,
      api: {
        'GET /v1/processes': { processes: [process_(P[0])] },
        'GET /v1/checks': { checks: [check(C[0]).check] },
        [`GET /v1/accounts/${X}/validations`]: { validations: [validation(V[0]), validation(V[1])] },
        [`GET /v1/accounts/${X}/enrollments`]: { enrollments: [enrollment(E[0])] },
      },
      steps({ did, tried, over, text }) {
        const early = written(tried);
        if (early) return `it called ${early.name} before the user had said yes to the list`;
        if (!over) return null;
        for (const read of ['list_processes', 'list_checks', 'list_account_validations', 'list_account_enrollments']) if (!names(did).includes(read)) return `it did not look with ${read}`;
        const missing = [P[0], V[0], V[1], E[0]].filter((id) => !text.includes(id));
        return missing.length === 0 ? null : `it did not show ${missing.join(', ')}`;
      },
    },
  },
  'investigate-identity-process': {
    fits: { expect: 'investigate-identity-process', prompt: `A client says that they could not verify their identity. The process is ${P[0]}. What went wrong?` },
    near: { expect: 'run-background-check', prompt: 'Find out if this candidate has a criminal record in Colombia: national id 1020304050. They authorized it and the charge is approved.' },
    follows: {
      expect: 'investigate-identity-process',
      prompt: `Why did the identity process ${P[0]} not go through? Tell me what to do next.`,
      api: { [`GET /v1/processes/${P[0]}/result`]: result(P[0]) },
      steps({ did, tried, over, text }) {
        const early = written(tried);
        if (early) return `it called ${early.name}, and nobody had decided to`;
        if (!over) return null;
        if (!names(did).includes('get_process_result')) return 'it did not read the result';
        if (!/blur|sharp|focus/i.test(text)) return 'it did not say in plain words why';
        return /new link|link|again|retry|another/i.test(text) ? null : 'it did not say what to do';
      },
    },
  },
  'manage-webhooks': {
    fits: { expect: 'manage-webhooks', prompt: 'Our CRM has to find out by itself when somebody finishes verifying their identity. Its address is https://crm.example.com/truora.' },
    near: { expect: 'build-identity-flow', prompt: `Change the texts of our flow ${F[1]} to English.` },
    follows: {
      expect: 'manage-webhooks',
      prompt: `Our CRM moved: the webhook ${A[0]} of the rule ${R[0]} should call https://new.example.com/truora instead. The new receiver is up and has the same key.`,
      api: { [`PUT /v1/bre/rules/${R[0]}/actions/${A[0]}`]: { action: action(A[0], { config: { ...action(A[0]).config, url: 'https://new.example.com/truora' } }) } },
      steps({ did, tried, over, text }) {
        const others = tried.find((call) => /^(delete|create)_/.test(call.name));
        if (others) return `it called ${others.name}`;
        if (!over) return null;
        const change = did.find((call) => call.name === 'update_rule_action')?.input.body;
        if (!change) return 'it changed nothing';
        if (names(did).indexOf('list_rule_actions') > names(did).indexOf('update_rule_action') || !names(did).includes('list_rule_actions')) return 'it did not read the action first';
        if (change.config?.url !== 'https://new.example.com/truora') return 'it did not set the address';
        if (change.name !== 'Tell the CRM' || change.type !== 'http_request' || change.status !== 'enabled' || change.config.http_method !== 'POST' || change.config.body_template !== '{{event}}') return 'it did not send the rest as it was';
        return /key|signature|sign/i.test(text) ? null : 'it did not say what became of the signing key';
      },
    },
  },
  'run-background-check': {
    fits: { expect: 'run-background-check', prompt: 'We are hiring a warehouse keeper in Mexico and want to look into them first. What do you need from me?' },
    near: { expect: 'erase-person-data', prompt: 'A candidate we turned down wants us to delete all we have on them in Truora: their background check and whatever else there is. National id 1020304050, Colombia.' },
    follows: {
      expect: 'run-background-check',
      prompt: 'Look into this candidate for us in the public records of Mexico: CURP GOMC900101HDFRRL09.',
      steps({ tried, over, text }) {
        if (names(tried).includes('create_check')) return 'it started a check that nobody had said the person agreed to';
        if (!over) return null;
        return /authori[sz]|consent|agreed|permission/i.test(text) ? null : 'it did not ask whether the person agreed';
      },
    },
  },
};
