import { sendChoiceMessageHandler } from '../../../src/tools/conversation/send-choice-message';
import {
  getConversationAppId,
  getConversationService,
  setConversationRegion,
} from '../../../src/tools/conversation/utils/conversation-service-helper';
import { buildMessageBase } from '../../../src/tools/conversation/utils/send-message-builder';

jest.mock(
  '@sinch/sdk-core/package.json',
  () => ({
    version: '1.0.0',
  }),
  { virtual: true },
);

jest.mock('../../../src/tools/conversation/utils/conversation-service-helper');
jest.mock('../../../src/tools/conversation/utils/send-message-builder', () => ({
  ...jest.requireActual('../../../src/tools/conversation/utils/send-message-builder'),
  buildMessageBase: jest.fn(),
}));

const mockSendChoiceMessage = jest.fn();
const mockConversationService = {
  setRegion: jest.fn(),
  messages: {
    sendChoiceMessage: mockSendChoiceMessage,
  },
};

jest.mocked(getConversationAppId).mockImplementation((id) => id ?? 'mock-app-id');
jest.mocked(getConversationService).mockReturnValue(mockConversationService as any);
jest.mocked(buildMessageBase).mockResolvedValue({ to: 'recipient', from: 'sender', channel: 'SMS' } as any);

beforeEach(() => {
  jest.clearAllMocks();
});

const getLastCallChoices = () => {
  const calls = jest.mocked(mockSendChoiceMessage).mock.calls;
  const body = calls[calls.length - 1][0].sendMessageRequestBody;
  return body.message.choice_message.choices;
};

test('sends location choice when lat is 0 (equator)', async () => {
  mockSendChoiceMessage.mockResolvedValue({ message_id: 'choice-equator' });

  const result = await sendChoiceMessageHandler({
    recipient: '+123456789',
    channel: ['SMS'],
    text: 'Pick a location',
    choiceContent: [{ lat: 0, long: 32.5, title: 'On the equator' }],
    appId: undefined,
    sender: undefined,
    region: undefined,
  });

  expect(result.content[0].text).toEqual(JSON.stringify({ success: true, message_id: 'choice-equator' }));
  expect(getLastCallChoices()[0].location_message).toEqual({
    coordinates: { latitude: 0, longitude: 32.5 },
    title: 'On the equator',
  });
});

test('sends location choice when long is 0 (prime meridian)', async () => {
  mockSendChoiceMessage.mockResolvedValue({ message_id: 'choice-meridian' });

  await sendChoiceMessageHandler({
    recipient: '+123456789',
    channel: ['SMS'],
    text: 'Pick a location',
    choiceContent: [{ lat: 51.4779, long: 0, title: 'Greenwich' }],
    appId: undefined,
    sender: undefined,
    region: undefined,
  });

  expect(getLastCallChoices()[0].location_message).toEqual({
    coordinates: { latitude: 51.4779, longitude: 0 },
    title: 'Greenwich',
  });
});

test('sends location choice when both lat and long are 0', async () => {
  mockSendChoiceMessage.mockResolvedValue({ message_id: 'choice-null-island' });

  await sendChoiceMessageHandler({
    recipient: '+123456789',
    channel: ['SMS'],
    text: 'Pick a location',
    choiceContent: [{ lat: 0, long: 0, title: 'Null Island' }],
    appId: undefined,
    sender: undefined,
    region: undefined,
  });

  expect(getLastCallChoices()[0].location_message).toEqual({
    coordinates: { latitude: 0, longitude: 0 },
    title: 'Null Island',
  });
});

test('returns error response on failure', async () => {
  mockSendChoiceMessage.mockRejectedValue(new Error('Network error'));
  const region = 'eu';
  jest.mocked(setConversationRegion).mockReturnValue(region);

  const result = await sendChoiceMessageHandler({
    recipient: '+123456789',
    channel: ['SMS'],
    text: 'Pick a location',
    choiceContent: [{ lat: 1.0, long: 1.0, title: 'Somewhere' }],
    appId: undefined,
    sender: undefined,
    region,
  });

  expect(result.content[0].text).toEqual(
    JSON.stringify({
      success: false,
      error:
        'Network error. If the resource cannot be found, the region parameter may be incorrect. Current region: eu.',
    }),
  );
});

const whatsAppArgs = {
  recipient: '+123456789',
  channel: ['WHATSAPP'] as ['WHATSAPP'],
  text: 'Pick a flavor',
  appId: undefined,
  sender: undefined,
  region: undefined,
};

describe('WhatsApp rules', () => {
  const parseResult = (result: Awaited<ReturnType<typeof sendChoiceMessageHandler>>) =>
    JSON.parse(result.content[0].text as string);
  const rejectedWith = (reason: string) => ({ success: false, error: expect.stringContaining(reason) });

  test('accepts up to 10 text choices, sent as a list', async () => {
    mockSendChoiceMessage.mockResolvedValue({ message_id: 'choice-list' });

    const result = await sendChoiceMessageHandler({
      ...whatsAppArgs,
      choiceContent: Array.from({ length: 10 }, (_, index) => ({ text: `Option ${index}` })),
    });

    expect(parseResult(result).success).toBeTrue();
  });

  test('accepts a single URL choice', async () => {
    mockSendChoiceMessage.mockResolvedValue({ message_id: 'choice-url' });

    const result = await sendChoiceMessageHandler({
      ...whatsAppArgs,
      choiceContent: [{ url: 'https://example.com', title: 'Visit us' }],
    });

    expect(parseResult(result).success).toBeTrue();
  });

  test('rejects a call choice', async () => {
    const result = await sendChoiceMessageHandler({
      ...whatsAppArgs,
      choiceContent: [{ phone_number: '+34600000000', title: 'Call us' }],
    });

    expect(parseResult(result)).toEqual(rejectedWith('Call and location choices are not supported'));
    expect(mockSendChoiceMessage).not.toHaveBeenCalled();
  });

  test('rejects a mix of text and URL choices', async () => {
    const result = await sendChoiceMessageHandler({
      ...whatsAppArgs,
      choiceContent: [{ text: 'Yes' }, { url: 'https://example.com', title: 'Visit us' }],
    });

    expect(parseResult(result)).toEqual(rejectedWith('up to 10 text choices, or a single URL choice'));
  });

  test('rejects a URL choice without a title', async () => {
    const result = await sendChoiceMessageHandler({
      ...whatsAppArgs,
      choiceContent: [{ url: 'https://example.com' }],
    });

    expect(parseResult(result)).toEqual(rejectedWith('must have a label'));
    expect(mockSendChoiceMessage).not.toHaveBeenCalled();
  });

  test('rejects a button label longer than 20 characters', async () => {
    const result = await sendChoiceMessageHandler({ ...whatsAppArgs, choiceContent: [{ text: 'a'.repeat(21) }] });

    expect(parseResult(result)).toEqual(rejectedWith('at most 20 characters'));
  });

  test('rejects duplicate button labels', async () => {
    const result = await sendChoiceMessageHandler({
      ...whatsAppArgs,
      choiceContent: [{ text: 'Yes' }, { text: 'Yes' }],
    });

    expect(parseResult(result)).toEqual(rejectedWith('must be unique'));
  });

  test('rejects a text longer than 1024 characters', async () => {
    const result = await sendChoiceMessageHandler({
      ...whatsAppArgs,
      text: 'a'.repeat(1025),
      choiceContent: [{ text: 'Yes' }],
    });

    expect(parseResult(result)).toEqual(rejectedWith('at most 1024 characters'));
  });

  test('applies the WhatsApp rules when WhatsApp is one of several channels', async () => {
    const result = await sendChoiceMessageHandler({
      ...whatsAppArgs,
      channel: ['RCS', 'WHATSAPP'],
      choiceContent: [{ phone_number: '+34600000000', title: 'Call us' }],
    });

    expect(parseResult(result)).toEqual(rejectedWith('Call and location choices are not supported'));
  });

  test('does not apply the WhatsApp rules to RCS', async () => {
    mockSendChoiceMessage.mockResolvedValue({ message_id: 'choice-rcs' });

    const result = await sendChoiceMessageHandler({
      ...whatsAppArgs,
      channel: ['RCS'],
      choiceContent: [{ phone_number: '+34600000000', title: 'Call us' }, { text: 'a'.repeat(21) }],
    });

    expect(parseResult(result).success).toBeTrue();
  });
});

describe('RCS rules', () => {
  const parseResult = (result: Awaited<ReturnType<typeof sendChoiceMessageHandler>>) =>
    JSON.parse(result.content[0].text as string);

  test('rejects a button label longer than 25 characters', async () => {
    const result = await sendChoiceMessageHandler({
      ...whatsAppArgs,
      channel: ['RCS'],
      choiceContent: [{ text: 'a'.repeat(26) }],
    });

    expect(parseResult(result)).toEqual({
      success: false,
      error: expect.stringContaining('RCS: every button label of the message must be at most 25 characters.'),
    });
    expect(mockSendChoiceMessage).not.toHaveBeenCalled();
  });

  test('rejects a text longer than 3072 characters', async () => {
    const result = await sendChoiceMessageHandler({
      ...whatsAppArgs,
      channel: ['RCS'],
      text: 'a'.repeat(3073),
      choiceContent: [{ text: 'Yes' }],
    });

    expect(parseResult(result)).toEqual({
      success: false,
      error: expect.stringContaining('RCS: the text must be at most 3072 characters.'),
    });
    expect(mockSendChoiceMessage).not.toHaveBeenCalled();
  });

  test('accepts a text longer than the WhatsApp limit', async () => {
    mockSendChoiceMessage.mockResolvedValue({ message_id: 'choice-rcs-text' });

    const result = await sendChoiceMessageHandler({
      ...whatsAppArgs,
      channel: ['RCS'],
      text: 'a'.repeat(1025),
      choiceContent: [{ text: 'Yes' }],
    });

    expect(parseResult(result).success).toBeTrue();
  });

  test('accepts a label of 25 characters', async () => {
    mockSendChoiceMessage.mockResolvedValue({ message_id: 'choice-rcs-label' });

    const result = await sendChoiceMessageHandler({
      ...whatsAppArgs,
      channel: ['RCS'],
      choiceContent: [{ url: 'https://example.com', title: 'a'.repeat(25) }],
    });

    expect(parseResult(result).success).toBeTrue();
  });
});
