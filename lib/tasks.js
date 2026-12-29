'use strict';
// tasks — the parts of the Tasks extension (io.modelcontextprotocol/tasks,
// https://modelcontextprotocol.io/extensions/tasks/overview) that do not depend on the API behind
// the server: how a task is named, and what is said of it.
//
// Where the work is done by the API, not by this process, a task's id says all that is needed to
// ask about it: the tool that started it, the id the API gave, and when it started. Nothing is kept
// to find such a task again, and it outlives a restart of the server. A server that does the work of
// a task itself keeps what it has to say of it on its own.
const EXTENSION = 'io.modelcontextprotocol/tasks';
// How often a client may ask how a task goes; each time is one GET.
const POLL_MS = 10 * 1000;
const PARTS = /^([a-z_]{1,50})\.([A-Za-z0-9_-]{1,64})\.([0-9a-z]{1,9})$/;

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
// Whether a request says its client can follow a task.
const takesTasks = (capabilities) => isObject(capabilities.extensions) && isObject(capabilities.extensions[EXTENSION]);

// The id of a task, or null when the API's id is not one that can be part of it.
const taskId = (tool, id, started) => {
  const name = `${tool}.${id}.${started.getTime().toString(36)}`;
  return PARTS.test(name) ? name : null;
};
function partsOf(name) {
  const parts = typeof name === 'string' ? PARTS.exec(name) : null;
  if (!parts) return null;
  const started = new Date(parseInt(parts[3], 36));
  return Number.isNaN(started.getTime()) ? null : { taskId: name, tool: parts[1], id: parts[2], started };
}

// A task as it is told to the client. It does not lapse here (ttlMs null).
const told = (task, status, statusMessage, at) => ({
  taskId: task.taskId, status, ...(statusMessage ? { statusMessage } : {}),
  createdAt: task.started.toISOString(), lastUpdatedAt: at.toISOString(), ttlMs: null, pollIntervalMs: POLL_MS,
});

module.exports = { EXTENSION, POLL_MS, takesTasks, taskId, partsOf, told };
