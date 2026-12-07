import { AdditionalHeadersRequest, ApiFetchClient, buildHeader, NumbersService, VoiceV2Service } from '@sinch/sdk-core';
import { getSinchAuthPlugin } from '../../../auth/sinch-api-credentials';
import { resolveSinchOAuthCredentials } from '../../../auth/resolve-sinch-oauth-credentials';
import { getSinchNumbersUrl, getSinchVoiceUrl } from '../../../sinch-api-hosts';
import { PromptResponse } from '../../../types';
import { formatUserAgent, isPromptResponse } from '../../../utils';
import { timedSdkFetchClient } from '../../../telemetry/sinch-api-metrics';
import { sdkLogger } from '../../../telemetry/sdk-logger';

export interface VoiceV2Client {
  voice: VoiceV2Service;
  numbers: NumbersService;
}

export const getVoiceV2Client = (toolName: string, region?: string): VoiceV2Client | PromptResponse => {
  const maybeCredentials = resolveSinchOAuthCredentials();
  if (isPromptResponse(maybeCredentials)) {
    return maybeCredentials;
  }
  const { projectId } = maybeCredentials;
  const authenticationPlugin = getSinchAuthPlugin(maybeCredentials);
  const additionalHeadersPlugin = new AdditionalHeadersRequest({
    headers: buildHeader('User-Agent', formatUserAgent(toolName, projectId)),
  });

  const voiceFetcher = timedSdkFetchClient(
    new ApiFetchClient({
      logger: sdkLogger,
      projectId,
      requestPlugins: [authenticationPlugin, additionalHeadersPlugin],
    }),
    'voice',
  );
  const numbersFetcher = timedSdkFetchClient(
    new ApiFetchClient({
      logger: sdkLogger,
      projectId,
      requestPlugins: [authenticationPlugin, additionalHeadersPlugin],
    }),
    'numbers',
  );

  // Remove the VersionRequest plugins, as we override the user-agent header.
  voiceFetcher.apiClientOptions.requestPlugins?.shift();
  numbersFetcher.apiClientOptions.requestPlugins?.shift();
  voiceFetcher.apiClientOptions.hostname = getSinchVoiceUrl(region);
  numbersFetcher.apiClientOptions.hostname = getSinchNumbersUrl();

  const voice = new VoiceV2Service({});
  voice.lazyClient.apiFetchClient = voiceFetcher;

  const numbers = new NumbersService({});
  numbers.lazyClient.apiFetchClient = numbersFetcher;

  return {
    voice,
    numbers,
  };
};
