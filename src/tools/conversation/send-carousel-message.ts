import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { registerTracedTool } from '../../telemetry/register-traced-tool';
import { z } from 'zod';
import { Conversation } from '@sinch/conversation';
import {
  getConversationAppId,
  getConversationService,
  setConversationRegion,
} from './utils/conversation-service-helper';
import { ConversationToolKey, getToolName, toolsConfig } from './utils/conversation-tools-helper';
import { buildMessageBase, formatChannelRulesError, formatSendError } from './utils/send-message-builder';
import { MAX_CHOICES, buildChoices, choiceMessage } from './utils/choice-builder';
import { buildCard, cardMediaUrl } from './utils/card-builder';
import {
  RCS_BUTTON_LABEL_MAX_LENGTH,
  RCS_CARD_MAX_CHOICES,
  RCS_DESCRIPTION_MAX_LENGTH,
  RCS_TITLE_MAX_LENGTH,
  rcsCarouselErrors,
} from './utils/rcs-rules';
import {
  WHATSAPP_BUTTON_LABEL_MAX_LENGTH,
  WHATSAPP_CAROUSEL_MIN_CARDS,
  WHATSAPP_CAROUSEL_TITLE_MAX_LENGTH,
  WHATSAPP_TEXT_MAX_LENGTH,
  whatsAppCarouselErrors,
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

// @sinch/conversation does not declare message_properties on the carousel yet, but WhatsApp needs body_text.
type CarouselMessageItem = Conversation.CarouselMessageItem & {
  message_properties?: { body_text?: string };
};

const CAROUSEL_MAX_CARDS = 10;
const CAROUSEL_MAX_CHOICES = 3;
const METADATA_MAX_LENGTH = 1024;

const carouselCard = z.object({
  title: z
    .string()
    .max(RCS_TITLE_MAX_LENGTH)
    .describe(
      `The title of the card, displayed above the description. RCS: up to ${RCS_TITLE_MAX_LENGTH} characters. ` +
        `WhatsApp: up to ${WHATSAPP_CAROUSEL_TITLE_MAX_LENGTH}, and either every card has a title or none.`,
    ),
  description: z
    .string()
    .max(RCS_DESCRIPTION_MAX_LENGTH)
    .optional()
    .describe(
      `The text displayed below the title. RCS: up to ${RCS_DESCRIPTION_MAX_LENGTH} characters. WhatsApp: not supported.`,
    ),
  mediaUrl: cardMediaUrl,
  thumbnailUrl: z
    .string()
    .optional()
    .describe(
      'The URL of a preview image for the media, used when the channel supports it, for example the still frame of a video',
    ),
  height: z
    .enum(['SHORT', 'MEDIUM', 'TALL'])
    .optional()
    .describe('The height of the media on the card. Used on RCS, ignored on WhatsApp.'),
  choiceContent: z
    .array(choiceMessage)
    .max(MAX_CHOICES)
    .optional()
    .describe(
      `The buttons on this card. RCS: up to ${RCS_CARD_MAX_CHOICES}, any type, each label up to ${RCS_BUTTON_LABEL_MAX_LENGTH} characters. ` +
        'WhatsApp: every card needs the same style, either the same number of text choices or a single URL choice; ' +
        `labels up to ${WHATSAPP_BUTTON_LABEL_MAX_LENGTH} characters and unique within the card.`,
    ),
});

export const SendCarouselMessageSchema = {
  recipient: Recipient,
  cards: z
    .array(carouselCard)
    .min(1)
    .max(CAROUSEL_MAX_CARDS)
    .describe(
      `The swipeable cards. RCS: 1 to ${CAROUSEL_MAX_CARDS}. ` +
        `WhatsApp: ${WHATSAPP_CAROUSEL_MIN_CARDS} to ${CAROUSEL_MAX_CARDS}, all with an image or all with a video.`,
    ),
  carouselChoices: z
    .array(choiceMessage)
    .max(CAROUSEL_MAX_CHOICES)
    .optional()
    .describe(
      `The choices displayed below the carousel. RCS: up to ${CAROUSEL_MAX_CHOICES}, each label up to ${RCS_BUTTON_LABEL_MAX_LENGTH} characters. WhatsApp: not supported.`,
    ),
  bodyText: z
    .string()
    .max(WHATSAPP_TEXT_MAX_LENGTH)
    .optional()
    .describe(
      `The text displayed above the cards. RCS: ignored. WhatsApp: required, up to ${WHATSAPP_TEXT_MAX_LENGTH} characters.`,
    ),
  metadata: z
    .string()
    .max(METADATA_MAX_LENGTH)
    .optional()
    .describe(
      `Metadata attached to the message and returned in the delivery receipt, for example a campaign name. Up to ${METADATA_MAX_LENGTH} characters.`,
    ),
  channel: ConversationChannel,
  appId: ConversationAppIdOverride,
  sender: MessageSenderNumberOverride,
  region: ConversationRegion,
  sandbox: SandboxFlag,
};

// The input type: `sandbox` has a default, so a caller may leave it out.
type SendCarouselMessage = z.input<z.ZodObject<typeof SendCarouselMessageSchema>>;

const TOOL_KEY: ConversationToolKey = 'sendCarouselMessage';
const TOOL_NAME = getToolName(TOOL_KEY);

export const registerSendCarouselMessage = (server: McpServer, tags: Tags[]) => {
  if (!matchesAnyTag(tags, toolsConfig[TOOL_KEY].tags)) {
    return;
  }

  registerTracedTool(
    server,
    TOOL_NAME,
    {
      description:
        'Send a carousel message to the user: a list of swipeable cards, each one with a media, a title, an optional description and an optional list of choices. The carousel itself can carry its own choices, displayed below the cards. Each choice can be a call message (phone number + title to display next to it), a location message (latitude / longitude + title to display next to it), a text message or a URL message (the URL to click on + title to display next to it). The contact can be a phone number in E.164 format, or the identifier for the specified channel. To send a single card, use the send-card-message tool instead.',
      inputSchema: SendCarouselMessageSchema,
    },
    sendCarouselMessageHandler,
  );
};

export const sendCarouselMessageHandler = async ({
  recipient,
  channel,
  cards,
  carouselChoices,
  bodyText,
  metadata,
  appId,
  sender,
  region,
  sandbox,
}: SendCarouselMessage): Promise<IPromptResponse> => {
  const channelErrors = [
    ...(channel.includes('RCS') ? rcsCarouselErrors({ cards, carouselChoices }) : []),
    ...(channel.includes('WHATSAPP') ? whatsAppCarouselErrors({ bodyText, cards, carouselChoices }) : []),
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

  const carousel: CarouselMessageItem = {
    cards: cards.map(buildCard),
    choices: buildChoices(carouselChoices),
    message_properties: bodyText ? { body_text: bodyText } : undefined,
  };

  try {
    const requestBase = await buildMessageBase(conversationService, conversationAppId, recipient, channel, sender, {
      sandbox,
    });
    const response = await conversationService.messages.sendCarouselMessage({
      sendMessageRequestBody: {
        ...requestBase,
        message_metadata: metadata,
        message: {
          carousel_message: carousel,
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
