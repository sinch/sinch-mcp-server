import { McpServer, RegisteredTool } from '@modelcontextprotocol/sdk/server/mcp.js';
import { SpanStatusCode, trace } from '@opentelemetry/api';
import { z, ZodRawShape } from 'zod';
import { ATTR_AUTH_METHOD, ATTR_PROJECT_ID, ATTR_TOOL_NAME, SPAN_TOOL_PREFIX, TRACER_NAME } from './constants';
import { env } from '../env';
import { UUID_PATTERN } from '../auth/sinch-oauth-credentials';
import { getToolMetrics } from './metrics';

const tracer = trace.getTracer(TRACER_NAME);

export type SpanContext = {
  authMethod: string;
  projectId?: string | undefined;
};

export type SpanContextResolver = () => SpanContext;

const envAuthMethod = (): string => {
  if (env.PROJECT_ID && env.KEY_ID && env.KEY_SECRET) {
    return 'oauth2_project_credentials';
  }
  if (env.APPLICATION_KEY && env.APPLICATION_SECRET) {
    return 'application_signing';
  }
  if (env.MAILGUN_API_KEY) {
    return 'mailgun_api_key';
  }
  return 'unconfigured';
};

let resolveSpanContext: SpanContextResolver = () => ({
  authMethod: envAuthMethod(),
  projectId: env.PROJECT_ID,
});

export const setSpanContextResolver = (resolver: SpanContextResolver): void => {
  resolveSpanContext = resolver;
};

const isErrorResult = (result: unknown): boolean =>
  typeof result === 'object' && result !== null && (result as { isError?: unknown }).isError === true;

// Tools report failures as `{"success":false,...}` JSON text instead of throwing.
const reportsFailure = (result: unknown): boolean => {
  if (typeof result !== 'object' || result === null) {
    return false;
  }
  const content = (result as { content?: unknown }).content;
  const text = Array.isArray(content) ? (content[0] as { text?: unknown } | undefined)?.text : undefined;
  if (typeof text !== 'string' || !text.includes('"success":false')) {
    return false;
  }
  try {
    const parsed: unknown = JSON.parse(text);
    return typeof parsed === 'object' && parsed !== null && (parsed as { success?: unknown }).success === false;
  } catch {
    return false;
  }
};

const runWithTracing = async <T>(toolName: string, handler: () => T | Promise<T>): Promise<T> => {
  const metrics = getToolMetrics();
  const start = performance.now();

  return tracer.startActiveSpan(`${SPAN_TOOL_PREFIX}/${toolName}`, async (span) => {
    const { authMethod, projectId } = resolveSpanContext();
    span.setAttribute(ATTR_TOOL_NAME, toolName);
    span.setAttribute(ATTR_AUTH_METHOD, authMethod);
    if (projectId) {
      span.setAttribute(ATTR_PROJECT_ID, projectId);
    }

    const recordError = (errorType: string) => {
      span.setStatus({ code: SpanStatusCode.ERROR });
      metrics.toolCallsTotal.add(1, {
        'tool.name': toolName,
        status: 'error',
      });
      metrics.toolErrorsTotal.add(1, {
        'tool.name': toolName,
        'error.type': errorType,
      });
    };

    try {
      const result = await handler();
      if (isErrorResult(result)) {
        recordError('ToolResultError');
        return result;
      }
      if (reportsFailure(result)) {
        recordError('ToolResultError');
        return { ...result, isError: true };
      }
      span.setStatus({ code: SpanStatusCode.OK });
      metrics.toolCallsTotal.add(1, {
        'tool.name': toolName,
        status: 'success',
      });
      return result;
    } catch (error) {
      span.recordException(error instanceof Error ? error : new Error(String(error)));
      recordError(error instanceof Error ? error.name : 'Error');
      throw error;
    } finally {
      metrics.toolDurationMs.record(performance.now() - start, {
        'tool.name': toolName,
      });
      span.end();
    }
  });
};

type ToolConfig = {
  title?: string;
  description?: string;
  inputSchema?: ZodRawShape;
  outputSchema?: ZodRawShape;
  annotations?: Record<string, unknown>;
};

// Avoid ToolCallback<Schema> generics — they hit TS2589 (excessively deep Zod instantiation).
type ToolHandler = (args: never, extra: never) => unknown;

type RegisterToolFn = (name: string, config: ToolConfig, cb: ToolHandler) => RegisteredTool;

/**
 * A user signed in with Sinch ID may have access to many projects, and their token names none, so
 * every tool then takes the project as an argument. Access-key callers keep the key's project.
 * The HTTP layer registers a provider; over stdio there is none and tools are registered as-is.
 */
export type ToolProjectScope = {
  /** True when the current request needs a `projectId` argument on every tool. */
  requiresProjectId: () => boolean;
  /** Runs one tool call against the given project. */
  runWithProjectId: <T>(projectId: string, fn: () => T) => T;
};

let toolProjectScope: ToolProjectScope | undefined;

export const setToolProjectScope = (scope: ToolProjectScope | undefined): void => {
  toolProjectScope = scope;
};

export const PROJECT_ID_ARGUMENT = 'projectId';

/**
 * The model fills this in on every call, so a prompt injection can choose it, and it ends up in API
 * URL paths. A UUID cannot carry `/`, `..`, `?` or `#`, so it cannot steer a request to another path.
 */
export const projectIdArgument = z
  .string()
  .trim()
  .regex(UUID_PATTERN, 'projectId must be a Sinch project ID: a UUID such as 01234567-89ab-cdef-0123-456789abcdef')
  .describe(
    '(Required) The ID of the Sinch project to act on, a UUID as shown in the Sinch dashboard ' +
      '(e.g. 01234567-89ab-cdef-0123-456789abcdef).',
  );

export const registerTracedTool = (
  server: McpServer,
  name: string,
  config: ToolConfig,
  cb: ToolHandler,
): RegisteredTool => {
  const registerTool = server.registerTool.bind(server) as RegisterToolFn;
  const scope = toolProjectScope?.requiresProjectId() ? toolProjectScope : undefined;
  if (!scope) {
    return registerTool(name, config, (args, extra) => runWithTracing(name, () => cb(args, extra)));
  }

  const scopedConfig: ToolConfig = {
    ...config,
    inputSchema: { ...config.inputSchema, [PROJECT_ID_ARGUMENT]: projectIdArgument },
  };
  return registerTool(name, scopedConfig, (args, extra) => {
    const { [PROJECT_ID_ARGUMENT]: projectId, ...toolArgs } = args as Record<string, unknown>;
    return scope.runWithProjectId(String(projectId), () =>
      runWithTracing(name, () => (cb as (a: unknown, e: unknown) => unknown)(toolArgs, extra)),
    );
  });
};
