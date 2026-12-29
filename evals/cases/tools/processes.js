'use strict';
// Identity processes: see ../tools.js.
const { C, F, P, V, X } = require('../../world.js').made;

module.exports = {
  list_processes: {
    direct: 'Which identity processes failed between December 1 and December 28, 2026?',
    close: `How many people went through the flow ${F[0]} since December 15?`,
    not: [`Why was the process ${P[0]} declined?`, 'get_process_result'],
  },
  get_process: {
    direct: `Which step is the process ${P[0]} on?`,
    close: `The person of ${P[1]} says they are in the middle of their identity process. How far have they got?`,
    not: ['Which identity processes are still pending?', 'list_processes'],
  },
  get_process_result: {
    direct: `What was the result of the identity process ${P[0]}, and for what reason?`,
    close: `Did somebody change the outcome of the process ${P[1]} by hand (override)?`,
    not: [`What value did the variable "channel" take in the process ${P[0]}?`, 'get_process_variables'],
  },
  get_process_validations: {
    direct: `List only the validations of the process ${P[0]}, with the status of each.`,
    close: `I need the ids of the validations that the identity process ${P[1]} ran.`,
    not: [`Give me the details of the validation ${V[0]}.`, 'get_validation'],
    with: { close: { expect: ['get_process_validations', 'get_process_result'] } },
  },
  get_process_variables: {
    direct: `Which variables does the process ${P[0]} have, and what are their values?`,
    close: `The process ${P[1]} took a branch of the flow that nobody expected. What values were its conditions looking at?`,
    not: [`Was the person of the process ${P[1]} approved?`, 'get_process_result'],
  },
  get_process_pdf: {
    direct: `Get the PDF of the identity process ${P[0]}.`,
    close: `Legal wants a document that shows how the identity process ${P[1]} went, to file it. Get the one Truora makes.`,
    not: [`Get the PDF report of the background check ${C[0]}, which was made yesterday.`, 'get_check_pdf'],
  },
  get_process_video_recordings: {
    direct: `Get the video call recordings of the process ${P[0]}.`,
    close: `In ${P[1]} an agent talked to the person on camera. I need what was recorded.`,
    not: [`Get the file with the results of the process ${P[1]} in PDF.`, 'get_process_pdf'],
  },
  delete_process: {
    direct: `Delete the identity process ${P[0]}. I know that it cannot be undone.`,
    close: `The person of ${P[1]} has asked us, by law, to erase what that identity process holds about them. We have their request in writing and I know there is no way back.`,
    not: [`Delete the background check ${C[1]}, and nothing else. I know that it cannot be undone.`, 'delete_check'],
  },
};
