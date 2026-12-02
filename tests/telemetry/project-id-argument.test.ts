import { projectIdArgument } from '../../src/telemetry/register-traced-tool';

describe('projectIdArgument', () => {
  test.each(['c36f3d3d-1513-4edd-ae42-11995557ff61', 'C36F3D3D-1513-4EDD-AE42-11995557FF61'])(
    'accepts the Sinch project UUID %s',
    (projectId) => {
      expect(projectIdArgument.safeParse(projectId)).toEqual({ success: true, data: projectId });
    },
  );

  test('trims surrounding whitespace', () => {
    expect(projectIdArgument.parse('  c36f3d3d-1513-4edd-ae42-11995557ff61 ')).toBe(
      'c36f3d3d-1513-4edd-ae42-11995557ff61',
    );
  });

  test.each([
    '',
    'project-1',
    '../../other-api',
    'c36f3d3d-1513-4edd-ae42-11995557ff61/../../other',
    'c36f3d3d-1513-4edd-ae42-11995557ff61?x=1',
    'c36f3d3d-1513-4edd-ae42-11995557ff61#x',
    'c36f3d3d%2F1513-4edd-ae42-11995557ff61',
  ])('rejects %j: not a UUID, and could steer an API URL', (projectId) => {
    expect(projectIdArgument.safeParse(projectId).success).toBeFalse();
  });
});
