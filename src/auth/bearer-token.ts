const BEARER_SCHEME = 'bearer';
const MCP_BEARER_REALM = 'sinch-mcp';

type BearerAuthChallenge = {
  error?: 'invalid_token' | 'insufficient_scope';
  errorDescription?: string;
  /** RFC 9728: where MCP clients discover the authorization server. */
  resourceMetadata?: string;
  /** RFC 6750 §3: space-separated scopes the client should request. */
  scope?: string;
};

// Quoted-string values must not break out of their quotes.
const quote = (value: string): string => `"${value.replaceAll(/["\\]/g, '')}"`;

export const buildBearerWwwAuthenticateHeader = (challenge: BearerAuthChallenge = {}): string => {
  const parts = [`Bearer realm=${quote(MCP_BEARER_REALM)}`];

  if (challenge.resourceMetadata) {
    parts.push(`resource_metadata=${quote(challenge.resourceMetadata)}`);
  }

  if (challenge.scope) {
    parts.push(`scope=${quote(challenge.scope)}`);
  }

  if (challenge.error) {
    parts.push(`error=${quote(challenge.error)}`);
  }

  if (challenge.errorDescription) {
    parts.push(`error_description=${quote(challenge.errorDescription)}`);
  }

  return parts.join(', ');
};

const MAX_HEADER_LENGTH = 8192;

const isWhitespace = (char: string): boolean => /\s/.test(char);
const isDelimiter = (char: string): boolean => isWhitespace(char) || char === ',';
const isParameterChar = (char: string): boolean => /[a-z_]/i.test(char);

const skipWhile = (input: string, index: number, predicate: (char: string) => boolean): number => {
  while (index < input.length && predicate(input[index])) {
    index++;
  }
  return index;
};

const readParameterName = (input: string, index: number): { value: string; nextIndex: number } | undefined => {
  const end = skipWhile(input, index, isParameterChar);

  if (end === index) {
    return undefined;
  }

  return {
    value: input.slice(index, end).toLowerCase(),
    nextIndex: end,
  };
};

/** RFC 9110 §5.6.4 quoted-string: a backslash escapes the next character (quoted-pair). */
const readQuotedString = (input: string, index: number): { value: string; nextIndex: number } | undefined => {
  let value = '';
  let i = index + 1;
  while (i < input.length) {
    const char = input[i];
    if (char === '"') {
      return { value, nextIndex: i + 1 };
    }
    if (char === '\\' && i + 1 < input.length) {
      value += input[i + 1];
      i += 2;
      continue;
    }
    value += char;
    i++;
  }
  return undefined; // Unterminated.
};

const readParameterValue = (input: string, index: number): { value: string; nextIndex: number } | undefined => {
  if (input[index] === '"') {
    return readQuotedString(input, index);
  }

  const end = skipWhile(input, index, (char) => !isDelimiter(char));

  return {
    value: input.slice(index, end),
    nextIndex: end,
  };
};

/** Reads `name=value` pairs from `startIndex` (just after the scheme) until the next scheme or the end. */
const parseParameters = (input: string, startIndex: number): Map<string, string> => {
  const params = new Map<string, string>();
  let index = startIndex;

  while (index < input.length) {
    index = skipWhile(input, index, (char) => isDelimiter(char));

    const parameter = readParameterName(input, index);
    if (!parameter) {
      break;
    }

    index = skipWhile(input, parameter.nextIndex, isWhitespace);

    if (input[index] !== '=') {
      break;
    }

    index = skipWhile(input, index + 1, isWhitespace);

    const value = readParameterValue(input, index);
    if (!value) {
      break;
    }

    params.set(parameter.value, value.value);
    index = value.nextIndex;
  }

  return params;
};

/**
 * Reads an RFC 6750 `insufficient_scope` challenge from an upstream API response, and returns the
 * scopes it asks for. Undefined when the header is absent, is another error, or names no scope.
 */
export const parseInsufficientScopeChallenge = (wwwAuthenticate: string | null | undefined): string | undefined => {
  if (!wwwAuthenticate || wwwAuthenticate.length > MAX_HEADER_LENGTH) {
    return undefined;
  }
  // Parameters start where the scheme ends, wherever leading whitespace put it.
  const scheme = /^\s*bearer\b/i.exec(wwwAuthenticate);
  if (!scheme) {
    return undefined;
  }

  const params = parseParameters(wwwAuthenticate, scheme[0].length);

  if (params.get('error') !== 'insufficient_scope') {
    return undefined;
  }

  return params.get('scope')?.trim() || undefined;
};

const extractTokenFromAuthorizationValue = (header: string): string | undefined => {
  const trimmed = header.trim();
  const schemeEnd = trimmed.indexOf(' ');
  if (schemeEnd === -1) {
    return undefined;
  }

  if (trimmed.slice(0, schemeEnd).toLowerCase() !== BEARER_SCHEME) {
    return undefined;
  }

  const token = trimmed.slice(schemeEnd + 1).trim();
  return token.length > 0 ? token : undefined;
};

export const extractBearerToken = (authorizationHeader: string | string[] | undefined): string | undefined => {
  let headers: string[];
  if (authorizationHeader === undefined) {
    headers = [];
  } else if (Array.isArray(authorizationHeader)) {
    headers = authorizationHeader;
  } else {
    headers = [authorizationHeader];
  }

  for (const header of headers) {
    if (!header) {
      continue;
    }

    const token = extractTokenFromAuthorizationValue(header);
    if (token !== undefined) {
      return token;
    }
  }

  return undefined;
};
