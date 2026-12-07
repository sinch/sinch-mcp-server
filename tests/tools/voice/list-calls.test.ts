import { listCallsHandler } from '../../../src/tools/voice/list-calls';
import { VOICE_REGIONS } from '../../../src/tools/voice/utils/voice-region';
import { getVoiceV2Client, VoiceV2Client } from '../../../src/tools/voice/utils/voice-v2-client';
import { PromptResponse } from '../../../src/types';
import { mockEnv, resetMockEnv } from '../../helpers/mock-env';

jest.mock('../../../src/tools/voice/utils/voice-v2-client');

const mockedGetVoiceV2Client = jest.mocked(getVoiceV2Client);

/** One fake client per region, each with its own `calls.list` mock. */
const listByRegion = Object.fromEntries(VOICE_REGIONS.map((region) => [region, jest.fn()])) as Record<
  string,
  jest.Mock
>;
const clientFor = (region: string): VoiceV2Client =>
  ({ numbers: {}, voice: { calls: { list: listByRegion[region] } } }) as unknown as VoiceV2Client;

const page = (data: unknown[], hasNextPage = false) => ({ data, hasNextPage, nextPageValue: '', nextPage: jest.fn() });
const parse = (result: { content: { text: string }[] }) => JSON.parse(result.content[0].text);

beforeEach(() => {
  jest.clearAllMocks();
  resetMockEnv();
  for (const region of VOICE_REGIONS) {
    listByRegion[region].mockResolvedValue(page([]));
  }
  mockedGetVoiceV2Client.mockImplementation((_toolName, region) => clientFor(region ?? 'global'));
});

describe('with a region', () => {
  test('forwards the filters, converts the datetimes, and tags the calls with the region', async () => {
    listByRegion.eu1.mockResolvedValue(page([{ callId: '01AN4Z07BY79KA1307SR9X4MV3', callResult: 'COMPLETED' }], true));

    const parsed = parse(
      await listCallsHandler({
        region: 'eu1',
        serviceId: '6e124178-c29d-46a5-943c-5c2ae544aade',
        from: '+14155550100',
        to: '+14155550123',
        callType: 'PHONE',
        startTime: '2026-10-01T00:00:00Z',
        endTime: '2026-10-07T12:00:00+02:00',
        callResult: 'COMPLETED',
        callReason: 'OK',
        page: 2,
        pageSize: 25,
      }),
    );

    expect(mockedGetVoiceV2Client).toHaveBeenCalledTimes(1);
    expect(mockedGetVoiceV2Client).toHaveBeenCalledWith('list-calls', 'eu1');
    expect(listByRegion.eu1).toHaveBeenCalledWith({
      serviceId: '6e124178-c29d-46a5-943c-5c2ae544aade',
      from: '+14155550100',
      to: '+14155550123',
      callType: 'PHONE',
      startTime: new Date('2026-10-01T00:00:00Z'),
      endTime: new Date('2026-10-07T12:00:00+02:00'),
      callResult: 'COMPLETED',
      callReason: 'OK',
      page: 2,
      pageSize: 25,
    });
    expect(parsed).toEqual({
      success: true,
      calls: [{ callId: '01AN4Z07BY79KA1307SR9X4MV3', callResult: 'COMPLETED', region: 'eu1' }],
      pagination: { page: 2, page_size: 25, returned_count: 1, has_next_page: true, next_page: 3 },
    });
  });

  test('an empty page carries the other-regions hint and terminal paging', async () => {
    const parsed = parse(await listCallsHandler({ region: 'us1' }));

    expect(parsed).toEqual({
      success: true,
      calls: [],
      hint: expect.stringContaining('retry with region set to br1, eu1, sg1, au1'),
      pagination: { page: 1, returned_count: 0, has_next_page: false, next_page: null },
    });
  });

  test('the next page comes from the previous answer', async () => {
    listByRegion.eu1
      .mockResolvedValueOnce(page([{ callId: 'first-page-call' }], true))
      .mockResolvedValueOnce(page([{ callId: 'second-page-call' }]));

    const first = parse(await listCallsHandler({ region: 'eu1', pageSize: 25 }));
    const second = parse(
      await listCallsHandler({ region: 'eu1', page: first.pagination.next_page, pageSize: first.pagination.page_size }),
    );

    expect(first.pagination).toEqual({ page: 1, page_size: 25, returned_count: 1, has_next_page: true, next_page: 2 });
    expect(listByRegion.eu1).toHaveBeenNthCalledWith(2, expect.objectContaining({ page: 2, pageSize: 25 }));
    expect(second.calls).toEqual([{ callId: 'second-page-call', region: 'eu1' }]);
    expect(second.pagination.next_page).toBeNull();
  });

  test('returns API errors as failures', async () => {
    listByRegion.eu1.mockRejectedValue(new Error('Unable to list calls'));

    expect(parse(await listCallsHandler({ region: 'eu1' }))).toEqual({ success: false, error: 'Unable to list calls' });
  });
});

describe('without a region: every region, in parallel', () => {
  test('merges the pages of every region, tags each call, and reports paging per region', async () => {
    listByRegion.us1.mockResolvedValue(page([{ callId: 'us-call' }], true));
    listByRegion.eu1.mockResolvedValue(page([{ callId: 'eu-call-1' }, { callId: 'eu-call-2' }]));

    const parsed = parse(await listCallsHandler({ pageSize: 2, callResult: 'COMPLETED' }));

    expect(mockedGetVoiceV2Client.mock.calls.map(([, region]) => region)).toEqual([...VOICE_REGIONS]);
    for (const region of VOICE_REGIONS) {
      expect(listByRegion[region]).toHaveBeenCalledWith(
        expect.objectContaining({ pageSize: 2, callResult: 'COMPLETED' }),
      );
    }
    expect(parsed.success).toBeTrue();
    expect(parsed.calls).toEqual([
      { callId: 'us-call', region: 'us1' },
      { callId: 'eu-call-1', region: 'eu1' },
      { callId: 'eu-call-2', region: 'eu1' },
    ]);
    expect(parsed.pagination).toEqual({
      page: 1,
      page_size: 2,
      returned_count: 3,
      per_region: {
        us1: { returned_count: 1, has_next_page: true, next_page: 2 },
        br1: { returned_count: 0, has_next_page: false, next_page: null },
        eu1: { returned_count: 2, has_next_page: false, next_page: null },
        sg1: { returned_count: 0, has_next_page: false, next_page: null },
        au1: { returned_count: 0, has_next_page: false, next_page: null },
      },
    });
    expect(parsed).not.toHaveProperty('errors');
    expect(parsed).not.toHaveProperty('hint');
    expect(parsed.note).toContain('"region" set to a region whose has_next_page is true');
  });

  test('keeps the regions that answered when one fails, and names the failure', async () => {
    listByRegion.eu1.mockResolvedValue(page([{ callId: 'eu-call' }]));
    listByRegion.sg1.mockRejectedValue(new Error('[status: 503] Service Unavailable'));

    const parsed = parse(await listCallsHandler({}));

    expect(parsed.success).toBeTrue();
    expect(parsed.calls).toEqual([{ callId: 'eu-call', region: 'eu1' }]);
    expect(parsed.errors).toEqual({ sg1: '[status: 503] Service Unavailable' });
    expect(parsed.pagination.per_region).not.toHaveProperty('sg1');
  });

  test('fails when no region answers', async () => {
    for (const region of VOICE_REGIONS) {
      listByRegion[region].mockRejectedValue(new Error(`${region} down`));
    }

    const parsed = parse(await listCallsHandler({}));

    expect(parsed.success).toBeFalse();
    expect(parsed.error).toBe('No Voice region answered.');
    expect(Object.keys(parsed.errors).sort()).toEqual([...VOICE_REGIONS].sort());
  });

  test('returns the credential guard response before any call', async () => {
    const guard = new PromptResponse('Missing env vars: PROJECT_ID, KEY_ID, KEY_SECRET.');
    mockedGetVoiceV2Client.mockReturnValue(guard);

    const result = await listCallsHandler({});

    expect(result).toBe(guard.promptResponse);
    for (const region of VOICE_REGIONS) {
      expect(listByRegion[region]).not.toHaveBeenCalled();
    }
  });
});

describe('with one fixed Voice host (SINCH_VOICE_URL without {region}, as on the staging sites)', () => {
  const globalList = jest.fn();

  beforeEach(() => {
    mockEnv.SINCH_VOICE_URL = 'https://voice.example.test';
    globalList.mockResolvedValue(page([]));
    listByRegion.global = globalList;
  });

  test('sends one request without a region instead of the same request five times', async () => {
    globalList.mockResolvedValue(page([{ callId: 'call-1' }], true));

    const parsed = parse(await listCallsHandler({ pageSize: 1 }));

    expect(mockedGetVoiceV2Client).toHaveBeenCalledTimes(1);
    expect(mockedGetVoiceV2Client).toHaveBeenCalledWith('list-calls', undefined);
    expect(parsed).toEqual({
      success: true,
      calls: [{ callId: 'call-1' }],
      pagination: { page: 1, page_size: 1, returned_count: 1, has_next_page: true, next_page: 2 },
    });
  });

  test('an empty page carries no other-regions hint: there is nowhere else to look', async () => {
    const parsed = parse(await listCallsHandler({}));

    expect(parsed.calls).toEqual([]);
    expect(parsed).not.toHaveProperty('hint');
    expect(parsed).not.toHaveProperty('note');
  });
});
