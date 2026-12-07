import {
  buildMessageBase,
  ChannelNotConfiguredError,
  formatChannelRulesError,
  formatSendError,
  SandboxChannelError,
} from '../../../../src/tools/conversation/utils/send-message-builder';
import { Conversation } from '@sinch/conversation';
import { mockEnv, resetMockEnv } from '../../../helpers/mock-env';

const mockGetApp = jest.fn();

const mockConversationService = {
  app: {
    get: mockGetApp,
  },
};

const baseAppConfig = {
  channel_credentials: [{ channel: 'WHATSAPP' }, { channel: 'SMS' }],
} as Conversation.AppResponse;

beforeEach(() => {
  jest.clearAllMocks();
  resetMockEnv();
  mockEnv.DEFAULT_SMS_ORIGINATOR = '+12014444333';
});

test('buildMessageBase sets correct base structure and adds SMS fallback when needed', async () => {
  mockGetApp.mockResolvedValue(baseAppConfig);

  const result = await buildMessageBase(mockConversationService as any, 'my-app-id', '+1234567890', ['WHATSAPP']);

  expect(result).toMatchObject({
    app_id: 'my-app-id',
    processing_strategy: 'DISPATCH_ONLY',
    channel_properties: {
      SMS_SENDER: '+12014444333',
    },
    recipient: {
      identified_by: {
        channel_identities: [
          { channel: 'WHATSAPP', identity: '+1234567890' },
          { channel: 'SMS', identity: '+1234567890' }, // fallback
        ],
      },
    },
  });
});

test('MMS fallback switches to SMS when MMS is not configured', async () => {
  mockGetApp.mockResolvedValue({ channel_credentials: [] });

  const result = await buildMessageBase(mockConversationService as any, 'my-app-id', '+1234567890', ['MMS']);

  expect(result.recipient.identified_by.channel_identities[0].channel).toBe('SMS');
});

test('throws ChannelNotConfiguredError when a requested channel is not configured on the app', async () => {
  mockGetApp.mockResolvedValue({ channel_credentials: [{ channel: 'SMS' }] });

  await expect(buildMessageBase(mockConversationService as any, 'my-app-id', '+1234567890', ['RCS'])).rejects.toThrow(
    new ChannelNotConfiguredError(['RCS'], ['SMS']),
  );
});

test('does not throw when at least one requested channel is configured (RCS+SMS, only SMS configured)', async () => {
  mockGetApp.mockResolvedValue({ channel_credentials: [{ channel: 'SMS' }] });

  const result = await buildMessageBase(mockConversationService as any, 'my-app-id', '+1234567890', ['RCS', 'SMS']);

  const channels = result.recipient.identified_by.channel_identities.map((ci) => ci.channel);
  expect(channels).toEqual(['SMS']);
});

test('No SMS fallback is added if already included', async () => {
  mockGetApp.mockResolvedValue(baseAppConfig);

  const result = await buildMessageBase(mockConversationService as any, 'my-app-id', '+1234567890', [
    'WHATSAPP',
    'SMS',
  ]);

  const channels = result.recipient.identified_by.channel_identities.map((ci) => ci.channel);
  const smsCount = channels.filter((c) => c === 'SMS').length;

  expect(smsCount).toBe(1); // only once
});

test('Does not set channel_properties if sender is undefined and env var is missing', async () => {
  mockEnv.DEFAULT_SMS_ORIGINATOR = undefined;
  mockGetApp.mockResolvedValue(baseAppConfig);

  const result = await buildMessageBase(mockConversationService as any, 'my-app-id', '+1234567890', ['SMS']);

  expect(result.channel_properties).toBeUndefined();
});

test('formatChannelRulesError names only the channel that has errors', () => {
  expect(formatChannelRulesError(['RCS: the title must be at most 200 characters.'])).toBe(
    'The message was not sent because it breaks the rules of the channel: RCS would fail to deliver it or drop part of it. RCS: the title must be at most 200 characters.',
  );

  expect(formatChannelRulesError(['WhatsApp: bodyText is required.'])).toBe(
    'The message was not sent because it breaks the rules of the channel: WhatsApp would deliver it as plain text. WhatsApp: bodyText is required.',
  );
});

test('formatChannelRulesError names both channels when both have errors', () => {
  expect(
    formatChannelRulesError([
      'RCS: the title must be at most 200 characters.',
      'WhatsApp: the description must be at most 60 characters.',
    ]),
  ).toBe(
    'The message was not sent because it breaks the rules of the channel: RCS would fail to deliver it or drop part of it, and WhatsApp would deliver it as plain text. RCS: the title must be at most 200 characters. WhatsApp: the description must be at most 60 characters.',
  );
});

describe('sandbox sends', () => {
  test('do not look at the app and address every requested channel, without the SMS fallback', async () => {
    const result = await buildMessageBase(
      mockConversationService as any,
      'my-app-id',
      '+1234567890',
      ['RCS', 'WHATSAPP'],
      'My brand',
      { sandbox: true },
    );

    expect(mockGetApp).not.toHaveBeenCalled();
    expect(result).toEqual({
      app_id: 'my-app-id',
      processing_strategy: 'DISPATCH_ONLY',
      channel_properties: { SMS_SENDER: 'My brand' },
      recipient: {
        identified_by: {
          channel_identities: [
            { channel: 'RCS', identity: '+1234567890' },
            { channel: 'WHATSAPP', identity: '+1234567890' },
          ],
        },
      },
    });
  });

  test('refuse a channel the sandbox does not have, before any request', async () => {
    await expect(
      buildMessageBase(mockConversationService as any, 'my-app-id', '+1234567890', ['MMS', 'SMS'], undefined, {
        sandbox: true,
      }),
    ).rejects.toThrow(SandboxChannelError);
    expect(mockGetApp).not.toHaveBeenCalled();
  });

  test('a sandbox send error carries the sandbox hint after the region hint', () => {
    const message = formatSendError(new Error('Recipient not verified'), 'eu', { sandbox: true });

    expect(message).toContain('Recipient not verified');
    expect(message).toContain('Current region: eu');
    expect(message).toContain('verified on the account');
    expect(formatSendError(new Error('boom'), 'eu')).not.toContain('verified on the account');
    expect(formatSendError(new SandboxChannelError(['MMS']), 'eu', { sandbox: true })).not.toContain('Current region');
  });
});
