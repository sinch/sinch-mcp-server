import { warnIfLegacyConversationRegion } from '../src/legacy-env';
import { logger } from '../src/telemetry/logger';

describe('warnIfLegacyConversationRegion', () => {
  let warnSpy: jest.SpyInstance;

  beforeEach(() => {
    warnSpy = jest.spyOn(logger, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    warnSpy.mockRestore();
  });

  test('warns once when CONVERSATION_REGION is still set', () => {
    warnIfLegacyConversationRegion({ CONVERSATION_REGION: 'eu' });

    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy).toHaveBeenCalledWith(
      { conversation_region: 'eu' },
      expect.stringContaining('CONVERSATION_REGION is set but no longer read'),
    );
  });

  test.each([
    ['unset', {}],
    ['empty', { CONVERSATION_REGION: '' }],
  ])('stays silent when CONVERSATION_REGION is %s', (_label, processEnv) => {
    warnIfLegacyConversationRegion(processEnv);

    expect(warnSpy).not.toHaveBeenCalled();
  });
});
