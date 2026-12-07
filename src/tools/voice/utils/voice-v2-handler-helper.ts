import { IPromptResponse, PromptResponse } from '../../../types';
import { isPromptResponse } from '../../../utils';
import { isSinchVoiceUrlRegionalized } from '../../../sinch-api-hosts';
import { otherVoiceRegionsHint } from './voice-region';
import { getVoiceV2Client, VoiceV2Client } from './voice-v2-client';

export type VoiceV2HandlerOptions = {
  /** Routing region of the Voice API v2 endpoint; the global endpoint when absent. */
  region?: string;
  /** A lookup of an existing call, session or batch: a 404 may only mean another region holds it. */
  lookup?: boolean;
};

const NOT_FOUND = 404;

const isNotFound = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && (error as { statusCode?: unknown }).statusCode === NOT_FOUND;

export const runVoiceV2Handler = async (
  toolName: string,
  fn: (client: VoiceV2Client) => Promise<IPromptResponse>,
  { region, lookup }: VoiceV2HandlerOptions = {},
): Promise<IPromptResponse> => {
  const maybeClient = getVoiceV2Client(toolName, region);
  if (isPromptResponse(maybeClient)) {
    return maybeClient.promptResponse;
  }

  try {
    return await fn(maybeClient);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return new PromptResponse(
      JSON.stringify({
        success: false,
        error:
          lookup && isNotFound(error) && isSinchVoiceUrlRegionalized()
            ? `${message} ${otherVoiceRegionsHint(region)}`
            : message,
      }),
    ).promptResponse;
  }
};
