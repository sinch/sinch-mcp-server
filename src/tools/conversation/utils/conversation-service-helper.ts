import {
  AdditionalHeadersRequest,
  ApiFetchClient,
  buildHeader,
  formatRegionalizedHostname,
  SupportedConversationRegion,
} from '@sinch/sdk-client';
import { ConversationService } from '@sinch/conversation';
import { getSinchAuthPlugin } from '../../../auth/sinch-api-credentials';
import { resolveSinchOAuthCredentials } from '../../../auth/resolve-sinch-oauth-credentials';
import { env } from '../../../env';
import { getSinchConversationTemplatesUrl, getSinchConversationUrl } from '../../../sinch-api-hosts';
import { PromptResponse } from '../../../types';
import { formatUserAgent } from '../../../utils';
import { timedSdkFetchClient } from '../../../telemetry/sinch-api-metrics';

export const resolveConversationRegionsToList = (): string[] => {
  return Object.values(SupportedConversationRegion);
};

export const getConversationService = (toolName: string): ConversationService | PromptResponse => {
  const maybeCredentials = resolveSinchOAuthCredentials();
  if (maybeCredentials instanceof PromptResponse) {
    return maybeCredentials;
  }
  const { projectId } = maybeCredentials;

  const conversationService = new ConversationService({});
  const authenticationPlugin = getSinchAuthPlugin(maybeCredentials);
  const additionalHeadersPlugin = new AdditionalHeadersRequest({
    headers: buildHeader('User-Agent', formatUserAgent(toolName, projectId)),
  });

  const fetcher = timedSdkFetchClient(
    new ApiFetchClient({
      projectId,
      requestPlugins: [authenticationPlugin, additionalHeadersPlugin],
    }),
    'conversation',
  );
  const templateFetcher = timedSdkFetchClient(
    new ApiFetchClient({
      projectId,
      requestPlugins: [authenticationPlugin, additionalHeadersPlugin],
    }),
    'conversation',
  );

  // Remove the VersionRequest plugin, as we override the user-agent header
  fetcher.apiClientOptions.requestPlugins?.shift();
  templateFetcher.apiClientOptions.requestPlugins?.shift();

  // No default region: the hostnames are set per call by setConversationRegion / setTemplateRegion,
  // from the region argument every conversation tool requires.

  conversationService.lazyConversationClient.apiFetchClient = fetcher;
  conversationService.lazyConversationTemplateClient.apiFetchClient = templateFetcher;

  return conversationService;
};

export const getConversationAppId = (appId: string | undefined): string | PromptResponse => {
  if (!appId) {
    appId = env.CONVERSATION_APP_ID;
    if (!appId) {
      return new PromptResponse(
        'The "CONVERSATION_APP_ID" is not set in the environment variables and the "appId" property is not provided.',
        { isError: true },
      );
    }
  }
  return appId;
};

export const setConversationRegion = (region: string, conversationService: ConversationService) => {
  conversationService.lazyConversationClient.sharedConfig.conversationRegion = region;
  conversationService.lazyConversationClient.apiFetchClient!.apiClientOptions.hostname = formatRegionalizedHostname(
    getSinchConversationUrl(),
    `${region}.`,
  );
  return region;
};

export const setTemplateRegion = (region: string, conversationService: ConversationService) => {
  conversationService.lazyConversationTemplateClient.sharedConfig.conversationRegion = region;
  conversationService.lazyConversationTemplateClient.apiFetchClient!.apiClientOptions.hostname =
    formatRegionalizedHostname(getSinchConversationTemplatesUrl(), `${region}.`);
  return region;
};
