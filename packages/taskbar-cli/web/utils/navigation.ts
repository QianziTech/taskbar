import { inject, type InjectionKey } from 'vue';

/** 全局配置页与任务区互斥展示，深层组件用它跳到全局配置。 */
export const openSettingsKey: InjectionKey<() => void> = Symbol('openSettings');

/** 单个项目的目的地弹窗；任务详情里的飞书卡片用它。 */
export const openDestinationKey: InjectionKey<(projectId: string) => void> =
  Symbol('openDestination');

/** 上传进度弹窗；可带焦点任务，打开后定位到该项。 */
export type SyncFocus = { projectId?: string; taskId?: string };
export const openProgressKey: InjectionKey<(focus?: SyncFocus) => void> =
  Symbol('openProgress');

export function useOpenSettings(): () => void {
  return inject(openSettingsKey, () => {});
}

export function useOpenDestination(): (projectId: string) => void {
  return inject(openDestinationKey, () => {});
}

export function useOpenProgress(): (focus?: SyncFocus) => void {
  return inject(openProgressKey, () => {});
}
