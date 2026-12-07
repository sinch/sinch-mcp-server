import { ApiFetchClient, ApiHttpError, HttpHeaders, HttpResponse, Oauth2TokenRequest } from '@sinch/sdk-client';
import { clearOauthTokenCacheForTests } from '../../../../src/auth/oauth-token-cache';
import { parseSinchCredentialsValue } from '../../../../src/auth/sinch-oauth-credentials';
import { formatUserAgent } from '../../../../src/utils';
import {
  createSubprojectHttpClient,
  listSubprojects,
  SubprojectApiError,
  SubprojectResponseError,
} from '../../../../src/tools/projects/utils/subproject-client';
import { mockEnv, resetMockEnv } from '../../../helpers/mock-env';

const PARENT = 'c36f3d3d-1513-4edd-ae42-11995557ff61';
const credentials = parseSinchCredentialsValue(Buffer.from(`${PARENT}:key-1:secret-1`).toString('base64'))!;

const subproject = (id: string, displayName = `Customer ${id}`) => ({
  subprojectId: id,
  parentProjectId: PARENT,
  displayName,
  labels: { region: 'US-Northwest' },
  deleted: false,
  createTime: '2026-01-01T00:00:00Z',
  updateTime: '2026-01-02T00:00:00Z',
});

const jsonResponse = (status: number, body: unknown, headers: Record<string, string> = {}): HttpResponse =>
  new HttpResponse(status, new HttpHeaders({ 'content-type': 'application/json', ...headers }), {
    asJson: async () => body,
    asString: async () => JSON.stringify(body),
    asBytes: async () => Buffer.from(JSON.stringify(body)),
    asStream: () => {
      throw new Error('not used');
    },
  });

describe('createSubprojectHttpClient', () => {
  beforeEach(() => {
    resetMockEnv();
    clearOauthTokenCacheForTests();
  });

  it('uses the shared OAuth plugin, the MCP user-agent and the subproject timing', () => {
    const http = createSubprojectHttpClient(credentials, 'list-projects');
    const fetcher = http.lazyClient.apiFetchClient!;

    expect(fetcher).toBeInstanceOf(ApiFetchClient);
    const plugins = fetcher.apiClientOptions.requestPlugins ?? [];
    expect(plugins.find((plugin) => plugin instanceof Oauth2TokenRequest)).toBeDefined();
    expect(plugins.map((plugin) => plugin.getName())).not.toContain('VersionRequest');
    const userAgent = plugins.find((plugin) => plugin.getName() === 'AdditionalHeadersRequest') as unknown as {
      additionalHeaders: { headers: Promise<Record<string, string>> };
    };
    expect(userAgent).toBeDefined();
    return expect(userAgent.additionalHeaders.headers).resolves.toEqual({
      'User-Agent': formatUserAgent('list-projects', PARENT),
    });
  });
});

describe('listSubprojects', () => {
  const processHttpCall = jest.fn();

  beforeEach(() => {
    resetMockEnv();
    clearOauthTokenCacheForTests();
    processHttpCall.mockReset();
  });

  const client = () => {
    const http = createSubprojectHttpClient(credentials, 'list-projects');
    const fetcher = http.lazyClient.apiFetchClient!;
    // The request plugins (OAuth2 token, User-Agent) would call auth.sinch.com: skip them here.
    fetcher.applyRequestPlugins = jest.fn(async (options) => options);
    fetcher.processHttpCall = processHttpCall;
    return http;
  };

  const calledUrl = () => (processHttpCall.mock.calls[0][0] as { url: string }).url;

  it('calls the list endpoint of the parent project with the page parameters and parses the page', async () => {
    processHttpCall.mockResolvedValue(
      jsonResponse(200, { subprojects: [subproject('sub-1'), subproject('sub-2')], nextPageToken: 'tok-2' }),
    );

    const page = await listSubprojects(client(), PARENT, { pageSize: 2, pageToken: 'tok-1' });

    expect(calledUrl()).toBe(
      `https://subproject.api.sinch.com/v1/projects/${PARENT}/subprojects?pageSize=2&pageToken=tok-1`,
    );
    expect(page).toEqual({ subprojects: [subproject('sub-1'), subproject('sub-2')], nextPageToken: 'tok-2' });
  });

  it('sends no query string without page parameters and uses SINCH_SUBPROJECT_URL when set', async () => {
    mockEnv.SINCH_SUBPROJECT_URL = 'https://subproject.example.test';
    processHttpCall.mockResolvedValue(jsonResponse(200, { subprojects: [subproject('sub-1')] }));

    await listSubprojects(client(), PARENT);

    expect(calledUrl()).toBe(`https://subproject.example.test/v1/projects/${PARENT}/subprojects`);
  });

  it('encodes a parent project id that is not a UUID', async () => {
    processHttpCall.mockResolvedValue(jsonResponse(200, {}));

    await listSubprojects(client(), 'odd/id');

    expect(calledUrl()).toBe('https://subproject.api.sinch.com/v1/projects/odd%2Fid/subprojects');
  });

  it.each([
    ['an empty body', {}],
    ['an empty nextPageToken', { subprojects: [], nextPageToken: '' }],
  ])('treats %s as the last, empty page', async (_label, body) => {
    processHttpCall.mockResolvedValue(jsonResponse(200, body));

    await expect(listSubprojects(client(), PARENT)).resolves.toEqual({ subprojects: [] });
  });

  it('maps the API error body to a SubprojectApiError', async () => {
    const body = {
      error: {
        code: 403,
        message: 'Access to the Subproject API is restricted.',
        status: 'PERMISSION_DENIED',
        details: [],
      },
    };
    processHttpCall.mockRejectedValue(new ApiHttpError(jsonResponse(403, body), { apiName: 'HTTP' }, body));

    const error = await listSubprojects(client(), PARENT).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(SubprojectApiError);
    expect(error).toMatchObject({
      status: 403,
      errorStatus: 'PERMISSION_DENIED',
      message: 'Subproject API error (403 PERMISSION_DENIED): Access to the Subproject API is restricted.',
    });
  });

  it('keeps the status when the error body is not the documented one', async () => {
    processHttpCall.mockRejectedValue(new ApiHttpError(jsonResponse(401, 'nope'), { apiName: 'HTTP' }, 'nope'));

    await expect(listSubprojects(client(), PARENT)).rejects.toMatchObject({
      status: 401,
      errorStatus: undefined,
      message: 'Subproject API error (401)',
    });
  });

  it('rejects a 2xx body that is not a list of subprojects', async () => {
    processHttpCall.mockResolvedValue(jsonResponse(200, { subprojects: [{ displayName: 'no id' }] }));

    await expect(listSubprojects(client(), PARENT)).rejects.toBeInstanceOf(SubprojectResponseError);
  });

  it('rethrows other errors unchanged', async () => {
    const network = new Error('ECONNRESET');
    processHttpCall.mockRejectedValue(network);

    await expect(listSubprojects(client(), PARENT)).rejects.toBe(network);
  });
});
