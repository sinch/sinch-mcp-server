import { RequestPluginEnum, type RequestOptions, type RequestPlugin } from '@sinch/sdk-client';
import { getSharedOauth2TokenRequest } from './oauth-token-cache';
import type { SinchOAuthCredentials } from './sinch-oauth-credentials';

/**
 * Credentials obtained on a user's behalf: an API grant token from a token exchange with the
 * caller's subject token, fetched lazily (the exchange only runs when a tool actually calls an
 * API). The project comes from the tool call.
 *
 * A grant cannot be refreshed: there is no refresh token. The only way to a new grant is another
 * exchange with the subject token of the current request.
 *
 * Contract for whoever produces these. Both functions are called once per HTTP request, and
 * concurrent requests call them concurrently:
 * - `getAccessToken` returns the cached grant while it is still valid for the same caller and
 *   scopes, and otherwise runs the exchange. It runs at most one exchange at a time per cache
 *   entry, so a burst of requests (or of 401s) costs one exchange, not one each. It treats a grant
 *   as expired some margin before its `exp`, so a grant does not expire between this call and the
 *   API call.
 * - `evictAccessToken(token)` removes `token` from the cache, and only if it is still the cached
 *   grant, so a late 401 on one request cannot evict a grant another request just obtained. It
 *   requests nothing: the next `getAccessToken` call runs the exchange again. It is called once,
 *   after the API rejects the grant, before the single retry. If the subject token has expired or
 *   been revoked meanwhile, that exchange fails and the error reaches the MCP client, which has to
 *   re-authenticate; the server cannot.
 */
export type SinchBearerCredentials = {
  kind: 'bearer';
  projectId: string;
  getAccessToken: () => Promise<string>;
  evictAccessToken: (token: string) => void;
};

/** What a tool calls Sinch APIs with: a project access key, or a delegated user token. */
export type SinchApiCredentials = SinchOAuthCredentials | SinchBearerCredentials;

export const isBearerCredentials = (credentials: SinchApiCredentials): credentials is SinchBearerCredentials =>
  'kind' in credentials && credentials.kind === 'bearer';

const BEARER_PREFIX = 'Bearer ';

/**
 * SDK request plugin that sets `Authorization: Bearer <API grant token>`.
 *
 * It reports the SDK's OAuth2 plugin name on purpose. On a 401 whose `www-authenticate` says the
 * token expired, the SDK looks up the plugin with that name, calls `clearCachedToken(failingJwt)`
 * and runs `transform()` again for a single retry. Under any other name the SDK throws a
 * GenericError ("…the Oauth2Token plugin is not registered…") instead of returning the 401.
 *
 * Nothing is refreshed here: `clearCachedToken` evicts the cached grant, and the retry's
 * `transform()` runs the token exchange again. Either that yields a valid grant (the old one
 * expired in flight, or was revoked), or the exchange fails and that error is what the tool sees.
 */
export class BearerTokenRequest implements RequestPlugin {
  constructor(private readonly credentials: Pick<SinchBearerCredentials, 'getAccessToken' | 'evictAccessToken'>) {}

  getName(): string {
    return RequestPluginEnum.OAUTH2_TOKEN_REQUEST;
  }

  /** Called by the SDK with the grant the API rejected as expired. Evicts it; requests nothing. */
  clearCachedToken(failingJwt?: string): void {
    if (failingJwt) {
      this.credentials.evictAccessToken(failingJwt);
    }
  }

  load() {
    return {
      transform: async (options: RequestOptions): Promise<RequestOptions> => {
        // set, not append: the SDK's retry runs transform() again on the same headers.
        options.headers.set('Authorization', `${BEARER_PREFIX}${await this.credentials.getAccessToken()}`);
        return options;
      },
    };
  }
}

/** The SDK authentication plugin for these credentials. */
export const getSinchAuthPlugin = (credentials: SinchApiCredentials): RequestPlugin =>
  isBearerCredentials(credentials) ? new BearerTokenRequest(credentials) : getSharedOauth2TokenRequest(credentials);

/**
 * Authorization header for raw REST calls. Access keys keep Basic auth, which the provisioning
 * APIs accept; delegated credentials send the API grant token.
 */
export const buildSinchAuthorizationHeader = async (credentials: SinchApiCredentials): Promise<string> =>
  isBearerCredentials(credentials)
    ? `${BEARER_PREFIX}${await credentials.getAccessToken()}`
    : 'Basic ' + Buffer.from(`${credentials.keyId}:${credentials.keySecret}`).toString('base64');

/**
 * `Bearer <token>` for raw REST calls to APIs that only take tokens (e.g. the APIs behind ZAP):
 * the delegated API grant token, or an access-key token from the client-credentials grant.
 */
export const buildSinchBearerAuthorizationHeader = async (credentials: SinchApiCredentials): Promise<string> => {
  if (isBearerCredentials(credentials)) {
    return `${BEARER_PREFIX}${await credentials.getAccessToken()}`;
  }
  // Reuse the SDK's cached client-credentials token rather than minting one per call.
  const options = { headers: new Headers(), hostname: '' } as unknown as RequestOptions;
  const authorized = await getSharedOauth2TokenRequest(credentials).load().transform(options);
  const authorization = (authorized.headers as unknown as Headers).get('Authorization');
  if (!authorization) {
    throw new Error('Could not obtain a Sinch API token for the access key');
  }
  return authorization;
};

/**
 * Call after an API rejects a header from {@link buildSinchBearerAuthorizationHeader} with 401,
 * before retrying once. Requests nothing: it only drops the rejected token, and only if it is still
 * the cached one, so the next header is built from a new token.
 * - Delegated credentials: evicts the API grant; the next call runs the token exchange again with
 *   the caller's subject token.
 * - Access key: clears the shared SDK OAuth2 token; the next call runs the client-credentials
 *   grant again.
 */
export const evictRejectedBearerToken = (credentials: SinchApiCredentials, authorization: string): void => {
  const token = bearerTokenFromAuthorizationHeader(authorization);
  if (!token) {
    return;
  }
  if (isBearerCredentials(credentials)) {
    credentials.evictAccessToken(token);
  } else {
    getSharedOauth2TokenRequest(credentials).clearCachedToken(token);
  }
};

/**
 * The token inside a Bearer header from {@link buildSinchAuthorizationHeader} or
 * {@link buildSinchBearerAuthorizationHeader}, or undefined.
 */
export const bearerTokenFromAuthorizationHeader = (authorization: string): string | undefined =>
  authorization.startsWith(BEARER_PREFIX) ? authorization.slice(BEARER_PREFIX.length) : undefined;
