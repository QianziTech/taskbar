/**
 * 任务机器状态与看板展示文案的唯一映射。
 *
 * 任务包的 frontmatter 用英文机器状态（active、accepted…），飞书看板的
 * 「任务状态」是中文单选列，两者不能混用：直接写机器状态会得到
 * `缺少预先配置的单选值: active`，而且看板上会多出一个没人看得懂的选项。
 * 未识别的状态统一落到「待确认」，避免把原文写进受控词表。
 */
export const stateLabels: Record<string, string> = {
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

/** 看板「任务状态」的选项集合；新增机器状态时要同步补这里。 */
export const displayStates = Object.values(stateLabels);

export function stateLabel(state: string | null | undefined): string {
  return stateLabels[state ?? 'unknown'] ?? stateLabels.unknown!;
}
