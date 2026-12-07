import {
  formatRegionalizedHostname,
  AUTH_HOSTNAME,
  CONVERSATION_HOSTNAME,
  CONVERSATION_TEMPLATES_HOSTNAME,
  NUMBER_LOOKUP_HOSTNAME,
  NUMBERS_HOSTNAME,
  PROVISIONING_HOSTNAME,
  VERIFICATION_HOSTNAME,
} from '@sinch/sdk-core';
import { env } from './env';

export const getSinchAuthUrl = (): string => env.SINCH_AUTH_URL ?? AUTH_HOSTNAME;

export const getSinchConversationUrl = (): string => env.SINCH_CONVERSATION_URL ?? CONVERSATION_HOSTNAME;

export const getSinchConversationTemplatesUrl = (): string =>
  env.SINCH_TEMPLATES_URL ?? CONVERSATION_TEMPLATES_HOSTNAME;

export const getSinchNumbersUrl = (): string => env.SINCH_NUMBERS_URL ?? NUMBERS_HOSTNAME;

/** With `{region}` filled by `<region>.` this is a regional Voice API v2 host; empty, it is DEFAULT_VOICE_V2_HOSTNAME. */
export const VOICE_V2_HOSTNAME_PATTERN = 'https://{region}voice.api.sinch.com';

/**
 * The Voice API v2 host: the regional one when a region is given, the global one otherwise. A
 * SINCH_VOICE_URL override may keep the `{region}` placeholder; without it the override is used as-is.
 */
export const getSinchVoiceUrl = (region?: string): string =>
  formatRegionalizedHostname(env.SINCH_VOICE_URL ?? VOICE_V2_HOSTNAME_PATTERN, region ? `${region}.` : '');

/**
 * Whether a Voice region selects a different host. A fixed SINCH_VOICE_URL (no `{region}`), as on
 * the staging sites, is one host for every region: asking it per region would only repeat the
 * same request, and the logs of every call are behind it anyway.
 */
export const isSinchVoiceUrlRegionalized = (): boolean =>
  (env.SINCH_VOICE_URL ?? VOICE_V2_HOSTNAME_PATTERN).includes('{region}');

export const getSinchNumberLookupUrl = (): string => env.SINCH_NUMBER_LOOKUP_URL ?? NUMBER_LOOKUP_HOSTNAME;

export const getSinchVerificationUrl = (): string => env.SINCH_VERIFICATION_URL ?? VERIFICATION_HOSTNAME;

export const getSinchProvisioningUrl = (): string => env.SINCH_PROVISIONING_URL ?? PROVISIONING_HOSTNAME;

/** The SDK has no Subproject API client, so it has no constant for its host either. */
export const SUBPROJECT_HOSTNAME = 'https://subproject.api.sinch.com';

export const getSinchSubprojectUrl = (): string => env.SINCH_SUBPROJECT_URL ?? SUBPROJECT_HOSTNAME;
