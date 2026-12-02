import {
  bearerTokenFromAuthorizationHeader,
  buildSinchAuthorizationHeader,
  isBearerCredentials,
  type SinchApiCredentials,
} from './auth/sinch-api-credentials';
import { HttpStatus } from './http-status';
import { getSinchProvisioningUrl } from './sinch-api-hosts';
import { timedFetchSinchApi } from './telemetry/sinch-api-metrics';
import { formatUserAgent } from './utils';

// Shared error-response shape, used to build each client's ApiError via buildApiError().
export interface ProvisioningErrorBody {
  errorCode?: string;
  message?: string;
  resolution?: string;
  additionalInformation?: { validationErrors?: string[] };
}

const asRecord = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;

const asString = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined);

const asStringArray = (value: unknown): string[] | undefined => {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const items = value.filter((item): item is string => typeof item === 'string');
  return items.length > 0 ? items : undefined;
};

const parseProvisioningErrorBody = (value: unknown): ProvisioningErrorBody => {
  const body = asRecord(value);
  if (!body) {
    return {};
  }
  const validationErrors = asStringArray(asRecord(body.additionalInformation)?.validationErrors);
  return {
    errorCode: asString(body.errorCode),
    message: asString(body.message),
    resolution: asString(body.resolution),
    ...(validationErrors && { additionalInformation: { validationErrors } }),
  };
};

// Base REST client for Sinch provisioning APIs (Basic auth with an access key, or Bearer with a
// delegated user token; project-scoped paths). Subclasses set the resource segment and their own
// ApiError type.
export abstract class BaseProvisioningClient {
  private readonly projectId: string;

  protected constructor(
    private readonly resource: string,
    private readonly credentials: SinchApiCredentials,
    private readonly toolName: string,
  ) {
    this.projectId = credentials.projectId;
  }

  protected abstract buildApiError(
    status: number,
    statusText: string,
    errorCode?: string,
    resolution?: string,
    validationErrors?: string[],
  ): Error;

  private baseUrl(): string {
    // Encoded even though tool-call project ids are validated as UUIDs: an access key's project id
    // comes from the caller's credential triple, which is not.
    return `${getSinchProvisioningUrl()}/v1/projects/${encodeURIComponent(this.projectId)}/${this.resource}`;
  }

  private send(method: string, path: string, authorization: string, body?: unknown): Promise<Response> {
    return timedFetchSinchApi('provisioning', `${this.baseUrl()}${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        Authorization: authorization,
        'User-Agent': formatUserAgent(this.toolName, this.projectId),
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
  }

  /**
   * Sends the request once. When the API rejects a delegated API grant with 401, evicts that grant
   * and retries once, as the SDK clients do: the retry's `getAccessToken` runs the token exchange
   * again with the caller's subject token, which either yields a valid grant or fails, and that
   * failure is what the tool reports. Nothing is refreshed. Access keys use Basic auth, which does
   * not expire, so a 401 there is final. The provisioning APIs' 401 body is not specified, so any
   * 401 on a grant counts as expired: the cost is at most one exchange and one extra request.
   */
  private async sendWithAuth(method: string, path: string, body?: unknown): Promise<Response> {
    const authorization = await buildSinchAuthorizationHeader(this.credentials);
    const response = await this.send(method, path, authorization, body);
    if (response.status !== HttpStatus.UNAUTHORIZED || !isBearerCredentials(this.credentials)) {
      return response;
    }

    const rejectedGrant = bearerTokenFromAuthorizationHeader(authorization);
    if (rejectedGrant) {
      this.credentials.evictAccessToken(rejectedGrant);
    }
    await response.body?.cancel();
    return this.send(method, path, await buildSinchAuthorizationHeader(this.credentials), body);
  }

  private async parseError(response: Response): Promise<Error> {
    let body: ProvisioningErrorBody = {};
    try {
      body = parseProvisioningErrorBody(await response.json());
    } catch {
      // ignore JSON parse errors
    }
    return this.buildApiError(
      response.status,
      body.message ?? response.statusText,
      body.errorCode,
      body.resolution,
      body.additionalInformation?.validationErrors,
    );
  }

  protected async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const response = await this.sendWithAuth(method, path, body);

    if (!response.ok) {
      throw await this.parseError(response);
    }

    if (response.status === HttpStatus.NO_CONTENT) {
      return undefined as T;
    }

    return (await response.json()) as T;
  }
}
