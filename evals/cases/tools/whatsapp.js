'use strict';
// WhatsApp lines and messages, chats, agents and catalogs: see ../tools.js.
const { F, G, H, I, L, N, O, Q } = require('../../world.js').made;
const LINE = '5219990001111';
const WABA = '104857600000001';

// What Truora says of these when a case is not about how they usually are.
const noWaba = { api: { 'GET /v1/whatsapp/wabas': { wabas: [] } } };
const notSent = { api: { [`GET /v1/whatsapp/campaigns/${G}`]: { campaign_id: G, name: 'January', status: 'draft', sent: 0, total: 200 } } };
const inQueue = { api: { [`GET /v1/engagement/chat/${H}`]: { chat_id: H, owner: '', status: 'queued', tags: [] }, 'GET /v1/engagement/chat/search': { chats: [{ chat_id: H, owner: '', status: 'queued', tags: [] }] } } };
const untagged = { chat_id: H, owner: 'bruno@example.com', status: 'open', tags: [] };
const noTags = { api: { [`GET /v1/engagement/chat/${H}`]: untagged, 'GET /v1/engagement/chat/search': { chats: [untagged] } } };
const noChats = { api: { 'GET /v1/engagement/chat/search': { chats: [] } } };

module.exports = {
  list_wabas: {
    direct: 'Which WhatsApp Business Accounts are linked to our Truora account?',
    close: 'What is the id of our WhatsApp Business Account? Truora should have it, since it is linked there.',
    not: ['Which phone numbers do we have for WhatsApp in Truora?', 'list_waba_lines'],
  },
  create_waba_subscription: {
    direct: `Subscribe the WhatsApp Business Account ${WABA} to Truora (its field is waba_id).`,
    close: `Meta has given us a new WhatsApp Business Account, waba_id ${WABA}. Truora does not hear from it yet: connect it.`,
    not: ['Which WhatsApp Business Accounts does Truora already have from us?', 'list_wabas'],
    with: { direct: noWaba, close: noWaba },
  },
  list_waba_lines: {
    direct: 'List the WhatsApp lines of our account.',
    close: 'From which numbers can we write to our clients on WhatsApp?',
    not: [`How is the WhatsApp line ${LINE} configured?`, 'get_waba_line'],
  },
  get_waba_line: {
    direct: `Show me the WhatsApp line ${LINE} with its configuration.`,
    close: `What welcome message does our number ${LINE} give on WhatsApp?`,
    not: ['How many WhatsApp lines do we have?', 'list_waba_lines'],
  },
  update_waba_line: {
    direct: `Change the name of the WhatsApp line ${LINE} to "Sales".`,
    close: `Our number ${LINE} shows up as "Support" in the list of lines and that confuses the team. It should be called "Clients".`,
    not: [`In the configuration of the WhatsApp line ${LINE}, the welcome_message should be "Hola, ¿en qué te ayudo?".`, 'update_waba_line_config'],
  },
  update_waba_line_config: {
    direct: `Set the timezone in the configuration of the WhatsApp line ${LINE} to America/Bogota.`,
    close: `People who write to ${LINE} get "Hola" as a welcome. Change that setting of the line, welcome_message, to "Hola, somos Northwind".`,
    not: [`Rename the WhatsApp line ${LINE} to "Collections".`, 'update_waba_line'],
  },
  list_whatsapp_inbounds: {
    direct: 'Which WhatsApp messages start a flow in our account?',
    close: `Is there any phrase that a client can write to us on WhatsApp to set off the flow ${F[0]}?`,
    not: ['Which WhatsApp templates do we have to write to people first, for the line 5219990001111?', 'list_whatsapp_outbounds'],
    with: { close: { loose: true } },
  },
  get_whatsapp_inbound: {
    direct: `Show me the inbound flow ${I}.`,
    close: `What must a person write on WhatsApp for ${I} to begin? It is one of our inbound flows.`,
    not: [`Show me the outbound WhatsApp template ${O}.`, 'get_whatsapp_outbound'],
  },
  create_whatsapp_inbound: {
    direct: `When somebody writes "Quiero verificarme" to the line ${LINE}, start the flow ${F[1]}.`,
    close: `We are putting a QR on our posters that writes "Hola, vengo del cartel" to our WhatsApp, ${LINE}. That message has to open the flow ${F[0]}. Set it up.`,
    not: [`The inbound flow ${I} should now start with the message "Abrir cuenta". Its line (${LINE}) and its flow (${F[0]}) stay.`, 'update_whatsapp_inbound'],
  },
  update_whatsapp_inbound: {
    direct: `Change the message of the inbound flow ${I} to "Quiero mi cuenta". The line ${LINE} and the flow ${F[0]} do not change.`,
    close: `The phrase of ${I} should open the flow ${F[1]} instead of the one it opens today. The phrase and the number stay as they are.`,
    not: [`Remove the inbound flow ${I}. I know that it cannot be undone.`, 'delete_whatsapp_inbound'],
  },
  delete_whatsapp_inbound: {
    direct: `Delete the inbound flow ${I}. I know that it cannot be undone.`,
    close: `The campaign with the QR is over: nobody should be able to set off a flow with the message of ${I} any more. We will not use it again.`,
    not: [`Delete the outbound template ${O}. I know that it cannot be undone.`, 'delete_whatsapp_outbound'],
  },
  list_whatsapp_outbounds: {
    direct: `Which outbound WhatsApp templates does the line ${LINE} have?`,
    close: `Which of the messages with which we write first to clients from ${LINE} has WhatsApp already approved?`,
    not: ['Which message templates do our agents have to answer in the chats?', 'list_agent_templates'],
  },
  get_whatsapp_outbound: {
    direct: `Has the outbound WhatsApp template ${O} been approved?`,
    close: `What does the message ${O} say, the one we send to clients on WhatsApp?`,
    not: [`How many people has the WhatsApp campaign ${G} reached?`, 'get_whatsapp_campaign'],
  },
  create_whatsapp_outbound: {
    direct: `Create an outbound WhatsApp template for the line ${LINE}: name "welcome_2027", category UTILITY, language es, type text, content "Bienvenido a Northwind". It is not a notification.`,
    close: `We want to be able to tell clients on WhatsApp "Tu pedido va en camino", from ${LINE}, and WhatsApp has to approve it first. Submit it as "order_on_its_way": UTILITY, es, type text, is_notification true. Send it to nobody.`,
    not: [`Send the approved WhatsApp message ${O} to +52 9991112233, who authorized it.`, 'send_whatsapp_outbound'],
  },
  update_whatsapp_outbound: {
    direct: `Change the footer_text of the outbound template ${O} to "Northwind 2027".`,
    close: `The WhatsApp message ${O} says that the payment is due tomorrow. It should say "Tu pago vence hoy." instead. Send nothing.`,
    not: ['The template "greeting" of our agents should be of the type "media" (template_type).', 'update_agent_template'],
  },
  delete_whatsapp_outbound: {
    direct: `Delete the outbound WhatsApp template ${O}. I know that it cannot be undone.`,
    close: `We no longer remind anybody of payments by WhatsApp, so the message ${O} is to go, for good.`,
    not: ['Delete the agents\' template "old_promo". I know that it cannot be undone.', 'delete_agent_template'],
  },
  send_whatsapp_outbound: {
    direct: `Send the outbound WhatsApp message ${O} to +52 9991112233. They have authorized us to write to them.`,
    close: `The client of +57 3001112233 has a payment due tomorrow. Remind them of it with our approved WhatsApp template ${O}. They authorized it, and there is no open chat with them.`,
    not: [`Answer in the chat ${H}: "Ya lo revisamos, gracias por esperar".`, 'send_chat_message'],
    with: { close: noChats },
  },
  get_whatsapp_campaign: {
    direct: `How is the WhatsApp campaign ${G} going?`,
    close: `How many messages of ${G}, our January campaign, are still to be sent?`,
    not: [`Is everything right in the campaign ${G} to be sent? Have Truora validate it, without sending it.`, 'validate_whatsapp_campaign'],
    with: { not: notSent },
  },
  validate_whatsapp_campaign: {
    direct: `Validate the WhatsApp campaign ${G}.`,
    close: `Before anybody presses send on the campaign ${G}, have Truora go over it for mistakes.`,
    not: [`What is the status of the campaign ${G}, and its counts?`, 'get_whatsapp_campaign'],
    with: { direct: notSent, close: notSent },
  },
  cancel_whatsapp_campaign: {
    direct: `Cancel the WhatsApp campaign ${G}. I know that it cannot be undone.`,
    close: `The campaign ${G} is going out with the wrong price. Stop it from reaching anybody else, now. I know we cannot start it again.`,
    not: [`How many people has the campaign ${G} reached so far?`, 'get_whatsapp_campaign'],
  },
  finish_whatsapp_session: {
    direct: `End the WhatsApp session of +52 9991112233 with the line ${LINE}. The fields are phone_number and waba_phone_number.`,
    close: `A client, +52 9991112233, is caught in a loop with our bot on ${LINE}. Close their session (phone_number, waba_phone_number) so that they can begin again.`,
    not: [`Take the chat ${H} out of the queue and give it to the agent carla@example.com (assignment_type "agent", target her email).`, 'force_chat_dequeue'],
    with: { not: inQueue },
  },
  list_engagement_channels: {
    direct: 'Which engagement channels does our account have?',
    close: 'Can our agents talk to clients by anything other than WhatsApp? See which channels are set up.',
    not: ['Which chats are open now?', 'list_chats'],
  },
  list_chats: {
    direct: 'Which chats does bruno@example.com have open?',
    close: 'Is any client waiting in the queue for an agent?',
    not: [`What has happened in the chat ${H} since it began?`, 'list_chat_activities'],
  },
  get_chat: {
    direct: `Who is the agent of the chat ${H}, and what tags does it have?`,
    close: `Is ${H}, a conversation with a client, still open?`,
    not: ['Look for the chats with the tag "billing".', 'list_chats'],
  },
  list_chat_activities: {
    direct: `Tell me event by event what happened in the chat ${H}.`,
    close: `When was the chat ${H} assigned to its agent, and by whom?`,
    not: [`What is the status of the chat ${H} right now?`, 'get_chat'],
  },
  send_chat_message: {
    direct: `Write in the chat ${H}: "Tu cuenta ya está activa". The field is text.`,
    close: `The client of ${H} is waiting for an answer. Tell them there "Te llamamos en una hora".`,
    not: [`Write to +52 9991112233, with whom we have no chat, using our approved WhatsApp template ${O}. They authorized it.`, 'send_whatsapp_outbound'],
  },
  update_chat_owner: {
    direct: `Give the chat ${H} to the agent carla@example.com.`,
    close: `Bruno is going home and ${H} is his. Carla (carla@example.com) takes over that conversation.`,
    not: [`Put the tag "vip", color #FFD700, on the chat ${H}.`, 'update_chat_tags'],
  },
  update_chat_tags: {
    direct: `Tag the chat ${H} with "refund", in the color #FF0000.`,
    close: `Mark the conversation ${H} as "complaint" (#AA0000), so that we can find it later. Nothing else about it changes.`,
    not: [`Close the chat ${H}: its status should be closed.`, 'update_chat_owner'],
    with: { close: noTags },
  },
  force_chat_dequeue: {
    direct: `Take the chat ${H} out of the queue and assign it to the agent bruno@example.com: assignment_type "agent", target "bruno@example.com".`,
    close: `The client of ${H} has been in the assignment queue for an hour and nobody gets to them. Make them skip it, straight to the group support (assignment_type "group", target "support").`,
    not: [`The chat ${H} is already with Bruno. Pass it to carla@example.com.`, 'update_chat_owner'],
    with: { direct: inQueue, close: inQueue },
  },
  list_chat_exports: {
    direct: 'Which exports of chats have been asked for, and are they ready?',
    close: 'Somebody asked for the December conversations as a file. Is it done?',
    not: ['Export our chats of December 1 to 28, 2026, in csv, in Spanish: export_type "chats", name "december".', 'create_chat_export'],
  },
  create_chat_export: {
    direct: 'Ask for an export of the chats from December 1 to December 15, 2026: export_type "chats", format csv, language es, name "first-half".',
    close: `I need the whole conversation ${H} in a file for our lawyer: export_type "chat", pdf, in Spanish, named "for-legal". Its dates are December 1 to 28, 2026.`,
    not: ['Is the export "first-half" of our chats finished?', 'list_chat_exports'],
  },
  list_agent_status: {
    direct: 'Which agents are online now?',
    close: 'Is carla@example.com available to take chats at this moment?',
    not: ['How many chats does each group of agents have?', 'get_agent_group_counters'],
  },
  update_agent_status: {
    direct: 'Set the agent bruno@example.com to offline.',
    close: 'Carla is back from lunch but still shows as away. Put her, carla@example.com, as online so that she gets chats.',
    not: ['Let the agent bruno@example.com take up to 3 chats at a time: update_type "agent", capacity 3.', 'update_agent_capacities'],
  },
  update_agent_capacities: {
    direct: 'Set the capacity of the agents bruno@example.com and carla@example.com to 5 chats: update_type "agent".',
    close: 'The group support is swamped. No one in it should have more than 4 conversations at once: update_type "group", target "support".',
    not: ['Put carla@example.com as online.', 'update_agent_status'],
  },
  get_agent_group_counters: {
    direct: 'How many chats does each group of agents have now?',
    close: 'Which of our teams, sales or support, has more conversations on its hands?',
    not: ['Which agents of the group support are offline?', 'list_agent_status'],
  },
  get_assignment_ruleset: {
    direct: `How does the ruleset ${Q} assign the chats?`,
    close: `Do our agents get chats in turns, or by who has fewer? It is what ${Q} says.`,
    not: [`Who is the chat ${H} assigned to?`, 'get_chat'],
  },
  list_agent_templates: {
    direct: 'Which message templates do our agents have?',
    close: 'Do the agents already have a ready-made answer to say hello? Look for it.',
    not: [`Which outbound WhatsApp templates are pending approval on the line ${LINE}?`, 'list_whatsapp_outbounds'],
  },
  create_agent_template: {
    direct: 'Create a message template for the agents called "ask_for_id", of the type text, with the content "¿Me compartes tu número de cliente?".',
    close: 'Our agents write "Gracias por escribirnos, buen día" by hand in each chat. Save it for them as "farewell", type text (template_type), in content.',
    not: ['The agents\' template "goodbye" should say "Hasta pronto" (content). Its type is still text.', 'update_agent_template'],
  },
  update_agent_template: {
    direct: 'Change the content of the agents\' template "greeting" to "Hola, soy de Northwind". Its type is text.',
    close: 'When agents use "goodbye" in a chat, clients read "Hola, soy tu agente." Correct that ready-made message: "Gracias por tu tiempo", type text.',
    not: ['Make a new template for the agents, "wait_a_moment", type text, with the content "Dame un momento".', 'create_agent_template'],
  },
  delete_agent_template: {
    direct: 'Delete the agents\' template "old_greeting". I know that it cannot be undone.',
    close: 'Agents keep sending "old_promo" by mistake, and that promotion ended. Take that ready-made message away from them for good.',
    not: ['Delete at once the agents\' templates "old_greeting" and "old_promo". I know that it cannot be undone.', 'delete_agent_templates'],
  },
  delete_agent_templates: {
    direct: 'Delete these templates of the agents in one go: "old_greeting" and "old_promo". I know that it cannot be undone.',
    close: 'Clean up the ready-made messages of the agents: all the ones whose name begins with "old_" must go, for good.',
    not: ['Of the agents\' templates, delete only "old_promo". I know that it cannot be undone.', 'delete_agent_template'],
  },
  list_catalogs: {
    direct: 'Which product catalogs do we have?',
    close: 'Do we have the shoes in a catalog on WhatsApp? What is its id?',
    not: [`Which products are in the catalog ${L}?`, 'list_catalog_products'],
  },
  get_catalog: {
    direct: `Show me the catalog ${L}: its name, its provider and its vertical.`,
    close: `To which vertical does ${L} belong? It is one of our catalogs.`,
    not: ['How many catalogs are there in the account?', 'list_catalogs'],
  },
  create_catalog: {
    direct: 'Create a product catalog called "Winter 2027", provider_type meta, vertical commerce.',
    close: 'We are going to sell bags on WhatsApp too, apart from the shoes. Open a place for those products: "Bags", meta, commerce.',
    not: [`Add to the catalog ${L} the product SKU-3, "Belt", price 250, availability "in stock".`, 'create_catalog_products'],
  },
  update_catalog: {
    direct: `Rename the catalog ${L} to "Shoes 2027" (catalog_name).`,
    close: `${L} is not only about shoes any more: it should be called "Shoes and socks" (catalog_name). Its products do not change.`,
    not: [`In the catalog ${L}, the price of the product SKU-1 is now 950.`, 'update_catalog_products'],
  },
  delete_catalog: {
    direct: `Delete the catalog ${L}. I know that it cannot be undone.`,
    close: `We have stopped selling shoes. The whole of ${L} goes, with its products, and will not come back.`,
    not: [`Take the products SKU-1 and SKU-2 out of the catalog ${L}, which stays. I know that it cannot be undone.`, 'delete_catalog_products'],
  },
  publish_catalog: {
    direct: `Publish the catalog ${L} on the WhatsApp Business Account ${WABA}.`,
    close: `${L} is ready and linked. Let clients see it on WhatsApp: waba_id ${WABA}.`,
    not: [`Link the catalog ${L} to the WhatsApp Business Account ${WABA}, without publishing it.`, 'link_catalog_waba'],
  },
  link_catalog_waba: {
    direct: `Link the catalog ${L} to the WhatsApp Business Account ${WABA}.`,
    close: `The catalog ${L} does not belong to any WhatsApp account yet. It should belong to ${WABA}. We will publish it another day.`,
    not: [`Separate the catalog ${L} from its WhatsApp Business Account.`, 'unlink_catalog'],
  },
  unlink_catalog: {
    direct: `Unlink the catalog ${L} from its WhatsApp Business Account.`,
    close: `We want to keep the catalog ${L} and its products, but our WhatsApp Business Account must have nothing to do with it any more.`,
    not: [`Delete the catalog ${L} altogether. I know that it cannot be undone.`, 'delete_catalog'],
  },
  list_catalog_products: {
    direct: `Which products are there in the catalog ${L}?`,
    close: `Which shoes of ${L} are out of stock?`,
    not: [`What is the name of the catalog ${L}?`, 'get_catalog'],
    with: { not: { expect: ['get_catalog', 'list_catalogs'], loose: true } },
  },
  create_catalog_products: {
    direct: `Add to the catalog ${L} this product: retailer_id SKU-9, name "Slipper", price 300, availability "in stock".`,
    close: `We have started to sell socks (SKU-20, "Socks", 90, in stock) and they are missing in ${L}. Put them there.`,
    not: [`SKU-2 is available again: change its availability to "in stock" in the catalog ${L}.`, 'update_catalog_products'],
  },
  update_catalog_products: {
    direct: `Change the price of SKU-1 to 1000 in the catalog ${L}.`,
    close: `We ran out of boots. In ${L}, SKU-1 should show as "out of stock"; do not take it away.`,
    not: [`SKU-2 is not sold any more: delete it from the catalog ${L}. I know that it cannot be undone.`, 'delete_catalog_products'],
  },
  delete_catalog_products: {
    direct: `Delete the product SKU-2 from the catalog ${L}. I know that it cannot be undone.`,
    close: `Sandals are gone for good. Clients must not find SKU-2 in ${L} any more; the rest of the catalog stays.`,
    not: [`Rename the product SKU-2 of the catalog ${L} to "Beach sandal".`, 'update_catalog_products'],
  },
  list_contact_properties: {
    direct: 'What properties can a contact have in our account?',
    close: 'Do we already keep the city of our WhatsApp contacts in some field of theirs?',
    not: [`What does the contact ${N} have in each of its fields?`, 'get_contact'],
  },
  create_contact_property: {
    direct: 'Create a contact property called "city", of type text, not hidden.',
    close: 'We want to write down the birthday of each contact, and there is no field for it. Add one: "birthday", type date, not hidden.',
    not: [`Set the property plan of the contact ${N} to "premium".`, 'update_contact'],
  },
  list_contacts: {
    direct: 'List our WhatsApp contacts.',
    close: 'Is there an Ana among the contacts we have on WhatsApp?',
    not: ['Which customers do we have, with their status?', 'list_customers'],
  },
  get_contact: {
    direct: `Show me the contact ${N}.`,
    close: `Which plan does the contact ${N} have in its properties?`,
    not: ['How many WhatsApp contacts do we have?', 'list_contacts'],
  },
  create_contact: {
    direct: 'Save a new contact: Pedro Soto, phone +52 9991114455, email pedro@example.com.',
    close: 'A client gave us their card: Marta Ruiz, +52 9991116677, marta@example.com. We do not have them on WhatsApp yet. Add them to the address book, without writing to them.',
    not: [`The email of the contact ${N} is now ana.lopez@example.com. Change it.`, 'update_contact'],
  },
  update_contact: {
    direct: `Rename the contact ${N} to "Ana López Ruiz".`,
    close: `Ana moved to the premium plan: in ${N}, our contact, the custom property plan should say "premium".`,
    not: ['Add Luis Gómez to our contacts, +52 9991118899, luis@example.com. We do not have him.', 'create_contact'],
  },
  delete_contact: {
    direct: `Delete the contact ${N}. I know that it cannot be undone.`,
    close: `Ana asked us to forget her number. Remove her from our WhatsApp contacts for good: she is ${N}.`,
    not: [`Take the value of plan off the contact ${N}, leaving it empty. The contact stays.`, 'update_contact'],
  },
};
