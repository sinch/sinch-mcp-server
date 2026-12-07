import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { PromptResponse } from '../../../src/types';
import {
  CREDENTIALS_REFUSED_NOTE,
  listProjectsHandler,
  NOT_FOUND_NOTE,
  registerListProjects,
  SIGNED_IN_INSTRUCTIONS,
} from '../../../src/tools/projects/list-projects';
import { getSubprojectService } from '../../../src/tools/projects/utils/projects-service-helper';
import {
  listSubprojects,
  SubprojectApiError,
  SubprojectResponseError,
} from '../../../src/tools/projects/utils/subproject-client';
import { setProjectIdArgumentEnabled } from '../../../src/telemetry/register-traced-tool';

jest.mock('../../../src/tools/projects/utils/projects-service-helper');
jest.mock('../../../src/tools/projects/utils/subproject-client', () => ({
  ...jest.requireActual('../../../src/tools/projects/utils/subproject-client'),
  listSubprojects: jest.fn(),
}));

const PARENT = 'c36f3d3d-1513-4edd-ae42-11995557ff61';
const http = { get: jest.fn() };
const mockedService = getSubprojectService as jest.MockedFunction<typeof getSubprojectService>;
const mockedList = listSubprojects as jest.MockedFunction<typeof listSubprojects>;

const subproject = (id: string) => ({
  subprojectId: id,
  parentProjectId: PARENT,
  displayName: `Customer ${id}`,
  deleted: false,
  createTime: '2026-01-01T00:00:00Z',
  updateTime: '2026-01-02T00:00:00Z',
});

const parse = (result: { content: { text: string }[] }) => JSON.parse(result.content[0].text);

describe('listProjectsHandler', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockedService.mockReturnValue({ http: http as never, parentProjectId: PARENT });
  });

  it('tells a signed-in user to ask for the project, without any API call', async () => {
    const result = parse(await listProjectsHandler({}, { delegatedUser: true }));

    expect(result).toEqual({ success: true, projects: [], nextPageToken: null, instructions: SIGNED_IN_INSTRUCTIONS });
    expect(mockedService).not.toHaveBeenCalled();
  });

  it('returns the main project first, then the first page of subprojects with the next token', async () => {
    mockedList.mockResolvedValue({ subprojects: [subproject('sub-1'), subproject('sub-2')], nextPageToken: 'tok-2' });

    const result = parse(await listProjectsHandler({ pageSize: 2 }));

    expect(mockedList).toHaveBeenCalledWith(http, PARENT, { pageSize: 2, pageToken: undefined });
    expect(result).toMatchObject({
      success: true,
      parentProjectId: PARENT,
      projects: [
        { projectId: PARENT, kind: 'parent' },
        { projectId: 'sub-1', kind: 'subproject', displayName: 'Customer sub-1', deleted: false },
        { projectId: 'sub-2', kind: 'subproject' },
      ],
      pageCount: 3,
      nextPageToken: 'tok-2',
    });
    expect(result.instructions).toContain('pageToken');
    expect(result.projects[1]).not.toHaveProperty('subprojectId');
  });

  it('lists only subprojects on a later page, and null when it is the last one', async () => {
    mockedList.mockResolvedValue({ subprojects: [subproject('sub-3')] });

    const result = parse(await listProjectsHandler({ pageToken: 'tok-2' }));

    expect(mockedList).toHaveBeenCalledWith(http, PARENT, { pageSize: undefined, pageToken: 'tok-2' });
    expect(result.projects).toEqual([expect.objectContaining({ projectId: 'sub-3', kind: 'subproject' })]);
    expect(result.nextPageToken).toBeNull();
    expect(result.pageCount).toBe(1);
  });

  it('fails on a 401: the credentials are not usable', async () => {
    mockedList.mockRejectedValue(
      new SubprojectApiError(401, 'UNAUTHENTICATED', 'Subproject API error (401 UNAUTHENTICATED)'),
    );

    const result = parse(await listProjectsHandler({}));

    expect(result).toEqual({ success: false, error: 'Subproject API error (401 UNAUTHENTICATED)' });
  });

  it.each([
    [403, CREDENTIALS_REFUSED_NOTE],
    [404, NOT_FOUND_NOTE],
  ])('answers the main project alone with a note on a %s', async (status, note) => {
    mockedList.mockRejectedValue(new SubprojectApiError(status, undefined, `Subproject API error (${status})`));

    const result = parse(await listProjectsHandler({}));

    expect(result).toMatchObject({
      success: true,
      projects: [{ projectId: PARENT, kind: 'parent' }],
      pageCount: 1,
      nextPageToken: null,
      note,
    });
    expect(result.note).not.toMatch(/access key|not enabled/i);
  });

  it('answers the main project with the error on any other failure', async () => {
    mockedList.mockRejectedValue(new SubprojectResponseError('odd body'));

    const result = parse(await listProjectsHandler({}));

    expect(result).toMatchObject({
      success: true,
      projects: [{ projectId: PARENT, kind: 'parent' }],
      errors: ['odd body'],
    });
  });

  it('returns the credentials prompt when none are configured', async () => {
    mockedService.mockReturnValue(new PromptResponse('Missing env vars', { isError: true }));

    const result = await listProjectsHandler({});

    expect(result).toMatchObject({ isError: true, content: [{ text: 'Missing env vars' }] });
    expect(mockedList).not.toHaveBeenCalled();
  });
});

describe('registerListProjects', () => {
  type Registered = { inputSchema?: { shape?: Record<string, unknown> } };
  const registered = (server: McpServer) =>
    (server as unknown as { _registeredTools: Record<string, Registered> })._registeredTools['list-projects'];

  afterEach(() => setProjectIdArgumentEnabled(true));

  it('takes no required argument and no projectId, even where every other tool takes one', () => {
    setProjectIdArgumentEnabled(true);
    const server = new McpServer({ name: 'test', version: '1.0.0' });

    registerListProjects(server);

    const shape = registered(server).inputSchema?.shape ?? {};
    expect(Object.keys(shape).sort()).toEqual(['pageSize', 'pageToken']);
    expect(z.object(shape as z.ZodRawShape).safeParse({}).success).toBeTrue();
    expect(z.object(shape as z.ZodRawShape).safeParse({ pageSize: 1001 }).success).toBeFalse();
    expect(z.object(shape as z.ZodRawShape).safeParse({ pageSize: 0 }).success).toBeFalse();
  });
});
