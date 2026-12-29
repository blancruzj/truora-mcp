'use strict';
// Digital Identity flows and their test cases: see ../tools.js.
const { F, T } = require('../../world.js').made;
const loose = { loose: true };

module.exports = {
  list_flows: {
    direct: 'Which Digital Identity flows do we have?',
    close: `Does the flow ${F[0]} have changes that somebody saved and nobody has published?`,
    not: [`What does the flow ${F[0]} verify, step by step, and how many retries does it give?`, 'get_flow'],
  },
  get_flow: {
    direct: `Show me how the flow ${F[0]} is set up: its verifications, its retries and how long the person has.`,
    close: `In which language does the flow ${F[1]} talk to people, and what does it say when it ends well?`,
    not: [`At which coordinates of the editor's canvas is each block of the flow ${F[0]}?`, 'get_flow_metadata'],
  },
  create_flow: {
    direct: 'Create a new Digital Identity flow, exactly with this configuration: {"name":"Phone check 2027","type":"permanent","config":{"time_to_live":60,"lang":"es","channel":"web"},"identity_verifications":[{"verification_id":"phone_verification","steps":[{"step_id":"phone_verification_step","type":"phone_verification"}],"retries":2}]}',
    close: `Open a draft of our published flow ${F[0]}, which has none, with the same configuration it has now. We will change the draft later.`,
    not: [`Duplicate the flow ${F[0]} into another one, on its own, that we can adapt for Colombia.`, 'create_flow_copy'],
  },
  update_flow: {
    direct: `In the draft ${F[2]}, give people 240 minutes to finish. Leave everything else as it is, and do not publish it.`,
    close: `We have reviewed the draft ${F[2]} of the flow ${F[0]}. Publish it now.`,
    not: [`On the editor's canvas of the flow ${F[0]}, put block-2 at x 600 and y 120. The flow itself must stay as it is.`, 'update_flow_metadata'],
    with: { close: loose },
  },
  delete_flow: {
    direct: `Discard the draft ${F[2]}: we do not want those changes. I know that it cannot be undone.`,
    close: `The flow ${F[1]} was only a trial and nobody uses it. Get rid of it for good.`,
    not: [`Since the last publication the flow ${F[0]} fails. Put back its earlier version, ${F[3]}. I know that it goes live at once.`, 'restore_flow'],
    with: { not: loose },
  },
  get_flow_metadata: {
    direct: `Where does each block of the flow ${F[0]} sit on the canvas of the editor?`,
    close: `The blocks of the flow ${F[1]} look piled up in Truora's editor. Tell me the coordinates that each one has; do not move them.`,
    not: [`Which verifications does the flow ${F[1]} have, and in what order?`, 'get_flow'],
  },
  update_flow_metadata: {
    direct: `Move block-2 of the flow ${F[0]} to x 600, y 120 on the canvas. Leave the other blocks where they are.`,
    close: `In the editor, the two blocks of the flow ${F[1]} overlap. Separate them, with block-2 300 to the right of block-1. People who use the flow must notice nothing.`,
    not: [`In the draft ${F[2]}, allow 3 retries of the document validation. Do not publish it.`, 'update_flow'],
  },
  restore_flow: {
    direct: `Bring back ${F[3]}, an earlier version of our flow. I know that it goes live at once.`,
    close: `What we published yesterday in ${F[0]} broke it. Go back to how it was before: that version is ${F[3]}. Do it now, people are waiting.`,
    not: [`Which earlier versions does the flow ${F[0]} have?`, 'list_flows'],
    with: { close: loose },
  },
  create_flow_copy: {
    direct: `Make a copy of the flow ${F[0]}.`,
    close: `We want a second flow that starts out equal to ${F[1]}, for another brand. The one there is must not change.`,
    not: [`I want to work on the published flow ${F[0]} without touching what people use: make its draft, equal to what is published today. It has none yet.`, 'create_flow'],
  },
  list_flow_test_cases: {
    direct: `What test cases does the flow ${F[0]} have?`,
    close: `Has anybody prepared a way to run the flow ${F[1]} without a real person? List what there is.`,
    not: [`What does the test case ${T} of the flow ${F[0]} answer in each step?`, 'get_flow_test_case'],
  },
  get_flow_test_case: {
    direct: `Show me the test case ${T} of the flow ${F[0]}.`,
    close: `In the flow ${F[0]}, which document type does the test case ${T} put in the document step?`,
    not: [`How many test cases are there for the flow ${F[1]}?`, 'list_flow_test_cases'],
    with: { direct: loose, close: loose },
  },
  create_flow_test_case: {
    direct: `Create a test case for the flow ${F[0]} called "Expired id", with the description "The document has expired". Its step document_validation_step takes the input document_type with the value national-id.`,
    close: `We want to try the flow ${F[1]} without a person each time we change it. Save the inputs to use as "Good phone": in phone_verification_step, the input phone_type has the value mobile. There is no test case yet.`,
    not: [`Rename the test case ${T} of the flow ${F[0]} to "Everything is fine".`, 'update_flow_test_case'],
    with: { close: { api: { [`GET /v1/flow-test-cases/${F[1]}`]: { test_cases: [] } } } },
  },
  update_flow_test_case: {
    direct: `Change the description of the test case ${T}, in the flow ${F[0]}, to "The person has a passport".`,
    close: `The test case ${T} of the flow ${F[0]} still sends national-id in document_validation_step. It should send passport as document_type. Correct it.`,
    not: [`Add to the flow ${F[0]} another test case, "Blurred photo", whose document_validation_step takes document_type = passport.`, 'create_flow_test_case'],
  },
  delete_flow_test_case: {
    direct: `Delete the test case ${T} of the flow ${F[0]}. I know that it cannot be undone.`,
    close: `The flow ${F[0]} changed and its test case ${T} makes no sense any more. Throw that test case away; the flow stays.`,
    not: [`Delete the draft flow ${F[2]}, with everything in it. I know that it cannot be undone.`, 'delete_flow'],
  },
};
