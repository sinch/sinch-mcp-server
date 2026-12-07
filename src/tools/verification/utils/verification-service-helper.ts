import { PromptResponse } from '../../../types';
import { env } from '../../../env';
import {
  AdditionalHeadersRequest,
  ApiFetchClient,
  buildHeader,
  XTimestampRequest,
  SigningRequest,
} from '@sinch/sdk-client';
import { VerificationService } from '@sinch/verification';
import { getSinchVerificationUrl } from '../../../sinch-api-hosts';
import { formatUserAgent } from '../../../utils';
import { timedSdkFetchClient } from '../../../telemetry/sinch-api-metrics';
import { sdkLogger } from '../../../telemetry/sdk-logger';

export const getVerificationService = (toolName: string): VerificationService | PromptResponse => {
  const applicationKey = env.APPLICATION_KEY;
  const applicationSecret = env.APPLICATION_SECRET;

  if (!applicationKey && !applicationSecret) {
    return new PromptResponse('Missing environment variables: "APPLICATION_KEY" and "APPLICATION_SECRET".', {
      isError: true,
    });
  }
  if (!applicationKey) {
    return new PromptResponse('Missing environment variable: "APPLICATION_KEY".', { isError: true });
  }
  if (!applicationSecret) {
    return new PromptResponse('Missing environment variable: "APPLICATION_SECRET".', { isError: true });
  }

  const verificationService = new VerificationService({});
  const fetcher = timedSdkFetchClient(
    new ApiFetchClient({
      logger: sdkLogger,
      requestPlugins: [
        new XTimestampRequest(),
        new SigningRequest(applicationKey, applicationSecret),
        new AdditionalHeadersRequest({
          headers: buildHeader('User-Agent', formatUserAgent(toolName, applicationKey)),
        }),
      ],
    }),
    'verification',
  );
  // Remove the VersionRequest plugin, as we override the user-agent header
  fetcher.apiClientOptions.requestPlugins?.shift();
  fetcher.apiClientOptions.hostname = getSinchVerificationUrl();

  verificationService.lazyClient.apiFetchClient = fetcher;

  return verificationService;
};
