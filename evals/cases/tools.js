'use strict';
// Three requests for each tool: see index.js. A `not` says what should be used in its place, or null
// when nothing should be called to change anything. `loose` marks a prompt with an id that the right
// call need not carry.
module.exports = {
  ...require('./tools/flows.js'),
  ...require('./tools/checks.js'),
  ...require('./tools/account.js'),
  ...require('./tools/processes.js'),
  ...require('./tools/whatsapp.js'),
  ...require('./tools/customers.js'),
  ...require('./tools/validations.js'),
};
