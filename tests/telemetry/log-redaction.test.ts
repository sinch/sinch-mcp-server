import { logger } from '../../src/telemetry/logger';
import { formatAppResponse } from '../../src/tools/conversation/utils/format-app-response';
import { formatWebhook } from '../../src/tools/conversation/utils/format-webhook-response';
import { resetMockEnv } from '../helpers/mock-env';

const FAKE_KEY_SECRET = 'FAKE_KEY_SECRET_123';
const FAKE_CREDENTIALS_BLOB = Buffer.from(`fake-project:fake-key-id:${FAKE_KEY_SECRET}`).toString('base64');
const FAKE_JWT = 'eyJhbGciOiJSUzI1NiJ9.eyJmYWtlIjoiRkFLRV9KV1RfUEFZTE9BRCJ9.FAKE_JWT_SIGNATURE';
const FAKE_API_KEY = 'FAKE_API_KEY_456';
const FAKE_WEBHOOK_SECRET = 'FAKE_WEBHOOK_SECRET_789';
const FAKE_CHANNEL_TOKEN = 'FAKE_CHANNEL_TOKEN_321';

const FAKE_SECRETS = [
  FAKE_KEY_SECRET,
  FAKE_CREDENTIALS_BLOB,
  FAKE_JWT,
  FAKE_API_KEY,
  FAKE_WEBHOOK_SECRET,
  FAKE_CHANNEL_TOKEN,
];

const mockLines: string[] = [];
const mockStream = {
  write: (chunk: string) => {
    mockLines.push(chunk);
  },
};

jest.mock('pino', () => {
  const actual = jest.requireActual('pino');
  const wrapped = Object.assign((options: object) => actual(options, mockStream), actual, {
    destination: () => mockStream,
  });
  return { __esModule: true, default: wrapped };
});

const output = (): string => mockLines.join('');

const leaked = (text: string): string[] => FAKE_SECRETS.filter((secret) => text.includes(secret));

const buildUpstreamError = (): Error => {
  const config = {
    url: `https://api.example.com/v1/resource?key=${FAKE_API_KEY}`,
    method: 'get',
    headers: { Authorization: `Bearer ${FAKE_JWT}` },
  };
  return Object.assign(new Error('Request failed with status code 403'), {
    code: 'ERR_BAD_REQUEST',
    config,
    request: { path: `/v1/resource?key=${FAKE_API_KEY}` },
    response: { status: 403, statusText: 'Forbidden', config, data: { key: FAKE_API_KEY } },
  });
};

describe('log redaction', () => {
  beforeEach(() => {
    mockLines.length = 0;
    resetMockEnv();
  });

  it('redacts credential fields on logged objects', () => {
    logger.info({
      authorization: `Bearer ${FAKE_CREDENTIALS_BLOB}`,
      headers: { authorization: `Bearer ${FAKE_JWT}` },
      request: { headers: { Authorization: `Bearer ${FAKE_JWT}`, 'x-api-key': FAKE_API_KEY } },
      password: FAKE_KEY_SECRET,
      keySecret: FAKE_KEY_SECRET,
      token: FAKE_JWT,
      secret: FAKE_WEBHOOK_SECRET,
      key: FAKE_API_KEY,
      apiKey: FAKE_API_KEY,
      api_key: FAKE_API_KEY,
      clientSecret: FAKE_KEY_SECRET,
      client_secret: FAKE_KEY_SECRET,
      refreshToken: FAKE_JWT,
      cookie: `session=${FAKE_JWT}`,
      nested: { password: FAKE_KEY_SECRET, accessToken: FAKE_JWT, key: FAKE_API_KEY },
    });

    expect(leaked(output())).toEqual([]);
    expect(output()).toContain('[REDACTED]');
  });

  it('logs an upstream error without its config, request or response', () => {
    logger.error({ err: buildUpstreamError() }, 'Upstream call failed');

    const text = output();
    expect(leaked(text)).toEqual([]);
    expect(text).toContain('Request failed with status code 403');
    expect(text).toContain('ERR_BAD_REQUEST');
    expect(text).not.toContain('api.example.com');
  });

  it('serializes an error passed as the log object itself', () => {
    logger.error(buildUpstreamError(), 'Upstream call failed');

    const text = output();
    expect(leaked(text)).toEqual([]);
    expect(text).toContain('Request failed with status code 403');
    expect(text).not.toContain('api.example.com');
  });

  it('serializes an error logged under the error key', () => {
    logger.error({ error: buildUpstreamError() }, 'Upstream call failed');

    const text = output();
    expect(leaked(text)).toEqual([]);
    expect(text).toContain('Request failed with status code 403');
    expect(text).not.toContain('api.example.com');
  });

  it('keeps an error cause but strips its secrets', () => {
    const wrapper = new Error('wrapper', { cause: buildUpstreamError() });

    logger.error({ err: wrapper }, 'Wrapped failure');

    expect(leaked(output())).toEqual([]);
    expect(output()).toContain('Request failed with status code 403');
  });

  it('does not expose channel or webhook secrets in tool responses', () => {
    const app = formatAppResponse({
      id: 'app-1',
      channel_credentials: [
        { channel: 'TELEGRAM', telegram_credentials: { token: FAKE_CHANNEL_TOKEN } },
        { channel: 'MESSENGER', static_token: { token: FAKE_CHANNEL_TOKEN } },
      ],
    });
    const webhook = formatWebhook({
      id: 'webhook-1',
      app_id: 'app-1',
      target: 'https://example.com/hook',
      target_type: 'HTTP',
      triggers: ['MESSAGE_INBOUND'],
      secret: FAKE_WEBHOOK_SECRET,
    });

    logger.info({ app, webhook }, 'Formatted tool responses');

    expect(leaked(JSON.stringify({ app, webhook }))).toEqual([]);
    expect(leaked(output())).toEqual([]);
  });
});
