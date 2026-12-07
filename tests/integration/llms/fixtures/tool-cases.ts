export interface ToolTestCase {
  prompt: string;
  expectedToolName?: string;
  /** Exact match on the tool call's arguments (partial: only listed keys are checked). */
  expectedArguments?: Record<string, any>;
  /** Dot-path checks (e.g. `"location.title"`) for nested or model-phrased fields; use a RegExp for free text. */
  pathMatchers?: Record<string, RegExp | string | number | boolean>;
  /** Alternative tool names that also count as correct routing when routing is genuinely ambiguous. */
  accept?: string[];
}

// Cases grouped by MCP scope so it's clear which tools belong together. Tool
// names are guarded against the live server in tool-invocation.int.test.ts.

// No tool should be called — the model answers in text.
const generalCases: ToolTestCase[] = [
  {
    prompt: 'Which tools are available in the MCP server?',
    expectedToolName: undefined,
  },
  {
    prompt: 'Just say hi',
    expectedToolName: undefined,
  },
];

// Conversation API: messages, apps, channels, templates, webhooks.
// Every Conversation tool requires `region` (no server default), so each prompt
// names one. The regions vary so a model defaulting to `us` is caught.
const messagingCases: ToolTestCase[] = [
  {
    prompt: "Send a text message to +33612345678 saying 'Hello there!'. My Conversation app is in the us region.",
    expectedToolName: 'send-text-message',
    expectedArguments: {
      recipient: '+33612345678',
      message: 'Hello there!',
      channel: ['SMS'],
      region: 'us',
    },
  },
  {
    prompt:
      "Through the messaging sandbox, send the SMS 'Sandbox test' to +33612345678. My Conversation app is in the eu region.",
    expectedToolName: 'send-text-message',
    expectedArguments: {
      recipient: '+33612345678',
      message: 'Sandbox test',
      channel: ['SMS'],
      region: 'eu',
      sandbox: true,
    },
  },
  {
    prompt:
      'Send the product brochure PDF located at https://bit.ly/ABCDEF to the phone number +33612345678 on WhatsApp, using my Conversation app in the eu region.',
    expectedToolName: 'send-media-message',
    expectedArguments: {
      recipient: '+33612345678',
      url: 'https://bit.ly/ABCDEF',
      channel: ['WHATSAPP'],
      region: 'eu',
    },
  },
  {
    prompt:
      "Send a whatsapp message to +33612345678 with the template 'appt_reminder' in Spanish, with the parameter 'name' set to 'Mr. Smith'. My Conversation app is in the eu region.",
    expectedToolName: 'send-whatsapp-template-message',
    expectedArguments: {
      recipient: '+33612345678',
      templateName: 'appt_reminder',
      region: 'eu',
    },
    pathMatchers: {
      templateLanguage: /^es$/i,
      'parameters.body[1]text': /Mr\.? Smith/i,
    },
  },
  {
    prompt:
      'Send a message to +33612345678 on SMS using the template 01ARZ3NDEKTSV4RRFFQ69G5FAV in English, from my Conversation app in the br region.',
    expectedToolName: 'send-template-message',
    expectedArguments: {
      recipient: '+33612345678',
      templateId: '01ARZ3NDEKTSV4RRFFQ69G5FAV',
      language: 'en',
      channel: ['SMS'],
      region: 'br',
    },
  },
  {
    prompt:
      'Send a RCS survey about preferred ice cream flavor to +33612345678 with the following choices: Vanilla, Strawberry, Hazelnut. My Conversation app is in the eu region.',
    expectedToolName: 'send-choice-message',
    expectedArguments: {
      recipient: '+33612345678',
      channel: ['RCS'],
      choiceContent: [{ text: 'Vanilla' }, { text: 'Strawberry' }, { text: 'Hazelnut' }],
      region: 'eu',
    },
    pathMatchers: {
      text: /ice cream flavor/i,
    },
  },
  {
    prompt:
      'Send a RCS card to +33612345678 with the image https://example.com/flavor.jpg, the title "Pick a flavor", a description saying that all three are made with organic milk, and the choices Vanilla, Strawberry, Hazelnut. My Conversation app is in the us region.',
    expectedToolName: 'send-card-message',
    expectedArguments: {
      recipient: '+33612345678',
      channel: ['RCS'],
      mediaUrl: 'https://example.com/flavor.jpg',
      choiceContent: [{ text: 'Vanilla' }, { text: 'Strawberry' }, { text: 'Hazelnut' }],
      region: 'us',
    },
    pathMatchers: {
      title: /pick a flavor/i,
      description: /organic milk/i,
    },
  },
  {
    prompt:
      'Send a RCS carousel to +33612345678 with two cards: "Vanilla" with the image https://example.com/vanilla.jpg and "Chocolate" with the image https://example.com/chocolate.jpg. Each card needs a short description and a button to order that flavor on https://example.com/order. My Conversation app is in the br region.',
    expectedToolName: 'send-carousel-message',
    expectedArguments: {
      recipient: '+33612345678',
      channel: ['RCS'],
      region: 'br',
    },
    pathMatchers: {
      'cards.0.title': /vanilla/i,
      'cards.0.mediaUrl': 'https://example.com/vanilla.jpg',
      'cards.1.title': /chocolate/i,
      'cards.1.mediaUrl': 'https://example.com/chocolate.jpg',
    },
  },
  {
    prompt:
      'Send a pin to the Guggenheim Museum in Bilbao, at latitude 43.2687 and longitude -2.934, by SMS to the phone number +33612345678. My Conversation app is in the eu region.',
    expectedToolName: 'send-location-message',
    expectedArguments: {
      recipient: '+33612345678',
      channel: ['SMS'],
      region: 'eu',
    },
    pathMatchers: {
      'location.lat': 43.2687,
      'location.long': -2.934,
      'location.title': /guggenheim/i,
    },
  },
  {
    prompt: 'What messaging apps do I have set up in my account?',
    expectedToolName: 'list-conversation-apps',
    expectedArguments: undefined,
  },
  {
    prompt: 'Create a Conversation app named Customer Support in the us region.',
    expectedToolName: 'create-conversation-app',
    expectedArguments: {
      displayName: 'Customer Support',
      region: 'us',
    },
  },
  {
    // No region given and no app to look one up from: the model must ask, not default to `us`.
    // A wrong region here succeeds and creates the app in the wrong place.
    prompt: 'Create a Conversation app named Customer Support.',
    expectedToolName: undefined,
  },
  {
    prompt:
      'Set SMS on Conversation app app-abc123 in the eu region with service plan plan-456 and API token my-token.',
    expectedToolName: 'set-sms-channel-on-app',
    expectedArguments: {
      appId: 'app-abc123',
      servicePlanId: 'plan-456',
      apiToken: 'my-token',
      region: 'eu',
    },
  },
  {
    prompt:
      'Set the RCS channel on Conversation app app-abc123 in the br region using RCS auth name my-rcs-auth and bearer token my-rcs-token.',
    expectedToolName: 'set-rcs-channel-on-app',
    expectedArguments: {
      appId: 'app-abc123',
      senderId: 'my-rcs-auth',
      bearerToken: 'my-rcs-token',
      region: 'br',
    },
  },
  {
    prompt:
      'Set the WhatsApp channel on Conversation app app-abc123 in the us region with WhatsApp sender id wa-sender-1 and bearer token wa-token-1.',
    expectedToolName: 'set-whatsapp-channel-on-app',
    expectedArguments: {
      appId: 'app-abc123',
      senderId: 'wa-sender-1',
      bearerToken: 'wa-token-1',
      region: 'us',
    },
  },
  {
    prompt: 'Rename Conversation app app-abc123 in the eu region to My Support Bot.',
    expectedToolName: 'update-conversation-app',
    expectedArguments: {
      appId: 'app-abc123',
      displayName: 'My Support Bot',
      region: 'eu',
    },
  },
  {
    prompt: 'Delete Conversation app app-abc123 in the br region.',
    expectedToolName: 'delete-conversation-app',
    expectedArguments: {
      appId: 'app-abc123',
      region: 'br',
    },
  },
  {
    prompt: 'Show me all message templates in my account for the eu region.',
    expectedToolName: 'list-messaging-templates',
    expectedArguments: {
      region: 'eu',
    },
  },
  {
    prompt: 'List all webhooks for my Conversation app in the us region.',
    expectedToolName: 'list-webhooks',
    expectedArguments: {
      region: 'us',
    },
  },
  {
    prompt: 'Show me the details of webhook wh-abc123 in the br region.',
    expectedToolName: 'get-webhook',
    expectedArguments: {
      webhookId: 'wh-abc123',
      region: 'br',
    },
  },
  {
    prompt:
      'Create a webhook for inbound messages at https://example.com/callback with triggers MESSAGE_INBOUND, on my Conversation app in the eu region.',
    expectedToolName: 'create-webhook',
    expectedArguments: {
      target: 'https://example.com/callback',
      triggers: ['MESSAGE_INBOUND'],
      region: 'eu',
    },
  },
  {
    prompt: 'Remove all triggers from webhook wh-abc123 in the us region.',
    expectedToolName: 'update-webhook',
    expectedArguments: {
      webhookId: 'wh-abc123',
      triggers: [],
      region: 'us',
    },
  },
  {
    prompt: 'Delete webhook wh-abc123 in the eu region.',
    expectedToolName: 'delete-webhook',
    expectedArguments: {
      webhookId: 'wh-abc123',
      region: 'eu',
    },
  },
];

// Numbers API: search, rent, list, release, regions.
const numbersCases: ToolTestCase[] = [
  {
    prompt: 'Search for available US local numbers that can do SMS.',
    expectedToolName: 'search-for-available-numbers',
    expectedArguments: {
      regionCode: 'US',
      type: 'LOCAL',
      capabilities: ['SMS'],
    },
  },
  // Trickier wording — still search, not rent.
  {
    prompt: 'I need a US local number in area code 415',
    expectedToolName: 'search-for-available-numbers',
    expectedArguments: {
      regionCode: 'US',
      type: 'LOCAL',
      searchPattern: '415',
      patternPosition: 'START',
    },
  },
  {
    prompt: 'Can you get me a San Francisco number for SMS?',
    expectedToolName: 'search-for-available-numbers',
    expectedArguments: {
      regionCode: 'US',
      capabilities: ['SMS'],
    },
  },
  {
    prompt: 'Activate / rent this number +14155550123 for my project.',
    expectedToolName: 'rent-sinch-virtual-numbers',
    expectedArguments: {
      numbers: ['+14155550123'],
    },
  },
  {
    prompt: 'List all active rented phone numbers on my account.',
    expectedToolName: 'list-rented-numbers',
    expectedArguments: undefined,
  },
  {
    prompt: 'Release the rented phone number +14155550123 from my project.',
    expectedToolName: 'release-rented-number',
    expectedArguments: {
      phoneNumber: '+14155550123',
    },
  },
  {
    prompt: 'Show me the configuration and any pending provisioning changes for +14155550123.',
    expectedToolName: 'get-rented-number-configuration',
    expectedArguments: {
      phoneNumber: '+14155550123',
    },
  },
  {
    prompt: 'Which regions can I buy virtual numbers in?',
    expectedToolName: 'list-available-regions',
    expectedArguments: undefined,
  },
];

// RCS agent tools (single-turn coverage; multi-turn onboarding/evals exercise flows).
const rcsCases: ToolTestCase[] = [
  {
    prompt:
      "Create a new RCS agent named 'AcmeCorp' in the US region, with a TRANSACTIONAL use case and a conversational billing category.",
    expectedToolName: 'create-rcs-sender',
    expectedArguments: {
      region: 'US',
      useCase: 'TRANSACTIONAL',
      billingCategory: 'CONVERSATIONAL',
    },
  },
  {
    prompt: 'Get the details of RCS agent snd_abc123.',
    expectedToolName: 'get-rcs-sender',
    expectedArguments: {
      senderId: 'snd_abc123',
    },
  },
  {
    prompt: 'List all RCS agents in my project.',
    expectedToolName: 'list-rcs-senders',
    expectedArguments: undefined,
  },
  {
    prompt:
      'Update RCS agent snd_abc123 with privacy policy URL https://example.com/privacy and terms of service URL https://example.com/terms.',
    expectedToolName: 'update-rcs-sender',
    expectedArguments: {
      senderId: 'snd_abc123',
    },
  },
  {
    prompt: 'Add +3412345678900 as a test number on RCS agent snd_abc123.',
    expectedToolName: 'add-rcs-test-number',
    expectedArguments: {
      senderId: 'snd_abc123',
      testNumbers: ['+3412345678900'],
    },
  },
  {
    prompt: 'Launch RCS agent snd_abc123 now.',
    expectedToolName: 'launch-rcs-sender',
    expectedArguments: {
      senderId: 'snd_abc123',
    },
  },
  {
    prompt: 'Delete test number +3412345678900 from RCS agent snd_abc123.',
    expectedToolName: 'delete-rcs-test-number',
    expectedArguments: {
      senderId: 'snd_abc123',
      testNumber: '+3412345678900',
    },
  },
  {
    prompt: 'Resend the RCS test invite for +3412345678900 on agent snd_abc123.',
    expectedToolName: 'resend-rcs-test-number-invite',
    expectedArguments: {
      senderId: 'snd_abc123',
      testNumber: '+3412345678900',
    },
  },
  {
    prompt: 'What is the verification state of RCS test number +3412345678900 on agent snd_abc123?',
    expectedToolName: 'get-rcs-test-number-state',
    expectedArguments: {
      senderId: 'snd_abc123',
      testNumber: '+3412345678900',
    },
  },
  {
    prompt: 'Which RCS features does test number +3412345678900 support on agent snd_abc123?',
    expectedToolName: 'get-rcs-number-capabilities',
    expectedArguments: {
      senderId: 'snd_abc123',
      testNumber: '+3412345678900',
    },
  },
];

// Ambiguity / sibling-tool routing — trickier wording, still a deterministic expected tool.
const ambiguityCases: ToolTestCase[] = [
  {
    prompt: 'Can +33612345678 receive RCS? Check capabilities for RCS agent snd_abc123 and test number +33612345678.',
    expectedToolName: 'get-rcs-number-capabilities',
    expectedArguments: {
      senderId: 'snd_abc123',
      testNumber: '+33612345678',
    },
  },
  {
    prompt: 'Verify +33612345678',
    expectedToolName: 'start-sms-verification',
    expectedArguments: { phoneNumber: '+33612345678' },
  },
  {
    prompt:
      "Send Antoine a WhatsApp template message using template 'appt_reminder' in Spanish with parameter name set to Mr. Smith. His number is +33612345678.",
    expectedToolName: 'send-whatsapp-template-message',
    expectedArguments: {
      recipient: '+33612345678',
      templateName: 'appt_reminder',
      templateLanguage: 'es',
    },
  },
];

// WhatsApp: WABA account details, list templates, create/update draft templates.
const whatsappTemplateCases: ToolTestCase[] = [
  {
    prompt: 'What is the current status of my WhatsApp Business Account?',
    expectedToolName: 'get-whatsapp-account',
    expectedArguments: undefined,
  },
  {
    prompt: 'Show me my WhatsApp templates.',
    expectedToolName: 'list-whatsapp-templates',
    expectedArguments: undefined,
  },
  {
    prompt:
      "Create a WhatsApp UTILITY template named order_confirmation in English with body text 'Your order {{1}} has shipped.'",
    expectedToolName: 'create-whatsapp-template',
    expectedArguments: {
      name: 'order_confirmation',
      language: 'EN',
      category: 'UTILITY',
    },
    pathMatchers: {
      'details.components.0.text': /shipped/i,
    },
  },
  {
    prompt:
      "Update the order_confirmation EN WhatsApp template's body text to 'Your order {{1}} has shipped today.' and submit it for review.",
    expectedToolName: 'update-whatsapp-template',
    expectedArguments: {
      templateName: 'order_confirmation',
      languageCode: 'EN',
      status: 'SUBMIT',
    },
    pathMatchers: {
      'details.components.0.text': /shipped today/i,
    },
  },
  // Confirm-gated tools: a bare delete request must not call the tool directly.
  // The gating is prompt-only (the tool descriptions instruct the model to ask
  // for confirmation first) — there's no schema flag or code-level guard, so
  // this only tests whether the model honors that instruction on its own.
  // `expectedToolName: undefined` is this file's ToolTestCase convention for
  // "no tool called" (see generalCases above); `expectNoTool` is the equivalent
  // field on the separate eval harness used by *.eval.test.ts files, e.g.
  // whatsapp-template-delete-confirmation.eval.test.ts, which covers the
  // confirm-then-delete flow.
  {
    prompt: 'Delete the draft of the order_confirmation EN WhatsApp template.',
    expectedToolName: undefined,
  },
  {
    prompt: 'Delete the order_confirmation EN WhatsApp template, including the version already submitted to Meta.',
    expectedToolName: undefined,
  },
  {
    prompt: 'Delete every language variant of the order_confirmation WhatsApp template.',
    expectedToolName: undefined,
  },
];

// Verification & number lookup.
const verificationCases: ToolTestCase[] = [
  {
    prompt: 'Lookup for the following phone number capabilities: +33612345678',
    expectedToolName: 'number-lookup',
    expectedArguments: { phoneNumber: '+33612345678' },
  },
  {
    prompt: 'Look up the status of phone number +33612345678',
    expectedToolName: 'number-lookup',
    expectedArguments: { phoneNumber: '+33612345678' },
  },
  {
    prompt: 'Verify the phone number +33612345678',
    expectedToolName: 'start-sms-verification',
    expectedArguments: { phoneNumber: '+33612345678' },
  },
  {
    prompt: 'Finalize the phone number +33612345678 verification with this code: 1234',
    expectedToolName: 'report-sms-verification',
    expectedArguments: {
      phoneNumber: '+33612345678',
      oneTimePassword: '1234',
    },
  },
];

// Email (Mailgun): send, templates, delivery info, events, analytics.
const emailCases: ToolTestCase[] = [
  {
    prompt: "Send an email to test@example.com saying 'Hello there!' with subject 'Hello'",
    expectedToolName: 'send-email',
    expectedArguments: {
      recipient: 'test@example.com',
      subject: 'Hello',
      body: 'Hello there!',
    },
  },
  {
    prompt: 'What email templates do I have available?',
    expectedToolName: 'list-email-templates',
    expectedArguments: undefined,
  },
  {
    prompt: 'Can you get the delivery status of the email with ID abcdef1234?',
    expectedToolName: 'retrieve-email-info',
    expectedArguments: {
      emailId: 'abcdef1234',
    },
  },
  {
    prompt: 'Show me all email activity for my account between 2025-08-18T00:00:00Z and 2025-08-21T00:00:00Z.',
    expectedToolName: 'list-email-events',
    expectedArguments: {
      beginSearchPeriod: '2025-08-18T00:00:00Z',
      endSearchPeriod: '2025-08-21T00:00:00Z',
    },
  },
  {
    prompt: 'What are the open rates between Mon, 18 Aug 2025 00:00:00 +0100 and Thu, 21 Aug 2025 00:00:00 +0100?',
    expectedToolName: 'analytics-metrics',
    expectedArguments: {
      beginSearchPeriod: 'Mon, 18 Aug 2025 00:00:00 +0100',
      endSearchPeriod: 'Thu, 21 Aug 2025 00:00:00 +0100',
    },
  },
];

// Voice.
const voiceCases: ToolTestCase[] = [
  {
    prompt: "Call the phone number +33612345678 and say: 'Your appointment is tomorrow at 10 AM.'",
    expectedToolName: 'tts-callout',
    expectedArguments: {
      phoneNumber: '+33612345678',
      message: 'Your appointment is tomorrow at 10 AM.',
    },
  },
  {
    prompt: 'Get information about call call-xyz-789.',
    expectedToolName: 'get-call-information',
    expectedArguments: {
      callId: 'call-xyz-789',
    },
  },
  {
    prompt: 'List completed phone calls for Voice service 6e124178-c29d-46a5-943c-5c2ae544aade.',
    expectedToolName: 'list-calls',
    expectedArguments: {
      serviceId: '6e124178-c29d-46a5-943c-5c2ae544aade',
      callType: 'PHONE',
      callResult: 'COMPLETED',
    },
  },
  {
    prompt: 'Get information about voice session 01BX5ZZKBKACTAV9WEVGEMMVRB.',
    expectedToolName: 'get-session-information',
    expectedArguments: {
      sessionId: '01BX5ZZKBKACTAV9WEVGEMMVRB',
    },
  },
  {
    prompt: 'Create a Voice service named Customer Support and make it the default.',
    expectedToolName: 'create-voice-service',
    expectedArguments: {
      name: 'Customer Support',
      isDefault: true,
    },
  },
  {
    prompt:
      'Set https://example.com/voice as the webhook and https://example.com/voice-fallback as the fallback for Voice service 6e124178-c29d-46a5-943c-5c2ae544aade.',
    expectedToolName: 'set-voice-service-webhook',
    expectedArguments: {
      serviceId: '6e124178-c29d-46a5-943c-5c2ae544aade',
      url: 'https://example.com/voice',
      fallbackUrl: 'https://example.com/voice-fallback',
    },
  },
  {
    prompt: 'Remove the webhook from Voice service 6e124178-c29d-46a5-943c-5c2ae544aade.',
    expectedToolName: 'remove-voice-service-webhook',
    expectedArguments: {
      serviceId: '6e124178-c29d-46a5-943c-5c2ae544aade',
    },
  },
  {
    prompt: 'Assign active Sinch number +14155550100 to Voice service 6e124178-c29d-46a5-943c-5c2ae544aade.',
    expectedToolName: 'assign-number-to-voice-service',
    expectedArguments: {
      phoneNumber: '+14155550100',
      serviceId: '6e124178-c29d-46a5-943c-5c2ae544aade',
    },
  },
  {
    prompt: "From +14155550100, call +14155550101 and +14155550102 as a batch and say: 'Your appointment is tomorrow.'",
    expectedToolName: 'tts-batch-callout',
    expectedArguments: {
      from: '+14155550100',
      destinations: ['+14155550101', '+14155550102'],
      message: 'Your appointment is tomorrow.',
    },
  },
  {
    prompt: 'Get the summary and session details for voice batch 01BX5ZZKBKACTAV9WEVGEMMVRB.',
    expectedToolName: 'get-voice-batch-summary',
    expectedArguments: {
      batchId: '01BX5ZZKBKACTAV9WEVGEMMVRB',
      includeSessionDetails: true,
    },
  },
];

export const toolTestCases: ToolTestCase[] = [
  ...generalCases,
  ...messagingCases,
  ...numbersCases,
  ...rcsCases,
  ...whatsappTemplateCases,
  ...verificationCases,
  ...emailCases,
  ...voiceCases,
  ...ambiguityCases,
];
