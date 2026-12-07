import { AsyncLocalStorage } from 'node:async_hooks';
import {
  ApiHttpError,
  type ApiFetchClient,
  type FileBuffer,
  type FileData,
  type HttpResponse,
  type PageResult,
} from '@sinch/sdk-client';
import { reportUpstreamResponse } from '../auth/upstream-challenge';
import { HttpStatus } from '../http-status';
import { getToolMetrics } from './metrics';

export const SINCH_API_TIMEOUT_MS = 60_000;

/**
 * The Sinch APIs timed here, as an interface so that code outside this package can add its own
 * (TypeScript declaration merging) without them being listed here.
 */
export interface SinchApiNames {
  conversation: true;
  numbers: true;
  voice: true;
  verification: true;
  number_lookup: true;
  provisioning: true;
  subproject: true;
}

export type SinchApiName = keyof SinchApiNames;

export type SinchApiOutcome = 'ok' | 'client_error' | 'server_error' | 'timeout' | 'network_error';

type ApiCallParameters = Parameters<ApiFetchClient['processCall']>[0];
type ApiCallParametersWithPagination = Parameters<ApiFetchClient['processCallWithPagination']>[0];
type HttpCallOverrides = Parameters<ApiFetchClient['processHttpCall']>[1];

type ResponsePlugin = NonNullable<ApiFetchClient['apiClientOptions']['responsePlugins']>[number];

type TimedMethod =
  'processCall' | 'processCallWithPagination' | 'processFileCall' | 'processCsvCall' | 'processHttpCall';

// The SDK returns only the parsed body, so a response plugin hands the exact status back to the timed call.
// It also reports every upstream response for step-up challenges; see timedSdkFetchClient for why its
// position among the response plugins matters.
const callStatus = new AsyncLocalStorage<{ statusCode?: number }>();

const statusCapturePlugin: ResponsePlugin = {
  load: (context) => ({
    transform: (data) => {
      const store = callStatus.getStore();
      if (store && typeof context.response?.status === 'number') {
        store.statusCode = context.response.status;
      }
      if (typeof context.response?.status === 'number') {
        reportUpstreamResponse(context.response.status, context.response.headers?.get?.('www-authenticate'));
      }
      return data;
    },
  }),
};

// Transport timeouts surface from the SDK as `[Empty response] <node-fetch message>`; anchoring on that marker
// keeps an operationId or URL containing "timeout" from matching.
const SDK_TIMEOUT_MESSAGE_PATTERN = /\[Empty response\] (?:network timeout at:|Response timeout while trying to fetch)/;

const isTimeoutError = (error: unknown): boolean => {
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  const { name, message } = error as { name?: unknown; message?: unknown };
  return name === 'TimeoutError' || (typeof message === 'string' && SDK_TIMEOUT_MESSAGE_PATTERN.test(message));
};

const getStatusCode = (error: unknown): number | undefined => {
  if (typeof error !== 'object' || error === null) {
    return undefined;
  }
  const { statusCode } = error as { statusCode?: unknown };
  return typeof statusCode === 'number' ? statusCode : undefined;
};

export const classifySinchApiOutcome = (statusCode: number | undefined, error?: unknown): SinchApiOutcome => {
  if (typeof statusCode === 'number') {
    if (statusCode === HttpStatus.REQUEST_TIMEOUT || statusCode === HttpStatus.GATEWAY_TIMEOUT) {
      return 'timeout';
    }
    if (statusCode >= HttpStatus.INTERNAL_SERVER_ERROR) {
      return 'server_error';
    }
    if (statusCode >= HttpStatus.BAD_REQUEST) {
      return 'client_error';
    }
    return 'ok';
  }
  if (error === undefined || error === null) {
    return 'ok';
  }
  return isTimeoutError(error) ? 'timeout' : 'network_error';
};

const recordSinchApiCall = (api: SinchApiName, startedAt: number, statusCode: string, outcome: SinchApiOutcome) => {
  getToolMetrics().sinchApiDurationMs.record(performance.now() - startedAt, {
    api,
    status_code: statusCode,
    outcome,
  });
};

const timeSinchApiCall = async <R>(api: SinchApiName, run: () => Promise<R>): Promise<R> => {
  const startedAt = performance.now();
  const store: { statusCode?: number } = {};
  try {
    const result = await callStatus.run(store, run);
    // File and CSV calls skip response plugins, so no exact status is available for them.
    recordSinchApiCall(api, startedAt, typeof store.statusCode === 'number' ? String(store.statusCode) : '2xx', 'ok');
    return result;
  } catch (error) {
    const statusCode = getStatusCode(error);
    recordSinchApiCall(
      api,
      startedAt,
      typeof statusCode === 'number' ? String(statusCode) : 'none',
      classifySinchApiOutcome(statusCode, error),
    );
    throw error;
  }
};

export const timedSdkFetchClient = <C extends Pick<ApiFetchClient, TimedMethod | 'apiClientOptions'>>(
  client: C,
  api: SinchApiName,
): C => {
  // Must run FIRST, before the SDK's default ExceptionResponse plugin: that one throws on any non-2xx
  // response, so a plugin placed after it never sees a 403. Appending here would silently disable
  // both the status metric for failed calls and the MCP step-up challenge (reportUpstreamResponse).
  client.apiClientOptions.responsePlugins = [statusCapturePlugin, ...(client.apiClientOptions.responsePlugins ?? [])];
  const { processCall, processCallWithPagination, processFileCall, processCsvCall, processHttpCall } = client;

  client.processCall = <T>(params: ApiCallParameters) =>
    timeSinchApiCall(api, () => processCall.call<C, [ApiCallParameters], Promise<T>>(client, params));
  client.processCallWithPagination = <T>(params: ApiCallParametersWithPagination) =>
    timeSinchApiCall(api, () =>
      processCallWithPagination.call<C, [ApiCallParametersWithPagination], Promise<PageResult<T>>>(client, params),
    );
  client.processFileCall = (params: ApiCallParameters) =>
    timeSinchApiCall(api, () => processFileCall.call<C, [ApiCallParameters], Promise<FileBuffer>>(client, params));
  client.processCsvCall = (params: ApiCallParameters) =>
    timeSinchApiCall(api, () => processCsvCall.call<C, [ApiCallParameters], Promise<FileData>>(client, params));
  // The low-level HTTP client (`SinchHttpClient`) goes through processHttpCall, which returns the raw
  // response and runs no response plugin: the status is read from the response itself, or from the
  // ApiHttpError the SDK throws for any status >= 400, and the challenge is reported from there.
  client.processHttpCall = (params: ApiCallParameters, overrides?: HttpCallOverrides) =>
    timeSinchApiCall(api, async () => {
      const store = callStatus.getStore();
      try {
        const response = await processHttpCall.call<C, [ApiCallParameters, HttpCallOverrides?], Promise<HttpResponse>>(
          client,
          params,
          overrides,
        );
        if (store) {
          store.statusCode = response.status;
        }
        reportUpstreamResponse(response.status, response.headers.getAll('www-authenticate')[0]);
        return response;
      } catch (error) {
        if (error instanceof ApiHttpError) {
          reportUpstreamResponse(error.response.status, error.response.headers.getAll('www-authenticate')[0]);
        }
        throw error;
      }
    });
  return client;
};

// Raw REST calls: adds a timeout and records the duration including the body read, which the timeout also covers.
// The body is buffered so the returned Response can't time out later, after the metric was recorded.
export const timedFetchSinchApi = async (
  api: SinchApiName,
  url: string,
  init: Omit<NonNullable<Parameters<typeof fetch>[1]>, 'signal'> = {},
): Promise<Response> => {
  const startedAt = performance.now();
  let statusCode: number | undefined;
  try {
    const response = await fetch(url, { ...init, signal: AbortSignal.timeout(SINCH_API_TIMEOUT_MS) });
    statusCode = response.status;
    reportUpstreamResponse(response.status, response.headers.get('www-authenticate'));
    const body = await response.arrayBuffer();
    const buffered = new Response(body.byteLength > 0 ? body : null, {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    });
    recordSinchApiCall(api, startedAt, String(statusCode), classifySinchApiOutcome(statusCode));
    return buffered;
  } catch (error) {
    const outcome = classifySinchApiOutcome(undefined, error);
    recordSinchApiCall(api, startedAt, typeof statusCode === 'number' ? String(statusCode) : 'none', outcome);
    if (outcome === 'timeout') {
      throw new Error(`Sinch ${api} API request timed out after ${SINCH_API_TIMEOUT_MS / 1000}s`, { cause: error });
    }
    throw error;
  }
};
