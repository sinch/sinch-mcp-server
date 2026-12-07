import { ApiFetchClient, SupportedConversationRegion } from '@sinch/sdk-client';
import { ConversationService } from '@sinch/conversation';
import {
  getConversationService,
  getConversationAppId,
  resolveConversationRegionsToList,
  SANDBOX_HEADER,
  setConversationRegion,
  setTemplateRegion,
} from '../../../../src/tools/conversation/utils/conversation-service-helper';
import { ConversationRegion } from '../../../../src/tools/conversation/prompt-schemas';
import { PromptResponse } from '../../../../src/types';
import { formatUserAgent } from '../../../../src/utils';
import { mockEnv, resetMockEnv } from '../../../helpers/mock-env';

jest.mock(
  '@sinch/sdk-core/package.json',
  () => ({
    version: '1.0.0',
  }),
  { virtual: true },
);

describe('getConversationService / getConversationTemplateService', () => {
  const PROJECT_ID = 'test-project';
  const TOOL_NAME = 'dummy-tool';

  beforeEach(() => {
    resetMockEnv();
    mockEnv.PROJECT_ID = PROJECT_ID;
    mockEnv.KEY_ID = 'test-key-id';
    mockEnv.KEY_SECRET = 'test-secret';
  });

  test('returns a configured ConversationService from getConversationService', async () => {
    const service = getConversationService(TOOL_NAME) as ConversationService;
    setConversationRegion('us', service);
    const expectedHostname = 'https://us.conversation.api.sinch.com';
    const conversationFetchClient = service.lazyConversationClient.apiFetchClient;

    expect(conversationFetchClient).toBeInstanceOf(ApiFetchClient);
    expect(conversationFetchClient!.apiClientOptions.hostname).toBe(expectedHostname);
    expect(conversationFetchClient!.apiClientOptions.requestPlugins?.length).toBe(2);

    const userAgentPlugin = conversationFetchClient!.apiClientOptions.requestPlugins?.find(
      (plugin) => plugin.getName() === 'AdditionalHeadersRequest',
    );
    expect(userAgentPlugin).toBeDefined();
    const expectedUserAgent = formatUserAgent(TOOL_NAME, PROJECT_ID);
    expect((await (userAgentPlugin as any).additionalHeaders.headers)['User-Agent']).toBe(expectedUserAgent);
  });

  test('adds the sandbox header to the conversation requests only when asked to', async () => {
    const headersOf = async (
      service: ConversationService,
      client: 'lazyConversationClient' | 'lazyConversationTemplateClient',
    ) => {
      const plugin = service[client].apiFetchClient!.apiClientOptions.requestPlugins?.find(
        (candidate) => candidate.getName() === 'AdditionalHeadersRequest',
      );
      return (await (plugin as any).additionalHeaders.headers) as Record<string, string>;
    };

    const plain = getConversationService(TOOL_NAME) as ConversationService;
    expect(await headersOf(plain, 'lazyConversationClient')).not.toHaveProperty(SANDBOX_HEADER);

    const sandbox = getConversationService(TOOL_NAME, { sandbox: true }) as ConversationService;
    expect(await headersOf(sandbox, 'lazyConversationClient')).toEqual({
      'User-Agent': formatUserAgent(TOOL_NAME, PROJECT_ID),
      [SANDBOX_HEADER]: 'true',
    });
    expect(await headersOf(sandbox, 'lazyConversationTemplateClient')).not.toHaveProperty(SANDBOX_HEADER);
  });

  test('returns a configured ConversationService from getConversationTemplateService', async () => {
    const service = getConversationService(TOOL_NAME) as ConversationService;
    setTemplateRegion('us', service);
    const expectedHostname = 'https://us.template.api.sinch.com';
    const templateFetchClient = service.lazyConversationTemplateClient.apiFetchClient;

    expect(templateFetchClient).toBeInstanceOf(ApiFetchClient);
    expect(templateFetchClient!.apiClientOptions.hostname).toBe(expectedHostname);
    expect(templateFetchClient!.apiClientOptions.requestPlugins?.length).toBe(2);

    const userAgentPlugin = templateFetchClient!.apiClientOptions.requestPlugins?.find(
      (plugin) => plugin.getName() === 'AdditionalHeadersRequest',
    );
    expect(userAgentPlugin).toBeDefined();
    const expectedUserAgent = formatUserAgent(TOOL_NAME, PROJECT_ID);
    expect((await (userAgentPlugin as any).additionalHeaders.headers)['User-Agent']).toBe(expectedUserAgent);
  });

  test('setConversationRegion updates hostname to the given non-default region', () => {
    const service = getConversationService(TOOL_NAME) as ConversationService;
    setConversationRegion('eu', service);

    expect(service.lazyConversationClient.apiFetchClient!.apiClientOptions.hostname).toBe(
      'https://eu.conversation.api.sinch.com',
    );
  });

  test('setTemplateRegion updates hostname to the given non-default region', () => {
    const service = getConversationService(TOOL_NAME) as ConversationService;
    setTemplateRegion('eu', service);

    expect(service.lazyConversationTemplateClient.apiFetchClient!.apiClientOptions.hostname).toBe(
      'https://eu.template.api.sinch.com',
    );
  });

  test('fills the region into the SINCH_CONVERSATION_URL and SINCH_TEMPLATES_URL overrides', () => {
    mockEnv.SINCH_CONVERSATION_URL = 'https://{region}conversation.example.test';
    mockEnv.SINCH_TEMPLATES_URL = 'https://{region}template.example.test';
    const service = getConversationService(TOOL_NAME) as ConversationService;

    setConversationRegion('br', service);
    setTemplateRegion('eu', service);

    expect(service.lazyConversationClient.apiFetchClient!.apiClientOptions.hostname).toBe(
      'https://br.conversation.example.test',
    );
    expect(service.lazyConversationTemplateClient.apiFetchClient!.apiClientOptions.hostname).toBe(
      'https://eu.template.example.test',
    );
  });

  test('keeps a fixed SINCH_CONVERSATION_URL and SINCH_TEMPLATES_URL when the region changes', () => {
    mockEnv.SINCH_CONVERSATION_URL = 'https://api.eu1tst.conversation-api.example.test';
    mockEnv.SINCH_TEMPLATES_URL = 'https://api.eu1tst.template-store.example.test';
    const service = getConversationService(TOOL_NAME) as ConversationService;

    setConversationRegion('eu', service);
    setTemplateRegion('br', service);

    expect(service.lazyConversationClient.apiFetchClient!.apiClientOptions.hostname).toBe(
      'https://api.eu1tst.conversation-api.example.test',
    );
    expect(service.lazyConversationTemplateClient.apiFetchClient!.apiClientOptions.hostname).toBe(
      'https://api.eu1tst.template-store.example.test',
    );
  });

  test('resolveConversationRegionsToList returns every supported region', () => {
    expect(resolveConversationRegionsToList()).toEqual(Object.values(SupportedConversationRegion));
  });

  test('returns PromptResponse when env vars are missing', () => {
    mockEnv.PROJECT_ID = undefined;
    const result = getConversationService(TOOL_NAME);
    expect(result).toBeInstanceOf(PromptResponse);
    expect((result as PromptResponse).promptResponse.content[0].text).toContain(
      'Missing env vars: PROJECT_ID, KEY_ID, KEY_SECRET.',
    );
  });
});

describe('getConversationAppId', () => {
  beforeEach(() => {
    resetMockEnv();
  });

  test('returns appId when passed explicitly', () => {
    const result = getConversationAppId('explicit-id');
    expect(result).toBe('explicit-id');
  });

  test('returns appId from env when not passed', () => {
    mockEnv.CONVERSATION_APP_ID = 'env-id';
    const result = getConversationAppId(undefined);
    expect(result).toBe('env-id');
  });

  test('returns PromptResponse when no appId is provided or in env', () => {
    mockEnv.CONVERSATION_APP_ID = undefined;
    const result = getConversationAppId(undefined);
    expect(result).toBeInstanceOf(PromptResponse);
    expect((result as PromptResponse).promptResponse).toStrictEqual({
      role: 'assistant',
      content: [
        {
          type: 'text',
          text: 'The "CONVERSATION_APP_ID" is not set in the environment variables and the "appId" property is not provided.',
        },
      ],
      isError: true,
    });
  });
});

describe('region per call: no default region', () => {
  beforeEach(() => {
    resetMockEnv();
    mockEnv.PROJECT_ID = 'test-project';
    mockEnv.KEY_ID = 'test-key-id';
    mockEnv.KEY_SECRET = 'test-secret';
  });

  test('getConversationService sets no region host until the call picks one', () => {
    const service = getConversationService('dummy-tool') as ConversationService;

    expect(service.lazyConversationClient.apiFetchClient!.apiClientOptions.hostname).toBeUndefined();
    expect(service.lazyConversationTemplateClient.apiFetchClient!.apiClientOptions.hostname).toBeUndefined();
  });

  test.each(Object.values(SupportedConversationRegion))('setConversationRegion targets the %s host', (region) => {
    const service = getConversationService('dummy-tool') as ConversationService;

    expect(setConversationRegion(region, service)).toBe(region);
    expect(service.lazyConversationClient.apiFetchClient!.apiClientOptions.hostname).toBe(
      `https://${region}.conversation.api.sinch.com`,
    );
  });

  test('the region argument is required and limited to us, eu and br', () => {
    expect(ConversationRegion.safeParse(undefined).success).toBeFalse();
    expect(ConversationRegion.safeParse('').success).toBeFalse();
    expect(ConversationRegion.safeParse('ap').success).toBeFalse();
    expect(Object.values(SupportedConversationRegion).every((r) => ConversationRegion.safeParse(r).success)).toBeTrue();
  });
});
