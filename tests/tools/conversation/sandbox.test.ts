import { z } from 'zod';
import { SandboxFlag } from '../../../src/tools/conversation/prompt-schemas';
import { sendCardMessageHandler } from '../../../src/tools/conversation/send-card-message';
import { sendCarouselMessageHandler } from '../../../src/tools/conversation/send-carousel-message';
import { sendChoiceMessageHandler } from '../../../src/tools/conversation/send-choice-message';
import { sendLocationMessageHandler } from '../../../src/tools/conversation/send-location-message';
import { sendMediaMessageHandler } from '../../../src/tools/conversation/send-media-message';
import { sendTemplateMessageHandler } from '../../../src/tools/conversation/send-template-message';
import { sendTextMessageHandler } from '../../../src/tools/conversation/send-text-message';
import { sendTemplateMessageHandler as sendWhatsAppTemplateMessageHandler } from '../../../src/tools/conversation/send-whatsapp-template-message';
import {
  getConversationAppId,
  getConversationService,
  setConversationRegion,
} from '../../../src/tools/conversation/utils/conversation-service-helper';
import { buildMessageBase } from '../../../src/tools/conversation/utils/send-message-builder';

jest.mock('@sinch/sdk-core/package.json', () => ({ version: '1.0.0' }), { virtual: true });
jest.mock('../../../src/tools/conversation/utils/conversation-service-helper');
jest.mock('../../../src/tools/conversation/utils/send-message-builder', () => ({
  ...jest.requireActual('../../../src/tools/conversation/utils/send-message-builder'),
  buildMessageBase: jest.fn(),
}));

const send = jest.fn().mockResolvedValue({ message_id: 'msg-1' });
const service = {
  messages: {
    sendTextMessage: send,
    sendMediaMessage: send,
    sendChoiceMessage: send,
    sendCardMessage: send,
    sendCarouselMessage: send,
    sendLocationMessage: send,
    sendTemplateMessage: send,
  },
};

const RECIPIENT = '+33612345678';
const common = { recipient: RECIPIENT, appId: undefined, sender: undefined, region: 'eu' };
const cases: [string, (args: never) => Promise<unknown>, Record<string, unknown>][] = [
  ['send-text-message', sendTextMessageHandler, { ...common, channel: ['SMS'], message: 'Hi' }],
  [
    'send-media-message',
    sendMediaMessageHandler,
    { ...common, channel: ['WHATSAPP'], url: 'https://example.com/a.jpg' },
  ],
  [
    'send-choice-message',
    sendChoiceMessageHandler,
    { ...common, channel: ['SMS'], text: 'Pick one', choiceContent: [{ title: 'Yes' }, { title: 'No' }] },
  ],
  [
    'send-card-message',
    sendCardMessageHandler,
    {
      ...common,
      channel: ['RCS'],
      title: 'Flavors',
      mediaUrl: 'https://example.com/flavor.jpg',
      choiceContent: [{ url: 'https://example.com/vanilla', title: 'Vanilla' }],
    },
  ],
  [
    'send-carousel-message',
    sendCarouselMessageHandler,
    {
      ...common,
      channel: ['RCS'],
      cards: [
        {
          title: 'Vanilla',
          mediaUrl: 'https://example.com/vanilla.jpg',
          choiceContent: [{ url: 'https://example.com/order/vanilla', title: 'Order' }],
        },
      ],
    },
  ],
  [
    'send-location-message',
    sendLocationMessageHandler,
    { ...common, channel: ['SMS'], location: { lat: 48.8566, long: 2.3522, title: 'Paris' } },
  ],
  [
    'send-template-message',
    sendTemplateMessageHandler,
    { ...common, channel: ['SMS'], templateId: 'tpl-1', parameters: {} },
  ],
  [
    'send-whatsapp-template-message',
    sendWhatsAppTemplateMessageHandler,
    { ...common, templateName: 'sandbox_marketing', templateLanguage: 'en', parameters: {} },
  ],
];

beforeEach(() => {
  jest.clearAllMocks();
  (getConversationAppId as jest.Mock).mockImplementation((id) => id ?? 'app-1');
  (getConversationService as jest.Mock).mockReturnValue(service);
  (setConversationRegion as jest.Mock).mockReturnValue('eu');
  (buildMessageBase as jest.Mock).mockResolvedValue({
    app_id: 'app-1',
    recipient: { identified_by: { channel_identities: [] } },
  });
});

describe('SandboxFlag', () => {
  const schema = z.object({ sandbox: SandboxFlag });

  it('defaults to false, accepts a boolean and rejects anything else', () => {
    expect(schema.parse({})).toEqual({ sandbox: false });
    expect(schema.parse({ sandbox: true })).toEqual({ sandbox: true });
    expect(schema.safeParse({ sandbox: 'yes' }).success).toBeFalse();
  });
});

describe('every send tool takes the sandbox flag', () => {
  it.each(cases)(
    '%s asks for a sandbox service and a sandbox request base when sandbox is true',
    async (name, handler, args) => {
      const result = (await handler({ ...args, sandbox: true } as never)) as { content: { text: string }[] };

      expect(JSON.parse(result.content[0].text)).toEqual({ success: true, message_id: 'msg-1' });
      expect(getConversationService).toHaveBeenCalledWith(name, { sandbox: true });
      const buildArgs = (buildMessageBase as jest.Mock).mock.calls[0];
      expect(buildArgs[2]).toBe(RECIPIENT);
      expect(buildArgs[5]).toEqual({ sandbox: true });
    },
  );

  it.each(cases)('%s stays out of the sandbox by default', async (name, handler, args) => {
    await handler(args as never);

    expect(getConversationService).toHaveBeenCalledWith(name, { sandbox: undefined });
    expect((buildMessageBase as jest.Mock).mock.calls[0][5]).toEqual({ sandbox: undefined });
  });
});
