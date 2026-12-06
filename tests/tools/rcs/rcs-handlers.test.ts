import { getRcsSenderHandler } from '../../../src/tools/rcs/get-rcs-sender';
import { listRcsSendersHandler } from '../../../src/tools/rcs/list-rcs-senders';
import { launchRcsSenderHandler } from '../../../src/tools/rcs/launch-rcs-sender';
import { createRcsSenderHandler } from '../../../src/tools/rcs/create-rcs-sender';
import { updateRcsSenderHandler } from '../../../src/tools/rcs/update-rcs-sender';
import { resendRcsTestNumberInviteHandler } from '../../../src/tools/rcs/resend-rcs-test-number-invite';
import { getRcsProvisioningClient } from '../../../src/tools/rcs/utils/rcs-service-helper';
import { RcsApiError } from '../../../src/tools/rcs/utils/rcs-provisioning-client';

jest.mock('../../../src/tools/rcs/utils/rcs-service-helper');

const mockClient = {
  listSenders: jest.fn(),
  getSender: jest.fn(),
  createSender: jest.fn(),
  updateSender: jest.fn(),
  launchSender: jest.fn(),
  resendTestNumberInvite: jest.fn(),
};

(getRcsProvisioningClient as jest.Mock).mockReturnValue(mockClient);

beforeEach(() => {
  jest.clearAllMocks();
});

test('listRcsSendersHandler returns summarized senders', async () => {
  mockClient.listSenders.mockResolvedValue({
    senders: [
      {
        id: 's1',
        region: 'EU',
        billingCategory: 'NON_CONVERSATIONAL',
        useCase: 'OTP',
        state: 'DRAFT',
        authToken: 'secret',
        details: { brand: { name: 'Acme' } },
      },
    ],
    nextPageToken: 'next',
    totalSize: 7,
  });

  const result = await listRcsSendersHandler({});
  const parsed = JSON.parse(result.content[0].text);

  expect(parsed).toEqual({
    success: true,
    senders: [
      {
        id: 's1',
        name: 'Acme',
        state: 'DRAFT',
        region: 'EU',
        billingCategory: 'NON_CONVERSATIONAL',
        useCase: 'OTP',
        created: undefined,
        modified: undefined,
        launched: undefined,
      },
    ],
    nextPageToken: 'next',
    pageCount: 1,
    totalCount: 7,
  });
  expect(parsed.senders[0]).not.toHaveProperty('authToken');
});

test('getRcsSenderHandler returns full sender with credentials', async () => {
  mockClient.getSender.mockResolvedValue({
    id: 's1',
    region: 'US',
    billingCategory: 'CONVERSATIONAL',
    useCase: 'PROMOTIONAL',
    authName: 'name',
    authToken: 'token',
  });

  const result = await getRcsSenderHandler({ senderId: 's1' });
  const parsed = JSON.parse(result.content[0].text);

  expect(parsed.success).toBeTrue();
  expect(parsed.sender.authName).toBe('name');
  expect(parsed.sender.authToken).toBe('token');
});

test('createRcsSenderHandler sends full details in one call', async () => {
  mockClient.createSender.mockResolvedValue({
    id: 'new',
    region: 'EU',
    billingCategory: 'NON_CONVERSATIONAL',
    useCase: 'TRANSACTIONAL',
    state: 'DRAFT',
  });

  const details = {
    brand: { name: 'Acme', logoUrl: 'https://example.com/logo.png' },
    countries: ['GB' as const],
  };

  await createRcsSenderHandler({
    region: 'EU',
    billingCategory: 'NON_CONVERSATIONAL',
    useCase: 'TRANSACTIONAL',
    details,
  });

  expect(mockClient.createSender).toHaveBeenCalledWith({
    region: 'EU',
    billingCategory: 'NON_CONVERSATIONAL',
    useCase: 'TRANSACTIONAL',
    details,
  });
});

test('updateRcsSenderHandler rejects empty body', async () => {
  const result = await updateRcsSenderHandler({ senderId: 's1' });
  const parsed = JSON.parse(result.content[0].text);

  expect(parsed.success).toBeFalse();
  expect(mockClient.updateSender).not.toHaveBeenCalled();
});

test('launchRcsSenderHandler returns the missing requirements (not the HTTP status) on a precondition failure', async () => {
  mockClient.launchSender.mockRejectedValue(new RcsApiError(412, 'Precondition Failed'));
  mockClient.getSender.mockResolvedValue({
    id: 's1',
    region: 'EU',
    billingCategory: 'NON_CONVERSATIONAL',
    useCase: 'TRANSACTIONAL',
    state: 'DRAFT',
    details: { brand: { name: 'Acme' } },
  });

  const result = await launchRcsSenderHandler({ senderId: 's1' });
  const parsed = JSON.parse(result.content[0].text);

  expect(parsed.success).toBeFalse();
  expect(mockClient.getSender).toHaveBeenCalledWith('s1');
  expect(parsed.error).toBe(
    'The sender is not ready to launch: some required details are still missing. ' +
      'Fill the items in missingRequirements via update-rcs-sender, then retry the launch.',
  );
  expect(parsed.missingRequirements).toEqual([
    'details.brand.logoUrl (JPEG/PNG, max 50 KB, 224×224 px)',
    'details.brand.bannerUrl (JPEG/PNG, max 200 KB, 1440×448 px)',
    'details.brand.privacyPolicyUrl',
    'details.brand.termsOfServiceUrl',
    'at least one of details.brand.phones, details.brand.emails or details.brand.websites',
    'at least one entry in details.countries',
    'details.questionnaire.general.answers',
    'details.questionnaire.verification.answers',
  ]);
  expect(parsed.sender).toMatchObject({ id: 's1', state: 'DRAFT' });
});

test('launchRcsSenderHandler returns the API validationErrors on a precondition failure', async () => {
  const validationErrors = [
    'details.brand.termsOfServiceUrl must be a string',
    'details.questionnaire.verification.answers.email must be an email',
  ];
  mockClient.launchSender.mockRejectedValue(
    new RcsApiError(412, 'Launch precondition failed.', 'launch_precondition_failed', undefined, validationErrors),
  );
  mockClient.getSender.mockResolvedValue({
    id: 's1',
    region: 'US',
    billingCategory: 'NON_CONVERSATIONAL',
    useCase: 'TRANSACTIONAL',
    state: 'IN_TEST',
  });

  const result = await launchRcsSenderHandler({ senderId: 's1' });
  const parsed = JSON.parse(result.content[0].text);

  expect(parsed.success).toBeFalse();
  expect(parsed.validationErrors).toEqual(validationErrors);
  expect(parsed).not.toHaveProperty('missingRequirements');
  expect(parsed.sender).toMatchObject({ id: 's1', state: 'IN_TEST' });
});

test('launchRcsSenderHandler returns an actionable message when 412 but no requirements are computed as missing', async () => {
  mockClient.launchSender.mockRejectedValue(new RcsApiError(412, 'Precondition Failed'));
  mockClient.getSender.mockResolvedValue({
    id: 's1',
    region: 'EU',
    billingCategory: 'NON_CONVERSATIONAL',
    useCase: 'TRANSACTIONAL',
    state: 'DRAFT',
    details: {
      brand: {
        name: 'Acme',
        logoUrl: 'https://example.com/logo.png',
        bannerUrl: 'https://example.com/banner.png',
        privacyPolicyUrl: 'https://example.com/privacy',
        termsOfServiceUrl: 'https://example.com/terms',
        phones: [{ label: 'Support', number: '+14155550000' }],
      },
      countries: ['DE'],
      questionnaire: {
        general: { answers: { optInDescription: 'opt-in' } },
        verification: { answers: { name: 'John' } },
      },
    },
  });

  const result = await launchRcsSenderHandler({ senderId: 's1' });
  const parsed = JSON.parse(result.content[0].text);

  expect(parsed.success).toBeFalse();
  expect(parsed.missingRequirements).toEqual([]);
  expect(parsed.error).toBe(
    'The launch was rejected but all known requirements appear to be filled. ' +
      'The API may be enforcing a rule not covered by this check (e.g. a field format or value constraint). ' +
      'Review the sender details carefully and contact Sinch support if the issue persists.',
  );
});

test('resendRcsTestNumberInviteHandler reports that a VERIFIED number got no invite', async () => {
  mockClient.resendTestNumberInvite.mockResolvedValue({ number: '+14155550000', state: 'VERIFIED' });

  const result = await resendRcsTestNumberInviteHandler({ senderId: 's1', testNumber: '+14155550000' });
  const parsed = JSON.parse(result.content[0].text);

  expect(parsed.success).toBeTrue();
  expect(parsed.inviteSent).toBeFalse();
  expect(parsed.testNumber.state).toBe('VERIFIED');
  expect(parsed.note).toContain('already VERIFIED');
});

test('resendRcsTestNumberInviteHandler reports a sent invite for a pending number', async () => {
  mockClient.resendTestNumberInvite.mockResolvedValue({ number: '+14155550000', state: 'PENDING' });

  const result = await resendRcsTestNumberInviteHandler({ senderId: 's1', testNumber: '+14155550000' });
  const parsed = JSON.parse(result.content[0].text);

  expect(parsed.success).toBeTrue();
  expect(parsed.inviteSent).toBeTrue();
  expect(parsed.note).toBeUndefined();
});
