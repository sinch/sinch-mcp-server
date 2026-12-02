import { formatRcsError } from '../../../../src/tools/rcs/utils/rcs-error-helper';
import { RcsApiError, RcsProvisioningClient } from '../../../../src/tools/rcs/utils/rcs-provisioning-client';

const fetchMock = jest.fn();

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockImplementation(async () => new Response(JSON.stringify({ id: 's1' }), { status: 200 }));
  global.fetch = fetchMock as unknown as typeof fetch;
});

const client = new RcsProvisioningClient(
  { projectId: 'proj', keyId: 'key', keySecret: 'secret', cacheKey: 'cache-key' },
  'update-rcs-sender',
);

const calledUrl = () => fetchMock.mock.calls[0][0] as string;

test('encodes the project id into a single path segment', async () => {
  const trickyClient = new RcsProvisioningClient(
    { projectId: 'p/../../other', keyId: 'key', keySecret: 'secret', cacheKey: 'cache-key' },
    'launch-rcs-sender',
  );

  await trickyClient.launchSender('s1');

  expect(calledUrl()).toContain('/v1/projects/p%2F..%2F..%2Fother/rcs/');
});

test('updateSender sends usQuestionnaireVersion=v2 when the body has a US questionnaire', async () => {
  await client.updateSender('s1', { details: { questionnaire: { us: { answers: { brandName: 'Acme' } } } } });

  expect(calledUrl()).toEndWith('/rcs/senders/s1?usQuestionnaireVersion=v2');
});

test('updateSender omits the query param when the body has no US questionnaire', async () => {
  await client.updateSender('s1', { details: { questionnaire: { gb: { answers: {} } } } });
  await client.updateSender('s1', { details: { brand: { name: 'Acme' } } });

  expect(fetchMock.mock.calls.map(([url]) => url)).toSatisfyAll((url: string) => url.endsWith('/rcs/senders/s1'));
});

describe('401 handling (shared BaseProvisioningClient behaviour)', () => {
  const unauthorized = () => new Response(JSON.stringify({ message: 'Unauthorized' }), { status: 401 });
  const ok = () => new Response(JSON.stringify({ id: 's1' }), { status: 200 });
  const sentAuthorizations = () =>
    fetchMock.mock.calls.map(([, init]) => (init as { headers: Record<string, string> }).headers.Authorization);

  const rotatingBearerCredentials = (tokens: string[]) => {
    let current = 0;
    return {
      kind: 'bearer' as const,
      projectId: 'proj',
      getAccessToken: jest.fn(async () => tokens[current]),
      evictAccessToken: jest.fn((token: string) => {
        if (token === tokens[current] && current < tokens.length - 1) {
          current++;
        }
      }),
    };
  };

  test('a grant rejected with 401 is evicted and the request retried once with the grant from a new exchange', async () => {
    const credentials = rotatingBearerCredentials(['old-token', 'new-token']);
    const bearerClient = new RcsProvisioningClient(credentials, 'update-rcs-sender');
    fetchMock.mockImplementationOnce(async () => unauthorized()).mockImplementationOnce(async () => ok());

    await expect(bearerClient.launchSender('s1')).resolves.toEqual({ id: 's1' });

    expect(sentAuthorizations()).toEqual(['Bearer old-token', 'Bearer new-token']);
    expect(credentials.evictAccessToken).toHaveBeenCalledExactlyOnceWith('old-token');
  });

  test('a grant is retried only once: a second 401 is thrown', async () => {
    const credentials = rotatingBearerCredentials(['old-token', 'new-token']);
    const bearerClient = new RcsProvisioningClient(credentials, 'update-rcs-sender');
    fetchMock.mockImplementation(async () => unauthorized());

    await expect(bearerClient.launchSender('s1')).rejects.toMatchObject({ status: 401 });

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  test('an access key rejected with 401 is not retried', async () => {
    fetchMock.mockImplementation(async () => unauthorized());

    await expect(client.launchSender('s1')).rejects.toMatchObject({ status: 401 });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(sentAuthorizations()[0]).toStartWith('Basic ');
  });
});

test('launchSender surfaces additionalInformation.validationErrors on the thrown error', async () => {
  fetchMock.mockImplementation(
    async () =>
      new Response(
        JSON.stringify({
          errorCode: 'launch_precondition_failed',
          message: 'Launch precondition failed.',
          additionalInformation: { validationErrors: ['details.countries must contain at least 1 elements'] },
        }),
        { status: 412, statusText: 'Precondition Failed' },
      ),
  );

  await expect(client.launchSender('s1')).rejects.toMatchObject({
    status: 412,
    errorCode: 'launch_precondition_failed',
    validationErrors: ['details.countries must contain at least 1 elements'],
  });
});

test('ignores an unexpected error body instead of failing', async () => {
  fetchMock.mockImplementation(
    async () =>
      new Response(JSON.stringify({ message: 42, additionalInformation: { validationErrors: 'nope' } }), {
        status: 400,
        statusText: 'Bad Request',
      }),
  );

  const error = await client.updateSender('s1', { details: { brand: { name: 'Acme' } } }).catch((e) => e);

  expect(error).toBeInstanceOf(RcsApiError);
  expect(error.validationErrors).toBeUndefined();
  expect(formatRcsError(error)).toBe('HTTP 400: RCS API error (400 Bad Request)');
});
