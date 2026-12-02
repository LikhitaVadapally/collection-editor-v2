import { describe, it, expect } from 'vitest';
import { resolveRequiredSkills } from './useLpCompetency';

const terms = [
  { identifier: 't1', code: 'python', name: 'Python programming' },
  { identifier: 't2', code: 'sql', name: 'SQL' },
];

describe('resolveRequiredSkills', () => {
  it("uses the role's skills when a role is chosen", () => {
    expect(resolveRequiredSkills('analyst', ['sql'], ['python'], terms))
      .toEqual({ requiredSkills: ['sql'], requiredBy: 'role' });
  });

  it('ignores picked skills while a stored role has not loaded, or no longer exists', () => {
    expect(resolveRequiredSkills('analyst', [], ['python'], terms))
      .toEqual({ requiredSkills: [], requiredBy: undefined });
  });

  it('uses the picked skills without a role, as codes, dropping ones the framework lacks', () => {
    expect(resolveRequiredSkills(undefined, [], ['Python programming', 'sql', 'gone'], terms))
      .toEqual({ requiredSkills: ['python', 'sql'], requiredBy: 'skills' });
  });

  it('has none with neither a role nor picked skills', () => {
    expect(resolveRequiredSkills(undefined, [], [], terms)).toEqual({ requiredSkills: [], requiredBy: undefined });
    expect(resolveRequiredSkills(undefined, [], undefined, terms)).toEqual({ requiredSkills: [], requiredBy: undefined });
  });

  it('has none before the framework terms load', () => {
    expect(resolveRequiredSkills(undefined, [], ['python'], [])).toEqual({ requiredSkills: [], requiredBy: undefined });
  });
});
