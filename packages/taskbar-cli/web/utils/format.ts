const labels: Record<string, string> = {
  active: '进行中',
  implementation_reported: '待审查',
  formal_review: '审查中',
  needs_work: '待返工',
  substantive_review_pending: '待复检',
  review_blocked: '审查阻塞',
  accepted: '已验收',
  canceled: '已取消',
  superseded: '已替代',
  archived: '已归档',
  unknown: '待确认',
};
export const stateLabel = (value: string | null) =>
  labels[value ?? 'unknown'] ?? value;
export const filename = (value: string) => value.split('/').at(-1) ?? value;
