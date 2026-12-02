import { z } from 'zod';
import { SendCardMessageSchema, sendCardMessageHandler } from '../../../src/tools/conversation/send-card-message';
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

const mockSendCardMessage = jest.fn();
const mockConversationService = {
  setRegion: jest.fn(),
  messages: {
    sendCardMessage: mockSendCardMessage,
  },
};

jest.mocked(getConversationAppId).mockImplementation((id) => id ?? 'mock-app-id');
jest.mocked(getConversationService).mockReturnValue(mockConversationService as any);
jest.mocked(buildMessageBase).mockResolvedValue({ to: 'recipient', from: 'sender', channel: 'SMS' } as any);

beforeEach(() => {
  jest.clearAllMocks();
});

const getLastCardMessage = () => {
  const calls = jest.mocked(mockSendCardMessage).mock.calls;
  return calls[calls.length - 1][0].sendMessageRequestBody.message.card_message;
};

test('sends a card with the media, the title, the description and the choices', async () => {
  mockSendCardMessage.mockResolvedValue({ message_id: 'card-id' });

  const result = await sendCardMessageHandler({
    recipient: '+123456789',
    channel: ['RCS'],
    title: 'Pick a flavor',
    description: 'We have three of them today',
    mediaUrl: 'https://example.com/flavor.jpg',
    choiceContent: [{ url: 'https://example.com/vanilla', title: 'Vanilla' }],
    appId: undefined,
    sender: undefined,
    region: 'us',
  });

  expect(result.content[0].text).toEqual(JSON.stringify({ success: true, message_id: 'card-id' }));
  expect(getLastCardMessage()).toEqual({
    title: 'Pick a flavor',
    description: 'We have three of them today',
    media_message: { url: 'https://example.com/flavor.jpg' },
    choices: [{ url_message: { url: 'https://example.com/vanilla', title: 'Vanilla' } }],
  });
});

describe('card text limits', () => {
  test('rejects a title longer than 1024 characters, the widest channel limit', () => {
    const result = z.object(SendCardMessageSchema).safeParse({
      recipient: '+123456789',
      channel: ['WHATSAPP'],
      region: 'us',
      title: 'a'.repeat(1025),
      mediaUrl: 'https://example.com/flavor.jpg',
    });

    expect(result.success).toBeFalse();
    expect(result.error?.issues[0].path).toEqual(['title']);
  });

  test('accepts a title of exactly 200 characters', () => {
    const result = z.object(SendCardMessageSchema).safeParse({
      recipient: '+123456789',
      channel: ['RCS'],
      region: 'us',
      title: 'a'.repeat(200),
      mediaUrl: 'https://example.com/flavor.jpg',
    });

    expect(result.success).toBeTrue();
  });

  test('rejects more than 10 choices, the limit of the Conversation API', () => {
    const result = z.object(SendCardMessageSchema).safeParse({
      recipient: '+123456789',
      channel: ['RCS'],
      title: 'Pick a flavor',
      mediaUrl: 'https://example.com/flavor.jpg',
      choiceContent: Array(11).fill({ text: 'Yes' }),
      region: 'us',
    });

    expect(result.success).toBeFalse();
    expect(result.error?.issues[0].path).toEqual(['choiceContent']);
  });

  test('accepts 10 choices on a channel other than RCS', () => {
    const result = z.object(SendCardMessageSchema).safeParse({
      recipient: '+123456789',
      channel: ['MESSENGER'],
      title: 'Pick a flavor',
      mediaUrl: 'https://example.com/flavor.jpg',
      choiceContent: Array(10).fill({ text: 'Yes' }),
      region: 'br',
    });

    expect(result.success).toBeTrue();
  });

  test('rejects a description longer than 2000 characters', () => {
    const result = z.object(SendCardMessageSchema).safeParse({
      recipient: '+123456789',
      channel: ['RCS'],
      region: 'us',
      title: 'Pick a flavor',
      description: 'a'.repeat(2001),
      mediaUrl: 'https://example.com/flavor.jpg',
    });

    expect(result.success).toBeFalse();
    expect(result.error?.issues[0].path).toEqual(['description']);
  });
});

test('returns error response on failure', async () => {
  mockSendCardMessage.mockRejectedValue(new Error('Network error'));
  const region = 'eu';
  jest.mocked(setConversationRegion).mockReturnValue(region);

  const result = await sendCardMessageHandler({
    recipient: '+123456789',
    channel: ['RCS'],
    title: 'Pick a flavor',
    description: undefined,
    mediaUrl: 'https://example.com/flavor.jpg',
    choiceContent: undefined,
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

describe('WhatsApp rules', () => {
  const whatsAppArgs = {
    recipient: '+123456789',
    channel: ['WHATSAPP'] as ['WHATSAPP'],
    title: 'Pick a flavor',
    description: undefined,
    mediaUrl: 'https://example.com/flavor.jpg',
    choiceContent: undefined,
    appId: undefined,
    sender: undefined,
    region: 'us',
  };

  const parseResult = (result: Awaited<ReturnType<typeof sendCardMessageHandler>>) =>
    JSON.parse(result.content[0].text as string);
  const rejectedWith = (reason: string) => ({ success: false, error: expect.stringContaining(reason) });

  test('accepts up to 3 text choices', async () => {
    mockSendCardMessage.mockResolvedValue({ message_id: 'card-whatsapp' });

    const result = await sendCardMessageHandler({
      ...whatsAppArgs,
      description: 'Three flavors today',
      choiceContent: [{ text: 'Vanilla' }, { text: 'Chocolate' }, { text: 'Strawberry' }],
    });

    expect(parseResult(result).success).toBeTrue();
  });

  test('rejects a description longer than 60 characters', async () => {
    const result = await sendCardMessageHandler({ ...whatsAppArgs, description: 'a'.repeat(61) });

    expect(parseResult(result)).toEqual(rejectedWith('description must be at most 60 characters'));
    expect(mockSendCardMessage).not.toHaveBeenCalled();
  });

  test('rejects more than 3 text choices', async () => {
    const result = await sendCardMessageHandler({
      ...whatsAppArgs,
      choiceContent: [{ text: 'A' }, { text: 'B' }, { text: 'C' }, { text: 'D' }],
    });

    expect(parseResult(result)).toEqual(rejectedWith('up to 3 text choices, or a single URL choice'));
  });

  test('rejects a URL choice without a title', async () => {
    const result = await sendCardMessageHandler({
      ...whatsAppArgs,
      choiceContent: [{ url: 'https://example.com' }],
    });

    expect(parseResult(result)).toEqual(rejectedWith('must have a label'));
    expect(mockSendCardMessage).not.toHaveBeenCalled();
  });

  test('rejects a location choice', async () => {
    const result = await sendCardMessageHandler({
      ...whatsAppArgs,
      choiceContent: [{ lat: 1, long: 1, title: 'Our shop' }],
    });

    expect(parseResult(result)).toEqual(rejectedWith('Call and location choices are not supported'));
  });

  test('accepts a title longer than the RCS limit', async () => {
    mockSendCardMessage.mockResolvedValue({ message_id: 'card-long-title' });

    const result = await sendCardMessageHandler({ ...whatsAppArgs, title: 'a'.repeat(201) });

    expect(parseResult(result).success).toBeTrue();
  });

  test('accepts a long description on RCS', async () => {
    mockSendCardMessage.mockResolvedValue({ message_id: 'card-rcs' });

    const result = await sendCardMessageHandler({ ...whatsAppArgs, channel: ['RCS'], description: 'a'.repeat(61) });

    expect(parseResult(result).success).toBeTrue();
  });
});

describe('RCS rules', () => {
  test('rejects a title longer than 200 characters before sending', async () => {
    const result = await sendCardMessageHandler({
      recipient: '+123456789',
      channel: ['RCS'],
      title: 'a'.repeat(201),
      description: undefined,
      mediaUrl: 'https://example.com/flavor.jpg',
      choiceContent: undefined,
      appId: undefined,
      sender: undefined,
      region: 'us',
    });

    expect(JSON.parse(result.content[0].text as string)).toEqual({
      success: false,
      error: expect.stringContaining('RCS: the title must be at most 200 characters.'),
    });
    expect(mockSendCardMessage).not.toHaveBeenCalled();
  });

  test('rejects more than 4 choices', async () => {
    const result = await sendCardMessageHandler({
      recipient: '+123456789',
      channel: ['RCS'],
      title: 'Pick a flavor',
      description: undefined,
      mediaUrl: 'https://example.com/flavor.jpg',
      choiceContent: ['A', 'B', 'C', 'D', 'E'].map((text) => ({ text })),
      appId: undefined,
      sender: undefined,
      region: 'eu',
    });

    expect(JSON.parse(result.content[0].text as string)).toEqual({
      success: false,
      error: expect.stringContaining('RCS: the card must have at most 4 choices.'),
    });
    expect(mockSendCardMessage).not.toHaveBeenCalled();
  });

  test('rejects a button label longer than 25 characters', async () => {
    const result = await sendCardMessageHandler({
      recipient: '+123456789',
      channel: ['RCS'],
      title: 'Flavors',
      description: undefined,
      mediaUrl: 'https://example.com/flavor.jpg',
      choiceContent: [{ text: 'a'.repeat(26) }],
      appId: undefined,
      sender: undefined,
      region: 'us',
    });

    expect(JSON.parse(result.content[0].text as string)).toEqual({
      success: false,
      error: expect.stringContaining('RCS: every button label of the card must be at most 25 characters.'),
    });
    expect(mockSendCardMessage).not.toHaveBeenCalled();
  });

  test('reports the rules of every requested channel', async () => {
    const result = await sendCardMessageHandler({
      recipient: '+123456789',
      channel: ['RCS', 'WHATSAPP'],
      title: 'a'.repeat(201),
      description: 'a'.repeat(61),
      mediaUrl: 'https://example.com/flavor.jpg',
      choiceContent: undefined,
      appId: undefined,
      sender: undefined,
      region: 'br',
    });

    const { error } = JSON.parse(result.content[0].text as string);
    expect(error).toContain('RCS:');
    expect(error).toContain('WhatsApp:');
  });
});
