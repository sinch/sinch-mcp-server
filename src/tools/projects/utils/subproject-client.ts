import {
  AdditionalHeadersRequest,
  ApiFetchClient,
  ApiHttpError,
  buildHeader,
  SinchHttpClient,
  type HttpResponse,
} from '@sinch/sdk-client';
import { z } from 'zod';
import { getSinchAuthPlugin, type SinchApiCredentials } from '../../../auth/sinch-api-credentials';
import { getSinchSubprojectUrl } from '../../../sinch-api-hosts';
import { timedSdkFetchClient } from '../../../telemetry/sinch-api-metrics';
import { formatUserAgent } from '../../../utils';
import { sdkLogger } from '../../../telemetry/sdk-logger';

// The Subproject API (https://developers.sinch.com/docs/subprojects/api-reference/): the SDK has
// no client for it, so its low-level HTTP client is used with the same authentication plugin,
// User-Agent and timing as the SDK services.

/** A subproject, as `GET /v1/projects/{parentProjectId}/subprojects` returns it. */
export type Subproject = {
  subprojectId: string;
  parentProjectId: string;
  displayName: string;
  labels?: Record<string, string>;
  deleted: boolean;
  createTime: string;
  updateTime: string;
};

export type SubprojectPage = {
  subprojects: Subproject[];
  /** The token of the next page; absent on the last page. */
  nextPageToken?: string;
};

export type ListSubprojectsOptions = {
  /** 1 to 1000; the API defaults to 100. */
  pageSize?: number;
  pageToken?: string;
};

// Proto3 JSON leaves empty fields out, so an empty list and an empty token may both be missing.
const SubprojectSchema = z.object({
  subprojectId: z.string().min(1),
  parentProjectId: z.string().min(1),
  displayName: z.string(),
  labels: z.record(z.string()).optional(),
  deleted: z.boolean().default(false),
  createTime: z.string(),
  updateTime: z.string(),
});

const ListSubprojectsResponseSchema = z.object({
  subprojects: z.array(SubprojectSchema).default([]),
  nextPageToken: z.string().optional(),
});

const ErrorBodySchema = z.object({
  error: z.object({
    code: z.number().optional(),
    message: z.string().optional(),
    status: z.string().optional(),
  }),
});

/** A response with a status >= 400: `errorStatus` is the API's own code, e.g. PERMISSION_DENIED. */
export class SubprojectApiError extends Error {
  constructor(
    readonly status: number,
    readonly errorStatus: string | undefined,
    message: string,
  ) {
    super(message);
    this.name = 'SubprojectApiError';
  }
}

/** A 2xx response whose body is not a list of subprojects. */
export class SubprojectResponseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SubprojectResponseError';
  }
}

export const createSubprojectHttpClient = (credentials: SinchApiCredentials, toolName: string): SinchHttpClient => {
  const { projectId } = credentials;
  const fetcher = timedSdkFetchClient(
    new ApiFetchClient({
      logger: sdkLogger,
      projectId,
      requestPlugins: [
        getSinchAuthPlugin(credentials),
        new AdditionalHeadersRequest({ headers: buildHeader('User-Agent', formatUserAgent(toolName, projectId)) }),
      ],
    }),
    'subproject',
  );
  // Remove the VersionRequest plugin, as we override the user-agent header.
  fetcher.apiClientOptions.requestPlugins?.shift();

  const http = new SinchHttpClient({});
  http.lazyClient.apiFetchClient = fetcher;
  return http;
};

// The SDK keeps the failed response buffered, so its body is still readable here.
const readErrorBody = async (response: HttpResponse): Promise<unknown> => {
  try {
    return await response.content.asJson();
  } catch {
    return undefined;
  }
};

const toSubprojectApiError = async (error: ApiHttpError): Promise<SubprojectApiError> => {
  const status = error.response.status;
  const body = ErrorBodySchema.safeParse(await readErrorBody(error.response));
  const errorStatus = body.success ? body.data.error.status : undefined;
  const detail = body.success && body.data.error.message ? `: ${body.data.error.message}` : '';
  const statusLabel = errorStatus ? `${status} ${errorStatus}` : String(status);
  return new SubprojectApiError(status, errorStatus, `Subproject API error (${statusLabel})${detail}`);
};

const parsePage = async (response: HttpResponse): Promise<SubprojectPage> => {
  const parsed = ListSubprojectsResponseSchema.safeParse(await response.content.asJson());
  if (!parsed.success) {
    throw new SubprojectResponseError(
      `The Subproject API answered with a body that is not a list of subprojects: ${parsed.error.message}`,
    );
  }
  const { subprojects, nextPageToken } = parsed.data;
  return { subprojects, ...(nextPageToken && { nextPageToken }) };
};

export const listSubprojects = async (
  http: SinchHttpClient,
  parentProjectId: string,
  { pageSize, pageToken }: ListSubprojectsOptions = {},
): Promise<SubprojectPage> => {
  const queryParams = new URLSearchParams();
  if (pageSize !== undefined) {
    queryParams.set('pageSize', String(pageSize));
  }
  if (pageToken) {
    queryParams.set('pageToken', pageToken);
  }
  // Encoded: the parent comes from the credentials, which are not validated as a UUID.
  const url = `${getSinchSubprojectUrl()}/v1/projects/${encodeURIComponent(parentProjectId)}/subprojects`;

  let response: HttpResponse;
  try {
    response = await http.get(url, { queryParams, headers: { accept: 'application/json' } });
  } catch (error) {
    throw error instanceof ApiHttpError ? await toSubprojectApiError(error) : error;
  }
  return parsePage(response);
};
