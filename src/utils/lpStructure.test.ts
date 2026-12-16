import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  isEvaluationCourse,
  EVALUATION_COURSE_CATEGORY,
  normalizeLearningPathTree,
  isAssessmentLevel,
  getLevelExamCourse,
  getLevelRole,
  getLevelDisplayInfo,
  resolveOpenAssessmentSlot,
  canReorderLevel,
  canAddCourseToLevel,
  isPrePostSlot,
  wouldBecomeAmbiguousSlot,
  hasExplicitCurriculum,
  getExplicitCurriculum,
  computeSkillsCovered,
  resolveSkillsCoveredForSync,
  computeLevelSkills,
  findLevelsWithOutOfScopeSkills,
  computePathShape,
  validateLearningPathStructure,
  revalidateAssessmentSlots,
} from './lpStructure';
import { readContent } from '../api/hierarchy';
import type { INode } from '../types/editor';

vi.mock('../api/hierarchy', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api/hierarchy')>()),
  readContent: vi.fn(),
}));

describe('isEvaluationCourse', () => {
  it('is true only for a course whose primaryCategory is exactly "Evaluation Course"', () => {
    expect(isEvaluationCourse({ primaryCategory: EVALUATION_COURSE_CATEGORY })).toBe(true);
    expect(isEvaluationCourse({ primaryCategory: 'Course' })).toBe(false);
    expect(isEvaluationCourse({})).toBe(false);
    expect(isEvaluationCourse(undefined)).toBe(false);
  });
});

describe('normalizeLearningPathTree', () => {
  const loadedCourse = (id: string, primaryCategory?: string): INode => ({
    id, identifier: id, name: id, isFolder: true, // mapToINode marks collection-mimeType courses as folders
    mimeType: 'application/vnd.ekstep.content-collection',
    children: [{ id: `${id}-leaf`, identifier: `${id}-leaf`, name: 'leaf', isFolder: false, children: [] }],
    metadata: { primaryCategory },
  });
  const loadedLevel = (id: string, children: INode[]): INode => ({
    id, identifier: id, name: id, isFolder: true, children,
    metadata: { primaryCategory: 'Level' },
  });

  it("re-flattens linked courses to terminal leaves and flags isAssessmentCourse from the course's OWN primaryCategory", () => {
    const root: INode = {
      id: 'root', identifier: 'root', name: 'LP', isFolder: true,
      children: [
        loadedLevel('lvl-pre', [loadedCourse('prior', EVALUATION_COURSE_CATEGORY)]),
        loadedLevel('lvl-1', [loadedCourse('c1', 'Course')]),
      ],
    };

    const normalized = normalizeLearningPathTree(root);

    const prior = normalized.children![0].children![0];
    expect(prior.isFolder).toBe(false);
    expect(prior.children).toHaveLength(0);
    expect(prior.metadata?.isAssessmentCourse).toBe(true);

    const regular = normalized.children![1].children![0];
    expect(regular.isFolder).toBe(false);
    expect(regular.children).toHaveLength(0);
    expect(regular.metadata?.isAssessmentCourse).toBeUndefined();
  });

  it('is position-independent — any course categorized Evaluation Course is flagged, not just first/last single-course Levels', () => {
    const root: INode = {
      id: 'root', identifier: 'root', name: 'LP', isFolder: true,
      children: [loadedLevel('lvl-mid', [loadedCourse('c1', 'Course'), loadedCourse('exam', EVALUATION_COURSE_CATEGORY)])],
    };

    const normalized = normalizeLearningPathTree(root);

    const [regular, exam] = normalized.children![0].children!;
    expect(regular.metadata?.isAssessmentCourse).toBeUndefined();
    expect(exam.metadata?.isAssessmentCourse).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Structural rules (Phase 2)
// ---------------------------------------------------------------------------

const level = (over: Partial<INode>): INode => ({
  id: over.id ?? 'level', identifier: over.id ?? 'level', name: 'Level', isFolder: true, children: [], ...over,
});
const course = (id: string, over: Partial<INode> = {}): INode => ({
  id, identifier: id, name: 'Course', isFolder: false, children: [], metadata: {}, ...over,
});
const assessmentCourse = (id: string): INode => course(id, { metadata: { isAssessmentCourse: true } });
const assessmentCourseWithSkills = (id: string, skills: string[]): INode =>
  course(id, { metadata: { isAssessmentCourse: true, skill: skills } });

describe('isAssessmentLevel', () => {
  it('is true only for a Level wrapping exactly one assessment-flagged course', () => {
    expect(isAssessmentLevel(level({ children: [assessmentCourse('a1')] }))).toBe(true);
    expect(isAssessmentLevel(level({ children: [course('c1')] }))).toBe(false);
    expect(isAssessmentLevel(level({ children: [] }))).toBe(false);
    expect(isAssessmentLevel(level({ children: [assessmentCourse('a1'), course('c1')] }))).toBe(false);
    expect(isAssessmentLevel(undefined)).toBe(false);
  });
});

describe('getLevelExamCourse', () => {
  it('finds the flagged course among mixed regular and exam children', () => {
    const lvl = level({ children: [course('c1'), assessmentCourse('a1'), course('c2')] });
    expect(getLevelExamCourse(lvl)?.id).toBe('a1');
  });

  it('returns undefined when there is no assessment-flagged course, or no Level', () => {
    expect(getLevelExamCourse(level({ children: [course('c1'), course('c2')] }))).toBeUndefined();
    expect(getLevelExamCourse(level({ children: [] }))).toBeUndefined();
    expect(getLevelExamCourse(undefined)).toBeUndefined();
  });

  it('does not require it to be the Level\'s only child — unlike isAssessmentLevel', () => {
    const lvl = level({ children: [assessmentCourse('a1'), course('c1'), course('c2')] });
    expect(getLevelExamCourse(lvl)?.id).toBe('a1');
    expect(isAssessmentLevel(lvl)).toBe(false); // shape-wise this is NOT a pre/post slot
  });
});

describe('getLevelRole', () => {
  it('is content when there is no assessment course', () => {
    expect(getLevelRole(0, 3, false)).toBe('content');
    expect(getLevelRole(2, 3, false)).toBe('content');
  });

  it('is pre at index 0, post at the last index, levelAssessment in between', () => {
    expect(getLevelRole(0, 4, true)).toBe('pre');
    expect(getLevelRole(3, 4, true)).toBe('post');
    expect(getLevelRole(1, 4, true)).toBe('levelAssessment');
    expect(getLevelRole(2, 4, true)).toBe('levelAssessment');
  });

  it('breaks the levelCount === 1 tie in favor of pre', () => {
    expect(getLevelRole(0, 1, true)).toBe('pre');
  });
});

describe('getLevelDisplayInfo', () => {
  it('returns null for an id that is not one of the given levels', () => {
    expect(getLevelDisplayInfo([level({ id: 'l1' })], 'missing')).toBeNull();
  });

  it('is pre for the first level when it wraps an assessment course, post otherwise', () => {
    const pre = level({ id: 'pre', children: [assessmentCourse('a1')] });
    const content = level({ id: 'l1' });
    const post = level({ id: 'post', children: [assessmentCourse('a2')] });
    expect(getLevelDisplayInfo([pre, content, post], 'pre')).toEqual({ role: 'pre', levelNumber: null });
    expect(getLevelDisplayInfo([pre, content, post], 'post')).toEqual({ role: 'post', levelNumber: null });
  });

  it('numbers regular Levels 1-based, excluding assessment slots from the count', () => {
    const pre = level({ id: 'pre', children: [assessmentCourse('a1')] });
    const l1 = level({ id: 'l1' });
    const l2 = level({ id: 'l2' });
    const post = level({ id: 'post', children: [assessmentCourse('a2')] });
    expect(getLevelDisplayInfo([pre, l1, l2, post], 'l1')).toEqual({ role: 'level', levelNumber: 1 });
    expect(getLevelDisplayInfo([pre, l1, l2, post], 'l2')).toEqual({ role: 'level', levelNumber: 2 });
  });

  it('a middle Level whose only course is its Level assessment is still role "level", numbered — not misread as the post slot', () => {
    // Same shape as a pre/post slot (isAssessmentLevel is position-agnostic
    // by design), but it's neither first nor last, so it must stay a regular,
    // numbered content Level.
    const l1 = level({ id: 'l1' });
    const l2 = level({ id: 'l2', children: [assessmentCourse('a1')] });
    const l3 = level({ id: 'l3' });
    expect(getLevelDisplayInfo([l1, l2, l3], 'l2')).toEqual({ role: 'level', levelNumber: 2 });
    expect(getLevelDisplayInfo([l1, l2, l3], 'l3')).toEqual({ role: 'level', levelNumber: 3 });
  });
});

describe('resolveOpenAssessmentSlot', () => {
  it('offers pre first on an empty path', () => {
    expect(resolveOpenAssessmentSlot([])).toBe('pre');
  });

  it('offers post once pre is filled', () => {
    expect(resolveOpenAssessmentSlot([level({ id: 'pre', children: [assessmentCourse('a1')] })])).toBe('post');
  });

  it('offers pre even if a content Level already occupies index 0 (pre gets inserted ahead of it)', () => {
    expect(resolveOpenAssessmentSlot([level({ id: 'c1', children: [course('c1')] })])).toBe('pre');
  });

  it('returns null once both pre and post are filled', () => {
    const levels = [
      level({ id: 'pre', children: [assessmentCourse('a1')] }),
      level({ id: 'mid', children: [course('c1')] }),
      level({ id: 'post', children: [assessmentCourse('a2')] }),
    ];
    expect(resolveOpenAssessmentSlot(levels)).toBeNull();
  });
});

describe('canReorderLevel', () => {
  const levels = [
    level({ id: 'pre', children: [assessmentCourse('a1')] }),
    level({ id: 'mid1', children: [course('c1')] }),
    level({ id: 'mid2', children: [course('c2')] }),
    level({ id: 'post', children: [assessmentCourse('a2')] }),
  ];

  it('allows reordering content Levels between the pinned slots', () => {
    expect(canReorderLevel(levels, 1, 2)).toBe(true);
    expect(canReorderLevel(levels, 2, 1)).toBe(true);
  });

  it('rejects moving the pinned pre Level away from index 0', () => {
    expect(canReorderLevel(levels, 0, 2)).toBe(false);
  });

  it('rejects moving the pinned post Level away from the last index', () => {
    expect(canReorderLevel(levels, 3, 1)).toBe(false);
  });

  it('rejects displacing the pinned pre Level by moving another Level to index 0', () => {
    expect(canReorderLevel(levels, 2, 0)).toBe(false);
  });

  it('rejects displacing the pinned post Level by moving another Level to the last index', () => {
    expect(canReorderLevel(levels, 1, 3)).toBe(false);
  });

  it('allows any reorder when neither slot is pinned yet', () => {
    const contentOnly = [level({ id: 'c1' }), level({ id: 'c2' }), level({ id: 'c3' })];
    expect(canReorderLevel(contentOnly, 0, 2)).toBe(true);
  });

  it('fails closed for an out-of-range fromIndex — there is nothing there to move', () => {
    expect(canReorderLevel(levels, -1, 1)).toBe(false);
    expect(canReorderLevel(levels, levels.length, 1)).toBe(false);
  });

  it('rejects moving a content Level with a Level Exam course into index 0 or the last index — it would newly look like a genuine pre/post slot', () => {
    // No genuine pre/post slot exists yet — l2's sole child is its Level
    // Exam course, shape-identical to isAssessmentLevel once it lands first
    // or last, even though it was never validated as a real assessment slot.
    const noSlotsYet = [
      level({ id: 'l1', children: [course('c1'), course('c2')] }),
      level({ id: 'l2', children: [assessmentCourse('a1')] }),
      level({ id: 'l3', children: [course('c3')] }),
    ];
    expect(canReorderLevel(noSlotsYet, 1, 0)).toBe(false);
    expect(canReorderLevel(noSlotsYet, 1, 2)).toBe(false);
  });

  it('still allows reordering an assessment-shaped Level between two middle positions — the ambiguity only applies at index 0/last', () => {
    const levels2 = [
      level({ id: 'l1', children: [course('c1')] }),
      level({ id: 'l2', children: [assessmentCourse('a1')] }),
      level({ id: 'l3', children: [course('c2')] }),
      level({ id: 'l4', children: [course('c3')] }),
    ];
    expect(canReorderLevel(levels2, 1, 2)).toBe(true);
  });
});

describe('canAddCourseToLevel', () => {
  it('rejects any addition to a genuine pre/post slot (holds exactly one course, ever)', () => {
    const preLevel = level({ children: [assessmentCourse('a1')] });
    expect(canAddCourseToLevel(preLevel, false, true)).toBe(false);
    expect(canAddCourseToLevel(preLevel, true, true)).toBe(false);
  });

  it('allows unlimited regular courses on a content Level', () => {
    const contentLevel = level({ children: [course('c1'), course('c2')] });
    expect(canAddCourseToLevel(contentLevel, false, false)).toBe(true);
  });

  it('allows exactly one Level-assessment course on a content Level', () => {
    const contentLevel = level({ children: [course('c1')] });
    expect(canAddCourseToLevel(contentLevel, true, false)).toBe(true);
  });

  it('rejects a second Level-assessment course on the same content Level', () => {
    const contentLevel = level({ children: [course('c1'), assessmentCourse('a1')] });
    expect(canAddCourseToLevel(contentLevel, true, false)).toBe(false);
  });

  it('allows the first course into a brand-new empty Level regardless of flag', () => {
    expect(canAddCourseToLevel(level({ children: [] }), true, false)).toBe(true);
    expect(canAddCourseToLevel(level({ children: [] }), false, false)).toBe(true);
  });

  it('still allows regular courses on a middle Level whose only current course is its Level assessment — shape alone is not a pre/post slot', () => {
    // Same shape as a pre/post slot (exactly one assessment-flagged child),
    // but isTargetPrePostSlot=false because it's a middle content Level, not
    // index 0/last — this is exactly the scenario isPrePostSlot must catch.
    const middleLevelAssessmentOnly = level({ children: [assessmentCourse('a1')] });
    expect(canAddCourseToLevel(middleLevelAssessmentOnly, false, false)).toBe(true);
    expect(canAddCourseToLevel(middleLevelAssessmentOnly, true, false)).toBe(false); // still caps at one Level assessment
  });
});

describe('isPrePostSlot', () => {
  it('is false with no matching level, or a level not in the list', () => {
    expect(isPrePostSlot([], undefined)).toBe(false);
    expect(isPrePostSlot([level({ id: 'a' })], level({ id: 'z' }))).toBe(false);
  });

  it('is true only for an assessment-shaped Level at index 0 or the last index', () => {
    const pre = level({ id: 'pre', children: [assessmentCourse('a1')] });
    const mid = level({ id: 'mid', children: [assessmentCourse('a2')] });
    const post = level({ id: 'post', children: [assessmentCourse('a3')] });
    const levels = [pre, mid, post];
    expect(isPrePostSlot(levels, pre)).toBe(true);
    expect(isPrePostSlot(levels, post)).toBe(true);
    expect(isPrePostSlot(levels, mid)).toBe(false); // same shape, wrong position
  });

  it('is false for a Level at slot position that is not assessment-shaped', () => {
    const regular = level({ id: 'lvl1', children: [course('c1')] });
    expect(isPrePostSlot([regular], regular)).toBe(false);
  });
});

describe('wouldBecomeAmbiguousSlot', () => {
  it('is true for an empty Level at index 0 or the last index', () => {
    const first = level({ id: 'first', children: [] });
    const mid = level({ id: 'mid', children: [] });
    const last = level({ id: 'last', children: [] });
    const levels = [first, mid, last];
    expect(wouldBecomeAmbiguousSlot(levels, first)).toBe(true);
    expect(wouldBecomeAmbiguousSlot(levels, last)).toBe(true);
  });

  it('is false for an empty Level in a middle position — a Level assessment there is not ambiguous', () => {
    const first = level({ id: 'first', children: [] });
    const mid = level({ id: 'mid', children: [] });
    const last = level({ id: 'last', children: [] });
    expect(wouldBecomeAmbiguousSlot([first, mid, last], mid)).toBe(false);
  });

  it('is false once the Level already has a course — a second course never reduces it to the ambiguous single-course shape', () => {
    const first = level({ id: 'first', children: [course('c1')] });
    expect(wouldBecomeAmbiguousSlot([first], first)).toBe(false);
  });

  it('a single-Level path\'s sole Level counts as both first and last, so it is still flagged while empty', () => {
    const only = level({ id: 'only', children: [] });
    expect(wouldBecomeAmbiguousSlot([only], only)).toBe(true);
  });
});

describe('hasExplicitCurriculum', () => {
  it('is false with no root', () => {
    expect(hasExplicitCurriculum(undefined, {})).toBe(false);
  });

  it('is false when neither the root metadata nor treeCache has a framework', () => {
    const root = level({ id: 'root' });
    expect(hasExplicitCurriculum(root, {})).toBe(false);
  });

  it('is true once treeCache has the live-edited framework (before a save round-trips it)', () => {
    const root = level({ id: 'root' });
    expect(hasExplicitCurriculum(root, { root: { framework: 'NCF' } })).toBe(true);
  });

  it('is true once the root metadata has a saved framework', () => {
    const root = level({ id: 'root', metadata: { framework: 'NCF' } });
    expect(hasExplicitCurriculum(root, {})).toBe(true);
  });
});

describe('getExplicitCurriculum', () => {
  it('is undefined with no root, or with neither treeCache nor root metadata set', () => {
    expect(getExplicitCurriculum(undefined, {})).toBeUndefined();
    expect(getExplicitCurriculum(level({ id: 'root' }), {})).toBeUndefined();
  });

  it('prefers the live treeCache edit over the saved root metadata', () => {
    const root = level({ id: 'root', metadata: { framework: 'NCF' } });
    expect(getExplicitCurriculum(root, { root: { framework: 'USF' } })).toBe('USF');
  });

  it('falls back to the saved root metadata when treeCache has no edit', () => {
    const root = level({ id: 'root', metadata: { framework: 'NCF' } });
    expect(getExplicitCurriculum(root, {})).toBe('NCF');
  });
});

describe('computeSkillsCovered', () => {
  it('unions the prior/outcome assessment skill tags with each content Level\'s selected skills', () => {
    const root = level({
      id: 'root',
      children: [
        level({ id: 'pre', children: [assessmentCourseWithSkills('a1', ['Python programming'])] }),
        level({ id: 'lvl1', children: [course('c1', { metadata: { skill: ['Java'] } })] }),
        level({ id: 'lvl2', children: [course('c2', { metadata: { skill: ['Java', 'SQL'] } })] }),
        level({ id: 'post', children: [assessmentCourseWithSkills('a2', ['SQL', 'Testing'])] }),
      ],
    });
    expect(computeSkillsCovered(root, 'skill').sort()).toEqual(
      ['Java', 'Python programming', 'SQL', 'Testing'].sort(),
    );
  });

  // A Level's skills are worked out from its courses, so a stale stored pick never counts.
  it('reads a content Level\'s skills from its courses, not from a stored pick', () => {
    const root = level({
      id: 'root',
      children: [
        level({ id: 'lvl1', metadata: { skill: ['Stale pick'] }, children: [course('c1', { metadata: { skill: ['Java'] } })] }),
      ],
    });
    expect(computeSkillsCovered(root, 'skill')).toEqual(['Java']);
  });

  it('returns an empty array without a root node or a resolved skill category', () => {
    expect(computeSkillsCovered(undefined, 'skill')).toEqual([]);
    expect(computeSkillsCovered(level({ children: [] }), undefined)).toEqual([]);
  });

  it('never takes a middle Level\'s Level-assessment course tags, even though the shape matches a pre/post slot', () => {
    const root = level({
      id: 'root',
      children: [
        level({ id: 'l1' }),
        level({ id: 'l2', metadata: { skill: ['Java'] }, children: [assessmentCourseWithSkills('a1', ['Should not leak'])] }),
        level({ id: 'l3' }),
      ],
    });
    expect(computeSkillsCovered(root, 'skill')).toEqual([]);
  });
});

describe('resolveSkillsCoveredForSync', () => {
  it('with a target role, makes the path skills the role skills', () => {
    const root = level({
      id: 'root', metadata: { skill: ['Java'] },
      children: [level({ id: 'lvl1', children: [course('c1', { metadata: { skill: ['Java'] } })] })],
    });
    expect(resolveSkillsCoveredForSync(root, 'skill', {}, [], ['Java', 'SQL'])).toEqual(['Java', 'SQL']);
    expect(resolveSkillsCoveredForSync(level({ ...root, metadata: { skill: ['SQL', 'Java'] } }), 'skill', {}, [], ['Java', 'SQL'])).toBeNull();
  });

  it("returns the covered union when it differs from root's stored value — a Level's newly-added skill should attach to the path's own metadata too", () => {
    const root = level({
      id: 'root', metadata: { skill: ['Java'] }, // stale — lvl1 now also selects Python
      children: [
        level({ id: 'lvl1', children: [course('c1', { metadata: { skill: ['Java', 'Python programming'] } })] }),
      ],
    });
    expect(resolveSkillsCoveredForSync(root, 'skill', {})?.sort()).toEqual(['Java', 'Python programming']);
  });

  it("returns null once root's stored value already matches the covered union, order-insensitively", () => {
    const root = level({
      id: 'root', metadata: { skill: ['Python programming', 'Java'] }, // different order, same set
      children: [
        level({ id: 'lvl1', children: [course('c1', { metadata: { skill: ['Java'] } })] }),
        level({ id: 'lvl2', children: [course('c2', { metadata: { skill: ['Python programming'] } })] }),
      ],
    });
    expect(resolveSkillsCoveredForSync(root, 'skill', {})).toBeNull();
  });

  it('prefers treeCache over root.metadata for the stored-value comparison, matching every other field read this way', () => {
    const root = level({
      id: 'root', metadata: { skill: ['Java'] }, // stale metadata — treeCache has the live edit
      children: [level({ id: 'lvl1', children: [course('c1', { metadata: { skill: ['Java'] } })] })],
    });
    const treeCache = { root: { skill: ['Java'] } }; // matches the covered union
    expect(resolveSkillsCoveredForSync(root, 'skill', treeCache)).toBeNull();
  });

  it('returns null without a root node or a resolved skill category', () => {
    expect(resolveSkillsCoveredForSync(undefined, 'skill', {})).toBeNull();
    expect(resolveSkillsCoveredForSync(level({ children: [] }), undefined, {})).toBeNull();
  });
});

describe('computeLevelSkills', () => {
  // A Level's skills come from its regular courses; the Level Exam course doesn't add any.
  it('is the union of its regular courses\' skills, ignoring the Level Exam and any stored picks', () => {
    const lvl = level({
      id: 'lvl1', metadata: { skill: ['Stale pick'] },
      children: [
        course('c1', { metadata: { skill: ['Java', 'SQL'] } }),
        course('c2', { metadata: { skill: ['SQL', 'Docker'] } }),
        assessmentCourseWithSkills('exam', ['Kotlin']),
      ],
    });
    expect(computeLevelSkills(lvl, 'skill').sort()).toEqual(['Docker', 'Java', 'SQL']);
  });

  it('reads the skill framework\'s own field and is empty without courses', () => {
    const lvl = level({ children: [course('c1', { metadata: { cuisine: ['cuisine-french'], skill: ['x'] } })] });
    expect(computeLevelSkills(lvl, 'cuisine')).toEqual(['cuisine-french']);
    expect(computeLevelSkills(level({ children: [] }), 'skill')).toEqual([]);
    expect(computeLevelSkills(undefined, 'skill')).toEqual([]);
  });
});

describe('findLevelsWithOutOfScopeSkills', () => {
  it('returns content Levels with at least one selected skill outside the scope', () => {
    const root = level({
      id: 'root',
      children: [
        level({ id: 'lvl1', children: [course('c1', { metadata: { skill: ['Java'] } })] }),
        level({ id: 'lvl2', children: [course('c2', { metadata: { skill: ['Python programming'] } })] }),
      ],
    });
    const affected = findLevelsWithOutOfScopeSkills(root, 'skill', ['Java']);
    expect(affected.map(l => l.id)).toEqual(['lvl2']);
  });

  it('excludes the pre/post assessment slots — their course tags are not a Level skill selection', () => {
    const root = level({
      id: 'root',
      children: [
        level({ id: 'pre', children: [assessmentCourseWithSkills('a1', ['Python programming'])] }),
        level({ id: 'lvl1', children: [course('c1', { metadata: { skill: ['Java'] } })] }),
      ],
    });
    // 'Python programming' (the pre-slot's own course tag) is irrelevant here —
    // only lvl1's OWN selection ('Java') is checked against the scope.
    expect(findLevelsWithOutOfScopeSkills(root, 'skill', ['Java']).map(l => l.id)).toEqual([]);
  });

  it('returns nothing without a root, a skill category, or a non-empty scope', () => {
    const root = level({ id: 'root', children: [level({ id: 'lvl1', metadata: { skill: ['Java'] } })] });
    expect(findLevelsWithOutOfScopeSkills(undefined, 'skill', ['Java'])).toEqual([]);
    expect(findLevelsWithOutOfScopeSkills(root, undefined, ['Java'])).toEqual([]);
    expect(findLevelsWithOutOfScopeSkills(root, 'skill', [])).toEqual([]); // empty scope = no constraint yet
  });
});

describe('computePathShape', () => {
  it('excludes pre/post assessment slots from the level count, includes their courses in the course count', () => {
    const root = level({
      id: 'root',
      children: [
        level({ id: 'pre', children: [assessmentCourse('a1')] }),
        level({ id: 'lvl1', children: [course('c1'), course('c2')] }),
        level({ id: 'lvl2', children: [course('c3')] }),
        level({ id: 'post', children: [assessmentCourse('a2')] }),
      ],
    });
    expect(computePathShape(root)).toEqual({ levelCount: 2, courseCount: 5 });
  });

  it('returns zeros for a rootless or empty path', () => {
    expect(computePathShape(undefined)).toEqual({ levelCount: 0, courseCount: 0 });
    expect(computePathShape(level({ children: [] }))).toEqual({ levelCount: 0, courseCount: 0 });
  });

  it('counts a middle Level whose only course is its Level assessment — shape alone must not exclude it', () => {
    const root = level({
      id: 'root',
      children: [
        level({ id: 'l1' }),
        level({ id: 'l2', children: [assessmentCourse('a1')] }),
        level({ id: 'l3' }),
      ],
    });
    expect(computePathShape(root)).toEqual({ levelCount: 3, courseCount: 1 });
  });
});

// ---------------------------------------------------------------------------
// Publish validation (Phase 5)
// ---------------------------------------------------------------------------

function validPath(policy = 'strict') {
  return level({
    id: 'root', metadata: { policy },
    children: [
      level({ id: 'pre', children: [assessmentCourseWithSkills('a1', ['Python programming'])] }),
      level({
        id: 'lvl1', metadata: { skill: ['Java'] },
        children: [course('c1', { metadata: { skill: ['Java'] } })],
      }),
      level({ id: 'post', children: [assessmentCourseWithSkills('a2', ['SQL'])] }),
    ],
  });
}

describe('validateLearningPathStructure', () => {
  it('is clean for a fully-valid strict-policy path', () => {
    expect(validateLearningPathStructure(validPath(), 'skill', [])).toEqual([]);
  });

  // With a target role the path must teach every role skill, and nothing outside the role.
  describe('with a target role', () => {
    const roleIssues = (root: INode, role: string[]) =>
      validateLearningPathStructure(root, 'skill', [], {}, [], role).filter(i => i.code.startsWith('role') || i.code === 'courseOutsideRole');

    it('passes when the courses teach exactly the role', () => {
      expect(roleIssues(validPath(), ['Java'])).toEqual([]);
    });

    it('blocks while a role skill is taught by no course, naming it', () => {
      const issues = roleIssues(validPath(), ['Java', 'Docker']);
      expect(issues).toEqual([expect.objectContaining({ code: 'roleSkillsNotTaught' })]);
      expect(issues[0]!.message).toContain('Docker');
    });

    it('blocks a course that teaches skills outside the role, naming them', () => {
      const root = validPath();
      root.children![1]!.children!.push(course('c2', { name: 'Extra', metadata: { skill: ['Java', 'Kotlin'] } }));
      const issues = roleIssues(root, ['Java']);
      expect(issues).toEqual([expect.objectContaining({ code: 'courseOutsideRole', nodeId: 'c2' })]);
      expect(issues[0]!.message).toContain('Kotlin');
    });

    it('accepts a course tagged by skill name when the name is one of the role\'s skills', () => {
      const terms = [{ identifier: 'java', code: 'java', name: 'Java' }];
      const issues = validateLearningPathStructure(validPath(), 'skill', [], {}, terms, ['java'])
        .filter(i => i.code.startsWith('role') || i.code === 'courseOutsideRole');
      expect(issues).toEqual([]);
    });

    it('applies neither rule without a role', () => {
      expect(roleIssues(validPath(), [])).toEqual([]);
    });
  });

  // Skills picked for a path without a role are held to the same rules, worded for the path.
  describe('with skills picked for the path', () => {
    it('applies the role rules, naming the path rather than a role', () => {
      const root = validPath();
      root.children![1]!.children!.push(course('c2', { name: 'Extra', metadata: { skill: ['Java', 'Kotlin'] } }));
      const issues = validateLearningPathStructure(root, 'skill', ['Java', 'Docker'], {}, [], ['Java', 'Docker'], 'skills')
        .filter(i => i.code.startsWith('role') || i.code === 'courseOutsideRole');
      expect(issues.map(i => i.code).sort()).toEqual(['courseOutsideRole', 'roleSkillsNotTaught']);
      issues.forEach(i => expect(i.message).not.toContain('target role'));
      expect(issues.find(i => i.code === 'roleSkillsNotTaught')!.message).toContain('picked for it');
    });

    it("skips the Prior Assessment scope check, as with a role", () => {
      const issues = validateLearningPathStructure(validPath(), 'skill', ['Java'], {}, [], ['Java'], 'skills');
      expect(issues.map(i => i.code)).not.toContain('levelSkillsOutOfScope');
    });
  });

  it('flags a missing policy', () => {
    const root = validPath();
    delete root.metadata!['policy'];
    expect(validateLearningPathStructure(root, 'skill', []).map(i => i.code)).toContain('policyMissing');
  });

  it('requires a Prior Assessment only for adaptive ("Adaptive") — not strict, not priorLearning', () => {
    const noPrior = level({
      id: 'root', metadata: { policy: 'strict' },
      children: [
        level({ id: 'lvl1', metadata: { skill: ['Java'] }, children: [course('c1', { metadata: { skill: ['Java'] } })] }),
        level({ id: 'post', children: [assessmentCourseWithSkills('a2', ['SQL'])] }),
      ],
    });
    expect(validateLearningPathStructure(noPrior, 'skill', []).map(i => i.code)).not.toContain('priorAssessmentRequired');

    const adaptive = { ...noPrior, metadata: { policy: 'adaptive' } };
    expect(validateLearningPathStructure(adaptive, 'skill', []).map(i => i.code)).toContain('priorAssessmentRequired');

    // priorLearning skips only courses completed before joining — the Prior Assessment stays
    // optional here, unlike adaptive which skips solely on it.
    const priorLearning = { ...noPrior, metadata: { policy: 'priorLearning' } };
    expect(validateLearningPathStructure(priorLearning, 'skill', []).map(i => i.code)).not.toContain('priorAssessmentRequired');
  });

  it('requires a usable skill framework only for adaptive', () => {
    const codes = (policy: string, fw?: string) =>
      validateLearningPathStructure(validPath(policy), 'skill', [], {}, [], [], 'role', fw).map(i => i.code);
    expect(codes('adaptive')).toEqual(['skillFrameworkRequired']);
    expect(codes('adaptive', 'culinary_test')).toEqual([]);
    expect(codes('strict')).toEqual([]);
    expect(codes('priorLearning')).toEqual([]);
  });

  it("sees an unsaved policy change from treeCache, not just root.metadata — updateNode's flat patch lands there before a save mirrors it into metadata", () => {
    const noPrior = level({
      id: 'root', metadata: {}, // no policy committed to metadata yet
      children: [
        level({ id: 'lvl1', metadata: { skill: ['Java'] }, children: [course('c1', { metadata: { skill: ['Java'] } })] }),
        level({ id: 'post', children: [assessmentCourseWithSkills('a2', ['SQL'])] }),
      ],
    });
    const treeCache = { root: { policy: 'adaptive' } };
    const issues = validateLearningPathStructure(noPrior, 'skill', [], treeCache).map(i => i.code);
    expect(issues).toContain('priorAssessmentRequired');
    expect(issues).not.toContain('policyMissing');
  });

  it('does not require an Outcome Assessment — an empty post slot is not flagged', () => {
    const root = validPath();
    root.children = root.children!.slice(0, -1); // drop the post slot
    expect(validateLearningPathStructure(root, 'skill', []).map(i => i.code)).not.toContain('outcomeAssessmentMissing');
  });

  it('flags a pre/post slot with more than one assessment-flagged course — genuinely broken, not a Level Exam shape', () => {
    const root = validPath();
    root.children![0].children!.push(assessmentCourseWithSkills('extra', ['Java'])); // a second assessment course, no regular content
    expect(validateLearningPathStructure(root, 'skill', []).map(i => i.code)).toContain('slotNotPure');
  });

  it('does not flag slotNotPure for a first/last content Level with a Level Exam course alongside regular content', () => {
    // A Level Exam course legitimately coexists with regular content at any
    // position, first/last included — it must never be misread as a broken
    // Prior/Outcome slot just because it sits at index 0/last.
    const root = level({
      id: 'root', metadata: { policy: 'strict' },
      children: [
        level({
          id: 'lvl1', metadata: { skill: ['Java'] },
          children: [course('c1', { metadata: { skill: ['Java'] } }), assessmentCourseWithSkills('exam1', ['Java'])],
        }),
      ],
    });
    expect(validateLearningPathStructure(root, 'skill', []).map(i => i.code)).not.toContain('slotNotPure');
  });

  it('does not flag slotNotPure for an ordinary content Level that just happens to sit first/last — no assessment course attached at all', () => {
    // No Prior/Outcome Assessment was ever added — every Level is regular
    // content. Position alone (index 0 / last) must not make this look like
    // a broken assessment slot; only a Level that HAS an assessment-flagged
    // course but isn't purely that one course should ever trigger this.
    const root = level({
      id: 'root', metadata: { policy: 'strict' },
      children: [
        level({ id: 'lvl1', metadata: { skill: ['Java'] }, children: [course('c1', { metadata: { skill: ['Java'] } }), course('c2', { metadata: { skill: ['Java'] } })] }),
        level({ id: 'lvl2', metadata: { skill: ['SQL'] }, children: [course('c3', { metadata: { skill: ['SQL'] } })] }),
      ],
    });
    expect(validateLearningPathStructure(root, 'skill', []).map(i => i.code)).not.toContain('slotNotPure');
  });

  it('flags an empty content Level', () => {
    const root = validPath();
    root.children![1].children = [];
    const issues = validateLearningPathStructure(root, 'skill', []);
    expect(issues.map(i => i.code)).toContain('emptyLevel');
  });

  // A Level's skills come from its courses: nothing to pick, so nothing to be missing.
  it('never asks for skills to be picked on a Level', () => {
    const root = validPath();
    root.children![1].metadata = {};
    expect(validateLearningPathStructure(root, 'skill', [])).toEqual([]);
  });

  it('flags a content Level whose selected skills fall outside the current scope', () => {
    const root = validPath();
    expect(validateLearningPathStructure(root, 'skill', ['Python programming']).map(i => i.code))
      .toContain('levelSkillsOutOfScope');
    // Within scope: no issue.
    expect(validateLearningPathStructure(root, 'skill', ['Java']).map(i => i.code))
      .not.toContain('levelSkillsOutOfScope');
  });

  it('flags a linked course with no skill tag', () => {
    const root = validPath();
    root.children![1].children![0].metadata = {};
    expect(validateLearningPathStructure(root, 'skill', []).map(i => i.code)).toContain('courseMissingSkillTag');
  });

  it('flags a course that appears more than once in the path', () => {
    const root = validPath();
    root.children![1].children!.push(course('a1')); // same id as the prior-assessment course
    expect(validateLearningPathStructure(root, 'skill', []).map(i => i.code)).toContain('duplicateCourse');
  });

  it('returns no issues for a rootless tree', () => {
    expect(validateLearningPathStructure(undefined, 'skill', [])).toEqual([]);
  });
});

describe('revalidateAssessmentSlots', () => {
  beforeEach(() => {
    vi.mocked(readContent).mockReset();
  });

  it('flags a slot whose course is no longer categorized Evaluation Course', async () => {
    vi.mocked(readContent).mockResolvedValue({ primaryCategory: 'Course' } as never);
    const root = validPath();
    const issues = await revalidateAssessmentSlots(root);
    expect(issues.length).toBeGreaterThan(0);
    expect(issues.every(i => i.code === 'slotCourseChanged')).toBe(true);
  });

  it('is clean when both slots still qualify', async () => {
    vi.mocked(readContent).mockResolvedValue({ primaryCategory: EVALUATION_COURSE_CATEGORY } as never);
    expect(await revalidateAssessmentSlots(validPath())).toEqual([]);
  });

  it('skips slots that are not assessment Levels', async () => {
    const root = level({ id: 'root', children: [level({ id: 'lvl1', children: [course('c1')] })] });
    expect(await revalidateAssessmentSlots(root)).toEqual([]);
    expect(readContent).not.toHaveBeenCalled();
  });
});

describe('skill values stored as term codes or legacy names', () => {
  const terms = [
    { identifier: 't1', name: 'Python programming', code: 'python' },
    { identifier: 't2', name: 'Java', code: 'java' },
    { identifier: 't3', name: 'SQL', code: 'sql' },
  ];

  it('computeSkillsCovered normalises names and codes to one set of codes', () => {
    const root = level({
      id: 'root',
      children: [
        level({ id: 'pre', children: [assessmentCourseWithSkills('a1', ['Python programming'])] }),
        level({ id: 'lvl1', children: [course('c1', { metadata: { skill: ['python', 'java'] } })] }),
        level({ id: 'lvl2', children: [course('c2', { metadata: { skill: ['JAVA'] } })] }),
      ],
    });
    expect(computeSkillsCovered(root, 'skill', terms).sort()).toEqual(['java', 'python']);
  });

  it('resolveSkillsCoveredForSync rewrites a root still holding legacy names as codes, then settles', () => {
    const root = level({
      id: 'root', metadata: { skill: ['Java'] },
      children: [level({ id: 'lvl1', children: [course('c1', { metadata: { skill: ['Java'] } })] })],
    });
    expect(resolveSkillsCoveredForSync(root, 'skill', {}, terms)).toEqual(['java']);
    expect(resolveSkillsCoveredForSync(root, 'skill', { root: { skill: ['java'] } }, terms)).toBeNull();
  });

  it('findLevelsWithOutOfScopeSkills compares legacy-name Level selections against a code scope', () => {
    const root = level({
      id: 'root',
      children: [
        level({ id: 'pre', children: [assessmentCourseWithSkills('a1', ['python'])] }),
        level({ id: 'in', children: [course('c1', { metadata: { skill: ['Python programming'] } })] }),
        level({ id: 'out', children: [course('c2', { metadata: { skill: ['Java'] } })] }),
      ],
    });
    expect(findLevelsWithOutOfScopeSkills(root, 'skill', ['python'], terms).map(l => l.id)).toEqual(['out']);
  });

  it('validateLearningPathStructure accepts mixed name/code tags and names skills by their term name in messages', () => {
    const root = level({
      id: 'root', metadata: { policy: 'strict' },
      children: [
        level({ id: 'pre', children: [assessmentCourseWithSkills('a1', ['Python programming'])] }),
        level({
          id: 'lvl1', name: 'Level 1',
          children: [course('c1', { metadata: { skill: ['Python programming'] } }), course('c2', { metadata: { skill: ['java'] } })],
        }),
      ],
    });
    const issues = validateLearningPathStructure(root, 'skill', ['python'], {}, terms);
    expect(issues.find(i => i.code === 'levelSkillsOutOfScope')?.message).toContain(': Java.');
    expect(issues.some(i => i.code === 'courseMissingSkillTag')).toBe(false);
  });
});
