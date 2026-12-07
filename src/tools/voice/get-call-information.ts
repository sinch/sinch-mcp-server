import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { registerTracedTool } from '../../telemetry/register-traced-tool';
import { z } from 'zod';
import { getToolName, VoiceToolKey, voiceToolsConfig } from './utils/voice-tools-helper';
import { IPromptResponse, PromptResponse, Tags } from '../../types';
import { matchesAnyTag } from '../../utils';
import { runVoiceV2Handler } from './utils/voice-v2-handler-helper';
import { VoiceRegion } from './utils/voice-region';

const GetCallInformationSchema = {
  callId: z.string().trim().min(1).describe('The voice call ID (not a session ID)'),
  region: VoiceRegion,
};

type GetCallInformation = z.infer<z.ZodObject<typeof GetCallInformationSchema>>;

const TOOL_KEY: VoiceToolKey = 'getCallInformation';
const TOOL_NAME = getToolName(TOOL_KEY);

export const registerGetCallInformation = (server: McpServer, tags: Tags[]) => {
  if (!matchesAnyTag(tags, voiceToolsConfig[TOOL_KEY].tags)) {
    return;
  }

  registerTracedTool(
    server,
    TOOL_NAME,
    {
      description:
        'Get status and details for one voice call leg by call ID. A call is one leg within a session: use get-session-information first when you have the session ID returned by tts-callout or obtained from a batch. Do not use this to place a call or send an SMS.',
      inputSchema: GetCallInformationSchema,
    },
    getCallInformationHandler,
  );
};

export const getCallInformationHandler = async ({ callId, region }: GetCallInformation): Promise<IPromptResponse> =>
  runVoiceV2Handler(
    TOOL_NAME,
    async ({ voice }) => {
      const response = await voice.calls.get({ callId });

      return new PromptResponse(
        JSON.stringify({
          success: true,
          call_information: response,
        }),
      ).promptResponse;
    },
    { region, lookup: true },
  );
