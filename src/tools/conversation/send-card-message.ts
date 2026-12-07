import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { registerTracedTool } from '../../telemetry/register-traced-tool';
import { z } from 'zod';
import {
  getConversationAppId,
  getConversationService,
  setConversationRegion,
} from './utils/conversation-service-helper';
import { ConversationToolKey, getToolName, toolsConfig } from './utils/conversation-tools-helper';
import { buildMessageBase, formatChannelRulesError, formatSendError } from './utils/send-message-builder';
import { MAX_CHOICES, choiceMessage } from './utils/choice-builder';
import { buildCard, cardMediaUrl } from './utils/card-builder';
import {
  RCS_BUTTON_LABEL_MAX_LENGTH,
  RCS_CARD_MAX_CHOICES,
  RCS_DESCRIPTION_MAX_LENGTH,
  RCS_TITLE_MAX_LENGTH,
  rcsCardErrors,
} from './utils/rcs-rules';
import {
  WHATSAPP_BUTTON_LABEL_MAX_LENGTH,
  WHATSAPP_CARD_DESCRIPTION_MAX_LENGTH,
  WHATSAPP_CARD_MAX_TEXT_CHOICES,
  WHATSAPP_TEXT_MAX_LENGTH,
  whatsAppCardErrors,
} from './utils/whatsapp-rules';
import {
  Recipient,
  ConversationAppIdOverride,
  ConversationChannel,
  ConversationRegion,
  MessageSenderNumberOverride,
  SandboxFlag,
} from './prompt-schemas';
import { isPromptResponse, matchesAnyTag } from '../../utils';
import { IPromptResponse, PromptResponse, Tags } from '../../types';

export const SendCardMessageSchema = {
  recipient: Recipient,
  choiceContent: z
    .array(choiceMessage)
    .max(MAX_CHOICES)
    .optional()
    .describe(
      `The buttons on the card. RCS: up to ${RCS_CARD_MAX_CHOICES}, any type, each label up to ${RCS_BUTTON_LABEL_MAX_LENGTH} characters. ` +
        `WhatsApp: up to ${WHATSAPP_CARD_MAX_TEXT_CHOICES} text choices or a single URL choice, each label up to ${WHATSAPP_BUTTON_LABEL_MAX_LENGTH} characters and unique.`,
    ),
  title: z
    .string()
    .max(WHATSAPP_TEXT_MAX_LENGTH)
    .describe(
      `The title of the card, displayed above the description. RCS: up to ${RCS_TITLE_MAX_LENGTH} characters. WhatsApp: up to ${WHATSAPP_TEXT_MAX_LENGTH}.`,
    ),
  description: z
    .string()
    .max(RCS_DESCRIPTION_MAX_LENGTH)
    .optional()
    .describe(
      `The text displayed below the title. Put the long part of the content here. RCS: up to ${RCS_DESCRIPTION_MAX_LENGTH} characters. WhatsApp: up to ${WHATSAPP_CARD_DESCRIPTION_MAX_LENGTH}.`,
    ),
  mediaUrl: cardMediaUrl,
  channel: ConversationChannel,
  appId: ConversationAppIdOverride,
  sender: MessageSenderNumberOverride,
  region: ConversationRegion,
  sandbox: SandboxFlag,
};

// The input type: `sandbox` has a default, so a caller may leave it out.
type SendCardMessage = z.input<z.ZodObject<typeof SendCardMessageSchema>>;

const TOOL_KEY: ConversationToolKey = 'sendCardMessage';
const TOOL_NAME = getToolName(TOOL_KEY);

export const registerSendCardMessage = (server: McpServer, tags: Tags[]) => {
  if (!matchesAnyTag(tags, toolsConfig[TOOL_KEY].tags)) {
    return;
  }

  registerTracedTool(
    server,
    TOOL_NAME,
    {
      description:
        'Send a card message to the user: a media with a title, an optional description and an optional list of choices. Each choice can be a call message (phone number + title to display next to it), a location message (latitude / longitude + title to display next to it), a text message or a URL message (the URL to click on + title to display next to it). The contact can be a phone number in E.164 format, or the identifier for the specified channel. To send choices without a media, use the send-choice-message tool instead.',
      inputSchema: SendCardMessageSchema,
    },
    sendCardMessageHandler,
  );
};

export const sendCardMessageHandler = async ({
  recipient,
  channel,
  choiceContent,
  title,
  description,
  mediaUrl,
  appId,
  sender,
  region,
  sandbox,
}: SendCardMessage): Promise<IPromptResponse> => {
  const channelErrors = [
    ...(channel.includes('RCS') ? rcsCardErrors({ title, choiceContent }) : []),
    ...(channel.includes('WHATSAPP') ? whatsAppCardErrors({ description, choiceContent }) : []),
  ];
  if (channelErrors.length > 0) {
    return new PromptResponse(JSON.stringify({ success: false, error: formatChannelRulesError(channelErrors) }))
      .promptResponse;
  }

  const maybeAppId = getConversationAppId(appId);
  if (isPromptResponse(maybeAppId)) {
    return maybeAppId.promptResponse;
  }
  const conversationAppId = maybeAppId;

  const maybeService = getConversationService(TOOL_NAME, { sandbox });
  if (isPromptResponse(maybeService)) {
    return maybeService.promptResponse;
  }
  const conversationService = maybeService;
  const usedRegion = setConversationRegion(region, conversationService);

  const card = buildCard({ title, description, mediaUrl, choiceContent });

  try {
    const requestBase = await buildMessageBase(conversationService, conversationAppId, recipient, channel, sender, {
      sandbox,
    });
    const response = await conversationService.messages.sendCardMessage({
      sendMessageRequestBody: {
        ...requestBase,
        message: {
          card_message: card,
        },
      },
    });
    return new PromptResponse(
      JSON.stringify({
        success: true,
        message_id: response.message_id,
      }),
    ).promptResponse;
  } catch (error) {
    return new PromptResponse(
      JSON.stringify({
        success: false,
        error: formatSendError(error, usedRegion, { sandbox }),
      }),
    ).promptResponse;
  }
};
