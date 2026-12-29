#!/usr/bin/env node
'use strict';
// known — which cases have already passed in the branch a pull request goes to, for the run that
// plays its own (`run.js --changed --known`).
//
//     node evals/known.js FOLDER SHA      FOLDER has that branch as it is at the commit SHA
//
// To be in that branch is not to have passed: a pull request can be merged with its evals in red.
// So its cases count only when the last evals of the pull request that brought that commit ended
// well, which played what it changed and took the rest from the one before it in the same way; and
// when they ran with that one already in the branch, or neither would have played what they are
// together. When not, nothing counts and every case is played, until a pull request passes them.
// A GitHub that cannot be asked ends this with an error, before anything is spent.
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

// Whether the cases of that commit count, and why not (`why`).
async function cameInPassing(sha, { env, fetch }) {
  const ask = async (route) => {
    const response = await fetch(`${env.GITHUB_API_URL}/repos/${env.GITHUB_REPOSITORY}/${route}`, {
      headers: { accept: 'application/vnd.github+json', authorization: `Bearer ${env.GITHUB_TOKEN}` }, signal: AbortSignal.timeout(30 * 1000),
    });
    if (!response.ok) throw new Error(`GitHub answered ${response.status} to ${route.split('?')[0]}`);
    return response.json();
  };
  const brought = (await ask(`commits/${sha}/pulls`)).find((pull) => pull.merged_at && pull.merge_commit_sha === sha);
  if (!brought) return { passed: false, why: `no pull request brought ${sha}` };
  const { workflow_runs: [last] } = await ask(`actions/workflows/evals.yml/runs?event=pull_request&head_sha=${brought.head.sha}&per_page=1`);
  const failed = (how) => ({ passed: false, why: `the evals of pull request ${brought.number}, which brought ${sha}, ${how}` });
  if (!last) return failed('never ran');
  if (last.conclusion !== 'success') return failed(`ended as ${last.conclusion ?? last.status}`);
  const { parents: [under] } = await ask(`commits/${sha}`);
  const { commit } = await ask(`commits/${under.sha}`);
  return Date.parse(last.created_at) > Date.parse(commit.committer.date) ? { passed: true } : failed(`ran before ${under.sha}, which is under it, was merged`);
}

async function main([folder, sha], {
  env = process.env, fetch = globalThis.fetch, print = (text) => process.stdout.write(text), say = (text) => process.stderr.write(text),
} = {}) {
  const run = path.join(folder, 'evals', 'run.js');
  if (!fs.existsSync(run)) {
    print('[]\n');
    return;
  }
  const { passed, why } = await cameInPassing(sha, { env, fetch });
  if (!passed) say(`${why}, so nothing of that branch counts as passed: every case is played.\n`);
  print(passed ? execFileSync(process.execPath, [run, '--digests'], { encoding: 'utf8' }) : '[]\n');
}

module.exports = { main };
if (require.main === module) {
  main(process.argv.slice(2)).catch((error) => {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  });
}
