import {
  AdditionalHeadersRequest,
  ApiFetchClient,
  DEFAULT_VOICE_V2_HOSTNAME,
  NUMBERS_HOSTNAME,
  Oauth2TokenRequest,
} from '@sinch/sdk-core';
import { clearOauthTokenCacheForTests } from '../../../../src/auth/oauth-token-cache';
import { sdkLogger } from '../../../../src/telemetry/sdk-logger';
import { PromptResponse } from '../../../../src/types';
import { formatUserAgent } from '../../../../src/utils';
import { getVoiceV2Client, VoiceV2Client } from '../../../../src/tools/voice/utils/voice-v2-client';
import { mockEnv, resetMockEnv } from '../../../helpers/mock-env';

describe('getVoiceV2Client', () => {
  const PROJECT_ID = 'test-project';
  const TOOL_NAME = 'tts-callout';

  beforeEach(() => {
    resetMockEnv();
    clearOauthTokenCacheForTests();
    mockEnv.PROJECT_ID = PROJECT_ID;
    mockEnv.KEY_ID = 'test-key-id';
    mockEnv.KEY_SECRET = 'test-secret';
  });

  it('configures Voice and Numbers with shared OAuth and the MCP user-agent', async () => {
    const client = getVoiceV2Client(TOOL_NAME) as VoiceV2Client;
    const voiceFetcher = client.voice.lazyClient.apiFetchClient;
    const numbersFetcher = client.numbers.lazyClient.apiFetchClient;

    expect(voiceFetcher).toBeInstanceOf(ApiFetchClient);
    expect(numbersFetcher).toBeInstanceOf(ApiFetchClient);
    expect(voiceFetcher!.apiClientOptions.hostname).toBe(DEFAULT_VOICE_V2_HOSTNAME);
    expect(numbersFetcher!.apiClientOptions.hostname).toBe(NUMBERS_HOSTNAME);
    // The SDK wraps the logger it is given; without one it would log to the console, i.e. stdout.
    for (const fetcher of [voiceFetcher, numbersFetcher]) {
      expect((fetcher!.apiClientOptions.logger as unknown as { baseLogger: unknown }).baseLogger).toBe(sdkLogger);
    }

    const voiceOauth = voiceFetcher!.apiClientOptions.requestPlugins?.find(
      (plugin) => plugin instanceof Oauth2TokenRequest,
    );
    const numbersOauth = numbersFetcher!.apiClientOptions.requestPlugins?.find(
      (plugin) => plugin instanceof Oauth2TokenRequest,
    );
    expect(voiceOauth).toBeDefined();
    expect(numbersOauth).toBe(voiceOauth);

    const userAgentPlugin = voiceFetcher!.apiClientOptions.requestPlugins?.find(
      (plugin) => plugin instanceof AdditionalHeadersRequest,
    );
    expect(userAgentPlugin).toBeDefined();
    expect((await (userAgentPlugin as any).additionalHeaders.headers)['User-Agent']).toBe(
      formatUserAgent(TOOL_NAME, PROJECT_ID),
    );
  });

  it('uses SINCH_VOICE_URL and SINCH_NUMBERS_URL when set', () => {
    mockEnv.SINCH_VOICE_URL = 'https://voice.example.test';
    mockEnv.SINCH_NUMBERS_URL = 'https://numbers.example.test';

    const client = getVoiceV2Client(TOOL_NAME) as VoiceV2Client;

    expect(client.voice.lazyClient.apiFetchClient!.apiClientOptions.hostname).toBe('https://voice.example.test');
    expect(client.numbers.lazyClient.apiFetchClient!.apiClientOptions.hostname).toBe('https://numbers.example.test');
  });

  it('points the Voice client at the regional host when a region is given, Numbers unchanged', () => {
    const client = getVoiceV2Client(TOOL_NAME, 'eu1') as VoiceV2Client;

    expect(client.voice.lazyClient.apiFetchClient!.apiClientOptions.hostname).toBe('https://eu1.voice.api.sinch.com');
    expect(client.numbers.lazyClient.apiFetchClient!.apiClientOptions.hostname).toBe(NUMBERS_HOSTNAME);
  });

  it('fills a {region} placeholder in SINCH_VOICE_URL with the region', () => {
    mockEnv.SINCH_VOICE_URL = 'https://{region}voice.example.test';

    expect(
      (getVoiceV2Client(TOOL_NAME, 'us1') as VoiceV2Client).voice.lazyClient.apiFetchClient!.apiClientOptions.hostname,
    ).toBe('https://us1.voice.example.test');
    expect(
      (getVoiceV2Client(TOOL_NAME) as VoiceV2Client).voice.lazyClient.apiFetchClient!.apiClientOptions.hostname,
    ).toBe('https://voice.example.test');
  });

  it('reuses the cached OAuth plugin across client instances', () => {
    const first = getVoiceV2Client(TOOL_NAME) as VoiceV2Client;
    const second = getVoiceV2Client(TOOL_NAME) as VoiceV2Client;

    const firstOauth = first.voice.lazyClient.apiFetchClient!.apiClientOptions.requestPlugins?.find(
      (plugin) => plugin instanceof Oauth2TokenRequest,
    );
    const secondOauth = second.voice.lazyClient.apiFetchClient!.apiClientOptions.requestPlugins?.find(
      (plugin) => plugin instanceof Oauth2TokenRequest,
    );

    expect(secondOauth).toBe(firstOauth);
  });

  it('returns a prompt response when credentials are missing', () => {
    mockEnv.PROJECT_ID = undefined;

    const result = getVoiceV2Client(TOOL_NAME);

    expect(result).toBeInstanceOf(PromptResponse);
  });
});
