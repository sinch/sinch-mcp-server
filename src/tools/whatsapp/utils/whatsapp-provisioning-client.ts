import type { SinchApiCredentials } from '../../../auth/sinch-api-credentials';
import { BaseProvisioningClient } from '../../../provisioning-client';
import {
  CreateWhatsAppTemplateRequest,
  UpdateWhatsAppTemplateRequest,
  WhatsAppAccountResponse,
  WhatsAppTemplateListResponse,
  WhatsAppTemplateResponse,
} from '../types/whatsapp-api';

export class WhatsAppApiError extends Error {
  constructor(
    readonly status: number,
    readonly statusText: string,
    readonly errorCode?: string,
    readonly resolution?: string,
    readonly validationErrors?: string[],
  ) {
    super(`WhatsApp API error (${status} ${statusText})`);
    this.name = 'WhatsAppApiError';
  }
}

export class WhatsAppProvisioningClient extends BaseProvisioningClient {
  constructor(credentials: SinchApiCredentials, toolName: string) {
    super('whatsapp', credentials, toolName);
  }

  protected buildApiError(
    status: number,
    statusText: string,
    errorCode?: string,
    resolution?: string,
    validationErrors?: string[],
  ): WhatsAppApiError {
    return new WhatsAppApiError(status, statusText, errorCode, resolution, validationErrors);
  }

  getAccount(): Promise<WhatsAppAccountResponse> {
    return this.request<WhatsAppAccountResponse>('GET', '');
  }

  listTemplates(): Promise<WhatsAppTemplateListResponse> {
    return this.request<WhatsAppTemplateListResponse>('GET', '/templates');
  }

  createTemplate(body: CreateWhatsAppTemplateRequest): Promise<WhatsAppTemplateResponse> {
    return this.request<WhatsAppTemplateResponse>('POST', '/templates', body);
  }

  updateTemplate(
    templateName: string,
    languageCode: string,
    body: UpdateWhatsAppTemplateRequest,
  ): Promise<WhatsAppTemplateResponse> {
    return this.request<WhatsAppTemplateResponse>(
      'PATCH',
      `/templates/${encodeURIComponent(templateName)}/languages/${encodeURIComponent(languageCode)}`,
      body,
    );
  }

  deleteTemplate(templateName: string, languageCode: string, deleteSubmitted?: boolean): Promise<void> {
    const query = deleteSubmitted ? '?deleteSubmitted=true' : '';
    return this.request<void>(
      'DELETE',
      `/templates/${encodeURIComponent(templateName)}/languages/${encodeURIComponent(languageCode)}${query}`,
    );
  }

  deleteTemplateByName(templateName: string): Promise<void> {
    return this.request<void>('DELETE', `/templates/${encodeURIComponent(templateName)}`);
  }
}
