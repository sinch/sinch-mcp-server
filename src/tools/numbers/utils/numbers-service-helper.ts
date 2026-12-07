import { AdditionalHeadersRequest, ApiFetchClient, buildHeader } from '@sinch/sdk-client';
import { NumbersService } from '@sinch/numbers';
import { getSinchAuthPlugin } from '../../../auth/sinch-api-credentials';
import { resolveSinchOAuthCredentials } from '../../../auth/resolve-sinch-oauth-credentials';
import { getSinchNumbersUrl } from '../../../sinch-api-hosts';
import { PromptResponse } from '../../../types';
import { formatUserAgent } from '../../../utils';
import { timedSdkFetchClient } from '../../../telemetry/sinch-api-metrics';
import { sdkLogger } from '../../../telemetry/sdk-logger';

export function getNumbersService(toolName: string): NumbersService | PromptResponse {
  const maybeCredentials = resolveSinchOAuthCredentials();
  if (maybeCredentials instanceof PromptResponse) {
    return maybeCredentials;
  }
  const { projectId } = maybeCredentials;

  const numbersService = new NumbersService({});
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
    'numbers',
  );
  // Remove the VersionRequest plugin, as we override the user-agent header
  fetcher.apiClientOptions.requestPlugins?.shift();
  fetcher.apiClientOptions.hostname = getSinchNumbersUrl();

  numbersService.lazyClient.apiFetchClient = fetcher;

  return numbersService;
}
