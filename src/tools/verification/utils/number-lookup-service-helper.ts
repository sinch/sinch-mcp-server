import { AdditionalHeadersRequest, ApiFetchClient, buildHeader } from '@sinch/sdk-client';
import { NumberLookupService } from '@sinch/number-lookup';
import { getSinchAuthPlugin } from '../../../auth/sinch-api-credentials';
import { resolveSinchOAuthCredentials } from '../../../auth/resolve-sinch-oauth-credentials';
import { getSinchNumberLookupUrl } from '../../../sinch-api-hosts';
import { PromptResponse } from '../../../types';
import { formatUserAgent } from '../../../utils';
import { timedSdkFetchClient } from '../../../telemetry/sinch-api-metrics';
import { sdkLogger } from '../../../telemetry/sdk-logger';

export function getNumberLookupService(toolName: string): NumberLookupService | PromptResponse {
  const maybeCredentials = resolveSinchOAuthCredentials();
  if (maybeCredentials instanceof PromptResponse) {
    return maybeCredentials;
  }
  const { projectId } = maybeCredentials;

  const numberLookupService = new NumberLookupService({});
  const fetcher = timedSdkFetchClient(
    new ApiFetchClient({
      logger: sdkLogger,
      projectId,
      requestPlugins: [
        getSinchAuthPlugin(maybeCredentials),
        new AdditionalHeadersRequest({
          headers: buildHeader('User-Agent', formatUserAgent(toolName, projectId)),
        }),
      ],
    }),
    'number_lookup',
  );
  // Remove the VersionRequest plugin, as we override the user-agent header
  fetcher.apiClientOptions.requestPlugins?.shift();
  fetcher.apiClientOptions.hostname = getSinchNumberLookupUrl();

  numberLookupService.lazyClient.apiFetchClient = fetcher;

  return numberLookupService;
}
