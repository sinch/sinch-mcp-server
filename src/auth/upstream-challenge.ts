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

const FORBIDDEN = 403;

/** Called for every Sinch API response; cheap when the response isn't a scope challenge. */
export const reportUpstreamResponse = (status: number, wwwAuthenticate: string | null | undefined): void => {
  if (status !== FORBIDDEN || !onInsufficientScope) {
    return;
  }
  const requiredScope = parseInsufficientScopeChallenge(wwwAuthenticate);
  if (requiredScope) {
    onInsufficientScope(requiredScope);
  }
};
