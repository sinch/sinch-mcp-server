import type { SinchApiCredentials } from './sinch-api-credentials';
import { sinchOAuthCredentialsFromEnv } from './sinch-oauth-credentials';
import { applyToolProjectId } from './tool-project-id';
import { PromptResponse } from '../types';

export type SinchOAuthCredentialsResolver = () => SinchApiCredentials | PromptResponse;

// The env triple is the base: a tool call's `projectId` argument names the project to act on.
let resolveCredentials: SinchOAuthCredentialsResolver = () => {
  const fromEnv = sinchOAuthCredentialsFromEnv();
  return fromEnv
    ? applyToolProjectId(fromEnv)
    : new PromptResponse('Missing env vars: PROJECT_ID, KEY_ID, KEY_SECRET.', { isError: true });
};

export const setSinchOAuthCredentialsResolver = (resolver: SinchOAuthCredentialsResolver): void => {
  resolveCredentials = resolver;
};

export const resolveSinchOAuthCredentials = (): SinchApiCredentials | PromptResponse => resolveCredentials();
