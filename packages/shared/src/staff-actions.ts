/** The staff actions that are written to the audit log (table `staff_actions`). */
export const STAFF_ACTIONS = [
  'pack.import',
  'pack.rights',
  'question.edit',
  'question.approve',
  'question.reject',
  'note.approve',
  'note.reject',
  'note.duplicate',
  'note.ai_requeue',
  'material.add',
  'material.remove',
] as const;
export type StaffAction = (typeof STAFF_ACTIONS)[number];

export const STAFF_TARGET_TYPES = ['pack', 'question', 'note', 'material'] as const;
export type StaffTargetType = (typeof STAFF_TARGET_TYPES)[number];
