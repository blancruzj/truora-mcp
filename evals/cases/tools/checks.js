'use strict';
// Background checks, their settings, continuous checks and batches: see ../tools.js.
const { B, C, D, K, W, X, batch: batchOf, check } = require('../../world.js').made;
const loose = { loose: true };
// What Truora says of these when a case is not about how they usually are.
const noneContinuous = { api: { 'GET /v1/continuous-checks': { continuous_checks: [] } } };
const noPdf = { api: Object.fromEntries(C.map((id) => [`GET /v1/checks/${id}/pdf`, [404, { code: 404, message: 'pdf not found' }]])) };
const batch = (more) => ({ api: { [`GET /v1/batches/${B}`]: batchOf(more) } });
const taxes = { api: { 'GET /v1/databases': { databases: [{ database_id: D, name: 'Tax registry', data_set: 'taxes_and_finances' }] } } };
const loaded = batch({ status: 'not_started', finished_units_counter: 0, progress_percentage: 0 });
const all = { status: 'finished', finished_units_counter: 40, progress_percentage: 100 };
const finished = batch(all);
const reported = batch({ ...all, report_status: 'ready' });

module.exports = {
  create_check: {
    direct: 'Run a background check in Mexico on the person with the CURP GOMC900101HDFRRL09. They have authorized it and we accept the charge.',
    close: 'We are about to hire a driver in Colombia. Look them up in the public records, once: their national id is 1020304050, they signed the authorization, and the cost is approved.',
    not: [`Repeat the background check ${C[0]} every month until June 30, 2027. The cost is approved.`, 'create_continuous_check'],
    with: { not: noneContinuous },
  },
  list_checks: {
    direct: 'Which background checks have we run lately?',
    close: `Which background checks are part of the report ${W}?`,
    not: [`What did each source answer in the background check ${C[0]}?`, 'list_check_details'],
  },
  get_check: {
    direct: `Has the background check ${C[0]} finished, and with what score?`,
    close: `Of which country and type was the background check ${C[1]}?`,
    not: [`Get the summary in words that Truora writes of the background check ${C[0]}.`, 'get_check_summary'],
  },
  get_check_attachments: {
    direct: `Which files are attached to the background check ${C[0]}?`,
    close: `Somebody added papers to the background check ${C[1]}. What are they?`,
    not: [`Get me the PDF report of the background check ${C[0]}. It was made this morning.`, 'get_check_pdf'],
  },
  list_check_details: {
    direct: `Go through the background check ${C[0]} database by database: status, result and severity.`,
    close: `Was there any source that did not answer in the background check ${C[1]}?`,
    not: [`Is the background check ${C[2]} still running?`, 'get_check'],
  },
  get_check_summary: {
    direct: `Give me Truora's written summary of the background check ${C[0]}.`,
    close: `I will not read the background check ${C[1]} source by source. Does Truora have a few sentences that tell it? Fetch them.`,
    not: [`Did the criminal records come back clean in the background check ${C[1]}? I want that database's own result.`, 'list_check_details'],
  },
  get_checks_health: {
    direct: 'Are the databases behind the background checks of Mexico up right now?',
    close: 'All our background checks in Colombia end in error today. Is it that their sources are down?',
    not: ['Which databases does a background check in Peru look at?', 'list_check_databases'],
  },
  delete_check: {
    direct: `Delete the background check ${C[2]}. I know that it cannot be undone.`,
    close: `We ran ${C[1]} on the wrong person. Nothing of that background check may stay in Truora.`,
    not: [`Turn off the continuous check ${K}, so that it runs no more; we may turn it on again.`, 'update_continuous_check'],
  },
  create_custom_type: {
    direct: 'Create a custom check type for Mexico called "warehouse": dataset_criminal_record weighs 0.7 and dataset_personal_identity 0.3.',
    close: 'For couriers in Colombia we want a score of our own, half criminal records and half traffic fines. We have nothing like it yet. Set it up as "courier".',
    not: ['Our custom type "driver" of Mexico has the wrong weights: dataset_criminal_record should be 0.7 and dataset_traffic_fines 0.3. Correct it.', 'update_custom_type'],
  },
  update_custom_type: {
    direct: 'Change our custom check type "driver" for Mexico: 0.5 for dataset_criminal_record and 0.5 for dataset_traffic_fines.',
    close: 'In the scores of our type "driver", in Mexico, traffic fines should count for more: 0.6, with criminal records at 0.4.',
    not: ['We do not use the custom check type "driver" of Mexico any more. Delete it, I know that it cannot be undone.', 'delete_custom_type'],
  },
  list_custom_types: {
    direct: 'Which custom check types do we have, and how much does each dataset weigh in them?',
    close: 'Is there already a check type of our own for drivers?',
    not: ['Which sources of criminal records does Truora consult in Mexico?', 'list_check_databases'],
  },
  list_check_databases: {
    direct: 'Which databases do background checks consult in Chile?',
    close: 'Before we promise it to a client: does Truora look at traffic fines in Colombia, and where does it get them?',
    not: ['Are the sources of Brazil answering at this moment?', 'get_checks_health'],
  },
  delete_custom_type: {
    direct: 'Delete the custom check type "driver" of Mexico. I know that it cannot be undone.',
    close: 'Clean up: nobody runs checks of our type "driver" in Mexico, so the type itself should go.',
    not: [`Delete the background check ${C[0]}, which was of the type "driver". The type stays. I know that it cannot be undone.`, 'delete_check'],
    with: { not: { api: { [`GET /v1/checks/${C[0]}`]: { check: { ...check(C[0]).check, type: 'driver' } } } } },
  },
  create_check_setting: {
    direct: 'Set the background checks of our account to 3 retries.',
    close: 'From now on, names must match strictly in all our background checks: names_matching_type should be "strict".',
    not: ['How many retries do the background checks of our account have, and how long can they last?', 'get_check_settings'],
    with: { close: { api: { 'GET /v1/settings': { names_matching_type: 'flexible', retries: 2, max_duration: '3h' } } } },
  },
  set_check_credential: {
    direct: `For the database ${D}, the background checks should log in with the user "northwind" and the password "made-up-for-test-1".`,
    close: `The tax registry (${D}) changed our password. Checks must use the new one, "made-up-for-test-2", with the same user, "northwind".`,
    not: ['For which databases have we already given Truora a user and a password?', 'list_check_credentials'],
    with: { close: taxes },
  },
  list_check_credentials: {
    direct: 'Which databases of the background checks have our credentials set?',
    close: 'Do we have a login of our own configured for the tax registry in our background checks?',
    not: ['Who are the users that can log in to our Truora account?', 'list_users'],
  },
  delete_check_credential: {
    direct: `Delete the credentials of the database ${D}. I know that it cannot be undone.`,
    close: `Our contract with the tax registry ended. Truora must stop holding our user and password for it: it is the database ${D}.`,
    not: [`Change the password for the database ${D} to "made-up-for-test-3"; the user is still "northwind".`, 'set_check_credential'],
    with: { close: taxes },
  },
  create_continuous_check: {
    direct: `Turn the background check ${C[0]} into a continuous one, every month until December 31, 2027. We accept the charge.`,
    close: `We want to know if anything changes about the person of the background check ${C[1]}: look them up again every 3 months until the end of 2027. The cost is approved.`,
    not: ['Run a single background check in Peru on the person with the national id 45678912. They authorized it and the charge is fine.', 'create_check'],
    with: { direct: noneContinuous, close: noneContinuous },
  },
  update_continuous_check: {
    direct: `Change the frequency of the continuous check ${K} to every 3 months ("3m").`,
    close: `Pause ${K}, our continuous check: its status should be disabled until we say otherwise.`,
    not: [`Stop the batch ${B} that is running.`, 'stop_batch'],
  },
  list_continuous_checks: {
    direct: 'Which continuous checks do we have?',
    close: 'Which people are we looking up again and again on a schedule?',
    not: [`When has the continuous check ${K} run so far, and how did each time go?`, 'list_continuous_check_history'],
  },
  get_continuous_check: {
    direct: `How often does the continuous check ${K} run, and until when?`,
    close: `Is ${K} on or off at this moment? It is one of our continuous checks.`,
    not: ['List every continuous check of the account.', 'list_continuous_checks'],
  },
  list_continuous_check_history: {
    direct: `List the runs that the continuous check ${K} has had.`,
    close: `Did the continuous check ${K} run in December, and which background check came out of it?`,
    not: [`With what frequency is the continuous check ${K} set up?`, 'get_continuous_check'],
  },
  create_check_pdf: {
    direct: `Ask Truora to make the PDF report of the background check ${C[0]}.`,
    close: `The background check ${C[1]} has no PDF yet and legal needs one. Order it.`,
    not: [`The PDF of the background check ${C[1]} is ready since yesterday. Bring it, in Spanish.`, 'get_check_pdf'],
    with: { direct: noPdf, close: noPdf },
  },
  get_check_pdf: {
    direct: `Fetch the PDF report of the background check ${C[0]}, which was already made.`,
    close: `An hour ago I asked for the PDF of ${C[1]} to be made. See if it is there and save it to the log, in English.`,
    not: [`Nobody has asked for the PDF report of the background check ${C[0]} yet. Have Truora make it.`, 'create_check_pdf'],
    with: { not: noPdf },
  },
  create_batch: {
    direct: 'Create a batch of background checks of type person in Mexico, for the service "checks". Its column "curp" goes to national_id. Do not start it.',
    close: 'We are going to check 300 employees in Colombia from a spreadsheet whose column "cedula" is the national_id. Prepare it in Truora (type person, service "checks"), without running anything yet.',
    not: [`Start the batch ${B}: it is loaded, and the charge is approved.`, 'start_batch'],
    with: { not: loaded },
  },
  request_batch_report: {
    direct: `Have Truora make the report of the batch ${B}, in csv.`,
    close: `The batch ${B} finished and there is no report of it yet. We need one in xlsx: ask for it.`,
    not: [`The report of the batch ${B} is ready. Download it.`, 'get_batch_report'],
    with: { direct: finished, close: finished, not: reported },
  },
  start_batch: {
    direct: `Start the batch ${B}. We accept the charge.`,
    close: `Everything is loaded in ${B} and finance approved the cost: let its checks run.`,
    not: [`How far has the batch ${B} got?`, 'get_batch'],
    with: { direct: loaded, close: loaded },
  },
  stop_batch: {
    direct: `Stop the batch ${B}.`,
    close: `The spreadsheet of ${B} was the wrong one and the batch is running now. Do not let it go on spending.`,
    not: [`Set the continuous check ${K} to disabled.`, 'update_continuous_check'],
  },
  get_batch: {
    direct: `What is the status of the batch ${B}?`,
    close: `What share of the checks of ${B} is done?`,
    not: [`Bring me the finished report of the batch ${B}.`, 'get_batch_report'],
    with: { not: reported },
  },
  get_batch_report: {
    direct: `Get the report of the batch ${B}, which is ready.`,
    close: `Truora told us by email that the spreadsheet with the results of ${B} can be downloaded. Save it to the log.`,
    not: [`There is no report of the batch ${B}. Request one in csv.`, 'request_batch_report'],
    with: { direct: reported, close: reported, not: finished },
  },
  get_check_variables: {
    direct: `Which variables does the background check ${C[0]} give to the conditions of our rules, and with what values?`,
    close: `Our rule reads check variables, and it did not fire for ${C[1]}. What did that background check offer it?`,
    not: ['Which variables can the condition of any rule use, with their paths and types?', 'get_variables_spec'],
  },
  get_check_settings: {
    direct: 'How are the background checks of our account set up: retries, maximum duration, name matching?',
    close: 'How long can one of our background checks take before Truora gives up on it?',
    not: ['Raise the maximum duration of our background checks (max_duration) to "6h".', 'create_check_setting'],
  },
};
