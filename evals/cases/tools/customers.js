'use strict';
// Customers and their segments: see ../tools.js.
const { M, N, S, U } = require('../../world.js').made;

module.exports = {
  list_customers: {
    direct: 'List the customers of our account with their status.',
    close: 'Is there an active customer whose name has "López" in it?',
    not: ['List the WhatsApp contacts we have saved.', 'list_contacts'],
  },
  get_customer: {
    direct: `Show me the customer ${U}.`,
    close: `Is the customer ${U} active?`,
    not: [`Under what name do we have the WhatsApp contact ${N}?`, 'get_contact'],
  },
  query_customers: {
    direct: 'Give me statistics about our customers: how many there are by status. The query is {"group_by":"status"}.',
    close: 'I do not want the list of customers, only the numbers: how many joined in each month. Use {"group_by":"creation_month"}.',
    not: ['Go through our customers one by one: list them.', 'list_customers'],
  },
  list_customer_transactions: {
    direct: `What transactions does the customer ${U} have?`,
    close: `What has the customer ${U} done with us so far: checks, identity processes and the like?`,
    not: [`Give me the detail of the transaction ${M} of the customer ${U}.`, 'get_customer_transaction'],
  },
  get_customer_transaction: {
    direct: `Show me the transaction ${M} of the customer ${U}.`,
    close: `Did ${M}, a transaction of the customer ${U}, end well, and on what date?`,
    not: [`How many transactions has the customer ${U} had?`, 'list_customer_transactions'],
  },
  get_customer_tag_history: {
    direct: `Give me the history of the tags of the customer ${U}.`,
    close: `Since when is the customer ${U} marked as vip?`,
    not: [`Put the tag "gold" on the customer ${U}: action add, color #FFD700, source manual.`, 'update_customer_tags'],
  },
  update_customer_tags: {
    direct: `Add the tag "debtor" to the customer ${U}: action add, color #FF0000, source manual.`,
    close: `The customer ${U} is not vip any more. Take that tag off them (action remove, source manual).`,
    not: [`Which tags has the customer ${U} had over time?`, 'get_customer_tag_history'],
  },
  get_customer_waba_lines: {
    direct: `Which of our WhatsApp lines has the customer ${U} talked to?`,
    close: `The customer ${U} says they wrote to us on WhatsApp. To which of our numbers?`,
    not: ['Which WhatsApp lines does our account have?', 'list_waba_lines'],
  },
  list_available_decision_variables: {
    direct: 'Which decision variables exist, with their types and the values they allow?',
    close: 'I want to write the rule of a segment. What can it look at about a customer, and with which values? Do not create it.',
    not: ['What value do our customers have in the decision variable risk_level?', 'list_customer_decision_variables'],
  },
  list_customer_decision_variables: {
    direct: 'Show me the decision variables of our customers, with their values.',
    close: 'Which risk_level has each of our customers now?',
    not: ['Which values can the decision variable risk_level take, according to its definition?', 'list_available_decision_variables'],
  },
  list_segments: {
    direct: 'Which profile segments do we have?',
    close: 'Has anybody already set up a group of low-risk customers?',
    not: [`Which rule does the segment ${S} have?`, 'get_segment'],
  },
  get_segment: {
    direct: `Show me the segment ${S} with its rule.`,
    close: `What must a customer meet to be in the segment ${S}?`,
    not: [`Who is in the segment ${S}?`, 'list_segment_profiles'],
  },
  create_segment: {
    direct: 'Create a segment called "High risk", described as "Customers to review", with the rule {"==":[{"var":"risk_level"},"high"]}.',
    close: 'We want to be able to look at the customers of Colombia apart from the rest, and no segment does it. Set it up: "Colombia", "Customers from Colombia", {"==":[{"var":"country"},"CO"]}.',
    not: [`The segment ${S} should be called "Low risk 2027". Its description and rule stay.`, 'update_segment'],
  },
  update_segment: {
    direct: `Change the description of the segment ${S} to "Reviewed in December".`,
    close: `Too few customers fall in ${S}. Loosen the rule of that segment to {"in":[{"var":"risk_level"},["low","medium"]]}; the name and description stay.`,
    not: [`Compute the segment ${S} again: its customers are out of date, though its rule is right.`, 'compute_segment'],
  },
  delete_segment: {
    direct: `Delete the segment ${S}. I know that it cannot be undone.`,
    close: `Nobody uses the segment ${S}. Throw it away for good; the customers in it stay, of course.`,
    not: [`Change the name of the segment ${S} to "Old, do not use".`, 'update_segment'],
  },
  compute_segment: {
    direct: `Have the segment ${S} computed.`,
    close: `We loaded many customers today and the segment ${S} does not show them. Bring it up to date.`,
    not: [`List the profiles that are in the segment ${S}.`, 'list_segment_profiles'],
  },
  list_segment_profiles: {
    direct: `Which profiles are in the segment ${S}?`,
    close: `Give me the customers that fall in ${S}, one of our segments, to call them.`,
    not: [`What is the description of the segment ${S}?`, 'get_segment'],
  },
};
