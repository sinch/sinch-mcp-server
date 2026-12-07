import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { registerTracedTool } from '../../telemetry/register-traced-tool';
import { Conversation } from '@sinch/conversation';
import { z } from 'zod';
import {
  getConversationAppId,
  getConversationService,
  setConversationRegion,
} from './utils/conversation-service-helper';
import { ConversationToolKey, getToolName, toolsConfig } from './utils/conversation-tools-helper';
import {
  Recipient,
  ConversationAppIdOverride,
  ConversationChannel,
  ConversationRegion,
  MessageSenderNumberOverride,
  SandboxFlag,
} from './prompt-schemas';
import { isPromptResponse, matchesAnyTag } from '../../utils';
import { buildMessageBase, formatSendError } from './utils/send-message-builder';
import { IPromptResponse, PromptResponse, Tags } from '../../types';

const locationSchema = z.object({
  lat: z.number().describe('Latitude of the location.'),
  long: z.number().describe('Longitude of the location.'),
  title: z.string().describe('Shown close to the button or link that leads to a map showing the location.'),
  label: z.string().optional().describe('Label or name for the position.'),
});

const LocationMessageSchema = {
  recipient: Recipient,
  location: locationSchema.describe('The latitude / longitude coordinates of the location to send.'),
  channel: ConversationChannel,
  appId: ConversationAppIdOverride,
  sender: MessageSenderNumberOverride,
  region: ConversationRegion,
  sandbox: SandboxFlag,
};

// The input type: `sandbox` has a default, so a caller may leave it out.
type LocationMessage = z.input<z.ZodObject<typeof LocationMessageSchema>>;

const TOOL_KEY: ConversationToolKey = 'sendLocationMessage';
const TOOL_NAME = getToolName(TOOL_KEY);

export const registerSendLocationMessage = (server: McpServer, tags: Tags[]) => {
  if (!matchesAnyTag(tags, toolsConfig[TOOL_KEY].tags)) {
    return;
  }

  registerTracedTool(
    server,
    TOOL_NAME,
    {
      description:
        'Send a location message from the latitude / longitude coordinates given in parameter to a contact on the specified channel. The contact can be a phone number in E.164 format, or the identifier for the specified channel.',
      inputSchema: LocationMessageSchema,
    },
    sendLocationMessageHandler,
  );
};

export const sendLocationMessageHandler = async ({
  recipient,
  channel,
  location,
  appId,
  sender,
  region,
  sandbox,
}: LocationMessage): Promise<IPromptResponse> => {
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

  const { lat: latitude, long: longitude, title } = location;

  try {
    const requestBase = await buildMessageBase(conversationService, conversationAppId, recipient, channel, sender, {
      sandbox,
    });
    const request: Conversation.SendLocationMessageRequestData<Conversation.IdentifiedBy> = {
      sendMessageRequestBody: {
        ...requestBase,
        message: {
          location_message: {
            coordinates: {
              longitude,
              latitude,
            },
            title,
          },
        },
      },
    };

    if (location.label) {
      request.sendMessageRequestBody.message.location_message.label = location.label;
    }

    const response = await conversationService.messages.sendLocationMessage(request);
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
