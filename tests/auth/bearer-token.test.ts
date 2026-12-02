import {
  buildBearerWwwAuthenticateHeader,
  extractBearerToken,
  parseInsufficientScopeChallenge,
} from '../../src/auth/bearer-token';

describe('bearer-token', () => {
  describe('extractBearerToken', () => {
    it('extracts token from Bearer header', () => {
      expect(extractBearerToken('Bearer my-token')).toBe('my-token');
      expect(extractBearerToken('  Bearer my-token')).toBe('my-token');
      expect(extractBearerToken('bearer my-token')).toBe('my-token');
      expect(extractBearerToken('BEARER my-token')).toBe('my-token');
    });

    it('returns undefined for missing or invalid header', () => {
      expect(extractBearerToken(undefined)).toBeUndefined();
      expect(extractBearerToken('Basic abc')).toBeUndefined();
      expect(extractBearerToken('Bearer ')).toBeUndefined();
    });

    it('uses the first valid Bearer token when authorization is an array', () => {
      expect(extractBearerToken(['', 'Bearer my-token'])).toBe('my-token');
      expect(extractBearerToken(['Bearer first', 'Bearer second'])).toBe('first');
    });
  });

  describe('buildBearerWwwAuthenticateHeader', () => {
    it('returns realm-only challenge when authentication is missing', () => {
      expect(buildBearerWwwAuthenticateHeader()).toBe('Bearer realm="sinch-mcp"');
    });

    it('includes RFC 6750 error attributes for invalid tokens', () => {
      expect(
        buildBearerWwwAuthenticateHeader({
          error: 'invalid_token',
          errorDescription: 'The Sinch API credentials are not accepted by this deployment',
        }),
      ).toBe(
        'Bearer realm="sinch-mcp", error="invalid_token", ' +
          'error_description="The Sinch API credentials are not accepted by this deployment"',
      );
    });
  });
});

describe('OAuth challenges', () => {
  it('adds resource_metadata and scope for MCP clients (RFC 9728)', () => {
    expect(
      buildBearerWwwAuthenticateHeader({
        resourceMetadata: 'https://mcp.example/.well-known/oauth-protected-resource/mcp',
        scope: 'a b',
        error: 'insufficient_scope',
      }),
    ).toBe(
      'Bearer realm="sinch-mcp", resource_metadata="https://mcp.example/.well-known/oauth-protected-resource/mcp", ' +
        'scope="a b", error="insufficient_scope"',
    );
  });

  it('strips quotes so a value cannot break out of its quoted-string', () => {
    expect(buildBearerWwwAuthenticateHeader({ errorDescription: 'say "hi"' })).toBe(
      'Bearer realm="sinch-mcp", error_description="say hi"',
    );
  });
});

describe('parseInsufficientScopeChallenge', () => {
  it('returns the scopes of an RFC 6750 insufficient_scope challenge', () => {
    expect(parseInsufficientScopeChallenge('Bearer error="insufficient_scope", scope="numbers:write"')).toBe(
      'numbers:write',
    );
    expect(parseInsufficientScopeChallenge('bearer scope="a b", error=insufficient_scope')).toBe('a b');
  });

  it('ignores other challenges and challenges without a scope', () => {
    expect(parseInsufficientScopeChallenge(undefined)).toBeUndefined();
    expect(parseInsufficientScopeChallenge('Bearer error="invalid_token", scope="x"')).toBeUndefined();
    expect(parseInsufficientScopeChallenge('Bearer error="insufficient_scope"')).toBeUndefined();
    expect(parseInsufficientScopeChallenge('Basic realm="x", error="insufficient_scope", scope="x"')).toBeUndefined();
  });

  it('reads the parameters after leading whitespace before the scheme', () => {
    expect(parseInsufficientScopeChallenge('  Bearer error="insufficient_scope", scope="numbers:write"')).toBe(
      'numbers:write',
    );
  });

  it('unescapes quoted-pairs instead of ending the value at an escaped quote', () => {
    expect(
      parseInsufficientScopeChallenge(
        'Bearer error="insufficient_scope", error_description="needs \\"write\\" access", scope="numbers:write"',
      ),
    ).toBe('numbers:write');
    expect(parseInsufficientScopeChallenge('Bearer error="insufficient_scope", scope="a\\:b c"')).toBe('a:b c');
  });

  it('ignores an unterminated quoted value', () => {
    expect(parseInsufficientScopeChallenge('Bearer error="insufficient_scope", scope="numbers:write')).toBeUndefined();
  });

  it('stops at the next challenge in the same header', () => {
    expect(
      parseInsufficientScopeChallenge('Bearer error="insufficient_scope", scope="a", DPoP error="x", scope="b"'),
    ).toBe('a');
  });
});
