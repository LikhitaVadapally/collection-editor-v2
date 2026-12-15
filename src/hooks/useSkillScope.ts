import { useMemo } from 'react';
import { useTreeStore } from '../store/tree.store';
import { getPriorAssessmentCourse } from '../utils/lpStructure';
import { useSkillCategory, type ISkillCategory } from './useSkillCategory';
import { useLpCompetency } from './useLpCompetency';
import { toSkillCodes } from '../utils/skillTerms';
import type { INode } from '../types/editor';
import type { RequiredSkillsSource } from '../utils/lpCompetency';

export interface ISkillScope {
  scope: string[];
  source: RequiredSkillsSource | 'prior' | 'manual';
}

/**
 * LP skill scope, sole source of truth, in precedence order: the target role's skills; else the
 * skills the author picked for the path; else the Prior Assessment's skill tags; otherwise the
 * framework's full catalog (nothing narrows the path). Never derived from linked courses
 * (learning_path_plan.md §3 item 1).
 */
export function resolveSkillScope(
  rootNode: INode | undefined,
  skillCategory: ISkillCategory | null,
  treeCache: Record<string, Record<string, unknown>>,
  requiredSkills: string[] = [],
  requiredBy: RequiredSkillsSource = 'role',
): ISkillScope {
  // A target role or picked skills decide the path's skills; the Prior Assessment must then test them.
  if (requiredSkills.length) return { scope: [...requiredSkills], source: requiredBy };
  // Scope is expressed as term codes; a prior course's tags may be legacy
  // names, so they're normalised before any comparison against it.
  const manual: ISkillScope = { scope: (skillCategory?.terms ?? []).map((t) => t.code), source: 'manual' };
  if (!skillCategory) return manual;

  const priorCourse = getPriorAssessmentCourse(rootNode);
  if (!priorCourse) return manual;
  const cached = treeCache[priorCourse.id]?.[skillCategory.code] as string[] | undefined;
  const raw = (cached ?? priorCourse.metadata?.[skillCategory.code]) as string[] | string | undefined;
  return { scope: toSkillCodes(raw, skillCategory.terms), source: 'prior' };
}

export function useSkillScope(): ISkillScope {
  const skillCategory = useSkillCategory();
  const treeData = useTreeStore((s) => s.treeData);
  const treeCache = useTreeStore((s) => s.treeCache);
  const { requiredSkills, requiredBy } = useLpCompetency();

  return useMemo(
    () => resolveSkillScope(treeData[0], skillCategory, treeCache, requiredSkills, requiredBy),
    [treeData, skillCategory, treeCache, requiredSkills, requiredBy],
  );
}
