import { applyToolProjectId, getToolProjectId, runWithToolProjectId } from '../../src/auth/tool-project-id';
import { parseSinchCredentialsValue } from '../../src/auth/sinch-oauth-credentials';

describe('tool-project-id', () => {
  const key = parseSinchCredentialsValue(Buffer.from('parent:key:secret').toString('base64'))!;

  it('has no project outside a tool call', () => {
    expect(getToolProjectId()).toBeUndefined();
    expect(applyToolProjectId(key)).toBe(key);
  });

  it('exposes the project of the running tool call, also across awaits', async () => {
    const seen = await runWithToolProjectId('sub-1', async () => {
      await Promise.resolve();
      return getToolProjectId();
    });

    expect(seen).toBe('sub-1');
    expect(getToolProjectId()).toBeUndefined();
  });

  it('restores the outer project after a nested call', () => {
    runWithToolProjectId('outer', () => {
      runWithToolProjectId('inner', () => expect(getToolProjectId()).toBe('inner'));
      expect(getToolProjectId()).toBe('outer');
    });
  });

  it('applies the tool project to key credentials and keeps the key cacheKey', () => {
    const applied = runWithToolProjectId('sub-1', () => applyToolProjectId(key));

    expect(applied).toEqual({ ...key, projectId: 'sub-1' });
    expect(applied.cacheKey).toBe(key.cacheKey);
  });
});
