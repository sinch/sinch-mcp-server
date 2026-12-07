import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { registerVoiceTools } from '../../../src/tools/voice';
import { createVoiceServiceHandler } from '../../../src/tools/voice/create-voice-service';
import { getBatchSummaryHandler } from '../../../src/tools/voice/get-batch-summary';
import { getCallInformationHandler } from '../../../src/tools/voice/get-call-information';
import { getSessionInformationHandler } from '../../../src/tools/voice/get-session-information';
import { listCallsHandler } from '../../../src/tools/voice/list-calls';
import { removeVoiceServiceWebhookHandler } from '../../../src/tools/voice/remove-voice-service-webhook';
import { setVoiceServiceWebhookHandler } from '../../../src/tools/voice/set-voice-service-webhook';
import { ttsBatchCalloutHandler } from '../../../src/tools/voice/tts-batch-callout';
import { ttsCalloutHandler } from '../../../src/tools/voice/tts-callout';
import { VOICE_REGIONS, VoiceRegion } from '../../../src/tools/voice/utils/voice-region';
import { getVoiceV2Client, VoiceV2Client } from '../../../src/tools/voice/utils/voice-v2-client';
import { mockEnv, resetMockEnv } from '../../helpers/mock-env';

jest.mock('../../../src/tools/voice/utils/voice-v2-client');

const mockedGetVoiceV2Client = jest.mocked(getVoiceV2Client);

// Every SDK call answers an empty page: enough for each handler to reach its API call.
const respond = () => jest.fn().mockResolvedValue({ data: [], hasNextPage: false, sessions: [] });
const fakeClient = () =>
  ({
    voice: {
      calls: { get: respond(), start: respond(), list: respond() },
      sessions: { get: respond() },
      services: { create: respond(), update: respond() },
      batches: { start: respond(), get: respond(), getDetails: respond() },
    },
    numbers: {},
  }) as unknown as VoiceV2Client;

const SERVICE_ID = '6e124178-c29d-46a5-943c-5c2ae544aade';

const handlers: [string, (args: never) => Promise<unknown>, Record<string, unknown>][] = [
  ['tts-callout', ttsCalloutHandler, { phoneNumber: '+14155550123', message: 'hi' }],
  ['tts-batch-callout', ttsBatchCalloutHandler, { destinations: ['+14155550123'], message: 'hi' }],
  ['get-call-information', getCallInformationHandler, { callId: 'call-1' }],
  ['get-session-information', getSessionInformationHandler, { sessionId: 'session-1' }],
  ['list-calls', listCallsHandler, {}],
  ['create-voice-service', createVoiceServiceHandler, { name: 'Support' }],
  [
    'set-voice-service-webhook',
    setVoiceServiceWebhookHandler,
    { serviceId: SERVICE_ID, url: 'https://example.test/hook' },
  ],
  ['remove-voice-service-webhook', removeVoiceServiceWebhookHandler, { serviceId: SERVICE_ID }],
  ['get-voice-batch-summary', getBatchSummaryHandler, { batchId: 'batch-1' }],
];

describe('VoiceRegion', () => {
  const schema = z.object({ region: VoiceRegion });

  it.each(VOICE_REGIONS)('accepts %s', (region) => {
    expect(schema.safeParse({ region }).success).toBeTrue();
  });

  it('is optional and rejects an unknown region', () => {
    expect(schema.safeParse({}).success).toBeTrue();
    expect(schema.safeParse({ region: 'eu' }).success).toBeFalse();
    expect(schema.safeParse({ region: 'euc1' }).success).toBeFalse();
  });
});

describe('the Voice tools take an optional region', () => {
  beforeEach(() => {
    mockedGetVoiceV2Client.mockReset().mockReturnValue(fakeClient());
  });

  it.each(handlers)('%s asks for the client of the given region', async (name, handler, args) => {
    await handler({ ...args, region: 'eu1' } as never);
    expect(mockedGetVoiceV2Client).toHaveBeenLastCalledWith(name, 'eu1');
  });

  it.each(handlers.filter(([name]) => name !== 'list-calls'))(
    '%s asks for the global client without a region',
    async (name, handler, args) => {
      await handler(args as never);
      expect(mockedGetVoiceV2Client).toHaveBeenLastCalledWith(name, undefined);
    },
  );

  it('list-calls asks every region without one', async () => {
    await listCallsHandler({});
    expect(mockedGetVoiceV2Client.mock.calls.map(([, region]) => region)).toEqual([...VOICE_REGIONS]);
  });

  it('is on every Voice API tool, and not on the Numbers-only assignment tool', () => {
    const server = new McpServer({ name: 'test', version: '1.0.0' });
    registerVoiceTools(server, ['all']);
    const tools = (server as unknown as { _registeredTools: Record<string, { inputSchema?: { shape?: object } }> })
      ._registeredTools;
    const hasRegion = (tool: string) => Object.hasOwn(tools[tool].inputSchema?.shape ?? {}, 'region');

    for (const [name] of handlers) {
      expect(hasRegion(name)).toBeTrue();
    }
    expect(hasRegion('assign-number-to-voice-service')).toBeFalse();
  });
});

describe('a lookup that finds nothing points at the other regions', () => {
  const notFound = Object.assign(new Error('[status: 404] Not Found'), { statusCode: 404 });
  const client = () => {
    const fake = fakeClient();
    (fake.voice.calls.get as jest.Mock).mockRejectedValue(notFound);
    (fake.voice.services.create as jest.Mock).mockRejectedValue(notFound);
    return fake;
  };
  const text = (result: { content: { text: string }[] }) => JSON.parse(result.content[0].text);

  beforeEach(() => {
    mockedGetVoiceV2Client.mockReset().mockReturnValue(client());
  });

  it('on a 404, names the regions other than the one used', async () => {
    const result = text(await getCallInformationHandler({ callId: 'call-1', region: 'eu1' }));

    expect(result.success).toBeFalse();
    expect(result.error).toContain('[status: 404] Not Found');
    expect(result.error).toContain('this request went to region eu1');
    expect(result.error).toContain('retry with region set to us1, br1, sg1, au1');
  });

  it('on a 404 through the global endpoint, names every region', async () => {
    const result = text(await getCallInformationHandler({ callId: 'call-1' }));

    expect(result.error).toContain('went to the global endpoint');
    expect(result.error).toContain('us1, br1, eu1, sg1, au1');
  });

  it('does not add the hint when one fixed Voice host serves every region', async () => {
    mockEnv.SINCH_VOICE_URL = 'https://voice.example.test';

    const result = text(await getCallInformationHandler({ callId: 'call-1' }));

    expect(result.success).toBeFalse();
    expect(result.error).toBe('[status: 404] Not Found');
    resetMockEnv();
  });

  it('does not add the hint to a tool that is not a lookup', async () => {
    const result = text(await createVoiceServiceHandler({ name: 'Support' }));

    expect(result.success).toBeFalse();
    expect(result.error).not.toContain('retry with region');
  });

  it('adds the hint to an empty single-region list of calls, and not to a non-empty one', async () => {
    mockedGetVoiceV2Client.mockReturnValue(fakeClient());
    const empty = text(await listCallsHandler({ region: 'us1' }));
    expect(empty.success).toBeTrue();
    expect(empty.hint).toContain('retry with region set to br1, eu1, sg1, au1');

    const fake = fakeClient();
    (fake.voice.calls.list as jest.Mock).mockResolvedValue({ data: [{ callId: 'call-1' }], hasNextPage: false });
    mockedGetVoiceV2Client.mockReturnValue(fake);
    expect(text(await listCallsHandler({ region: 'us1' }))).not.toHaveProperty('hint');
  });
});
