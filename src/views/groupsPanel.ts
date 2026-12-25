import { escapeHtml, t, tHtml } from "../i18n";
import { ICON_EDIT, ICON_GROUP, ICON_TRASH } from "../constants/ui";
import type { ManagerSnapshot } from "../types";
import { groupHasNeedsAuth, resolveMemberMeta } from "../utils/accountHelpers";
import { getUnreadCount, unreadKeyForGroup } from "../utils/unread";

export interface GroupsPanelParams {
  state: ManagerSnapshot;
  query: string;
  viewMode: "provider" | "groups";
  /** @deprecated 数据看板入口已迁移到侧栏底栏「更多」菜单，此字段仅保留签名兼容。 */
  alertCount?: number;
}

const ICON_PLUS_SB = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>`;

function workflowModeLabel(mode?: string): string {
  switch (mode) {
    case "parallel":
      return t("并行");
    case "sequential":
    case "a2a_relay":
      return t("接力");
    case "review":
      return t("审校");
    case "router":
    case "commander":
      return t("指挥官");
    default:
      return t("群聊");
  }
}

/**
 * 群聊 Tab（Alma 单侧栏紧凑行样式）。
 * 保留 `[data-select-group-id]` / `[data-edit-group-id]` / `[data-delete-group-id]` 钩子。
 */
export function renderGroupsPanel(params: GroupsPanelParams): string {
  const { state, query, viewMode } = params;
  const q = query.trim().toLowerCase();
  const matchedGroups = [...state.groupChats]
    .filter((g) => {
      if (!q) return true;
      if (g.name.toLowerCase().includes(q)) return true;
      return g.members.some((m) => resolveMemberMeta(state, m).alias.toLowerCase().includes(q));
    })
    .sort((a, b) => {
      const aLast = a.messages[a.messages.length - 1]?.createdAtMs ?? a.createdAtMs;
      const bLast = b.messages[b.messages.length - 1]?.createdAtMs ?? b.createdAtMs;
      return bLast - aLast;
    });

  const listHtml =
    matchedGroups.length === 0
      ? `
        <div class="wx-empty-col">
          <div class="wx-empty-text">
            ${q ? tHtml("未找到匹配的群聊") : tHtml("尚未建立群聊，点击下方创建多 AI 协同群组")}
          </div>
          <div class="wx-empty-actions">
            <button class="wx-pill-btn primary" data-desktop-quick-action="create-group" type="button">${tHtml("+ 新建群聊")}</button>
          </div>
        </div>
      `
      : `
        <div class="wx-groups-list wx-chat-list">
          ${matchedGroups
            .map((g) => {
              const active = viewMode === "groups" && state.activeGroupId === g.id;
              const unread = getUnreadCount(unreadKeyForGroup(g.id));
              const needsAuth = groupHasNeedsAuth(g);
              const modeLabel = workflowModeLabel(g.workflowMode);
              const memberNames = g.members
                .slice(0, 3)
                .map((m) => resolveMemberMeta(state, m).alias)
                .join("、");
              const subText = q
                ? memberNames || t("{0} 位成员", g.members.length)
                : t("{0} 位成员 · {1}", g.members.length, modeLabel);
              const dotState = needsAuth ? "offline" : unread > 0 ? "unread" : "online";
              const dotTitle = needsAuth
                ? t("部分成员需重新认证")
                : unread > 0
                  ? t("{0} 条未读", unread)
                  : modeLabel;
              return `
                <div class="wx-chat-row alma-sb-row wx-group-list-row ${active ? "active" : ""}" data-select-group-id="${escapeHtml(g.id)}" title="${escapeHtml(g.name)}">
                  <span class="alma-sb-lead">
                    <span class="alma-sb-ico is-group">${ICON_GROUP}</span>
                    <span class="alma-sb-dot ${dotState}" title="${escapeHtml(dotTitle)}"></span>
                  </span>
                  <span class="alma-sb-main">
                    <span class="wx-chat-name alma-sb-name">${escapeHtml(g.name)}</span>
                    <span class="alma-sb-sub">${escapeHtml(subText)}</span>
                  </span>
                  <span class="alma-sb-tail">
                    ${unread > 0 ? `<span class="alma-sb-unread" title="${escapeHtml(t("{0} 条未读", unread))}">${unread > 99 ? "99+" : unread}</span>` : ""}
                    ${needsAuth ? `<span class="alma-sb-alert">${tHtml("需认证")}</span>` : ""}
                    <span class="alma-sb-ops">
                      <button class="wx-row-op-btn alma-sb-op" data-edit-group-id="${escapeHtml(g.id)}" title="${tHtml("编辑群成员与名称")}" type="button">${ICON_EDIT}</button>
                      <button class="wx-row-op-btn danger alma-sb-op" data-delete-group-id="${escapeHtml(g.id)}" title="${tHtml("删除群聊")}" type="button">${ICON_TRASH}</button>
                    </span>
                  </span>
                </div>
              `;
            })
            .join("")}
        </div>
      `;

  return `
    <div class="alma-sb-section alma-sb-section-groups">
      <div class="alma-sb-section-head">
        <span class="alma-sb-section-label">${tHtml("群聊")}<span class="alma-sb-section-count">${matchedGroups.length}</span></span>
        <button class="alma-sb-section-action" data-desktop-quick-action="create-group" title="${tHtml("发起新的多 AI 协同群聊")}" type="button" aria-label="${tHtml("发起新的多 AI 协同群聊")}">${ICON_PLUS_SB}</button>
      </div>
      ${listHtml}
    </div>
  `;
}
