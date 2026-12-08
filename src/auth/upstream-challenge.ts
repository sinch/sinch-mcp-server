import { logger } from '../telemetry/logger';
import { parseInsufficientScopeChallenge } from './bearer-token';

/**
 * Sinch APIs behind ZAP answer a call whose token lacks a scope with
 * `403` + `WWW-Authenticate: Bearer error="insufficient_scope", scope="…"` (RFC 6750 §3.1).
 * The HTTP layer registers a handler that turns that into an MCP step-up challenge; over stdio,
 * or for access-key callers, nothing is registered and the API error reaches the tool as usual.
 */
type InsufficientScopeHandler = (requiredScope: string) => void;

let onInsufficientScope: InsufficientScopeHandler | undefined;

export const setInsufficientScopeHandler = (handler: InsufficientScopeHandler | undefined): void => {
  onInsufficientScope = handler;
};

const UNAUTHORIZED = 401;
const FORBIDDEN = 403;
// A WWW-Authenticate challenge is a few parameters; anything longer is cut, not logged whole.
const MAX_LOGGED_CHALLENGE_LENGTH = 500;

/**
 * An API's refusal reason is only in its WWW-Authenticate challenge (RFC 6750 `error`,
 * `error_description`, `scope`): the SDK error a tool sees says "Unauthorized" and nothing more.
 * The challenge names the problem, never a credential, so it is logged as is.
 */
const logRefusal = (status: number, wwwAuthenticate: string): void => {
  logger.warn(
    { status, www_authenticate: wwwAuthenticate.slice(0, MAX_LOGGED_CHALLENGE_LENGTH) },
    'Sinch API refused the credentials',
  );
};

/** Called for every Sinch API response; cheap when the response isn't a 401 or 403. */
export const reportUpstreamResponse = (status: number, wwwAuthenticate: string | null | undefined): void => {
  if (status !== UNAUTHORIZED && status !== FORBIDDEN) {
    return;
  }
  if (wwwAuthenticate) {
    logRefusal(status, wwwAuthenticate);
  }
  if (status !== FORBIDDEN || !onInsufficientScope) {
    return;
  }
  const requiredScope = parseInsufficientScopeChallenge(wwwAuthenticate);
  if (requiredScope) {
    onInsufficientScope(requiredScope);
  }
};
