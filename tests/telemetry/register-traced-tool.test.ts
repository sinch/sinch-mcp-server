import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { SpanStatusCode } from '@opentelemetry/api';
import { z } from 'zod';
import { ATTR_AUTH_METHOD, ATTR_TOOL_NAME } from '../../src/telemetry/constants';
import { mockEnv, resetMockEnv } from '../helpers/mock-env';

jest.mock(
  '@sinch/sdk-core/package.json',
  () => ({
    version: '1.0.0',
  }),
  { virtual: true },
);

declare global {
  var __otelTestMocks: {
    mockEnd: jest.Mock;
    mockSetAttribute: jest.Mock;
    mockSetStatus: jest.Mock;
    mockRecordException: jest.Mock;
    mockStartActiveSpan: jest.Mock;
  };
}

jest.mock('@opentelemetry/api', () => {
  const actual = jest.requireActual('@opentelemetry/api');
  const mockSpan = {
    end: jest.fn(),
    setAttribute: jest.fn(),
    setStatus: jest.fn(),
    recordException: jest.fn(),
  };
  const mockStartActiveSpan = jest.fn((_name: string, fn: (span: typeof mockSpan) => unknown) => fn(mockSpan));

  globalThis.__otelTestMocks = {
    mockEnd: mockSpan.end,
    mockSetAttribute: mockSpan.setAttribute,
    mockSetStatus: mockSpan.setStatus,
    mockRecordException: mockSpan.recordException,
    mockStartActiveSpan,
  };

  return {
    ...actual,
    trace: {
      ...actual.trace,
      getTracer: () => ({
        startActiveSpan: mockStartActiveSpan,
      }),
    },
  };
});

const mockToolCallsAdd = jest.fn();
const mockToolErrorsAdd = jest.fn();
const mockToolDurationRecord = jest.fn();

jest.mock('../../src/telemetry/metrics', () => ({
  getToolMetrics: () => ({
    toolCallsTotal: { add: mockToolCallsAdd },
    toolErrorsTotal: { add: mockToolErrorsAdd },
    toolDurationMs: { record: mockToolDurationRecord },
    sinchApiDurationMs: { record: jest.fn() },
  }),
}));

/* eslint-disable @typescript-eslint/no-require-imports -- load after jest mocks are registered */
const { registerTracedTool, setProjectIdArgumentEnabled, setSpanContextResolver } =
  require('../../src/telemetry/register-traced-tool') as typeof import('../../src/telemetry/register-traced-tool');
const { getToolProjectId } =
  require('../../src/auth/tool-project-id') as typeof import('../../src/auth/tool-project-id');
/* eslint-enable @typescript-eslint/no-require-imports */

const otelMocks = () => globalThis.__otelTestMocks;

beforeEach(() => {
  jest.clearAllMocks();
  resetMockEnv();
});

test('registerTracedTool wraps handler with span attributes and records success metrics', async () => {
  mockEnv.PROJECT_ID = 'project-123';
  mockEnv.KEY_ID = 'key-id';
  mockEnv.KEY_SECRET = 'key-secret';

  const server = new McpServer({ name: 'test', version: '1.0.0' });
  const handler = jest.fn().mockResolvedValue({ content: [{ type: 'text', text: 'ok' }] });

  registerTracedTool(server, 'test-tool', { description: 'A test tool' }, handler);

  const registeredTool = (
    server as unknown as {
      _registeredTools: Record<string, { handler: (...args: unknown[]) => unknown }>;
    }
  )._registeredTools['test-tool'];
  const result = await registeredTool.handler({}, {} as never);

  expect(result).toEqual({ content: [{ type: 'text', text: 'ok' }] });
  expect(otelMocks().mockStartActiveSpan).toHaveBeenCalledWith('mcp.tool/test-tool', expect.any(Function));
  expect(otelMocks().mockSetAttribute).toHaveBeenCalledWith(ATTR_TOOL_NAME, 'test-tool');
  expect(otelMocks().mockSetAttribute).toHaveBeenCalledWith(ATTR_AUTH_METHOD, 'oauth2_project_credentials');
  expect(otelMocks().mockSetAttribute).toHaveBeenCalledWith('project.id', 'project-123');
  expect(otelMocks().mockSetStatus).toHaveBeenCalledWith({ code: SpanStatusCode.OK });
  expect(mockToolCallsAdd).toHaveBeenCalledWith(1, {
    'tool.name': 'test-tool',
    status: 'success',
  });
  expect(mockToolDurationRecord).toHaveBeenCalled();
  expect(otelMocks().mockEnd).toHaveBeenCalled();
});

test('registerTracedTool records error metrics when handler throws', async () => {
  const server = new McpServer({ name: 'test', version: '1.0.0' });
  const handler = jest.fn().mockRejectedValue(new Error('boom'));

  registerTracedTool(server, 'failing-tool', { description: 'Fails' }, handler);

  const registeredTool = (
    server as unknown as {
      _registeredTools: Record<string, { handler: (...args: unknown[]) => unknown }>;
    }
  )._registeredTools['failing-tool'];

  await expect(registeredTool.handler({} as never, {} as never)).rejects.toThrow('boom');

  expect(otelMocks().mockSetStatus).toHaveBeenCalledWith({ code: SpanStatusCode.ERROR });
  expect(otelMocks().mockRecordException).toHaveBeenCalled();
  expect(mockToolCallsAdd).toHaveBeenCalledWith(1, {
    'tool.name': 'failing-tool',
    status: 'error',
  });
  expect(mockToolErrorsAdd).toHaveBeenCalledWith(1, {
    'tool.name': 'failing-tool',
    'error.type': 'Error',
  });
});

test('registerTracedTool records an isError result as an error and returns it unchanged', async () => {
  const server = new McpServer({ name: 'test', version: '1.0.0' });
  const errorResult = { content: [{ type: 'text', text: '{"success":false}' }], isError: true };
  const handler = jest.fn().mockResolvedValue(errorResult);

  registerTracedTool(server, 'error-result-tool', { description: 'Returns an error result' }, handler);

  const registeredTool = (
    server as unknown as {
      _registeredTools: Record<string, { handler: (...args: unknown[]) => unknown }>;
    }
  )._registeredTools['error-result-tool'];
  const result = await registeredTool.handler({} as never, {} as never);

  expect(result).toBe(errorResult);
  expect(otelMocks().mockSetStatus).toHaveBeenCalledWith({ code: SpanStatusCode.ERROR });
  expect(otelMocks().mockSetStatus).not.toHaveBeenCalledWith({ code: SpanStatusCode.OK });
  expect(otelMocks().mockRecordException).not.toHaveBeenCalled();
  expect(mockToolCallsAdd).toHaveBeenCalledTimes(1);
  expect(mockToolCallsAdd).toHaveBeenCalledWith(1, {
    'tool.name': 'error-result-tool',
    status: 'error',
  });
  expect(mockToolErrorsAdd).toHaveBeenCalledWith(1, {
    'tool.name': 'error-result-tool',
    'error.type': 'ToolResultError',
  });
  expect(mockToolDurationRecord).toHaveBeenCalled();
  expect(otelMocks().mockEnd).toHaveBeenCalled();
});

test('registerTracedTool treats isError: false as a success', async () => {
  const server = new McpServer({ name: 'test', version: '1.0.0' });
  const handler = jest.fn().mockResolvedValue({ content: [{ type: 'text', text: 'ok' }], isError: false });

  registerTracedTool(server, 'ok-tool', { description: 'Succeeds' }, handler);

  const registeredTool = (
    server as unknown as {
      _registeredTools: Record<string, { handler: (...args: unknown[]) => unknown }>;
    }
  )._registeredTools['ok-tool'];
  await registeredTool.handler({} as never, {} as never);

  expect(otelMocks().mockSetStatus).toHaveBeenCalledWith({ code: SpanStatusCode.OK });
  expect(mockToolCallsAdd).toHaveBeenCalledWith(1, { 'tool.name': 'ok-tool', status: 'success' });
  expect(mockToolErrorsAdd).not.toHaveBeenCalled();
});

const callTool = async (name: string, toolResult: unknown) => {
  const server = new McpServer({ name: 'test', version: '1.0.0' });
  registerTracedTool(server, name, { description: name }, jest.fn().mockResolvedValue(toolResult));
  const registeredTool = (
    server as unknown as {
      _registeredTools: Record<string, { handler: (...args: unknown[]) => unknown }>;
    }
  )._registeredTools[name];
  return registeredTool.handler({} as never, {} as never);
};

test('registerTracedTool flags a success:false JSON result with isError and records an error', async () => {
  const text = JSON.stringify({ success: false, error: 'boom' });

  const result = await callTool('json-failure-tool', { role: 'assistant', content: [{ type: 'text', text }] });

  expect(result).toEqual({ role: 'assistant', content: [{ type: 'text', text }], isError: true });
  expect(otelMocks().mockSetStatus).toHaveBeenCalledWith({ code: SpanStatusCode.ERROR });
  expect(mockToolCallsAdd).toHaveBeenCalledWith(1, { 'tool.name': 'json-failure-tool', status: 'error' });
  expect(mockToolErrorsAdd).toHaveBeenCalledWith(1, {
    'tool.name': 'json-failure-tool',
    'error.type': 'ToolResultError',
  });
});

test.each([
  ['success:true JSON', JSON.stringify({ success: true, data: [] })],
  ['nested success:false', JSON.stringify({ success: true, data: { success: false } })],
  ['plain text', 'Message sent'],
])('registerTracedTool leaves a %s result as a success', async (_label, text) => {
  const toolResult = { content: [{ type: 'text', text }] };

  const result = await callTool('ok-json-tool', toolResult);

  expect(result).toBe(toolResult);
  expect(otelMocks().mockSetStatus).toHaveBeenCalledWith({ code: SpanStatusCode.OK });
  expect(mockToolErrorsAdd).not.toHaveBeenCalled();
});

describe('the projectId argument', () => {
  const PROJECT_ID = 'c36f3d3d-1513-4edd-ae42-11995557ff61';
  type Registered = { inputSchema?: { shape?: Record<string, unknown> }; handler: (...args: unknown[]) => unknown };
  const register = (options?: { projectScoped?: boolean }) => {
    const server = new McpServer({ name: 'test', version: '1.0.0' });
    const handler = jest.fn(async () => ({ content: [{ type: 'text', text: getToolProjectId() ?? 'none' }] }));
    registerTracedTool(server, 'scoped-tool', { description: 'x', inputSchema: { foo: z.number() } }, handler, options);
    const registered = (server as unknown as { _registeredTools: Record<string, Registered> })._registeredTools[
      'scoped-tool'
    ];
    return { handler, registered };
  };

  afterEach(() => {
    setProjectIdArgumentEnabled(true);
  });

  test('is added to the schema, stripped before the handler, and sets the tool project for the call', async () => {
    mockEnv.PROJECT_ID = 'server-project';
    const { handler, registered } = register();

    expect(registered.inputSchema?.shape).toHaveProperty('projectId');
    expect(registered.inputSchema?.shape).toHaveProperty('foo');
    const result = await registered.handler({ projectId: PROJECT_ID, foo: 1 }, {} as never);

    expect(handler).toHaveBeenCalledWith({ foo: 1 }, {});
    expect(result).toEqual({ content: [{ type: 'text', text: PROJECT_ID }] });
    expect(otelMocks().mockSetAttribute).toHaveBeenCalledWith('project.id', PROJECT_ID);
    expect(getToolProjectId()).toBeUndefined();
  });

  test('a handler invoked without it runs on the credentials own project', async () => {
    const { registered } = register();

    const result = await registered.handler({ foo: 1 }, {} as never);

    expect(result).toEqual({ content: [{ type: 'text', text: 'none' }] });
  });

  test('projectScoped: false registers the tool unchanged', async () => {
    const { handler, registered } = register({ projectScoped: false });

    expect(registered.inputSchema?.shape).not.toHaveProperty('projectId');
    await registered.handler({ foo: 1 }, {} as never);

    expect(handler).toHaveBeenCalledWith({ foo: 1 }, {});
  });

  test('setProjectIdArgumentEnabled(false) registers every tool unchanged', () => {
    setProjectIdArgumentEnabled(false);
    const { registered } = register();

    expect(registered.inputSchema?.shape).not.toHaveProperty('projectId');
  });
});

// Keep last: the resolver is module state, so this replaces the default for every test below it.
test('a registered span context resolver replaces the env-based default', async () => {
  mockEnv.PROJECT_ID = 'server-project';
  mockEnv.KEY_ID = 'key-id';
  mockEnv.KEY_SECRET = 'key-secret';
  setSpanContextResolver(() => ({ authMethod: 'client-credentials', projectId: 'caller-project' }));

  await callTool('resolver-tool', { content: [{ type: 'text', text: 'ok' }] });

  expect(otelMocks().mockSetAttribute).toHaveBeenCalledWith(ATTR_AUTH_METHOD, 'client-credentials');
  expect(otelMocks().mockSetAttribute).toHaveBeenCalledWith('project.id', 'caller-project');
});
