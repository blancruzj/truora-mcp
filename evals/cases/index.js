'use strict';
// Every case, one shape for all of them. At least three for each tool, each skill and each tool
// whose work goes on after the call; the tests of this repository count them.
//
// A tool has: `direct`, a plain request for it; `close`, one that a tool that looks like it could
// take; and `not`, one near it that belongs to another tool. A prompt is what a person would write,
// and never names the tool; `with` adds to one of the three what it finds on this computer. People, companies, addresses and ids are made up.
const tools = require('./tools.js');
const skills = require('./skills.js');
const tasks = require('./tasks.js');

const ofTool = ([about, { direct, close, not: [prompt, expect], with: more = {} }]) => [
  { id: `${about}/direct`, prompt: direct, expect: about },
  { id: `${about}/close`, prompt: close, expect: about },
  { id: `${about}/not`, prompt, expect, not: true },
].map((one) => ({ kind: 'tool', about, ...one, ...more[one.id.split('/')[1]] }));
const ofGroup = (kind) => ([about, some]) => Object.entries(some).map(([name, one]) => ({ kind, about, id: `${kind}/${about}/${name}`, ...one }));

const cases = [...Object.entries(tools).flatMap(ofTool), ...Object.entries(skills).flatMap(ofGroup('skill')), ...Object.entries(tasks).flatMap(ofGroup('task'))];
module.exports = { cases };
