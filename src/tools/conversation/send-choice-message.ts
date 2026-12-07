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
import { MAX_CHOICES, buildChoices, choiceMessage } from './utils/choice-builder';
import { RCS_BUTTON_LABEL_MAX_LENGTH, RCS_TEXT_MAX_LENGTH, rcsChoiceErrors } from './utils/rcs-rules';
import {
  WHATSAPP_BUTTON_LABEL_MAX_LENGTH,
  WHATSAPP_CARD_MAX_TEXT_CHOICES,
  WHATSAPP_CHOICE_MAX_TEXT_CHOICES,
  WHATSAPP_TEXT_MAX_LENGTH,
  whatsAppChoiceErrors,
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

const SendChoiceMessageSchema = {
  recipient: Recipient,
  choiceContent: z
    .array(choiceMessage)
    .max(MAX_CHOICES)
    .optional()
    .describe(
      `The buttons. RCS: up to ${MAX_CHOICES}, any type, each label up to ${RCS_BUTTON_LABEL_MAX_LENGTH} characters. ` +
        `WhatsApp: only text choices (up to ${WHATSAPP_CARD_MAX_TEXT_CHOICES} as buttons, ${WHATSAPP_CARD_MAX_TEXT_CHOICES + 1} to ${WHATSAPP_CHOICE_MAX_TEXT_CHOICES} as a list) or a single URL choice, ` +
        `each label up to ${WHATSAPP_BUTTON_LABEL_MAX_LENGTH} characters and unique.`,
    ),
  text: z
    .string()
    .min(1)
    .describe(
      `The text displayed above the buttons. RCS: up to ${RCS_TEXT_MAX_LENGTH} characters. ` +
        `WhatsApp: up to ${WHATSAPP_TEXT_MAX_LENGTH} characters. SMS: no limit.`,
    ),
  channel: ConversationChannel,
  appId: ConversationAppIdOverride,
  sender: MessageSenderNumberOverride,
  region: ConversationRegion,
  sandbox: SandboxFlag,
};

// The input type: `sandbox` has a default, so a caller may leave it out.
type SendChoiceMessage = z.input<z.ZodObject<typeof SendChoiceMessageSchema>>;

const TOOL_KEY: ConversationToolKey = 'sendChoiceMessage';
const TOOL_NAME = getToolName(TOOL_KEY);

export const registerSendChoiceMessage = (server: McpServer, tags: Tags[]) => {
  if (!matchesAnyTag(tags, toolsConfig[TOOL_KEY].tags)) {
    return;
  }

  registerTracedTool(
    server,
    TOOL_NAME,
    {
      description:
        'Send a choice message to the user. The choice message can contain up to 3 choices if not text or up to 10 message if text only. Each choice can be a call message (phone number + title to display next to it), a location message (latitude / longitude + title to display next to it), a text message or a URL message (the URL to click on + title to display next to it). The contact can be a phone number in E.164 format, or the identifier for the specified channel. To send the choices along a media, use the send-card-message tool instead.',
      inputSchema: SendChoiceMessageSchema,
    },
    sendChoiceMessageHandler,
  );
};

export const sendChoiceMessageHandler = async ({
  recipient,
  channel,
  choiceContent,
  text,
  appId,
  sender,
  region,
  sandbox,
}: SendChoiceMessage): Promise<IPromptResponse> => {
  const channelErrors = [
    ...(channel.includes('RCS') ? rcsChoiceErrors({ text, choiceContent }) : []),
    ...(channel.includes('WHATSAPP') ? whatsAppChoiceErrors({ text, choiceContent }) : []),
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

  const choices = buildChoices(choiceContent);

  try {
    const requestBase = await buildMessageBase(conversationService, conversationAppId, recipient, channel, sender, {
      sandbox,
    });
    const response = await conversationService.messages.sendChoiceMessage({
      sendMessageRequestBody: {
        ...requestBase,
        message: {
          choice_message: {
            choices,
            text_message: {
              text,
            },
          },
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
