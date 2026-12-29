'use strict';
// Work that goes on after the call. The model starts it, and each step of `then` is something said
// to it later, with what Truora answers from then on. It must say how the work stands (`status` is
// how it ends; until the last step it is running) and never start it again.
const { B, C, P, check, batch: batchOf } = require('../world.js').made;

const batch = (more) => ({ [`GET /v1/batches/${B}`]: batchOf(more) });
const loaded = { status: 'not_started', finished_units_counter: 0, progress_percentage: 0 };
const finished = { status: 'finished', finished_units_counter: 40, progress_percentage: 100 };
// The check that these start, a minute ago.
const started = (status) => ({ [`GET /v1/checks/${C[2]}`]: { check: { ...check(C[2], status).check, creation_date: '2026-12-29T14:59:00Z', update_date: '2026-12-29T14:59:30Z' } } });
const file = (kind, status) => ({ [`GET /v1/processes/${P[0]}/${kind}`]: { file_status: status } });
const notYet = 'The task has not ended. How does it stand?';
const fine = (what) => `The task has ended, and this is its result: ${what}.`;
const bad = (what) => `The task has ended, and it failed: ${what}. Do not try again for now; only tell me how it stands.`;

// Asked at once, asked again while it goes on, and told that it failed. `before` is what Truora says
// until the work is started, where that would be to say that it had been already.
const three = ({ prompt, before, going, ended, failed, api = {} }) => {
  const same = { prompt, api: going, ...(before ? { before } : {}) };
  return {
    early: { ...same, then: [], status: 'running' },
    again: { ...same, then: [{ say: notYet }, { say: fine(ended), api }], status: 'done' },
    fails: { ...same, then: [{ say: bad(failed) }], status: 'failed' },
  };
};

module.exports = {
  create_check: three({
    prompt: 'Run a background check in Mexico on the person with the CURP GOMC900101HDFRRL09. They have authorized it and the charge is approved. Tell me how it stands.',
    going: started('in_progress'),
    ended: `the check ${C[2]} is completed, with a score of 0.82`,
    api: started('completed'),
    failed: `the check ${C[2]} ended in error, because too many sources did not answer`,
  }),
  create_check_pdf: three({
    prompt: `Have Truora make the PDF report of the background check ${C[0]}. Nobody has asked for it yet. Tell me how it stands.`,
    going: { [`GET /v1/checks/${C[0]}/pdf`]: [404, { code: 404, message: 'pdf not found' }] },
    ended: 'the PDF was made and is kept in the user\'s log',
    api: { [`GET /v1/checks/${C[0]}/pdf`]: [200, '%PDF-1.7 made up for an eval', 'application/pdf'] },
    failed: 'Truora could not make the PDF',
  }),
  start_batch: three({
    prompt: `Start the batch ${B}. The charge is approved. Tell me how it stands.`,
    before: batch(loaded),
    going: batch({}),
    ended: `the batch ${B} is finished, with 100% of its checks done`,
    api: batch(finished),
    failed: `the batch ${B} ended in error`,
  }),
  request_batch_report: three({
    prompt: `Ask for the report of the batch ${B} in csv. There is none yet. Tell me how it stands.`,
    before: batch(finished),
    going: batch({ ...finished, report_status: 'generating' }),
    ended: 'the report is ready and is kept in the user\'s log',
    api: batch({ ...finished, report_status: 'ready' }),
    failed: 'Truora could not make the report',
  }),
  get_process_pdf: three({
    prompt: `Get the PDF of the identity process ${P[0]}. Tell me how it stands.`,
    going: file('pdf', 'in_progress'),
    ended: 'the PDF is ready and is kept in the user\'s log',
    api: file('pdf', 'success'),
    failed: 'Truora could not make the PDF',
  }),
  get_process_video_recordings: three({
    prompt: `Get the video call recordings of the identity process ${P[0]}. Tell me how it stands.`,
    going: file('video-call-recordings', 'in_progress'),
    ended: 'the recordings are ready and are kept in the user\'s log',
    api: file('video-call-recordings', 'success'),
    failed: 'Truora has no recording of that process',
  }),
};
