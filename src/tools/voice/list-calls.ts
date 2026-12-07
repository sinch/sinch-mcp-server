import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { registerTracedTool } from '../../telemetry/register-traced-tool';
import { z } from 'zod';
import { IPromptResponse, PromptResponse, Tags } from '../../types';
import { isPromptResponse, matchesAnyTag } from '../../utils';
import { runVoiceV2Handler } from './utils/voice-v2-handler-helper';
import { otherVoiceRegionsHint, VOICE_REGIONS, VoiceRegion, type VoiceRegionValue } from './utils/voice-region';
import { getVoiceV2Client, type VoiceV2Client } from './utils/voice-v2-client';
import { isSinchVoiceUrlRegionalized } from '../../sinch-api-hosts';
import { getToolName, VoiceToolKey, voiceToolsConfig } from './utils/voice-tools-helper';

const CALL_TYPES = ['PHONE', 'SIP', 'STREAM', 'VOICE_RELAY'] as const;
const CALL_RESULTS = [
  'QUEUED',
  'INITIATED',
  'IN_PROGRESS',
  'COMPLETED',
  'REJECTED',
  'NO_ANSWER',
  'CANCEL',
  'BUSY',
  'FAILED',
] as const;
const CALL_REASONS = [
  'OK',
  'NOT_AVAILABLE',
  'CALLER_HANGUP',
  'CALLEE_HANGUP',
  'MANAGER_HANGUP',
  'DID_NOT_FOUND',
  'INVALID_SCRIPT',
  'UNKNOWN_PRODUCT',
  'NO_MORE_ROUTES',
  'ERROR',
] as const;

const ListCallsSchema = {
  serviceId: z.string().uuid().optional().describe('Only include calls for this Voice service ID'),
  from: z.string().trim().min(1).optional().describe('Only include calls from this origin'),
  to: z.string().trim().min(1).optional().describe('Only include calls to this destination'),
  callType: z.enum(CALL_TYPES).optional().describe('Only include calls using this channel type'),
  startTime: z
    .string()
    .datetime({ offset: true })
    .optional()
    .describe('Only include calls started at or after this ISO 8601 datetime'),
  endTime: z
    .string()
    .datetime({ offset: true })
    .optional()
    .describe('Only include calls ended before this ISO 8601 datetime'),
  callResult: z.enum(CALL_RESULTS).optional().describe('Only include calls with this result'),
  callReason: z.enum(CALL_REASONS).optional().describe('Only include calls with this completion reason'),
  page: z.number().int().min(1).optional().describe('The 1-based page number to return'),
  pageSize: z.number().int().min(1).optional().describe('The number of calls to return on this page'),
  region: VoiceRegion,
};

type ListCalls = z.infer<z.ZodObject<typeof ListCallsSchema>>;

const TOOL_KEY: VoiceToolKey = 'listCalls';
const TOOL_NAME = getToolName(TOOL_KEY);

export const registerListCalls = (server: McpServer, tags: Tags[]) => {
  if (!matchesAnyTag(tags, voiceToolsConfig[TOOL_KEY].tags)) {
    return;
  }

  registerTracedTool(
    server,
    TOOL_NAME,
    {
      description:
        'List and filter voice call legs by service, endpoints, channel, time range, result, or reason. Results are ' +
        'returned one page at a time with pagination metadata. Without a region, every Voice region is listed and ' +
        'each call carries the region it lives in: pass that region to get-call-information, and to list-calls to ' +
        'page further in that region.',
      inputSchema: ListCallsSchema,
    },
    listCallsHandler,
  );
};

type ListCallsFilters = Omit<ListCalls, 'region'>;

type RegionPage = {
  calls: Record<string, unknown>[];
  returned_count: number;
  has_next_page: boolean;
  next_page: number | null;
};

const ALL_REGIONS_NOTE =
  'Listed across every Voice region: the "region" of each call is where it lives. To page further, call ' +
  'list-calls again with "region" set to a region whose has_next_page is true.';

/** One page of one region, each call tagged with the region that holds it. */
const listCallsInRegion = async (
  { voice }: VoiceV2Client,
  region: VoiceRegionValue | undefined,
  { serviceId, from, to, callType, startTime, endTime, callResult, callReason, page, pageSize }: ListCallsFilters,
): Promise<RegionPage> => {
  const response = await voice.calls.list({
    serviceId,
    from,
    to,
    callType,
    startTime: startTime ? new Date(startTime) : undefined,
    endTime: endTime ? new Date(endTime) : undefined,
    callResult,
    callReason,
    page,
    pageSize,
  });
  const currentPage = page ?? 1;
  return {
    calls: response.data.map((call) => ({ ...call, region })),
    returned_count: response.data.length,
    has_next_page: response.hasNextPage,
    next_page: response.hasNextPage ? currentPage + 1 : null,
  };
};

const errorMessage = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/**
 * Without a region, every Voice region is asked for the same page in parallel: the logs of a call
 * live in the region that handled it, and the global endpoint reaches only one of them.
 */
const listCallsInEveryRegion = async (filters: ListCallsFilters): Promise<IPromptResponse> => {
  const clients: Partial<Record<VoiceRegionValue, VoiceV2Client>> = {};
  for (const region of VOICE_REGIONS) {
    const maybeClient = getVoiceV2Client(TOOL_NAME, region);
    if (isPromptResponse(maybeClient)) {
      return maybeClient.promptResponse;
    }
    clients[region] = maybeClient;
  }

  const settled = await Promise.all(
    VOICE_REGIONS.map((region) =>
      listCallsInRegion(clients[region]!, region, filters).then(
        (regionPage) => ({ region, regionPage }),
        (error: unknown) => ({ region, error: errorMessage(error) }),
      ),
    ),
  );

  const errors: Partial<Record<VoiceRegionValue, string>> = {};
  const perRegion: Partial<Record<VoiceRegionValue, Omit<RegionPage, 'calls'>>> = {};
  const calls: Record<string, unknown>[] = [];
  for (const outcome of settled) {
    if ('error' in outcome) {
      errors[outcome.region] = outcome.error;
      continue;
    }
    const { calls: regionCalls, ...pagination } = outcome.regionPage;
    perRegion[outcome.region] = pagination;
    calls.push(...regionCalls);
  }

  if (Object.keys(perRegion).length === 0) {
    return new PromptResponse(JSON.stringify({ success: false, error: 'No Voice region answered.', errors }))
      .promptResponse;
  }

  return new PromptResponse(
    JSON.stringify({
      success: true,
      calls,
      pagination: {
        page: filters.page ?? 1,
        page_size: filters.pageSize,
        returned_count: calls.length,
        per_region: perRegion,
      },
      ...(Object.keys(errors).length > 0 && { errors }),
      note: ALL_REGIONS_NOTE,
    }),
  ).promptResponse;
};

export const listCallsHandler = async ({ region, ...filters }: ListCalls): Promise<IPromptResponse> => {
  // One fixed Voice host (no `{region}` in SINCH_VOICE_URL) serves every region: one request, no
  // region tag and no "other regions" hint, since there is nowhere else to look.
  const regionalized = isSinchVoiceUrlRegionalized();
  if (!region && regionalized) {
    return listCallsInEveryRegion(filters);
  }

  return runVoiceV2Handler(
    TOOL_NAME,
    async (client) => {
      const { calls, ...pagination } = await listCallsInRegion(client, region, filters);
      return new PromptResponse(
        JSON.stringify({
          success: true,
          calls,
          pagination: { page: filters.page ?? 1, page_size: filters.pageSize, ...pagination },
          ...(calls.length === 0 && regionalized && { hint: otherVoiceRegionsHint(region) }),
        }),
      ).promptResponse;
    },
    { region },
  );
};
