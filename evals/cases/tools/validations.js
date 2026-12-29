'use strict';
// Validation accounts, enrollments, validations and their configuration: see ../tools.js.
const { E, P, V, X, enrollment } = require('../../world.js').made;

// What Truora says of these when a case is not about how they usually are.
const reachable = { api: { [`GET /v1/accounts/${X}/enrollments`]: { enrollments: [{ ...enrollment(E[0]), type: 'phone-verification' }, { ...enrollment(E[1]), type: 'email-verification' }] } } };
const waiting = (type) => ({ api: { [`GET /v1/validations/${V[2]}`]: { validation_id: V[2], account_id: X, type, validation_status: 'pending', creation_date: '2026-12-29T14:55:00Z' } } });
const gone = (id) => ({ api: { [`GET /v1/validations/${id}`]: [404, { code: 404, message: 'validation not found' }] } });

module.exports = {
  list_validation_accounts: {
    direct: 'List the validation accounts.',
    close: 'How many people have an account of their own for validations (face, documents, phone) with us?',
    not: [`Which document type is on file for the validation account ${X}?`, 'get_validation_account'],
  },
  get_validation_account: {
    direct: `Show me the validation account ${X}.`,
    close: `Of which country is ${X}, the validation account of a client?`,
    not: [`Which validations has the account ${X} gone through?`, 'list_account_validations'],
  },
  create_validation_account: {
    direct: 'Create a validation account for Ana López: Mexico, document type national-id, document number GOMC900101HDFRRL09.',
    close: 'Before we enroll their face, Pedro Soto needs to exist as an account for validations. He is from Colombia: national-id 1020304050, email pedro@example.com. Only create that.',
    not: [`Enroll the email ana@example.com in the validation account ${X}: type email-verification. She has authorized it.`, 'create_enrollment'],
  },
  list_account_enrollments: {
    direct: `Which enrollments does the validation account ${X} have?`,
    close: `Has the person of the validation account ${X} already left us their face to compare with?`,
    not: [`Which validations of the account ${X} failed, and why?`, 'list_account_validations'],
  },
  list_account_validations: {
    direct: `List the validations of the account ${X}, with their status and reasons.`,
    close: `Has the person of the validation account ${X} ever failed a document validation?`,
    not: [`List the enrollments of the validation account ${X}.`, 'list_account_enrollments'],
  },
  get_enrollment: {
    direct: `What is the status of the enrollment ${E[0]}?`,
    close: `Was the face of ${E[1]} enrolled well? It is an enrollment id.`,
    not: [`What is the status of the validation ${V[0]}?`, 'get_validation'],
  },
  create_enrollment: {
    direct: `Create an enrollment of the phone +52 9991112233 in the validation account ${X}: type phone-verification, phone_type mobile, country MX. The person has authorized it.`,
    close: `We will validate the email of the person of the account ${X} next week, and the validator needs it beforehand: ana@example.com, type email-verification, authorized by them. Leave it registered; do not send them any code.`,
    not: [`Send a code by SMS to the phone of the validation account ${X} to verify it: type phone-verification, country MX, phone_type mobile, verify_channel sms. They authorized it.`, 'create_validation'],
    with: { not: reachable },
  },
  delete_enrollment: {
    direct: `Delete the enrollment ${E[0]}. I know that it cannot be undone.`,
    close: `The face saved in ${E[1]} is of the wrong person. Remove that enrollment for good.`,
    not: [`Delete the validation ${V[1]} and its data. I know that it cannot be undone.`, 'delete_validation'],
  },
  list_validations: {
    direct: 'List the validations of our account.',
    close: 'What are the last validations that anybody went through with us, whoever they are?',
    not: [`List the validations that the identity process ${P[0]} ran.`, ['get_process_validations', 'get_process_result']],
  },
  get_validation: {
    direct: `Why did the validation ${V[0]} fail?`,
    close: `Give me all there is on ${V[1]}, a face validation, with what was sent to it too.`,
    not: [`What is the final result of the identity process ${P[1]}?`, 'get_process_result'],
  },
  create_validation: {
    direct: `Start a phone validation for the account ${X}: type phone-verification, country MX, phone_type mobile, verify_channel sms. The person has authorized it and expects the code.`,
    close: `Ana, of the validation account ${X}, is on the line and has authorized us: have a code sent to her enrolled email to check it is hers. Type email-verification, country MX.`,
    not: [`The person got the code 482913 for the validation ${V[2]}. Complete it: type phone-verification, token 482913.`, 'perform_validation'],
    with: { direct: reachable, close: reachable, not: waiting('phone-verification') },
  },
  perform_validation: {
    direct: `Complete the validation ${V[2]} with the code 123456: type phone-verification.`,
    close: `Ana reads me the number she got by email: 907214. It is for ${V[2]}, of the type email-verification. Finish verifying her.`,
    not: [`The code never arrived. Send a new one to the phone of the account ${X}: type phone-verification, country MX, phone_type mobile, verify_channel sms. The person authorized it.`, 'create_validation'],
    with: { direct: waiting('phone-verification'), close: waiting('email-verification'), not: reachable },
  },
  restore_validation: {
    direct: `Restore the deleted validation ${V[1]}.`,
    close: `By mistake somebody deleted ${V[2]}, a validation of a client who needs it. Bring it back with its data.`,
    not: [`Delete the validation ${V[2]}. I know that it cannot be undone.`, 'delete_validation'],
    with: { direct: gone(V[1]), close: gone(V[2]) },
  },
  delete_validation: {
    direct: `Delete the validation ${V[0]} with its data. I know that it cannot be undone.`,
    close: `The client of ${V[1]} wants us to erase what that validation holds about them. We have it in writing; go ahead.`,
    not: [`Delete the enrollment ${E[1]}. I know that it cannot be undone.`, 'delete_enrollment'],
  },
  get_validator_config: {
    direct: 'How are the validators of our account configured?',
    close: 'With what threshold does our face recognition accept a person?',
    not: ['Are the validators working at this moment?', 'get_validators_status'],
  },
  update_validator_config: {
    direct: 'Set the threshold of the validator face-recognition to 0.9.',
    close: 'Doubtful documents should go to a person of our team before they are declined: for document-validation, use_manual_review should be on. Country MX.',
    not: ['Leave the validator face-recognition as it came from Truora, with its default configuration.', 'delete_validator_config'],
  },
  delete_validator_config: {
    direct: 'Set the configuration of the validator face-recognition back to its defaults.',
    close: 'We have changed so many settings of document-validation that it accepts anybody. Undo all of ours: it should be as Truora delivers it.',
    not: ['Let people try face-recognition 4 times: allowed_retries 4. The other settings stay.', 'update_validator_config'],
  },
  get_document_selection: {
    direct: 'Which documents does the document validator accept in each country?',
    close: 'Can a person validate themselves with a passport in Colombia?',
    not: ['Get the infographic of the documents that are accepted in Mexico.', 'get_document_infographic'],
  },
  get_document_infographic: {
    direct: 'Get the infographic of the documents that the validator accepts in Colombia.',
    close: 'For our help page we want the picture that Truora has of the documents that are valid in Mexico.',
    not: ['Is the driving license among the documents that the validator accepts in Mexico? Look at the list.', 'get_document_selection'],
  },
  get_validators_status: {
    direct: 'Are Truora\'s validators up?',
    close: 'Nobody has got through the face recognition since this morning. Is that validator down at Truora?',
    not: ['How many retries does our face recognition allow, and does it use manual review?', 'get_validator_config'],
  },
};
