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

// Base REST client for Sinch provisioning APIs (Basic auth, project-scoped
// paths). Subclasses set the resource segment and their own ApiError type.
export abstract class BaseProvisioningClient {
  protected constructor(
    private readonly resource: string,
    private readonly projectId: string,
    private readonly keyId: string,
    private readonly keySecret: string,
    private readonly toolName: string,
  ) {}

  protected abstract buildApiError(
    status: number,
    statusText: string,
    errorCode?: string,
    resolution?: string,
    validationErrors?: string[],
  ): Error;

  private baseUrl(): string {
    return `${getSinchProvisioningUrl()}/v1/projects/${this.projectId}/${this.resource}`;
  }

  private headers(): Record<string, string> {
    return {
      'Content-Type': 'application/json',
      Authorization: 'Basic ' + Buffer.from(`${this.keyId}:${this.keySecret}`).toString('base64'),
      'User-Agent': formatUserAgent(this.toolName, this.projectId),
    };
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
    const response = await timedFetchSinchApi('provisioning', `${this.baseUrl()}${path}`, {
      method,
      headers: this.headers(),
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });

    if (!response.ok) {
      throw await this.parseError(response);
    }

    if (response.status === HttpStatus.NO_CONTENT) {
      return undefined as T;
    }

    return (await response.json()) as T;
  }
}
