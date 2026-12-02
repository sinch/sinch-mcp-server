import { timedFetchSinchApi } from '../../../../src/telemetry/sinch-api-metrics';
import { formatWhatsAppError } from '../../../../src/tools/whatsapp/utils/whatsapp-error-helper';
import {
  WhatsAppApiError,
  WhatsAppProvisioningClient,
} from '../../../../src/tools/whatsapp/utils/whatsapp-provisioning-client';

jest.mock('../../../../src/telemetry/sinch-api-metrics', () => ({
  timedFetchSinchApi: jest.fn(),
}));

const fetchSinchApi = timedFetchSinchApi as jest.MockedFunction<typeof timedFetchSinchApi>;

const createClient = () =>
  new WhatsAppProvisioningClient(
    { projectId: 'project', keyId: 'key', keySecret: 'secret', cacheKey: 'cache-key' },
    'create-whatsapp-template',
  );

test('formatWhatsAppError includes the validation errors that name the rejected field', () => {
  const error = new WhatsAppApiError(400, 'Invalid input.', 'invalid_input', 'Correct the errors and submit again.', [
    'components[0].buttons[0].url must be a valid URL',
  ]);

  expect(formatWhatsAppError(error)).toBe(
    'HTTP 400: WhatsApp API error (400 Invalid input.) errorCode=invalid_input ' +
      'Correct the errors and submit again. validationErrors: components[0].buttons[0].url must be a valid URL.',
  );
});

test('createTemplate surfaces the validation errors from a rejected response', async () => {
  fetchSinchApi.mockResolvedValue(
    new Response(
      JSON.stringify({
        errorCode: 'invalid_input',
        message: 'Invalid input.',
        additionalInformation: { validationErrors: ['components[0].buttons[0].url must be a valid URL'] },
      }),
      { status: 400 },
    ),
  );

  const error = await createClient()
    .createTemplate({ name: 'promo' } as never)
    .catch((e) => e);

  expect(formatWhatsAppError(error)).toContain('validationErrors: components[0].buttons[0].url must be a valid URL.');
});

test('createTemplate ignores an unexpected error body instead of failing', async () => {
  fetchSinchApi.mockResolvedValue(
    new Response(JSON.stringify(['unexpected']), { status: 400, statusText: 'Bad Request' }),
  );

  const error = await createClient()
    .createTemplate({ name: 'promo' } as never)
    .catch((e) => e);

  expect(error).toBeInstanceOf(WhatsAppApiError);
  expect(error.validationErrors).toBeUndefined();
  expect(formatWhatsAppError(error)).toBe('HTTP 400: WhatsApp API error (400 Bad Request)');
});
