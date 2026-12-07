import { Conversation, ConversationService } from '@sinch/conversation';
import { env } from '../../../env';
import { appendRegionHint } from './region-hint';

// Thrown when a requested channel is not configured on the Conversation API app
// (e.g. trying to send over RCS when no RCS sender is assigned to the app).
export class ChannelNotConfiguredError extends Error {
  constructor(requested: string[], configured: string[]) {
    const missing = requested.join(', ');
    const available = configured.length > 0 ? configured.join(', ') : 'none';
    super(
      `The requested channel(s) [${missing}] are not configured on this Conversation API app. ` +
        `Configured channels: [${available}]. Assign the channel to the app first ` +
        `(e.g. set-rcs-channel-on-app / set-sms-channel-on-app / set-whatsapp-channel-on-app), or send on a configured channel.`,
    );
    this.name = 'ChannelNotConfiguredError';
  }
}

export type SendOptions = {
  /** Send through the Messaging Sandbox: shared Sinch senders, verified recipients, no channel setup on the app. */
  sandbox?: boolean;
};

const SANDBOX_CHANNELS = new Set(['SMS', 'RCS', 'WHATSAPP']);

/** Thrown before any request when a sandbox send asks for a channel the sandbox does not have. */
export class SandboxChannelError extends Error {
  constructor(channels: string[]) {
    super(
      `The Messaging Sandbox supports SMS, RCS and WhatsApp, not [${channels.join(', ')}]. ` +
        'Send on one of those channels, or send without sandbox on a channel configured on the app.',
    );
    this.name = 'SandboxChannelError';
  }
}

const SANDBOX_HINT =
  'This was a sandbox send: the recipient must be a phone number verified on the account, the destination and ' +
  'the channel must be supported by the sandbox, WhatsApp accepts only the sandbox templates, and the daily cap ' +
  'and the credit must not be exhausted.';

// A ChannelNotConfiguredError (or a SandboxChannelError) is actionable on its own, so the region
// hint is omitted — it would be misleading (the region is not the problem).
export const formatSendError = (error: unknown, region: string, { sandbox = false }: SendOptions = {}): string => {
  if (error instanceof ChannelNotConfiguredError || error instanceof SandboxChannelError) {
    return error.message;
  }
  const message = appendRegionHint(error, region);
  return sandbox ? `${message} ${SANDBOX_HINT}` : message;
};

export const formatChannelRulesError = (errors: string[]): string => {
  const consequences = [
    errors.some((error) => error.startsWith('RCS:')) ? 'RCS would fail to deliver it or drop part of it' : undefined,
    errors.some((error) => error.startsWith('WhatsApp:')) ? 'WhatsApp would deliver it as plain text' : undefined,
  ].filter((consequence) => consequence !== undefined);

  return `The message was not sent because it breaks the rules of the channel: ${consequences.join(', and ')}. ${errors.join(' ')}`;
};

/**
 * The sandbox routes on shared Sinch senders, so the channels of the app are not looked at: one
 * identity per requested channel, and no SMS fallback.
 */
const sandboxChannelIdentities = (channel: string[], recipient: string): Conversation.ChannelRecipientIdentity[] => {
  const unsupported = channel.filter((c) => !SANDBOX_CHANNELS.has(c));
  if (unsupported.length > 0) {
    throw new SandboxChannelError(unsupported);
  }
  return channel.map((c) => ({ channel: c as Conversation.ConversationChannel, identity: recipient }));
};

export const buildMessageBase = async (
  conversationService: ConversationService,
  appId: string,
  recipient: string,
  channel: string[],
  sender?: string,
  { sandbox = false }: SendOptions = {},
): Promise<Omit<Conversation.SendMessageRequest<Conversation.IdentifiedBy>, 'message'>> => {
  const messageBase: Omit<Conversation.SendMessageRequest<Conversation.IdentifiedBy>, 'message' | 'recipient'> = {
    app_id: appId,
    processing_strategy: 'DISPATCH_ONLY',
  };

  const channelIdentities: Conversation.ChannelRecipientIdentity[] = sandbox
    ? sandboxChannelIdentities(channel, recipient)
    : await configuredChannelIdentities(conversationService, appId, recipient, channel);

  if (!sender) {
    sender = env.DEFAULT_SMS_ORIGINATOR;
  }
  if (sender) {
    messageBase.channel_properties = {
      SMS_SENDER: sender,
    };
  }

  return {
    ...messageBase,
    recipient: {
      identified_by: {
        channel_identities: channelIdentities,
      },
    },
  };
};

/** The identities of the requested channels that the app has configured, with the SMS fallback. */
const configuredChannelIdentities = async (
  conversationService: ConversationService,
  appId: string,
  recipient: string,
  channel: string[],
): Promise<Conversation.ChannelRecipientIdentity[]> => {
  const channelIdentities: Conversation.ChannelRecipientIdentity[] = [];
  const appConfiguration = await conversationService.app.get({ app_id: appId });
  const configuredChannels: string[] = appConfiguration.channel_credentials?.map((channel) => channel.channel) || [];
  for (let c of channel) {
    if (c === 'MMS' && !configuredChannels.includes('MMS')) {
      // Fallback to SMS if MMS is not configured (the downgrade is always allowed)
      c = 'SMS';
    } else if (!configuredChannels.includes(c)) {
      // Skip channels with no credential on the app; the Conversation API
      // applies its own fallback for them.
      continue;
    }
    channelIdentities.push({
      channel: c as Conversation.ConversationChannel,
      identity: recipient,
    });
  }

  if (channelIdentities.length === 0) {
    throw new ChannelNotConfiguredError(channel, configuredChannels);
  }

  addSMSFallback(appConfiguration, channel, recipient, channelIdentities);
  return channelIdentities;
};

const addSMSFallback = (
  appConfiguration: Conversation.AppResponse,
  channels: string[],
  recipient: string,
  channelIdentities: Conversation.ChannelRecipientIdentity[],
) => {
  if (channels.includes('RCS') || channels.includes('WHATSAPP')) {
    const smsChannel = channels.find((c) => c === 'SMS');
    if (!smsChannel && isSMSChannelConfigured(appConfiguration)) {
      channelIdentities.push({
        channel: 'SMS',
        identity: recipient,
      });
    }
  }
};

const isSMSChannelConfigured = (appConfiguration: Conversation.AppResponse): boolean => {
  if (appConfiguration.channel_credentials) {
    const smsChannel = appConfiguration.channel_credentials.find((channel) => channel.channel === 'SMS');
    return !!smsChannel;
  }
  return false;
};
