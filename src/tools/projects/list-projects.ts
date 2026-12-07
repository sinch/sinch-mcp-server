import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { HttpStatus } from '../../http-status';
import { registerTracedTool } from '../../telemetry/register-traced-tool';
import { IPromptResponse, PromptResponse } from '../../types';
import { isPromptResponse } from '../../utils';
import { getSubprojectService } from './utils/projects-service-helper';
import { LIST_PROJECTS_TOOL_NAME } from './utils/projects-tools-helper';
import { listSubprojects, SubprojectApiError, type Subproject } from './utils/subproject-client';

const ListProjectsSchema = {
  pageSize: z.number().int().min(1).max(1000).optional().describe('Subprojects per page, 1 to 1000 (default 100).'),
  pageToken: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe('The nextPageToken of the previous answer, to get the next page of subprojects.'),
};

type ListProjects = z.infer<z.ZodObject<typeof ListProjectsSchema>>;

export type ListProjectsOptions = {
  /** The caller signed in with Sinch ID: no project of their own is known, and none can be listed yet. */
  delegatedUser?: boolean;
};

export const SIGNED_IN_INSTRUCTIONS =
  'No project can be listed for this sign-in. Ask the user for the project ID, the UUID shown next to the ' +
  'project name in the Sinch Build dashboard (https://dashboard.sinch.com/dashboard), and pass it as the ' +
  '"projectId" argument of every other tool. Never guess a project ID.';

const PROJECTS_INSTRUCTIONS =
  'Pass the "projectId" of the chosen entry as the "projectId" argument of the other tools. While ' +
  '"nextPageToken" is not null, call list-projects again with "pageToken" set to it to get more subprojects.';

export const CREDENTIALS_REFUSED_NOTE =
  'The Subprojects API refused these credentials (403 PERMISSION_DENIED), so the list holds only the main ' +
  'project. Its subprojects, if any, cannot be listed with them.';

export const NOT_FOUND_NOTE =
  'The Subprojects API answered 404 for the main project, so the list holds only the main project.';

type ProjectEntry =
  | { projectId: string; kind: 'parent' }
  | (Omit<Subproject, 'subprojectId'> & { projectId: string; kind: 'subproject' });

const result = (payload: Record<string, unknown>): IPromptResponse =>
  new PromptResponse(JSON.stringify(payload)).promptResponse;

const toEntry = ({ subprojectId, ...subproject }: Subproject): ProjectEntry => ({
  projectId: subprojectId,
  kind: 'subproject',
  ...subproject,
});

export const registerListProjects = (server: McpServer, options: ListProjectsOptions = {}) => {
  // No tag filter on purpose: every project-bound tool takes a projectId, and this is how a
  // caller finds one. No projectId argument either: it is the tool that produces them.
  registerTracedTool(
    server,
    LIST_PROJECTS_TOOL_NAME,
    {
      description:
        'Find the Sinch project IDs available to this session. Call it first when the user has not given a ' +
        'projectId. It returns a list of projects, each with a projectId to pass to the other tools: the main ' +
        'project and, page by page, its subprojects (use pageToken while nextPageToken is set). When the list ' +
        'is empty, the session cannot enumerate projects: ask the user for the project ID shown next to the ' +
        'project name in the Sinch Build dashboard, and never guess one.',
      inputSchema: ListProjectsSchema,
    },
    (args: ListProjects) => listProjectsHandler(args, options),
    { projectScoped: false },
  );
};

export const listProjectsHandler = async (
  { pageSize, pageToken }: ListProjects,
  { delegatedUser }: ListProjectsOptions = {},
): Promise<IPromptResponse> => {
  if (delegatedUser) {
    return result({ success: true, projects: [], nextPageToken: null, instructions: SIGNED_IN_INSTRUCTIONS });
  }

  const maybeService = getSubprojectService(LIST_PROJECTS_TOOL_NAME);
  if (isPromptResponse(maybeService)) {
    return maybeService.promptResponse;
  }
  const { http, parentProjectId } = maybeService;
  // The main project is listed once, on the first page.
  const parent: ProjectEntry[] = pageToken ? [] : [{ projectId: parentProjectId, kind: 'parent' }];

  const reply = (projects: ProjectEntry[], extra: Record<string, unknown> = {}): IPromptResponse =>
    result({
      success: true,
      parentProjectId,
      projects,
      pageCount: projects.length,
      nextPageToken: null,
      instructions: PROJECTS_INSTRUCTIONS,
      ...extra,
    });

  let page;
  try {
    page = await listSubprojects(http, parentProjectId, { pageSize, pageToken });
  } catch (error) {
    const status = error instanceof SubprojectApiError ? error.status : undefined;
    if (status === HttpStatus.UNAUTHORIZED) {
      return result({ success: false, error: (error as Error).message });
    }
    if (status === HttpStatus.FORBIDDEN) {
      return reply(parent, { note: CREDENTIALS_REFUSED_NOTE });
    }
    if (status === HttpStatus.NOT_FOUND) {
      return reply(parent, { note: NOT_FOUND_NOTE });
    }
    // The main project is an answer on its own; the subprojects are reported as missing.
    return reply(parent, { errors: [error instanceof Error ? error.message : String(error)] });
  }

  return reply([...parent, ...page.subprojects.map(toEntry)], { nextPageToken: page.nextPageToken ?? null });
};
