import { z } from 'zod';

/**
 * The regional endpoints of the Voice API v2 (https://developers.sinch.com/docs/voice-2.0/api-reference/voice/section/core-concepts):
 * `<region>.voice.api.sinch.com`. Routing only, not data residency: without a region the call goes
 * to the global endpoint, which Sinch redirects to the closest region.
 */
export const VOICE_REGIONS = ['us1', 'br1', 'eu1', 'sg1', 'au1'] as const;

export type VoiceRegionValue = (typeof VOICE_REGIONS)[number];

export const VoiceRegion = z
  .enum(VOICE_REGIONS)
  .optional()
  .describe(
    'Optional Voice API routing region: us1 (North America East), br1 (South America East), eu1 (Europe Central), ' +
      'sg1 (Asia Pacific Southeast) or au1 (Australia). Omit to use the global endpoint, which Sinch routes to the ' +
      'closest region. It only picks the endpoint, not where data lives. The logs of a call stay in the region that ' +
      'handled it, so when a lookup finds nothing, retry it with another region.',
  );

/**
 * The region that handled a call keeps its logs, and the global endpoint does not always route a
 * lookup to that region: a 404 or an empty answer is not proof that the call does not exist.
 */
export const otherVoiceRegionsHint = (region?: string): string => {
  const target = region ? `region ${region}` : 'the global endpoint';
  const others = VOICE_REGIONS.filter((candidate) => candidate !== region).join(', ');
  return (
    'The Voice API keeps the logs of a call in the region that handled it, and this request went to ' +
    `${target}. If the call exists, retry with region set to ${others}.`
  );
};
