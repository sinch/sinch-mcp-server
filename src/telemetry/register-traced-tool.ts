import { McpServer, RegisteredTool } from '@modelcontextprotocol/sdk/server/mcp.js';
import { SpanStatusCode, trace } from '@opentelemetry/api';
import { z, ZodRawShape } from 'zod';
import { ATTR_AUTH_METHOD, ATTR_PROJECT_ID, ATTR_TOOL_NAME, SPAN_TOOL_PREFIX, TRACER_NAME } from './constants';
import { env } from '../env';
import { UUID_PATTERN } from '../auth/sinch-oauth-credentials';
import { getToolProjectId, runWithToolProjectId } from '../auth/tool-project-id';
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
  projectId: getToolProjectId() ?? env.PROJECT_ID,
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
 * Every project-bound tool takes the project to act on as a `projectId` argument, whatever the
 * authentication: a Sinch ID sign-in names no project, and an access key may belong to a parent
 * project whose subprojects it can act on. The argument is stripped before the handler runs and
 * set in the tool-project store, where the credential resolvers pick it up.
 *
 * The one deployment that does not take it is `sinchid-agent`: the verified JWT names the
 * project there, and the agent's credentials are loaded for that project alone. The HTTP layer
 * turns the argument off for it with setProjectIdArgumentEnabled.
 */
let projectIdArgumentEnabled = true;

export const setProjectIdArgumentEnabled = (enabled: boolean): void => {
  projectIdArgumentEnabled = enabled;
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
    '(Required) The ID of the Sinch project to act on, a UUID (e.g. 01234567-89ab-cdef-0123-456789abcdef). ' +
      'If you do not have one, call list-projects first; a subproject ID is accepted.',
  );

export type RegisterTracedToolOptions = {
  /**
   * `false` keeps the `projectId` argument off a tool whose API call carries no project, in the
   * URL or in the authentication (Mailgun API key, Verification application key), or a tool a
   * caller has to be able to use before it knows any project (`list-projects`). Its credentials
   * then keep their own project: the one in the access key, or PROJECT_ID.
   */
  projectScoped?: boolean;
};

export const registerTracedTool = (
  server: McpServer,
  name: string,
  config: ToolConfig,
  cb: ToolHandler,
  options: RegisterTracedToolOptions = {},
): RegisteredTool => {
  const registerTool = server.registerTool.bind(server) as RegisterToolFn;
  const projectScoped = options.projectScoped !== false && projectIdArgumentEnabled;
  if (!projectScoped) {
    return registerTool(name, config, (args, extra) => runWithTracing(name, () => cb(args, extra)));
  }

  const scopedConfig: ToolConfig = {
    ...config,
    inputSchema: { ...config.inputSchema, [PROJECT_ID_ARGUMENT]: projectIdArgument },
  };
  return registerTool(name, scopedConfig, (args, extra) => {
    const { [PROJECT_ID_ARGUMENT]: projectId, ...toolArgs } = args as Record<string, unknown>;
    const run = () => runWithTracing(name, () => (cb as (a: unknown, e: unknown) => unknown)(toolArgs, extra));
    // The MCP SDK validates the argument before this runs; a handler invoked directly (tests)
    // without one runs on the credentials' own project rather than on the string "undefined".
    return typeof projectId === 'string' ? runWithToolProjectId(projectId, run) : run();
  });
};
