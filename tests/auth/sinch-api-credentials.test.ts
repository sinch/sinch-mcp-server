import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { ApiFetchClient, RequestFailedError, RequestPluginEnum, type RequestOptions } from '@sinch/sdk-client';
import {
  BearerTokenRequest,
  bearerTokenFromAuthorizationHeader,
  buildSinchAuthorizationHeader,
  evictRejectedBearerToken,
  getSinchAuthPlugin,
  isBearerCredentials,
  type SinchBearerCredentials,
} from '../../src/auth/sinch-api-credentials';
import { getSharedOauth2TokenRequest } from '../../src/auth/oauth-token-cache';
import type { SinchOAuthCredentials } from '../../src/auth/sinch-oauth-credentials';

jest.mock('../../src/auth/oauth-token-cache', () => ({
  getSharedOauth2TokenRequest: jest.fn(),
}));

type MockedBearerCredentials = SinchBearerCredentials & {
  getAccessToken: jest.MockedFunction<() => Promise<string>>;
  evictAccessToken: jest.MockedFunction<(token: string) => void>;
};

const createBearerCredentials = (token = 'api-grant-token'): MockedBearerCredentials => ({
  kind: 'bearer',
  projectId: 'project-123',
  getAccessToken: jest.fn(async () => token),
  evictAccessToken: jest.fn(),
});

/**
 * A token-exchange stand-in: returns the cached grant, and once that grant is evicted, the next
 * call "exchanges" again and gets the next grant in `tokens`.
 */
const createRotatingBearerCredentials = (tokens: string[]): MockedBearerCredentials => {
  let current = 0;
  return {
    kind: 'bearer',
    projectId: 'project-123',
    getAccessToken: jest.fn(async () => tokens[current]),
    evictAccessToken: jest.fn((token: string) => {
      if (token === tokens[current] && current < tokens.length - 1) {
        current++;
      }
    }),
  };
};

const accessKeyCredentials = {
  keyId: 'key-123',
  keySecret: 'secret-456',
  projectId: 'project-123',
} as SinchOAuthCredentials;

describe('isBearerCredentials', () => {
  it('returns true for bearer credentials', () => {
    expect(isBearerCredentials(createBearerCredentials())).toBeTrue();
  });

  it('returns false for access-key credentials', () => {
    expect(isBearerCredentials(accessKeyCredentials)).toBeFalse();
  });
});

describe('BearerTokenRequest', () => {
  let credentials: MockedBearerCredentials;
  let plugin: BearerTokenRequest;

  beforeEach(() => {
    credentials = createBearerCredentials();
    plugin = new BearerTokenRequest(credentials);
  });

  it("uses the SDK's OAuth2 plugin name, so the SDK's expired-token retry finds it", () => {
    expect(plugin.getName()).toBe(RequestPluginEnum.OAUTH2_TOKEN_REQUEST);
  });

  it('sets the Authorization header and returns the request options', async () => {
    const options = { headers: new Headers() } as RequestOptions;

    const result = await plugin.load().transform(options);

    expect(credentials.getAccessToken).toHaveBeenCalledTimes(1);
    expect(options.headers.get('Authorization')).toBe('Bearer api-grant-token');
    expect(result).toBe(options);
  });

  it('replaces an existing Authorization header instead of appending a second one', async () => {
    const options = { headers: new Headers({ Authorization: 'Bearer stale-token' }) } as RequestOptions;

    await plugin.load().transform(options);

    expect(options.headers.get('Authorization')).toBe('Bearer api-grant-token');
  });

  it('does not retrieve the token until a request is transformed', () => {
    plugin.load();

    expect(credentials.getAccessToken).not.toHaveBeenCalled();
  });

  it('propagates errors when retrieving the access token fails', async () => {
    const error = new Error('Token retrieval failed');
    credentials.getAccessToken.mockRejectedValueOnce(error);
    const options = { headers: new Headers() } as RequestOptions;

    await expect(plugin.load().transform(options)).rejects.toThrow(error);

    expect(options.headers.has('Authorization')).toBeFalse();
  });

  it('clearCachedToken evicts the rejected grant and requests nothing', () => {
    plugin.clearCachedToken('failing-token');

    expect(credentials.evictAccessToken).toHaveBeenCalledWith('failing-token');
    expect(credentials.getAccessToken).not.toHaveBeenCalled();
  });

  it('clearCachedToken does nothing without a failing token', () => {
    plugin.clearCachedToken(undefined);

    expect(credentials.evictAccessToken).not.toHaveBeenCalled();
  });
});

describe('BearerTokenRequest inside the SDK ApiFetchClient', () => {
  let server: http.Server;
  let baseUrl: string;
  let respond: (authorization: string | undefined) => { status: number; headers?: Record<string, string> };
  let seenAuthorizations: (string | undefined)[];

  const EXPIRED = {
    status: 401,
    headers: { 'www-authenticate': 'Bearer error="invalid_token", error_description="token expired"' },
  };

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      seenAuthorizations.push(req.headers.authorization);
      const { status, headers } = respond(req.headers.authorization);
      res.writeHead(status, { 'content-type': 'application/json', ...headers });
      res.end(JSON.stringify(status === 200 ? { ok: true } : { error: 'unauthorized' }));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  beforeEach(() => {
    seenAuthorizations = [];
  });

  const callApi = async (credentials: SinchBearerCredentials) => {
    const client = new ApiFetchClient({
      projectId: 'project-123',
      requestPlugins: [new BearerTokenRequest(credentials)],
    });
    const url = `${baseUrl}/v1/projects/project-123/apps`;
    const requestOptions = await client.prepareOptions(url, 'GET', {}, {});
    return client.processCall({ url, requestOptions, apiName: 'TestApi', operationId: 'ListApps' });
  };

  it('evicts an expired grant and retries once with the grant from a new exchange', async () => {
    const credentials = createRotatingBearerCredentials(['old-token', 'new-token']);
    respond = (authorization) => (authorization === 'Bearer old-token' ? EXPIRED : { status: 200 });

    await expect(callApi(credentials)).resolves.toEqual({ ok: true });

    expect(seenAuthorizations).toEqual(['Bearer old-token', 'Bearer new-token']);
    expect(credentials.evictAccessToken).toHaveBeenCalledExactlyOnceWith('old-token');
  });

  it('surfaces the 401 rather than an SDK plugin error when the new grant is rejected too', async () => {
    const credentials = createRotatingBearerCredentials(['old-token', 'new-token']);
    respond = () => EXPIRED;

    const error = await callApi(credentials).catch((e: unknown) => e);

    // Before the fix this was a bare GenericError ("…the Oauth2Token plugin is not registered…").
    expect(error).toBeInstanceOf(RequestFailedError);
    expect(error).toMatchObject({ statusCode: 401 });
    expect(seenAuthorizations).toEqual(['Bearer old-token', 'Bearer new-token']);
  });
});

describe('getSinchAuthPlugin', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('returns a BearerTokenRequest for bearer credentials', () => {
    const plugin = getSinchAuthPlugin(createBearerCredentials());

    expect(plugin).toBeInstanceOf(BearerTokenRequest);
    expect(getSharedOauth2TokenRequest).not.toHaveBeenCalled();
  });

  it('delegates to getSharedOauth2TokenRequest for access-key credentials', () => {
    const oauthPlugin = {
      getName: () => 'mock-oauth-plugin',
      load: () => ({ transform: async (options: RequestOptions) => options }),
    } as ReturnType<typeof getSharedOauth2TokenRequest>;
    jest.mocked(getSharedOauth2TokenRequest).mockReturnValueOnce(oauthPlugin);

    const result = getSinchAuthPlugin(accessKeyCredentials);

    expect(getSharedOauth2TokenRequest).toHaveBeenCalledWith(accessKeyCredentials);
    expect(result).toBe(oauthPlugin);
  });
});

describe('buildSinchAuthorizationHeader', () => {
  it('builds a Bearer authorization header for bearer credentials', async () => {
    const credentials = createBearerCredentials();

    await expect(buildSinchAuthorizationHeader(credentials)).resolves.toBe('Bearer api-grant-token');

    expect(credentials.getAccessToken).toHaveBeenCalledTimes(1);
  });

  it('builds a Basic authorization header for access-key credentials', async () => {
    const expected = `Basic ${Buffer.from('key-123:secret-456').toString('base64')}`;

    await expect(buildSinchAuthorizationHeader(accessKeyCredentials)).resolves.toBe(expected);
  });

  it('propagates errors when retrieving the bearer token fails', async () => {
    const error = new Error('Token retrieval failed');
    const credentials = createBearerCredentials();
    credentials.getAccessToken.mockRejectedValueOnce(error);

    await expect(buildSinchAuthorizationHeader(credentials)).rejects.toThrow(error);
  });
});

describe('bearerTokenFromAuthorizationHeader', () => {
  it('returns the token of a Bearer header', () => {
    expect(bearerTokenFromAuthorizationHeader('Bearer api-grant-token')).toBe('api-grant-token');
  });

  it('returns undefined for a Basic header', () => {
    expect(bearerTokenFromAuthorizationHeader('Basic a2V5OnNlY3JldA==')).toBeUndefined();
  });
});

describe('evictRejectedBearerToken', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('evicts a rejected delegated grant and requests nothing', () => {
    const credentials = createBearerCredentials();

    evictRejectedBearerToken(credentials, 'Bearer rejected-grant');

    expect(credentials.evictAccessToken).toHaveBeenCalledExactlyOnceWith('rejected-grant');
    expect(credentials.getAccessToken).not.toHaveBeenCalled();
    expect(getSharedOauth2TokenRequest).not.toHaveBeenCalled();
  });

  it("clears a rejected access-key token from the shared SDK OAuth2 plugin's cache", () => {
    const clearCachedToken = jest.fn();
    jest
      .mocked(getSharedOauth2TokenRequest)
      .mockReturnValueOnce({ clearCachedToken } as unknown as ReturnType<typeof getSharedOauth2TokenRequest>);

    evictRejectedBearerToken(accessKeyCredentials, 'Bearer rejected-jwt');

    expect(getSharedOauth2TokenRequest).toHaveBeenCalledWith(accessKeyCredentials);
    expect(clearCachedToken).toHaveBeenCalledExactlyOnceWith('rejected-jwt');
  });

  it('does nothing for a header that is not Bearer', () => {
    const credentials = createBearerCredentials();

    evictRejectedBearerToken(credentials, 'Basic a2V5OnNlY3JldA==');

    expect(credentials.evictAccessToken).not.toHaveBeenCalled();
  });
});
