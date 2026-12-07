import { logger } from '../../src/telemetry/logger';
import { sdkLogger } from '../../src/telemetry/sdk-logger';

describe('sdkLogger', () => {
  afterEach(() => jest.restoreAllMocks());

  it.each(['debug', 'info', 'warn', 'error'] as const)(
    'forwards %s to the app logger, evaluating a lazy message',
    (level) => {
      const spy = jest.spyOn(logger, level).mockImplementation(() => undefined);

      sdkLogger[level](() => '[OAuth2Api][OAuth2Token][401]');
      sdkLogger[level]('plain', { status: 401 });

      expect(spy).toHaveBeenNthCalledWith(1, {}, '[OAuth2Api][OAuth2Token][401]');
      expect(spy).toHaveBeenNthCalledWith(2, { sdk_meta: [{ status: 401 }] }, 'plain');
    },
  );

  it('never writes to stdout', () => {
    const stdout = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const debug = jest.spyOn(console, 'debug').mockImplementation(() => undefined);

    sdkLogger.debug('[CallsApi][getCallById][404]');

    expect(stdout).not.toHaveBeenCalled();
    expect(debug).not.toHaveBeenCalled();
  });
});
