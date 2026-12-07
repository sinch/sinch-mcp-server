/**
 * `list-projects` is not in a tools config with tags: it is registered whatever `--tags` /
 * MCP_TAGS say, because every project-bound tool takes a `projectId` and this is how a caller
 * finds one.
 */
export const LIST_PROJECTS_TOOL_NAME = 'list-projects';
