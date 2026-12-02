import type { SinchApiCredentials } from '../../../auth/sinch-api-credentials';
import { BaseProvisioningClient } from '../../../provisioning-client';
import {
  CapabilitiesResponse,
  CreateSenderRequest,
  ListSendersResponse,
  RcsSender,
  TestNumberStateResponse,
  TestNumbersResponse,
  UpdateSenderRequest,
} from '../types/rcs-api';

// v1 is end-of-life, so US questionnaire updates always target v2.
const US_QUESTIONNAIRE_VERSION = 'v2';

export class RcsApiError extends Error {
  constructor(
    readonly status: number,
    readonly statusText: string,
    readonly errorCode?: string,
    readonly resolution?: string,
    readonly validationErrors?: string[],
  ) {
    super(`RCS API error (${status} ${statusText})`);
    this.name = 'RcsApiError';
  }
}

export class RcsProvisioningClient extends BaseProvisioningClient {
  constructor(credentials: SinchApiCredentials, toolName: string) {
    super('rcs', credentials, toolName);
  }

  protected buildApiError(
    status: number,
    statusText: string,
    errorCode?: string,
    resolution?: string,
    validationErrors?: string[],
  ): RcsApiError {
    return new RcsApiError(status, statusText, errorCode, resolution, validationErrors);
  }

  listSenders(pageToken?: string): Promise<ListSendersResponse> {
    const query = pageToken ? `?pageToken=${encodeURIComponent(pageToken)}` : '';
    return this.request<ListSendersResponse>('GET', `/senders${query}`);
  }

  getSender(senderId: string): Promise<RcsSender> {
    return this.request<RcsSender>('GET', `/senders/${encodeURIComponent(senderId)}`);
  }

  createSender(body: CreateSenderRequest): Promise<RcsSender> {
    return this.request<RcsSender>('POST', '/senders', body);
  }

  updateSender(senderId: string, body: UpdateSenderRequest): Promise<RcsSender> {
    const query =
      body.details.questionnaire?.us === undefined ? '' : `?usQuestionnaireVersion=${US_QUESTIONNAIRE_VERSION}`;
    return this.request<RcsSender>('PATCH', `/senders/${encodeURIComponent(senderId)}${query}`, body);
  }

  addTestNumbers(senderId: string, testNumbers: string[]): Promise<TestNumbersResponse> {
    return this.request<TestNumbersResponse>('POST', `/senders/${encodeURIComponent(senderId)}/testNumbers`, {
      testNumbers,
    });
  }

  getTestNumberState(senderId: string, testNumber: string): Promise<TestNumberStateResponse> {
    return this.request<TestNumberStateResponse>(
      'GET',
      `/senders/${encodeURIComponent(senderId)}/testNumbers/${encodeURIComponent(testNumber)}`,
    );
  }

  deleteTestNumber(senderId: string, testNumber: string): Promise<void> {
    return this.request<void>(
      'DELETE',
      `/senders/${encodeURIComponent(senderId)}/testNumbers/${encodeURIComponent(testNumber)}`,
    );
  }

  resendTestNumberInvite(senderId: string, testNumber: string): Promise<TestNumberStateResponse> {
    return this.request<TestNumberStateResponse>(
      'GET',
      `/senders/${encodeURIComponent(senderId)}/testNumbers/${encodeURIComponent(testNumber)}/retry`,
    );
  }

  getTestNumberCapabilities(senderId: string, testNumber: string): Promise<CapabilitiesResponse> {
    return this.request<CapabilitiesResponse>(
      'GET',
      `/senders/${encodeURIComponent(senderId)}/testNumbers/${encodeURIComponent(testNumber)}/capabilities`,
    );
  }

  launchSender(senderId: string): Promise<RcsSender> {
    return this.request<RcsSender>('POST', `/senders/${encodeURIComponent(senderId)}/launch`, {});
  }
}
