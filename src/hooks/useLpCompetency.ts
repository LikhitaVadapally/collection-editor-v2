import { useMemo } from 'react';
import { useEditorStore } from '../store/editor.store';
import { useTreeStore } from '../store/tree.store';
import { useCompetencyRoles, useCompetencySkills } from './useCompetencyFrameworks';
import {
  getRootCompetencyFramework, getRootTargetRole, getRootTargetSkills, type RequiredSkillsSource,
} from '../utils/lpCompetency';
import { toSkillCodes } from '../utils/skillTerms';
import type { ITerm } from '../types/framework';

export interface ILpCompetency {
  /** The LP's competency framework, once it has read as one (a stored `NCF` never does). */
  frameworkId: string | undefined;
  /** Its leaf skills as framework terms (code + name). */
  terms: ITerm[];
  /** The content field skill tags live in for this framework (its last category code). */
  skillField: string | undefined;
  /** The chosen target role's skill codes; empty with no role, or before roles load. */
  roleSkills: string[];
  /**
   * The skills the path must teach, exactly: the target role's, else the hand-picked ones. Empty
   * when the path has neither (its skills are then whatever its courses teach).
   */
  requiredSkills: string[];
  /** Where requiredSkills came from; undefined when it is empty. */
  requiredBy: RequiredSkillsSource | undefined;
}

const NONE: string[] = [];
const NO_TERMS: ITerm[] = [];

/**
 * Role first, then picked skills. A stored role wins even before roles load (or when the role is
 * gone), so picked skills left behind by an older save never briefly take over a role's path.
 * Picked skills are kept only while they are still skills of the framework.
 */
export function resolveRequiredSkills(
  roleId: string | undefined,
  roleSkills: string[],
  storedTargetSkills: unknown,
  terms: ITerm[],
): { requiredSkills: string[]; requiredBy: RequiredSkillsSource | undefined } {
  if (roleId) return roleSkills.length ? { requiredSkills: roleSkills, requiredBy: 'role' } : { requiredSkills: NONE, requiredBy: undefined };
  const known = new Set(terms.map((t) => t.code));
  const picked = toSkillCodes(storedTargetSkills, terms).filter((s) => known.has(s));
  return picked.length ? { requiredSkills: picked, requiredBy: 'skills' } : { requiredSkills: NONE, requiredBy: undefined };
}

/** Learning Path skill framework, target role and picked skills. Inert (all empty) outside the LP profile. */
export function useLpCompetency(): ILpCompetency {
  const isLearningPath = useEditorStore((s) => s.editorProfile.key === 'learningPath');
  const root = useTreeStore((s) => s.treeData[0]);
  const treeCache = useTreeStore((s) => s.treeCache);
  const stored = isLearningPath ? getRootCompetencyFramework(root, treeCache) : undefined;
  const roleId = isLearningPath ? getRootTargetRole(root, treeCache) : undefined;
  const storedTargetSkills = isLearningPath ? getRootTargetSkills(root, treeCache) : undefined;

  const { usableFrameworkId: frameworkId, skillField, terms } = useCompetencySkills(stored);
  const { roles } = useCompetencyRoles(frameworkId);
  const role = roleId ? roles.find((r) => r.id === roleId) : undefined;
  const roleSkills = role?.skills ?? NONE;
  const usableTerms = frameworkId ? terms : NO_TERMS;
  // Keyed on the stored value's content: treeCache hands back a new array on every edit.
  const storedKey = JSON.stringify(storedTargetSkills ?? null);
  const { requiredSkills, requiredBy } = useMemo(
    () => resolveRequiredSkills(roleId, roleSkills, storedTargetSkills, usableTerms),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [roleId, roleSkills, storedKey, usableTerms],
  );

  return {
    frameworkId,
    terms: usableTerms,
    skillField: frameworkId ? skillField : undefined,
    roleSkills,
    requiredSkills,
    requiredBy,
  };
}
