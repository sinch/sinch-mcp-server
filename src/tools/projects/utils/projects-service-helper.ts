import type { SinchHttpClient } from '@sinch/sdk-client';
import { resolveSinchOAuthCredentials } from '../../../auth/resolve-sinch-oauth-credentials';
import { PromptResponse } from '../../../types';
import { isPromptResponse } from '../../../utils';
import { createSubprojectHttpClient } from './subproject-client';

export type SubprojectService = {
  http: SinchHttpClient;
  /** The project of the credentials themselves: `list-projects` takes no `projectId`, so nothing overrides it. */
  parentProjectId: string;
};

export const getSubprojectService = (toolName: string): SubprojectService | PromptResponse => {
  const maybeCredentials = resolveSinchOAuthCredentials();
  if (isPromptResponse(maybeCredentials)) {
    return maybeCredentials;
  }
  return {
    http: createSubprojectHttpClient(maybeCredentials, toolName),
    parentProjectId: maybeCredentials.projectId,
  };
};
