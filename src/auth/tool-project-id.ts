import { AsyncLocalStorage } from 'node:async_hooks';
import type { SinchOAuthCredentials } from './sinch-oauth-credentials';

/**
 * The project a tool call acts on, from its `projectId` argument. Every project-bound tool
 * takes that argument, whatever the authentication: a Sinch ID sign-in names no project, and
 * an access key may belong to a parent project whose subprojects it can act on too.
 *
 * The store is set around each tool call by registerTracedTool, so the credential resolvers
 * read it without the handler having to pass it along. Outside a call, or for a tool
 * registered with `projectScoped: false`, it is empty and the credentials keep their own
 * project: the one in the access key, or PROJECT_ID.
 */
const toolProjectIdStorage = new AsyncLocalStorage<string>();

export const runWithToolProjectId = <T>(projectId: string, fn: () => T): T => toolProjectIdStorage.run(projectId, fn);

export const getToolProjectId = (): string | undefined => toolProjectIdStorage.getStore();

/**
 * Access-key credentials acting on the tool call's project when one is set. `cacheKey` stays
 * the key's own on purpose: the OAuth2 token depends on keyId and keySecret only, so one cached
 * token serves every subproject of a parent key.
 */
export const applyToolProjectId = (credentials: SinchOAuthCredentials): SinchOAuthCredentials => {
  const projectId = getToolProjectId();
  return projectId ? { ...credentials, projectId } : credentials;
};
