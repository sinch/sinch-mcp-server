import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { ApiFetchClient, RequestFailedError } from '@sinch/sdk-client';
import { reportUpstreamResponse, setInsufficientScopeHandler } from '../../src/auth/upstream-challenge';
import { logger } from '../../src/telemetry/logger';
import { timedFetchSinchApi, timedSdkFetchClient } from '../../src/telemetry/sinch-api-metrics';

const STEP_UP_CHALLENGE = 'Bearer error="insufficient_scope", scope="numbers:write"';

describe('reportUpstreamResponse', () => {
  const handler = jest.fn();
  let warnSpy: jest.SpyInstance;

  beforeEach(() => {
    handler.mockReset();
    setInsufficientScopeHandler(handler);
    warnSpy = jest.spyOn(logger, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    warnSpy.mockRestore();
  });

  afterAll(() => {
    setInsufficientScopeHandler(undefined);
  });

  it('hands the required scope of a 403 insufficient_scope challenge to the handler', () => {
    reportUpstreamResponse(403, STEP_UP_CHALLENGE);

    expect(handler).toHaveBeenCalledExactlyOnceWith('numbers:write');
  });

  it.each([
    ['a 401', 401, STEP_UP_CHALLENGE],
    ['a 403 without a challenge', 403, undefined],
    ['a 403 with another error', 403, 'Bearer error="invalid_token"'],
  ])('ignores %s', (_label, status, wwwAuthenticate) => {
    reportUpstreamResponse(status, wwwAuthenticate);

    expect(handler).not.toHaveBeenCalled();
  });

  it('does nothing when no handler is registered (stdio, access-key callers)', () => {
    setInsufficientScopeHandler(undefined);

    expect(() => reportUpstreamResponse(403, STEP_UP_CHALLENGE)).not.toThrow();
  });

  it.each([
    [401, 'Bearer error="invalid_token", error_description="Issuer not trusted"'],
    [403, STEP_UP_CHALLENGE],
  ])('logs the challenge of a %i, the only place an API says why it refused', (status, wwwAuthenticate) => {
    reportUpstreamResponse(status, wwwAuthenticate);

    expect(warnSpy).toHaveBeenCalledExactlyOnceWith(
      { status, www_authenticate: wwwAuthenticate },
      'Sinch API refused the credentials',
    );
  });

  it('logs the refusal even when no step-up handler is registered', () => {
    setInsufficientScopeHandler(undefined);

    reportUpstreamResponse(401, 'Bearer error="invalid_token"');

    expect(warnSpy).toHaveBeenCalledOnce();
  });

  it.each([
    ['a 401 without a challenge', 401, undefined],
    ['a 403 without a challenge', 403, null],
    ['a 404 with a challenge', 404, 'Bearer'],
    ['a 200', 200, undefined],
  ])('logs nothing for %s', (_label, status, wwwAuthenticate) => {
    reportUpstreamResponse(status, wwwAuthenticate);

    expect(warnSpy).not.toHaveBeenCalled();
  });

  it('cuts an oversized challenge', () => {
    reportUpstreamResponse(401, `Bearer error_description="${'x'.repeat(2000)}"`);

    expect(warnSpy.mock.calls[0][0].www_authenticate).toHaveLength(500);
  });
});

/**
 * The SDK-based tools (conversation, numbers, voice…) only see upstream responses through a response
 * plugin, and the SDK's own ExceptionResponse plugin throws on any non-2xx. These tests go through a
 * real ApiFetchClient against a real HTTP server, so they fail if the plugin order ever changes.
 */
describe('upstream step-up challenges reach the handler', () => {
  let server: Server;
  let baseUrl: string;
  const handler = jest.fn();
  let warnSpy: jest.SpyInstance;

  beforeAll(async () => {
    server = createServer((_req, res) => {
      res.writeHead(403, { 'content-type': 'application/json', 'www-authenticate': STEP_UP_CHALLENGE });
      res.end(JSON.stringify({ error: { code: 403, message: 'insufficient scope' } }));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    setInsufficientScopeHandler(undefined);
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  beforeEach(() => {
    handler.mockReset();
    setInsufficientScopeHandler(handler);
    warnSpy = jest.spyOn(logger, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    warnSpy.mockRestore();
  });

  it('from an SDK client wrapped by timedSdkFetchClient, before the SDK throws', async () => {
    const client = timedSdkFetchClient(new ApiFetchClient({ projectId: 'project-1' }), 'numbers');
    const url = `${baseUrl}/v1/projects/project-1/activeNumbers`;
    const requestOptions = await client.prepareOptions(url, 'GET', {}, {});

    await expect(
      client.processCall({ url, requestOptions, apiName: 'NumbersApi', operationId: 'ListActiveNumbers' }),
    ).rejects.toBeInstanceOf(RequestFailedError);

    expect(handler).toHaveBeenCalledExactlyOnceWith('numbers:write');
    expect(warnSpy).toHaveBeenCalledExactlyOnceWith(
      { status: 403, www_authenticate: STEP_UP_CHALLENGE },
      'Sinch API refused the credentials',
    );
  });

  it('from a raw REST call through timedFetchSinchApi', async () => {
    const response = await timedFetchSinchApi('provisioning', `${baseUrl}/v1/projects/project-1/rcs/senders`, {
      method: 'GET',
    });

    expect(response.status).toBe(403);
    expect(handler).toHaveBeenCalledExactlyOnceWith('numbers:write');
  });
});
