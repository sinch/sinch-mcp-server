import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { registerListProjects, type ListProjectsOptions } from './list-projects';

export const registerProjectsTools = (server: McpServer, options: ListProjectsOptions = {}) => {
  registerListProjects(server, options);
};
