import { z } from 'zod';
import {
  SendCarouselMessageSchema,
  sendCarouselMessageHandler,
} from '../../../src/tools/conversation/send-carousel-message';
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

const mockSendCarouselMessage = jest.fn();
const mockConversationService = {
  setRegion: jest.fn(),
  messages: {
    sendCarouselMessage: mockSendCarouselMessage,
  },
};

jest.mocked(getConversationAppId).mockImplementation((id) => id ?? 'mock-app-id');
jest.mocked(getConversationService).mockReturnValue(mockConversationService as any);
jest.mocked(buildMessageBase).mockResolvedValue({ to: 'recipient', from: 'sender', channel: 'SMS' } as any);

beforeEach(() => {
  jest.clearAllMocks();
});

const getLastRequestBody = () => jest.mocked(mockSendCarouselMessage).mock.calls[0][0].sendMessageRequestBody;

const minimalCard = {
  title: 'Vanilla',
  mediaUrl: 'https://example.com/vanilla.jpg',
};

const minimalArgs = {
  recipient: '+123456789',
  channel: ['RCS'] as ['RCS'],
  carouselChoices: undefined,
  metadata: undefined,
  appId: undefined,
  sender: undefined,
  region: 'us',
};

test('sends the cards, the per-card choices, the carousel choices and the metadata', async () => {
  mockSendCarouselMessage.mockResolvedValue({ message_id: 'carousel-id' });

  const result = await sendCarouselMessageHandler({
    ...minimalArgs,
    cards: [
      {
        title: 'Vanilla',
        description: 'Made with organic milk',
        mediaUrl: 'https://example.com/vanilla.jpg',
        thumbnailUrl: 'https://example.com/vanilla-thumb.jpg',
        height: 'MEDIUM',
        choiceContent: [{ url: 'https://example.com/order/vanilla', title: 'Order' }],
      },
      {
        title: 'Chocolate',
        description: undefined,
        mediaUrl: 'https://example.com/chocolate.jpg',
        thumbnailUrl: undefined,
        height: undefined,
        choiceContent: undefined,
      },
    ],
    carouselChoices: [{ phone_number: '+34600000000', title: 'Call us' }],
    metadata: 'summer-campaign',
  });

  expect(result.content[0].text).toEqual(JSON.stringify({ success: true, message_id: 'carousel-id' }));
  expect(getLastRequestBody().message_metadata).toEqual('summer-campaign');
  expect(getLastRequestBody().message.carousel_message).toEqual({
    cards: [
      {
        title: 'Vanilla',
        description: 'Made with organic milk',
        height: 'MEDIUM',
        media_message: {
          url: 'https://example.com/vanilla.jpg',
          thumbnail_url: 'https://example.com/vanilla-thumb.jpg',
        },
        choices: [{ url_message: { url: 'https://example.com/order/vanilla', title: 'Order' } }],
      },
      {
        title: 'Chocolate',
        description: undefined,
        height: undefined,
        media_message: {
          url: 'https://example.com/chocolate.jpg',
          thumbnail_url: undefined,
        },
        choices: [],
      },
    ],
    choices: [{ call_message: { phone_number: '+34600000000', title: 'Call us' } }],
  });
});

describe('carousel limits', () => {
  const parse = (args: Record<string, unknown>) =>
    z.object(SendCarouselMessageSchema).safeParse({ recipient: '+123456789', channel: ['RCS'], region: 'us', ...args });

  test('accepts a single card', () => {
    expect(parse({ cards: [minimalCard] }).success).toBeTrue();
  });

  test('rejects an empty list of cards', () => {
    const result = parse({ cards: [] });

    expect(result.success).toBeFalse();
    expect(result.error?.issues[0].path).toEqual(['cards']);
  });

  test('rejects more than 10 cards', () => {
    const result = parse({ cards: Array(11).fill(minimalCard) });

    expect(result.success).toBeFalse();
    expect(result.error?.issues[0].path).toEqual(['cards']);
  });

  test('rejects more than 10 choices on a card, the limit of the Conversation API', () => {
    const result = parse({
      cards: [{ ...minimalCard, choiceContent: Array(11).fill({ text: 'Yes' }) }],
    });

    expect(result.success).toBeFalse();
    expect(result.error?.issues[0].path).toEqual(['cards', 0, 'choiceContent']);
  });

  test('rejects more than 3 carousel choices', () => {
    const result = parse({ cards: [minimalCard], carouselChoices: Array(4).fill({ text: 'Yes' }) });

    expect(result.success).toBeFalse();
    expect(result.error?.issues[0].path).toEqual(['carouselChoices']);
  });

  test('rejects a card title longer than 200 characters', () => {
    const result = parse({ cards: [{ ...minimalCard, title: 'a'.repeat(201) }] });

    expect(result.success).toBeFalse();
    expect(result.error?.issues[0].path).toEqual(['cards', 0, 'title']);
  });

  test('rejects a card description longer than 2000 characters', () => {
    const result = parse({ cards: [{ ...minimalCard, description: 'a'.repeat(2001) }] });

    expect(result.success).toBeFalse();
    expect(result.error?.issues[0].path).toEqual(['cards', 0, 'description']);
  });

  test.each(['SHORT', 'MEDIUM', 'TALL'] as const)('accepts a %s card height', (height) => {
    const result = parse({ cards: [{ ...minimalCard, height }] });

    expect(result.success).toBeTrue();
  });

  test('rejects metadata longer than 1024 characters', () => {
    const result = parse({ cards: [minimalCard], metadata: 'a'.repeat(1025) });

    expect(result.success).toBeFalse();
    expect(result.error?.issues[0].path).toEqual(['metadata']);
  });
});

test('returns error response on failure', async () => {
  mockSendCarouselMessage.mockRejectedValue(new Error('Network error'));
  const region = 'eu';
  jest.mocked(setConversationRegion).mockReturnValue(region);

  const result = await sendCarouselMessageHandler({
    ...minimalArgs,
    cards: [{ ...minimalCard, description: undefined, thumbnailUrl: undefined, height: undefined, choiceContent: [] }],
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
    ...minimalArgs,
    channel: ['WHATSAPP'] as ['WHATSAPP'],
    bodyText: 'Browse our flavors',
  };
  const whatsAppCard = (title: string, mediaUrl = `https://example.com/${title}.jpg`) => ({
    title,
    mediaUrl,
    choiceContent: [{ text: 'Order' }],
  });
  const validCards = [whatsAppCard('vanilla'), whatsAppCard('chocolate')];

  const parseResult = (result: Awaited<ReturnType<typeof sendCarouselMessageHandler>>) =>
    JSON.parse(result.content[0].text as string);
  const rejectedWith = (reason: string) => ({ success: false, error: expect.stringContaining(reason) });

  test('sends the body text as the carousel message properties', async () => {
    mockSendCarouselMessage.mockResolvedValue({ message_id: 'carousel-whatsapp' });

    const result = await sendCarouselMessageHandler({ ...whatsAppArgs, cards: validCards });

    expect(parseResult(result).success).toBeTrue();
    expect(getLastRequestBody().message.carousel_message.message_properties).toEqual({
      body_text: 'Browse our flavors',
    });
  });

  test('accepts a single URL choice on every card', async () => {
    mockSendCarouselMessage.mockResolvedValue({ message_id: 'carousel-url' });

    const result = await sendCarouselMessageHandler({
      ...whatsAppArgs,
      cards: validCards.map((card) => ({ ...card, choiceContent: [{ url: 'https://example.com', title: 'Order' }] })),
    });

    expect(parseResult(result).success).toBeTrue();
  });

  test('rejects a URL choice without a title on the cards', async () => {
    const result = await sendCarouselMessageHandler({
      ...whatsAppArgs,
      cards: validCards.map((card) => ({ ...card, choiceContent: [{ url: 'https://example.com' }] })),
    });

    expect(parseResult(result)).toEqual(rejectedWith('must have a label'));
    expect(mockSendCarouselMessage).not.toHaveBeenCalled();
  });

  test('accepts a video on every card', async () => {
    mockSendCarouselMessage.mockResolvedValue({ message_id: 'carousel-video' });

    const result = await sendCarouselMessageHandler({
      ...whatsAppArgs,
      cards: [
        whatsAppCard('vanilla', 'https://example.com/vanilla.mp4'),
        whatsAppCard('chocolate', 'https://example.com/chocolate.mp4'),
      ],
    });

    expect(parseResult(result).success).toBeTrue();
  });

  test('accepts media URLs without a file extension', async () => {
    mockSendCarouselMessage.mockResolvedValue({ message_id: 'carousel-no-extension' });

    const result = await sendCarouselMessageHandler({
      ...whatsAppArgs,
      cards: [
        whatsAppCard('vanilla', 'https://example.com/media/1'),
        whatsAppCard('chocolate', 'https://example.com/media/2'),
      ],
    });

    expect(parseResult(result).success).toBeTrue();
  });

  test('rejects a mix of an image and a video', async () => {
    const result = await sendCarouselMessageHandler({
      ...whatsAppArgs,
      cards: [whatsAppCard('vanilla'), whatsAppCard('chocolate', 'https://example.com/chocolate.mp4')],
    });

    expect(parseResult(result)).toEqual(rejectedWith('same kind of media'));
    expect(mockSendCarouselMessage).not.toHaveBeenCalled();
  });

  test('rejects a media that is neither an image nor a video', async () => {
    const result = await sendCarouselMessageHandler({
      ...whatsAppArgs,
      cards: [
        whatsAppCard('vanilla', 'https://example.com/vanilla.pdf'),
        whatsAppCard('chocolate', 'https://example.com/chocolate.pdf'),
      ],
    });

    expect(parseResult(result)).toEqual(rejectedWith('The other media types are not supported'));
  });

  test.each([
    ['a GIF', 'gif'],
    ['a sticker', 'webp'],
    ['a QuickTime video', 'mov'],
  ])('rejects %s', async (_label, extension) => {
    const result = await sendCarouselMessageHandler({
      ...whatsAppArgs,
      cards: [
        whatsAppCard('vanilla', `https://example.com/vanilla.${extension}`),
        whatsAppCard('chocolate', `https://example.com/chocolate.${extension}`),
      ],
    });

    expect(parseResult(result)).toEqual(rejectedWith('The other media types are not supported'));
  });

  test('does not apply the media rules to RCS', async () => {
    mockSendCarouselMessage.mockResolvedValue({ message_id: 'carousel-rcs-media' });

    const result = await sendCarouselMessageHandler({
      ...whatsAppArgs,
      channel: ['RCS'],
      cards: [whatsAppCard('vanilla'), whatsAppCard('chocolate', 'https://example.com/chocolate.mp4')],
    });

    expect(parseResult(result).success).toBeTrue();
  });

  test('rejects a carousel without body text', async () => {
    const result = await sendCarouselMessageHandler({ ...whatsAppArgs, bodyText: undefined, cards: validCards });

    expect(parseResult(result)).toEqual(rejectedWith('bodyText is required'));
    expect(mockSendCarouselMessage).not.toHaveBeenCalled();
  });

  test('rejects a whitespace-only body text', async () => {
    const result = await sendCarouselMessageHandler({ ...whatsAppArgs, bodyText: '   ', cards: validCards });

    expect(parseResult(result)).toEqual(rejectedWith('bodyText is required'));
  });

  test('rejects cards without choices', async () => {
    const result = await sendCarouselMessageHandler({
      ...whatsAppArgs,
      cards: validCards.map((card) => ({ ...card, choiceContent: undefined })),
    });

    expect(parseResult(result)).toEqual(
      rejectedWith('WhatsApp: every card must have at least one button: a card without a button is not supported.'),
    );
  });

  test('rejects a single card without choices', async () => {
    const result = await sendCarouselMessageHandler({
      ...whatsAppArgs,
      cards: [validCards[0], { ...validCards[1], choiceContent: [] }],
    });

    expect(parseResult(result)).toEqual(rejectedWith('Every card needs at least one button'));
  });

  test('rejects cards that mix empty and non-empty titles', async () => {
    const result = await sendCarouselMessageHandler({
      ...whatsAppArgs,
      cards: [validCards[0], { ...validCards[1], title: '   ' }],
    });

    expect(parseResult(result)).toEqual(rejectedWith('WhatsApp: every card must have a title, or none of them.'));
  });

  test('rejects a single card', async () => {
    const result = await sendCarouselMessageHandler({ ...whatsAppArgs, cards: [validCards[0]] });

    expect(parseResult(result)).toEqual(rejectedWith('at least 2 cards'));
  });

  test('rejects carousel choices', async () => {
    const result = await sendCarouselMessageHandler({
      ...whatsAppArgs,
      cards: validCards,
      carouselChoices: [{ text: 'See more' }],
    });

    expect(parseResult(result)).toEqual(rejectedWith('carouselChoices are not supported'));
  });

  test('rejects a card description', async () => {
    const result = await sendCarouselMessageHandler({
      ...whatsAppArgs,
      cards: [{ ...validCards[0], description: 'Made with organic milk' }, validCards[1]],
    });

    expect(parseResult(result)).toEqual(rejectedWith('do not support a description'));
  });

  test('rejects a card title longer than 160 characters', async () => {
    const result = await sendCarouselMessageHandler({
      ...whatsAppArgs,
      cards: [{ ...validCards[0], title: 'a'.repeat(161) }, validCards[1]],
    });

    expect(parseResult(result)).toEqual(rejectedWith('at most 160 characters'));
  });

  test('rejects cards mixing text and URL choices', async () => {
    const result = await sendCarouselMessageHandler({
      ...whatsAppArgs,
      cards: [validCards[0], { ...validCards[1], choiceContent: [{ url: 'https://example.com', title: 'Order' }] }],
    });

    expect(parseResult(result)).toEqual(rejectedWith('same button style'));
  });

  test('rejects cards with a different number of text choices', async () => {
    const result = await sendCarouselMessageHandler({
      ...whatsAppArgs,
      cards: [validCards[0], { ...validCards[1], choiceContent: [{ text: 'Order' }, { text: 'Details' }] }],
    });

    expect(parseResult(result)).toEqual(rejectedWith('same number of text choices'));
  });

  test('rejects a call choice on a card', async () => {
    const result = await sendCarouselMessageHandler({
      ...whatsAppArgs,
      cards: validCards.map((card) => ({ ...card, choiceContent: [{ phone_number: '+34600000000', title: 'Call' }] })),
    });

    expect(parseResult(result)).toEqual(rejectedWith('call and location choices are not supported'));
  });

  test('does not require the body text on RCS', async () => {
    mockSendCarouselMessage.mockResolvedValue({ message_id: 'carousel-rcs' });

    const result = await sendCarouselMessageHandler({ ...minimalArgs, cards: [validCards[0]] });

    expect(parseResult(result).success).toBeTrue();
    expect(getLastRequestBody().message.carousel_message.message_properties).toBeUndefined();
  });
});

describe('RCS rules', () => {
  const parseResult = (result: Awaited<ReturnType<typeof sendCarouselMessageHandler>>) =>
    JSON.parse(result.content[0].text as string);
  const rejectedWith = (reason: string) => ({ success: false, error: expect.stringContaining(reason) });

  test('rejects more than 4 choices on a card', async () => {
    const result = await sendCarouselMessageHandler({
      ...minimalArgs,
      bodyText: undefined,
      cards: [{ ...minimalCard, choiceContent: ['A', 'B', 'C', 'D', 'E'].map((text) => ({ text })) }],
    });

    expect(parseResult(result)).toEqual(rejectedWith('RCS: card 1 must have at most 4 choices.'));
    expect(mockSendCarouselMessage).not.toHaveBeenCalled();
  });

  test('rejects a button label longer than 25 characters on a card', async () => {
    const result = await sendCarouselMessageHandler({
      ...minimalArgs,
      bodyText: undefined,
      cards: [{ ...minimalCard, choiceContent: [{ text: 'a'.repeat(26) }] }],
    });

    expect(parseResult(result)).toEqual(rejectedWith('RCS: every button label of card 1 must be at most 25'));
    expect(mockSendCarouselMessage).not.toHaveBeenCalled();
  });

  test('rejects a long label on the choices below the cards', async () => {
    const result = await sendCarouselMessageHandler({
      ...minimalArgs,
      bodyText: undefined,
      cards: [minimalCard],
      carouselChoices: [{ url: 'https://example.com', title: 'a'.repeat(26) }],
    });

    expect(parseResult(result)).toEqual(rejectedWith('RCS: every button label below the cards must be at most 25'));
  });

  test('accepts a label of 25 characters', async () => {
    mockSendCarouselMessage.mockResolvedValue({ message_id: 'carousel-rcs-label' });

    const result = await sendCarouselMessageHandler({
      ...minimalArgs,
      bodyText: undefined,
      cards: [{ ...minimalCard, choiceContent: [{ text: 'a'.repeat(25) }] }],
    });

    expect(parseResult(result).success).toBeTrue();
  });
});
