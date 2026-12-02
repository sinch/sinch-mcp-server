import { logger } from './telemetry/logger';

/**
 * CONVERSATION_REGION is no longer read: every Conversation tool takes the region as a required
 * argument. A leftover value would otherwise be ignored without a word, so say so once at startup.
 */
export const warnIfLegacyConversationRegion = (processEnv: Record<string, string | undefined> = process.env): void => {
  const legacyRegion = processEnv.CONVERSATION_REGION;
  if (!legacyRegion) {
    return;
  }

  logger.warn(
    { conversation_region: legacyRegion },
    'CONVERSATION_REGION is set but no longer read: every Conversation tool takes a required region ' +
      'argument (us, eu or br). Remove it from your configuration.',
  );
};
