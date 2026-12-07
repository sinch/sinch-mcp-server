import type { Logger as SinchSdkLogger, LogMessage } from '@sinch/sdk-client';
import { logger } from './logger';

/**
 * Where the Sinch SDK logs. Without one the SDK logs to the console, that is to stdout, which over
 * stdio is the MCP transport: a failed upstream call then prints `[Sinch SDK][Debug] …` into the
 * protocol stream. This forwards to the app logger, which writes JSON to stderr, at the SDK's own
 * level (it logs failed responses at debug). Pass it to every ApiFetchClient and Oauth2TokenRequest.
 */
const text = (message: LogMessage): string => (typeof message === 'function' ? message() : message);

const forward =
  (level: 'debug' | 'info' | 'warn' | 'error') =>
  (message: LogMessage, ...meta: unknown[]): void => {
    logger[level](meta.length > 0 ? { sdk_meta: meta } : {}, text(message));
  };

export const sdkLogger: SinchSdkLogger = {
  debug: forward('debug'),
  info: forward('info'),
  warn: forward('warn'),
  error: forward('error'),
};
