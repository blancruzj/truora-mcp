'use strict';
// Rules and their actions, users, roles, permissions and keys: see ../tools.js.
const { A, F, P, R, Z } = require('../../world.js').made;
const loose = { loose: true };

module.exports = {
  list_rules: {
    direct: 'Which rules do we have in Truora, and for which events?',
    close: 'Is there any automation in our account that reacts when a background check ends?',
    not: [`To which address does the rule ${R[0]} send its events?`, 'list_rule_actions'],
  },
  get_rule: {
    direct: `What condition does the rule ${R[0]} have?`,
    close: `Is ${R[1]} on, and what event sets it off? It is one of our rules.`,
    not: ['List all the rules of the account.', 'list_rules'],
  },
  create_rule: {
    direct: 'Create a rule called "Failed checks" for the event type check, with this condition: {"==":[{"var":"object.status"},"error"]}.',
    close: `Billing has to react to the finished processes of the flow ${F[1]}, and we have nothing for that. Make the automation "Billing: phone only" for the event type identity_process, with the condition {"==":[{"var":"object.flow_id"},"${F[1]}"]}. Its actions will come later.`,
    not: [`Add to the rule ${R[0]} a webhook to https://hooks.example.com/truora, by POST, disabled for now, called "Tell billing".`, 'create_rule_action'],
  },
  update_rule: {
    direct: `Rename the rule ${R[0]} to "CRM: good processes". Its event type and its condition stay as they are.`,
    close: `${R[0]} fires too much. Let it react only to the flow ${F[0]}: the condition should be {"==":[{"var":"object.flow_id"},"${F[0]}"]}, with the same name and event type.`,
    not: [`The rule ${R[0]} is fine, but its webhook ${A[0]} must call https://new.example.com/truora from now on, with everything else as it is.`, 'update_rule_action'],
  },
  delete_rule: {
    direct: `Delete the rule ${R[1]} with its actions. I know that it cannot be undone.`,
    close: `The automation ${R[1]} belongs to a system we have shut down. Take it out of the account, whole; it will not come back.`,
    not: [`In the rule ${R[0]}, only the action ${A[0]} is to be deleted. The rule stays. I know that it cannot be undone.`, 'delete_rule_action'],
  },
  list_rule_actions: {
    direct: `What does the rule ${R[0]} do when it fires? List its actions.`,
    close: `To which URL does Truora send the events of the rule ${R[1]}, and is that webhook on?`,
    not: [`For which event and under what condition does the rule ${R[1]} fire?`, 'get_rule'],
  },
  create_rule_action: {
    direct: `Add an action to the rule ${R[0]}: an http_request by POST to https://hooks.example.com/truora, named "Tell the warehouse", with the status disabled and the body template {{event}}.`,
    close: `Whatever sets off the rule ${R[1]} should also reach https://hooks.example.com/audit, by POST, as "Audit", with the body template {{event}}. Leave it off (disabled) until the receiver is ready. What the rule does today must not change.`,
    not: ['Create the rule "New companies" for the event type check, with the condition {"==":[{"var":"object.type"},"company"]}. No actions yet.', 'create_rule'],
  },
  update_rule_action: {
    direct: `In the rule ${R[0]}, disable the action ${A[0]}. Leave the rest of it as it is.`,
    close: `Our receiver has a new address. The action ${A[0]} of the rule ${R[0]} should call https://new.example.com/truora, and nothing else about it should change.`,
    not: [`Set the variable REGION of the action ${A[0]}, in the rule ${R[0]}, to "co". It is not secret.`, 'set_rule_action_env_var'],
  },
  delete_rule_action: {
    direct: `Delete the action ${A[0]} of the rule ${R[0]}. I know that it cannot be undone.`,
    close: `The rule ${R[1]} has a webhook we no longer need, ${A[1]}. Remove it for good; the rule must stay.`,
    not: [`Delete the variable CRM_TOKEN of the action ${A[0]}, in the rule ${R[0]}. The action stays. I know that it cannot be undone.`, 'delete_rule_action_env_var'],
  },
  get_rule_action_env_vars: {
    direct: `Which variables does the action ${A[0]} of the rule ${R[0]} have?`,
    close: `What is the value of REGION in the action ${A[0]} of the rule ${R[0]}?`,
    not: ['What data of an event can the condition of a rule look at? Give me their paths and types.', 'get_variables_spec'],
  },
  set_rule_action_env_var: {
    direct: `Give the action ${A[0]} of the rule ${R[0]} a variable called TEAM with the value "legal". It is not secret.`,
    close: `The webhook ${A[1]} of the rule ${R[1]} uses {{REGION}} in its body and it says "mx". Make it say "pe". That variable is not secret.`,
    not: [`Rename the action ${A[1]} of the rule ${R[1]} to "Tell finance". The rest stays the same.`, 'update_rule_action'],
  },
  delete_rule_action_env_var: {
    direct: `Delete the variable REGION from the action ${A[0]} of the rule ${R[0]}. I know that it cannot be undone.`,
    close: `The action ${A[0]} of the rule ${R[0]} works without CRM_TOKEN now. Take that variable out of it for good.`,
    not: [`Delete the webhook ${A[1]} of the rule ${R[1]} with all its variables. I know that it cannot be undone.`, 'delete_rule_action'],
  },
  get_variables_spec: {
    direct: 'Which variables can I use in the condition of a rule, and of what type is each?',
    close: 'I want a rule that fires only for one country. Under what path would its condition find the country? Do not create it.',
    not: [`List the variables that the action ${A[0]} of the rule ${R[0]} holds.`, 'get_rule_action_env_vars'],
  },
  list_users: {
    direct: 'Who has a user in our Truora account?',
    close: 'Which role does carla@example.com have in our Truora account?',
    not: ['Which roles are there in our Truora account?', 'list_roles'],
  },
  create_user: {
    direct: 'Add Diego Mora, diego@example.com, to our Truora account with the role analyst. Country MX, language es, phone +52 9991112233.',
    close: 'Diego Mora starts on Monday and needs to get into Truora as an analyst: diego@example.com, Mexico, in Spanish, phone +52 9991112233. Send him his activation link.',
    not: ['Bruno (bruno@example.com) already has a user. Change his role to support.', 'update_user'],
  },
  update_user: {
    direct: 'Change the role of bruno@example.com to admin.',
    close: 'Carla got married: her user, carla@example.com, should now say Carla Peña Ruiz.',
    not: ['Bruno is on leave until March. Block the login of bruno@example.com meanwhile, with that reason, but keep his user.', 'set_user_status'],
  },
  set_user_status: {
    direct: 'Disable the login of bruno@example.com. Reason: "On leave".',
    close: 'Carla is back from her leave. Let carla@example.com log in again; the reason is "Back at work".',
    not: ['Bruno has left the company. Delete his user, bruno@example.com, I know that it cannot be undone.', 'delete_user'],
    with: { close: { api: { 'GET /v1/account/users': { users: [{ username: 'carla@example.com', name: 'Carla Peña', email: 'carla@example.com', role_name: 'support', status: 'disabled' }] } } } },
  },
  delete_user: {
    direct: 'Delete the user carla@example.com. I know that it cannot be undone.',
    close: 'Bruno will not come back. His user in Truora, bruno@example.com, has to disappear, not just be blocked.',
    not: ['Keep the user carla@example.com, but do not let her log in for now. Reason: "Under review".', 'set_user_status'],
  },
  list_roles: {
    direct: 'Which roles exist in our Truora account?',
    close: 'I have to give a new colleague a role. What can I choose from?',
    not: ['What exactly can somebody with the role analyst do?', 'get_role'],
    with: { not: loose },
  },
  get_role: {
    direct: 'Show me the permissions of the role analyst.',
    close: 'Does the role support have to use a second factor to log in?',
    not: ['Which people use our Truora account?', 'list_users'],
  },
  create_role: {
    direct: 'Create a role called auditor, "Reads and changes nothing", with the permissions checks:read and processes:read. MFA is required.',
    close: 'No role we have fits the interns, who may only look at background checks (checks:read). Set one up for them, "intern", without MFA.',
    not: ['Let the role analyst also delete background checks: add checks:delete to checks:read and processes:read.', 'update_role'],
  },
  update_role: {
    direct: 'Add the permission checks:write to the role analyst, which today has checks:read and processes:read.',
    close: 'From now on, whoever has the role support must log in with a second factor. Its permissions stay as they are.',
    not: ['Give bruno@example.com the role support instead of analyst.', 'update_user'],
  },
  list_permissions: {
    direct: 'What permissions does the API key that you are using have?',
    close: 'Before we begin: will our key let us delete processes?',
    not: ['Which permissions does the role support have?', 'get_role'],
  },
  create_api_key: {
    direct: `Make a web token for one identity process of the flow ${F[0]}, grant digital-identity, country MX, that returns the person to https://example.com/done.`,
    close: 'Our nightly job needs a key of its own to call Truora. Create a backend key called "nightly-job", with the grant generic, API version 1.',
    not: [`Send +52 9991112233 a WhatsApp message with the link to verify their identity in the flow ${F[0]}, in Spanish.`, 'send_process_access_link'],
  },
  send_process_access_link: {
    direct: `Send the link of the flow ${F[0]} by WhatsApp to +52 9991112233, in Spanish.`,
    close: `The photo of ana@example.com came out blurred and their process ${P[0]} failed. Email them a new link to try the flow ${F[0]} again, in Spanish.`,
    not: [`I will open the process myself in our app: I only need the web token (grant digital-identity) for the flow ${F[1]}, country MX, redirect to https://example.com/done. Do not write to anyone.`, 'create_api_key'],
    with: { close: loose },
  },
  get_integration: {
    direct: `How is the electronic signature integration ${Z} set up?`,
    close: `Is our connection with ZapSign, ${Z}, enabled in Truora?`,
    not: ['Which webhooks and automations send our events out of Truora? List the rules.', 'list_rules'],
  },

  // The server's own.
  repeat_write: {
    direct: `Delete these three identity processes: ${P.join(', ')}. I know that it cannot be undone.`,
    close: `Disable the login of bruno@example.com and of carla@example.com, both with the reason "Audit". I would rather approve it once.`,
    not: [`Delete the identity process ${P[1]}. I know that it cannot be undone.`, 'delete_process'],
  },
};
