import { inject, type InjectionKey } from 'vue';

/** 全局配置页与任务区互斥展示，深层组件用它跳到全局配置。 */
export const openSettingsKey: InjectionKey<() => void> = Symbol('openSettings');

/** 单个项目的目的地弹窗；任务详情里的飞书卡片用它。 */
export const openDestinationKey: InjectionKey<(projectId: string) => void> =
  Symbol('openDestination');

export function useOpenSettings(): () => void {
  return inject(openSettingsKey, () => {});
}

export function useOpenDestination(): (projectId: string) => void {
  return inject(openDestinationKey, () => {});
}
