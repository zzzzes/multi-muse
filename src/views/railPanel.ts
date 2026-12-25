/**
 * @deprecated 双栏时代（`.wx-rail` 72px 图标竖栏）的旧入口，自 Wave 1B 起桌面端仅保留
 * Alma 单统一侧栏。此文件仅作为薄兼容层转发 `almaSidebar.ts` 的导出，避免旧导入报错。
 */
export {
  renderAlmaSidebar,
  renderAlmaStageCluster,
  type AlmaFilterPill,
  type AlmaSidebarRenderParams,
  type RailSyncIndicator,
  type RailTabId,
} from "./almaSidebar";
