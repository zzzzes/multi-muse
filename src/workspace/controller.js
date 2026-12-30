// Workspace state controller. No DOM and no direct Tauri imports:
// main.js injects invoke/listen so Node tests can drive every IPC path with fakes.

import {
  accountKey,
  applyChatStreamDelta,
  buildMemberRoles,
  dedupeError,
  directBusy,
  directChatFor,
  findAccount,
  groupBusy,
  isAccountEligible,
  isAuthenticated,
  keyString,
  mergeManagerEvent,
  mergeMetaPatch,
  normalizeSnapshot,
  normalizeSidebarGroup,
  parseKey,
  proxyFingerprint,
  proxyPatchFor,
  proxyTestArgs,
  redactProxyText,
  reconcileHistory,
  restoreSwitchHistory,
  sameKey,
  savedRouteConfig,
  settingsArgs,
  supportsDirectChat,
  validateAddAccount,
  validateGroupForm,
} from "./core.js";

function cleanError(err) {
  return redactProxyText(dedupeError(err) || "操作失败");
}

export function createController({ invoke, listen, onChange = () => {} }) {
  const state = {
    phase: "loading",
    error: "",
    snapshot: null,
    actionError: "",
    selection: { accountKey: null, groupId: null, botKey: null },
    nativeOverlayHidden: null,
    layoutKey: "",
    sending: {},
    started: false,
  };

  let eventSeq = 0;
  const unsubscribers = [];
  let switchRevision = 0;
  let switchEpoch = 0;
  let desiredAccountKey = null;
  let desiredEpoch = 0;
  let inFlightSwitches = 0;
  let latestSwitch = null;
  let pendingBackendStale = false;
  let reconcileInFlight = false;
  let lastReconciledEpoch = 0;
  let overlayRevision = 0;
  const modeChains = new Map();

  function emit() {
    try {
      onChange(state);
    } catch {
      // Rendering must never break state transitions.
    }
  }

  function ensureSelection() {
    const snap = state.snapshot;
    const accounts = snap?.accounts || [];
    const groups = snap?.groupChats || [];
    let accountKeyValue = state.selection.accountKey;
    if (!findAccount(snap, accountKeyValue)) {
      const active = snap?.activeAccount;
      const switching = snap?.switchingAccount;
      const lastCommitted = snap?.lastCommitted;
      if (active && findAccount(snap, active)) accountKeyValue = keyString(active);
      else if (switching && findAccount(snap, switching)) accountKeyValue = keyString(switching);
      else if (lastCommitted && findAccount(snap, lastCommitted)) accountKeyValue = keyString(lastCommitted);
      else accountKeyValue = accounts.length ? accountKey(accounts[0]) : null;
    }
    state.selection.accountKey = accountKeyValue;
    if (!findAccount(snap, state.selection.botKey)) state.selection.botKey = accountKeyValue;
    if (state.selection.groupId && !groups.some((g) => g.id === state.selection.groupId)) {
      state.selection.groupId = groups[0]?.id || null;
    }
  }

  function setSnapshot(next) {
    state.snapshot = normalizeSnapshot(next);
    ensureSelection();
  }

  function mergeSnapshotReply(reply, opts = {}) {
    const current = state.snapshot;
    const base = { ...(current || {}), ...(reply || {}) };
    if (reply && reply.groupChats === undefined && current) base.groupChats = current.groupChats;
    if (reply && reply.cueDirectChats === undefined && current) {
      base.cueDirectChats = current.cueDirectChats;
    }
    if (opts.preserveActive && current) {
      base.activeAccount = current.activeAccount;
      base.switchingAccount = current.switchingAccount;
      base.lastCommitted = current.lastCommitted;
    }
    return reconcileHistory(normalizeSnapshot(base), current);
  }

  function activeAccountKey() {
    return state.snapshot?.activeAccount ? keyString(state.snapshot.activeAccount) : null;
  }

  function clearAccountIntent() {
    switchEpoch += 1;
    desiredAccountKey = null;
    desiredEpoch = switchEpoch;
    pendingBackendStale = false;
  }

  function isSwitchInFlight() {
    return inFlightSwitches > 0 || reconcileInFlight;
  }

  function isModeSwitching(accOrKey) {
    const acc =
      typeof accOrKey === "string" ? findAccount(state.snapshot, accOrKey) : accOrKey;
    const key = acc ? accountKey(acc) : String(accOrKey || "");
    return modeChains.has(key);
  }

  async function applySwitchReply(reply, revision = switchRevision) {
    if (revision !== switchRevision) return false;
    const current = state.snapshot;
    const restored = restoreSwitchHistory(reply, current);
    if (restored) {
      setSnapshot(restored);
      return true;
    }
    const full = await invoke("get_manager_state");
    if (revision !== switchRevision) return false;
    setSnapshot(reconcileHistory(normalizeSnapshot(full), state.snapshot));
    return true;
  }

  async function reconcileDesiredIfNeeded(force = false) {
    if (!desiredAccountKey) return;
    if (inFlightSwitches > 0 || reconcileInFlight) return;
    if (!latestSwitch || !latestSwitch.ok || latestSwitch.key !== desiredAccountKey) {
      if (!force) return;
    }
    const switchingKey = state.snapshot?.switchingAccount
      ? keyString(state.snapshot.switchingAccount)
      : null;
    // A cold web open returns activeAccount=null with switchingAccount=target
    // until the native page commits. The same target is already accepted; a
    // second switch_account would relaunch it, while a different target still
    // falls through to take over below.
    if (switchingKey && switchingKey === desiredAccountKey) {
      pendingBackendStale = false;
      return;
    }
    const mismatch = activeAccountKey() !== desiredAccountKey || Boolean(state.snapshot?.switchingAccount);
    if (!mismatch && !pendingBackendStale) return;
    if (!force && lastReconciledEpoch === desiredEpoch) return;
    const acc = findAccount(state.snapshot, desiredAccountKey);
    if (!acc) return;
    lastReconciledEpoch = desiredEpoch;
    pendingBackendStale = false;
    reconcileInFlight = true;
    const revision = ++switchRevision;
    inFlightSwitches += 1;
    try {
      const reply = await invoke("switch_account", {
        providerId: acc.providerId,
        uuid: acc.uuid,
        groupChatsVersion: state.snapshot?.groupChatsVersion,
        cueDirectChatsVersion: state.snapshot?.cueDirectChatsVersion,
      });
      if (revision === switchRevision) {
        await applySwitchReply(reply, revision);
        if (revision === switchRevision) {
          latestSwitch = { revision, epoch: desiredEpoch, key: desiredAccountKey, ok: true };
          state.actionError = "";
          emit();
        }
      }
    } catch (err) {
      if (revision === switchRevision) {
        state.actionError = cleanError(err);
        emit();
      }
    } finally {
      inFlightSwitches = Math.max(0, inFlightSwitches - 1);
      reconcileInFlight = false;
    }
  }

  async function runSnapshotCommand(command, args) {
    const revision = switchRevision;
    try {
      const reply = await invoke(command, args);
      setSnapshot(mergeSnapshotReply(reply, { preserveActive: revision !== switchRevision }));
      state.actionError = "";
      return { ok: true, snapshot: state.snapshot };
    } catch (err) {
      state.actionError = cleanError(err);
      return { ok: false, error: state.actionError };
    }
  }

  async function loadInitial() {
    state.phase = "loading";
    state.error = "";
    emit();
    const initialSeq = eventSeq;
    try {
      const initial = await invoke("get_manager_state");
      const full = normalizeSnapshot(initial);
      if (!state.snapshot) {
        setSnapshot(full);
      } else if (eventSeq === initialSeq) {
        setSnapshot(reconcileHistory(full, state.snapshot));
      }
      state.phase = "ready";
      state.error = "";
    } catch (err) {
      if (!state.snapshot) {
        state.phase = "error";
        state.error = cleanError(err);
      }
    }
    emit();
    return state.phase;
  }

  async function start() {
    if (!state.started) {
      state.started = true;
      const subscribe = async (name, handler) => {
        try {
          const unlisten = await listen(name, handler);
          if (typeof unlisten === "function") unsubscribers.push(unlisten);
        } catch {
          // A missing event bridge only degrades live updates; initial state still loads.
        }
      };
      await subscribe("manager-state-changed", async (event) => {
        const payload = event?.payload ?? event;
        const seq = ++eventSeq;
        const merged = mergeManagerEvent(payload, state.snapshot);
        if (merged) {
          setSnapshot(merged);
          emit();
          return;
        }
        try {
          const full = await invoke("get_manager_state");
          if (seq !== eventSeq) return;
          setSnapshot(reconcileHistory(normalizeSnapshot(full), state.snapshot));
          emit();
        } catch {
          // Keep the last known snapshot rather than flashing empty history.
        }
      });
      await subscribe("chat-stream-delta", (event) => {
        const payload = event?.payload ?? event;
        if (state.snapshot && applyChatStreamDelta(state.snapshot, payload)) emit();
      });
      await subscribe("account-meta-patch", (event) => {
        const payload = event?.payload ?? event;
        if (state.snapshot && mergeMetaPatch(state.snapshot, payload)) emit();
      });
    }
    return loadInitial();
  }

  function dispose() {
    for (const unsubscribe of unsubscribers.splice(0)) {
      try {
        unsubscribe();
      } catch {
        // ignore
      }
    }
    state.started = false;
  }

  async function switchAccount(key, opts = {}) {
    const acc = findAccount(state.snapshot, key);
    if (!acc) {
      state.actionError = "未找到对应的账号";
      emit();
      return { ok: false, error: state.actionError };
    }
    const accKey = accountKey(acc);
    if (!opts.corrective) {
      switchEpoch += 1;
      desiredEpoch = switchEpoch;
      desiredAccountKey = accKey;
    }
    const revision = ++switchRevision;
    state.selection.accountKey = accKey;
    const snap = state.snapshot;
    const sameActive = Boolean(snap?.activeAccount && sameKey(snap.activeAccount, acc));
    if (
      !opts.force &&
      sameActive &&
      !snap?.switchingAccount &&
      inFlightSwitches === 0 &&
      !reconcileInFlight
    ) {
      latestSwitch = { revision, epoch: desiredEpoch, key: accKey, ok: true };
      state.actionError = "";
      emit();
      return { ok: true, skipped: true };
    }
    inFlightSwitches += 1;
    let outcome;
    try {
      // Snapshot the history versions at request start, not after a possibly delayed reply.
      const reply = await invoke("switch_account", {
        providerId: acc.providerId,
        uuid: acc.uuid,
        groupChatsVersion: state.snapshot?.groupChatsVersion,
        cueDirectChatsVersion: state.snapshot?.cueDirectChatsVersion,
      });
      if (revision !== switchRevision) {
        const replyActive = reply?.activeAccount ? keyString(reply.activeAccount) : null;
        if (desiredAccountKey && replyActive !== desiredAccountKey) pendingBackendStale = true;
        outcome = { ok: true, superseded: true };
      } else {
        await applySwitchReply(reply, revision);
        if (revision !== switchRevision) {
          outcome = { ok: true, superseded: true };
        } else {
          latestSwitch = { revision, epoch: desiredEpoch, key: accKey, ok: true };
          state.actionError = "";
          emit();
          outcome = { ok: true };
        }
      }
    } catch (err) {
      if (revision !== switchRevision) {
        outcome = { ok: true, superseded: true };
      } else {
        latestSwitch = { revision, epoch: desiredEpoch, key: accKey, ok: false };
        state.actionError = cleanError(err);
        emit();
        outcome = { ok: false, error: state.actionError };
      }
    } finally {
      inFlightSwitches = Math.max(0, inFlightSwitches - 1);
    }
    if (opts.awaitReconcile !== false) {
      await reconcileDesiredIfNeeded();
    } else {
      queueMicrotask(() => {
        void reconcileDesiredIfNeeded();
      });
    }
    return outcome;
  }

  async function setNativeOverlayHidden(hidden) {
    if (!state.snapshot) return { ok: false, error: "尚未加载" };
    if (state.nativeOverlayHidden === hidden) return { ok: true, skipped: true };
    const previous = state.nativeOverlayHidden;
    const overlayRev = ++overlayRevision;
    state.nativeOverlayHidden = hidden;
    const revision = switchRevision;
    try {
      const reply = await invoke("set_modal_active", {
        active: hidden,
        groupChatsVersion: state.snapshot.groupChatsVersion,
        cueDirectChatsVersion: state.snapshot.cueDirectChatsVersion,
      });
      if (revision === switchRevision) {
        await applySwitchReply(reply, revision);
      }
      return { ok: true };
    } catch (err) {
      if (overlayRev === overlayRevision) state.nativeOverlayHidden = previous;
      state.actionError = cleanError(err);
      return { ok: false, error: state.actionError };
    }
  }

  async function syncDesktopLayout(layout) {
    if (!layout) return { ok: false };
    const key = `${layout.width}|${layout.topOffset}|${layout.viewportWidth}|${layout.viewportHeight}`;
    if (key === state.layoutKey) return { ok: true, skipped: true };
    state.layoutKey = key;
    try {
      await invoke("set_desktop_left_pane_width", layout);
      return { ok: true };
    } catch (err) {
      state.layoutKey = "";
      return { ok: false, error: cleanError(err) };
    }
  }

  async function sendGroup(groupId, content, targetKey = null) {
    const group = (state.snapshot?.groupChats || []).find((g) => g.id === groupId);
    const text = String(content ?? "").trim();
    if (!group) return { ok: false, error: "未找到对应的协作群" };
    if (!text) return { ok: false, error: "请先输入一条消息" };
    if (groupBusy(group)) return { ok: false, error: "本轮回复进行中，请稍候" };
    let targetMembers = null;
    if (targetKey) {
      const parsed = parseKey(targetKey);
      if (!parsed) return { ok: false, error: "接收者无效" };
      targetMembers = [parsed];
    }
    const key = `group:${groupId}`;
    if (state.sending[key]) return { ok: false, error: "正在发送，请稍候" };
    state.sending[key] = true;
    state.actionError = "";
    emit();
    const revision = switchRevision;
    try {
      const reply = await invoke("send_group_message", {
        groupId,
        content: text,
        targetMembers,
        autoChannels: null,
      });
      setSnapshot(mergeSnapshotReply(reply, { preserveActive: revision !== switchRevision }));
      return { ok: true, snapshot: state.snapshot };
    } catch (err) {
      state.actionError = cleanError(err);
      return { ok: false, error: state.actionError };
    } finally {
      delete state.sending[key];
      emit();
    }
  }

  async function sendDirect(providerId, uuid, content) {
    const snap = state.snapshot;
    const acc = (snap?.accounts || []).find(
      (item) => item.providerId === providerId && item.uuid === uuid,
    );
    const text = String(content ?? "").trim();
    if (!acc) return { ok: false, error: "未找到对应的账号" };
    if (!supportsDirectChat(providerId)) {
      return { ok: false, error: "该服务暂不支持工作台原生单聊，请使用账号的原版网页" };
    }
    if (!isAuthenticated(acc)) return { ok: false, error: "请先登录该账号" };
    if (!text) return { ok: false, error: "请先输入一条消息" };
    if (directBusy(directChatFor(snap, providerId, uuid))) {
      return { ok: false, error: "回复进行中，请稍候" };
    }
    const key = `direct:${providerId}:${uuid}`;
    if (state.sending[key]) return { ok: false, error: "正在发送，请稍候" };
    state.sending[key] = true;
    state.actionError = "";
    emit();
    const revision = switchRevision;
    try {
      const reply = await invoke("send_direct_message", {
        providerId,
        uuid,
        content: text,
      });
      setSnapshot(mergeSnapshotReply(reply, { preserveActive: revision !== switchRevision }));
      return { ok: true, snapshot: state.snapshot };
    } catch (err) {
      state.actionError = cleanError(err);
      return { ok: false, error: state.actionError };
    } finally {
      delete state.sending[key];
      emit();
    }
  }

  async function cancelDirect(providerId, uuid, msgId) {
    return runSnapshotCommand("cancel_direct_message", { providerId, uuid, msgId });
  }

  async function retryDirect(providerId, uuid, msgId) {
    return runSnapshotCommand("retry_direct_message", { providerId, uuid, msgId });
  }

  async function retryGroup(groupId, msgId) {
    return runSnapshotCommand("retry_group_message", { groupId, msgId });
  }

  async function approveGroup(groupId, msgId, decision, inputText = null) {
    return runSnapshotCommand("resolve_group_approval", { groupId, msgId, decision, inputText });
  }

  async function approveDirect(providerId, uuid, msgId, decision) {
    return runSnapshotCommand("resolve_direct_approval", { providerId, uuid, msgId, decision });
  }

  async function clearDirectChat(providerId, uuid) {
    return runSnapshotCommand("clear_direct_chat", { providerId, uuid });
  }

  async function switchDirectTopic(providerId, uuid, topicId) {
    return runSnapshotCommand("switch_direct_chat_topic", { providerId, uuid, topicId });
  }

  async function addAccount(providerId, alias) {
    const error = validateAddAccount({ providerId, alias }, state.snapshot);
    if (error) return { ok: false, error };
    const before = new Set((state.snapshot?.accounts || []).map((acc) => accountKey(acc)));
    const result = await runSnapshotCommand("add_account", {
      providerId,
      alias: String(alias).trim(),
      proxyUrl: "",
      timezone: "",
      locale: null,
      rawCookies: null,
      proxyPoolId: null,
      proxyPoolNodeId: null,
      proxyViaRelay: null,
    });
    if (!result.ok) return result;
    const created = (state.snapshot?.accounts || []).find((acc) => !before.has(accountKey(acc)));
    if (created) {
      state.selection.accountKey = accountKey(created);
      state.selection.botKey = accountKey(created);
    }
    return { ok: true, key: created ? accountKey(created) : null, snapshot: state.snapshot };
  }

  async function renameAccount(providerId, uuid, alias) {
    const clean = String(alias ?? "").trim();
    if (!clean) return { ok: false, error: "请填写账号别名" };
    return runSnapshotCommand("save_account_workspace_settings", {
      providerId,
      uuid,
      patch: { alias: clean },
    });
  }

  async function saveAccountWorkspace(accOrKey, patch = {}) {
    const acc =
      typeof accOrKey === "string" ? findAccount(state.snapshot, accOrKey) : accOrKey;
    if (!acc) return { ok: false, error: "未找到对应的账号" };
    const cleanPatch = {};
    if (patch.alias !== undefined) {
      const alias = String(patch.alias ?? "").trim();
      if (!alias) return { ok: false, error: "请填写账号别名" };
      cleanPatch.alias = alias.slice(0, 32);
    }
    if (patch.defaultRole !== undefined) {
      cleanPatch.defaultRole = String(patch.defaultRole ?? "").trim().slice(0, 800);
    }
    if (patch.sidebarGroup !== undefined) {
      cleanPatch.sidebarGroup = normalizeSidebarGroup(patch.sidebarGroup);
    }
    if (patch.customAvatar !== undefined) {
      cleanPatch.customAvatar = String(patch.customAvatar ?? "").trim();
    }
    if (Object.keys(cleanPatch).length === 0) return { ok: true, skipped: true };
    return runSnapshotCommand("save_account_workspace_settings", {
      providerId: acc.providerId,
      uuid: acc.uuid,
      patch: cleanPatch,
    });
  }

  async function setAccountSidebarGroup(accOrKey, sidebarGroup) {
    const acc =
      typeof accOrKey === "string" ? findAccount(state.snapshot, accOrKey) : accOrKey;
    if (!acc) return { ok: false, error: "未找到对应的账号" };
    return runSnapshotCommand("save_account_workspace_settings", {
      providerId: acc.providerId,
      uuid: acc.uuid,
      patch: { sidebarGroup: normalizeSidebarGroup(sidebarGroup) },
    });
  }

  async function reorderAllAccounts(orderedKeys) {
    const keys = (Array.isArray(orderedKeys) ? orderedKeys : [])
      .map((key) => String(key ?? "").trim())
      .filter(Boolean);
    if (!keys.length) return { ok: false, error: "没有可调整的账号" };
    return runSnapshotCommand("reorder_accounts", {
      providerId: "*",
      orderedUuids: keys,
    });
  }

  async function setCustomAvatar(accOrKey, dataUrlOrEmpty) {
    return saveAccountWorkspace(accOrKey, {
      customAvatar: String(dataUrlOrEmpty ?? "").trim(),
    });
  }

  async function setKeepReady(accOrKey, enabled) {
    const acc =
      typeof accOrKey === "string" ? findAccount(state.snapshot, accOrKey) : accOrKey;
    if (!acc) return { ok: false, error: "未找到对应的账号" };
    return runSnapshotCommand("set_account_keep_ready", {
      providerId: acc.providerId,
      uuid: acc.uuid,
      enabled: Boolean(enabled),
    });
  }

  async function copyCookie(accOrKey) {
    const acc =
      typeof accOrKey === "string" ? findAccount(state.snapshot, accOrKey) : accOrKey;
    if (!acc) return { ok: false, error: "未找到对应的账号" };
    try {
      await invoke("copy_account_cookie", { providerId: acc.providerId, uuid: acc.uuid });
      return { ok: true };
    } catch (err) {
      return { ok: false, error: cleanError(err) };
    }
  }

  async function importCookies(accOrKey, rawCookies) {
    const acc =
      typeof accOrKey === "string" ? findAccount(state.snapshot, accOrKey) : accOrKey;
    if (!acc) return { ok: false, error: "未找到对应的账号" };
    const raw = String(rawCookies ?? "").trim();
    if (!raw) return { ok: false, error: "请先粘贴 Cookie 内容" };
    try {
      const reply = await invoke("import_account_cookies", {
        providerId: acc.providerId,
        uuid: acc.uuid,
        rawCookies: raw,
      });
      setSnapshot(mergeSnapshotReply(reply));
      emit();
      return { ok: true, snapshot: state.snapshot };
    } catch (err) {
      state.actionError = cleanError(err);
      return { ok: false, error: state.actionError };
    }
  }

  async function detectEnvironment(accOrKey) {
    const acc =
      typeof accOrKey === "string" ? findAccount(state.snapshot, accOrKey) : accOrKey;
    if (!acc) return { ok: false, error: "未找到对应的账号" };
    try {
      const reply = await invoke("detect_account_environment", {
        providerId: acc.providerId,
        uuid: acc.uuid,
      });
      if (reply?.snapshot) setSnapshot(mergeSnapshotReply(reply.snapshot));
      emit();
      return { ok: true, report: reply?.report || null };
    } catch (err) {
      return { ok: false, error: cleanError(err), report: null };
    }
  }

  async function resetFingerprint(accOrKey) {
    const acc =
      typeof accOrKey === "string" ? findAccount(state.snapshot, accOrKey) : accOrKey;
    if (!acc) return { ok: false, error: "未找到对应的账号" };
    return runSnapshotCommand("reset_account_fingerprint", {
      providerId: acc.providerId,
      uuid: acc.uuid,
    });
  }

  async function alignEnvironment(accOrKey) {
    const acc =
      typeof accOrKey === "string" ? findAccount(state.snapshot, accOrKey) : accOrKey;
    if (!acc) return { ok: false, error: "未找到对应的账号" };
    return runSnapshotCommand("apply_account_environment_alignment", {
      providerId: acc.providerId,
      uuid: acc.uuid,
    });
  }

  async function removeAccount(providerId, uuid) {
    return runSnapshotCommand("remove_account", { providerId, uuid });
  }

  async function testProxy(acc, config) {
    if (!acc) return { ok: false, pass: false, message: "未找到账号", fingerprint: "" };
    try {
      const result = await invoke("test_account_proxy", proxyTestArgs(acc, config));
      const ok = Boolean(result?.ok);
      // Same gate as the old UI: a reachable proxy that the target site rejects
      // or throttles is not a passing probe and must not unlock saving.
      const pass = ok && result?.targetBlocked !== true;
      return {
        ...result,
        ok,
        pass,
        message: redactProxyText(result?.message || ""),
        fingerprint: proxyFingerprint(acc, config),
      };
    } catch (err) {
      return { ok: false, pass: false, message: cleanError(err), fingerprint: "" };
    }
  }

  async function applyProxy(acc, config, probe) {
    if (!acc) return { ok: false, error: "未找到账号" };
    const patch = proxyPatchFor(config);
    if (patch.proxyMode === "pool" && !patch.proxyPoolId) {
      return { ok: false, error: "请选择代理池" };
    }
    if (patch.proxyMode === "manual" && !patch.proxyUrl) {
      return { ok: false, error: "请填写单独代理地址" };
    }
    if (patch.proxyMode !== "system") {
      const expected = proxyFingerprint(acc, config);
      const probeToken = probe?.probeToken || probe?.token || "";
      const probePassed = probe?.pass === true || (probe?.ok === true && probe?.targetBlocked !== true);
      if (!probePassed || !probeToken || probe.fingerprint !== expected) {
        return { ok: false, error: "请先检测当前线路，测活通过后再应用" };
      }
      patch.proxyVerified = true;
      patch.proxyProbeToken = probeToken;
    }
    return runSnapshotCommand("save_account_workspace_settings", {
      providerId: acc.providerId,
      uuid: acc.uuid,
      patch,
    });
  }

  async function loginAccount(acc) {
    if (!acc) return { ok: false, error: "未找到账号" };
    const providerId = acc.providerId;
    if (providerId === "cue") {
      return runSnapshotCommand("start_cue_browser_login", { uuid: acc.uuid });
    }
    if (providerId === "dot") {
      return runSnapshotCommand("start_dot_browser_login", { uuid: acc.uuid });
    }
    if (providerId === "xiaodou") {
      return runSnapshotCommand("open_xiaodou_sso_login", { uuid: acc.uuid });
    }
    if (providerId === "hark" && state.snapshot?.harkBrowserWaitingUuid === acc.uuid) {
      return runSnapshotCommand("reopen_hark_browser_login", { uuid: acc.uuid });
    }
    const switched = await switchAccount(accountKey(acc));
    if (!switched.ok) return switched;
    if (state.snapshot?.activeAccount && sameKey(state.snapshot.activeAccount, acc)) {
      return reloadAccount(acc);
    }
    return { ok: true };
  }

  async function logoutAccount(acc) {
    if (!acc) return { ok: false, error: "未找到账号" };
    if (acc.providerId === "cue") {
      return runSnapshotCommand("logout_cue_account", { uuid: acc.uuid });
    }
    if (acc.providerId === "xiaodou") {
      return runSnapshotCommand("logout_xiaodou_account", { uuid: acc.uuid });
    }
    if (acc.providerId === "dot") {
      return runSnapshotCommand("logout_dot_account", { uuid: acc.uuid });
    }
    return runSnapshotCommand("clear_account_data", {
      providerId: acc.providerId,
      uuid: acc.uuid,
    });
  }

  async function reloadAccount(acc) {
    if (!acc) return { ok: false, error: "未找到账号" };
    const revision = switchRevision;
    const accountEpoch = desiredEpoch;
    const isStale = () => revision !== switchRevision || desiredEpoch !== accountEpoch;
    try {
      const reply = await invoke("reload_account", {
        providerId: acc.providerId,
        uuid: acc.uuid,
      });
      // A newer account switch or intent owns the stage now. Never let a late
      // refresh reply overwrite its snapshot or surface a stale error/toast.
      if (isStale()) return { ok: true, superseded: true };
      setSnapshot(mergeSnapshotReply(reply));
      state.actionError = "";
      return { ok: true, snapshot: state.snapshot };
    } catch (err) {
      if (isStale()) return { ok: true, superseded: true };
      state.actionError = cleanError(err);
      return { ok: false, error: state.actionError };
    }
  }

  async function triggerQuotaSync() {
    return runSnapshotCommand("trigger_quota_sync", {});
  }

  async function updateSettings(overrides) {
    const args = settingsArgs(state.snapshot?.settings, overrides);
    return runSnapshotCommand("update_app_settings", args);
  }

  async function setTheme(mode) {
    try {
      await invoke("set_app_theme", { mode, effectiveDark: mode === "dark" });
      state.actionError = "";
      return { ok: true };
    } catch (err) {
      state.actionError = cleanError(err);
      return { ok: false, error: state.actionError };
    }
  }

  async function exportBackup(passphrase, includeProxy) {
    try {
      const result = await invoke("export_sync_bundle", {
        passphrase,
        includeProxy: Boolean(includeProxy),
        accountKeys: null,
      });
      return { ok: true, result };
    } catch (err) {
      return { ok: false, error: cleanError(err) };
    }
  }

  async function importBackup(bundleJson, passphrase, includeProxy) {
    try {
      const result = await invoke("import_sync_bundle", {
        bundleJson,
        passphrase,
        includeProxy: Boolean(includeProxy),
      });
      if (result?.snapshot) setSnapshot(mergeSnapshotReply(result.snapshot));
      else {
        const full = await invoke("get_manager_state");
        setSnapshot(reconcileHistory(normalizeSnapshot(full), state.snapshot));
      }
      emit();
      return { ok: true, summary: result?.summary || null };
    } catch (err) {
      return { ok: false, error: cleanError(err) };
    }
  }

  async function selectGroup(groupId) {
    clearAccountIntent();
    state.selection.groupId = groupId;
    const result = await runSnapshotCommand("select_group_chat", { groupId });
    return result;
  }

  async function createGroup(name, memberKeys, mode) {
    const error = validateGroupForm(
      { name, memberKeys },
      state.snapshot,
      null,
      Date.now(),
    );
    if (error) return { ok: false, error };
    const beforeIds = new Set((state.snapshot?.groupChats || []).map((g) => g.id));
    const members = memberKeys.map((key) => parseKey(key)).filter(Boolean);
    const created = await runSnapshotCommand("create_group_chat", {
      name: String(name).trim(),
      members,
    });
    if (!created.ok) return created;
    const nextGroup =
      (state.snapshot?.groupChats || []).find((g) => !beforeIds.has(g.id)) ||
      (state.snapshot?.groupChats || []).find((g) => g.name === String(name).trim());
    if (!nextGroup) return { ok: false, error: "群聊已创建，但未能定位新群" };
    state.selection.groupId = nextGroup.id;
    if (mode && mode !== "parallel") {
      const changed = await runSnapshotCommand("update_group_workflow", {
        groupId: nextGroup.id,
        workflowMode: mode,
        maxRelayHops: nextGroup.maxRelayHops ?? 2,
        commander: null,
      });
      if (!changed.ok) {
        return { ok: true, groupId: nextGroup.id, warning: changed.error };
      }
    }
    return { ok: true, groupId: nextGroup.id };
  }

  async function updateGroup(groupId, name, memberKeys, mode) {
    const group = (state.snapshot?.groupChats || []).find((g) => g.id === groupId);
    if (!group) return { ok: false, error: "未找到对应的群聊" };
    const error = validateGroupForm(
      { name, memberKeys },
      state.snapshot,
      groupId,
      Date.now(),
    );
    if (error) return { ok: false, error };
    const members = memberKeys.map((key) => parseKey(key)).filter(Boolean);
    const updated = await runSnapshotCommand("update_group_chat", {
      groupId,
      name: String(name).trim(),
      members,
    });
    if (!updated.ok) return updated;
    if (mode && mode !== (group.workflowMode || "parallel")) {
      const changed = await runSnapshotCommand("update_group_workflow", {
        groupId,
        workflowMode: mode,
        maxRelayHops: group.maxRelayHops ?? 2,
        commander: group.commander ?? null,
      });
      if (!changed.ok) return { ok: true, warning: changed.error };
    }
    state.selection.groupId = groupId;
    return { ok: true, groupId };
  }

  async function updateGroupWorkflow(groupId, mode) {
    const group = (state.snapshot?.groupChats || []).find((g) => g.id === groupId);
    if (!group) return { ok: false, error: "未找到对应的群聊" };
    return runSnapshotCommand("update_group_workflow", {
      groupId,
      workflowMode: mode,
      maxRelayHops: group.maxRelayHops ?? 2,
      commander: group.commander ?? null,
    });
  }

  async function deleteGroup(groupId) {
    const result = await runSnapshotCommand("delete_group_chat", { groupId });
    if (result.ok) {
      if (state.selection.groupId === groupId) {
        state.selection.groupId = state.snapshot?.groupChats?.[0]?.id || null;
      }
      emit();
    }
    return result;
  }

  async function saveMemberRole(groupId, memberKey, role) {
    const group = (state.snapshot?.groupChats || []).find((g) => g.id === groupId);
    if (!group) return { ok: false, error: "未找到对应的群聊" };
    const memberRoles = buildMemberRoles(group, memberKey, role);
    return runSnapshotCommand("update_group_knowledge", {
      groupId,
      sharedContext: group.sharedContext || "",
      sharedSkills: group.sharedSkills || [],
      memberRoles,
    });
  }

  async function saveSharedContext(groupId, text) {
    const group = (state.snapshot?.groupChats || []).find((g) => g.id === groupId);
    if (!group) return { ok: false, error: "未找到对应的群聊" };
    return runSnapshotCommand("update_group_knowledge", {
      groupId,
      sharedContext: String(text ?? ""),
      sharedSkills: group.sharedSkills || [],
      memberRoles: group.memberRoles || [],
    });
  }

  async function appendSharedContext(groupId, snippet) {
    const text = String(snippet ?? "").trim();
    if (!text) return { ok: false, error: "请输入要保存的群记忆" };
    return runSnapshotCommand("append_group_shared_context", {
      groupId,
      snippet: text.slice(0, 4000),
    });
  }

  async function startGroupNewTopic(groupId) {
    return runSnapshotCommand("start_group_new_topic", {
      groupId,
      keepSharedContext: true,
    });
  }

  async function clearGroupMessages(groupId) {
    return runSnapshotCommand("clear_group_messages", { groupId });
  }

  // ---- Legacy lightweight-chat IPC bridge (desktop UI no longer exposes the toggle) ----

  async function setLightweightChat(accOrKey, enabled) {
    const acc =
      typeof accOrKey === "string" ? findAccount(state.snapshot, accOrKey) : accOrKey;
    if (!acc) return { ok: false, error: "未找到对应的账号" };
    const latestAcc = findAccount(state.snapshot, accountKey(acc)) || acc;
    if (!["muse", "hark", "dot"].includes(latestAcc.providerId)) {
      return { ok: false, error: "该服务不支持切换原生轻量单聊模式" };
    }
    if (enabled && latestAcc.providerId === "dot" && !isAuthenticated(latestAcc)) {
      return { ok: false, error: "请先登录该账号" };
    }
    const key = accountKey(latestAcc);
    const previous = modeChains.get(key) || Promise.resolve();
    const run = previous.catch(() => {}).then(async () => {
      try {
        const reply = await invoke("set_account_lightweight_chat", {
          providerId: latestAcc.providerId,
          uuid: latestAcc.uuid,
          enabled: Boolean(enabled),
        });
        setSnapshot(mergeSnapshotReply(reply));
        state.actionError = "";
        emit();
        // A slow mode reply (or backend internal reopen) must not override the
        // user's latest account selection intent.
        await reconcileDesiredIfNeeded(true);
        return { ok: true, snapshot: state.snapshot };
      } catch (err) {
        state.actionError = cleanError(err);
        emit();
        return { ok: false, error: state.actionError };
      }
    });
    modeChains.set(key, run);
    try {
      return await run;
    } finally {
      if (modeChains.get(key) === run) modeChains.delete(key);
    }
  }

  async function batchSetLightweightChat(enabled) {
    const result = await runSnapshotCommand("batch_set_lightweight_chat", {
      enabled: Boolean(enabled),
    });
    if (result.ok) await reconcileDesiredIfNeeded(true);
    return result;
  }

  // ---- Route management IPC. Every call maps 1:1 to a real Tauri command. ----

  function normalizeAccountKeys(input, existingPool) {
    if (Array.isArray(input.accountKeys)) {
      return input.accountKeys
        .map((key) => (typeof key === "string" ? parseKey(key) : key))
        .filter((key) => key && key.providerId && key.uuid)
        .map((key) => ({ providerId: key.providerId, uuid: key.uuid }));
    }
    if (existingPool) {
      return (state.snapshot?.accounts || [])
        .filter((acc) => acc.proxyPoolId === existingPool.id)
        .map((acc) => ({ providerId: acc.providerId, uuid: acc.uuid }));
    }
    return [];
  }

  async function saveProxyPool(input = {}) {
    const name = String(input.name ?? "").trim();
    if (!name) return { ok: false, error: "请填写代理池名称" };
    const existing = input.id
      ? (state.snapshot?.proxyPools || []).find((pool) => pool.id === input.id) || null
      : null;
    const rawProxies = Array.isArray(input.rawProxies)
      ? input.rawProxies.map((line) => String(line ?? "").trim()).filter((line) => line && !line.startsWith("#"))
      : existing?.proxies || [];
    let subscriptionNodes = null;
    if (input.subscriptionNodes === undefined) {
      subscriptionNodes = existing?.subscriptionNodes ?? null;
    } else if (Array.isArray(input.subscriptionNodes)) {
      subscriptionNodes = input.subscriptionNodes;
    }
    const hasActiveSub = Boolean(
      subscriptionNodes && subscriptionNodes.some((node) => node && node.enabled && !node.unsupported),
    );
    if (!rawProxies.length && !hasActiveSub) {
      return {
        ok: false,
        error: "请至少输入一条有效代理地址，或拉取并勾选至少 1 个订阅节点",
      };
    }
    const timezone = String(input.timezone ?? "").trim();
    const subscriptionUrl = String(input.subscriptionUrl ?? "").trim();
    const nodeFilter = String(input.nodeFilter ?? "").trim();
    return runSnapshotCommand("save_proxy_pool", {
      id: input.id || null,
      name,
      rawProxies,
      timezone: timezone || null,
      accountKeys: normalizeAccountKeys(input, existing),
      subscriptionUrl: subscriptionUrl || null,
      nodeFilter: nodeFilter || null,
      subscriptionNodes,
      bypassTun: input.bypassTun !== false,
      dynamicRotating: Boolean(input.dynamicRotating),
      ipv6Enabled: Boolean(input.ipv6Enabled),
    });
  }

  async function deleteProxyPool(poolId) {
    const clean = String(poolId ?? "").trim();
    if (!clean) return { ok: false, error: "未找到要删除的代理池" };
    return runSnapshotCommand("delete_proxy_pool", { poolId: clean });
  }

  function resolvePoolTestProviderId() {
    const snap = state.snapshot;
    const providers = (snap?.providers || []).filter((p) => p && p.enabled !== false);
    const selected = snap?.selectedProviderId;
    if (selected && selected !== "xiaodou" && providers.some((p) => p.id === selected)) {
      return selected;
    }
    const overseas = providers.find((p) => p.id !== "xiaodou");
    return overseas?.id || providers[0]?.id || selected || "muse";
  }

  async function testProxyPool(pool) {
    const rawProxies = Array.isArray(pool?.proxies) ? pool.proxies.slice() : [];
    const subscriptionNodes = (pool?.subscriptionNodes || []).filter(
      (node) => node && node.enabled && !node.unsupported,
    );
    if (!rawProxies.length && !subscriptionNodes.length) {
      return { ok: false, error: "当前没有可测速的节点", results: [] };
    }
    try {
      const results = await invoke("test_proxy_pool", {
        providerId: resolvePoolTestProviderId(),
        rawProxies,
        subscriptionNodes: subscriptionNodes.length ? subscriptionNodes : null,
        bypassTun: pool?.bypassTun !== false,
      });
      return { ok: true, results: Array.isArray(results) ? results : [] };
    } catch (err) {
      return { ok: false, error: cleanError(err), results: [] };
    }
  }

  async function fetchSubscriptionNodes(source) {
    const clean = String(source ?? "").trim();
    if (!clean) return { ok: false, error: "请输入 Clash 订阅链接或节点内容", nodes: [] };
    try {
      const nodes = await invoke("fetch_subscription_nodes", { source: clean });
      return { ok: true, nodes: Array.isArray(nodes) ? nodes : [] };
    } catch (err) {
      return { ok: false, error: cleanError(err), nodes: [] };
    }
  }

  async function discoverLocalClashSources(controllerUrl = "", secret = "") {
    const url = String(controllerUrl ?? "").trim();
    const pass = String(secret ?? "").trim();
    try {
      const result = await invoke("discover_local_clash_sources", {
        controllerUrl: url || null,
        secret: pass || null,
      });
      return { ok: true, result };
    } catch (err) {
      return { ok: false, error: cleanError(err), result: null };
    }
  }

  async function importLocalClashFile(pathValue) {
    const clean = String(pathValue ?? "").trim();
    if (!clean) return { ok: false, error: "未选择本地 Clash 配置文件", nodes: [] };
    try {
      const nodes = await invoke("import_local_clash_file", { path: clean });
      return { ok: true, nodes: Array.isArray(nodes) ? nodes : [] };
    } catch (err) {
      return { ok: false, error: cleanError(err), nodes: [] };
    }
  }

  async function selectClashControllerProxy({ controllerUrl, secret, groupName, proxyName } = {}) {
    const url = String(controllerUrl ?? "").trim();
    const group = String(groupName ?? "").trim();
    const proxy = String(proxyName ?? "").trim();
    if (!url || !group || !proxy) return { ok: false, error: "缺少 Clash 控制器分组或节点参数" };
    const pass = String(secret ?? "").trim();
    try {
      const controller = await invoke("select_clash_controller_proxy", {
        controllerUrl: url,
        secret: pass || null,
        groupName: group,
        proxyName: proxy,
      });
      return { ok: true, controller };
    } catch (err) {
      return { ok: false, error: cleanError(err) };
    }
  }

  async function updateRelayProxySettings(input = {}) {
    const enabled = Boolean(input.enabled);
    const poolId = String(input.poolId ?? "").trim();
    const nodeId = String(input.nodeId ?? "").trim();
    const manualUrl = String(input.manualUrl ?? "").trim();
    if (enabled && !poolId && !manualUrl) {
      return { ok: false, error: "请选择前置代理池或填写节点地址" };
    }
    return runSnapshotCommand("update_relay_proxy_settings", {
      enabled,
      poolId: poolId || null,
      nodeId: poolId ? nodeId || null : null,
      manualUrl: poolId ? null : manualUrl || null,
      bypassTun: input.bypassTun !== false,
    });
  }

  async function rotateAccountProxySession(accOrKey) {
    const acc =
      typeof accOrKey === "string" ? findAccount(state.snapshot, accOrKey) : accOrKey;
    if (!acc) return { ok: false, error: "未找到对应的账号" };
    return runSnapshotCommand("rotate_account_proxy_session", {
      providerId: acc.providerId,
      uuid: acc.uuid,
    });
  }

  async function testSavedAccountRoute(acc) {
    if (!acc) {
      return { ok: false, pass: false, message: "未找到对应的账号", latencyMs: null };
    }
    try {
      const result = await invoke("test_account_proxy", proxyTestArgs(acc, savedRouteConfig(acc)));
      const ok = Boolean(result?.ok);
      return {
        ...result,
        ok,
        pass: ok && result?.targetBlocked !== true,
        message: cleanError(result?.message || ""),
      };
    } catch (err) {
      return { ok: false, pass: false, message: cleanError(err), latencyMs: null };
    }
  }

  return {
    state,
    start,
    retry: loadInitial,
    dispose,
    switchAccount,
    clearAccountIntent,
    isSwitchInFlight,
    isModeSwitching,
    setNativeOverlayHidden,
    syncDesktopLayout,
    sendGroup,
    sendDirect,
    cancelDirect,
    retryDirect,
    retryGroup,
    approveGroup,
    approveDirect,
    clearDirectChat,
    switchDirectTopic,
    addAccount,
    renameAccount,
    saveAccountWorkspace,
    setAccountSidebarGroup,
    reorderAllAccounts,
    setCustomAvatar,
    setKeepReady,
    copyCookie,
    importCookies,
    detectEnvironment,
    resetFingerprint,
    alignEnvironment,
    removeAccount,
    testProxy,
    applyProxy,
    loginAccount,
    logoutAccount,
    reloadAccount,
    triggerQuotaSync,
    updateSettings,
    setTheme,
    exportBackup,
    importBackup,
    selectGroup,
    createGroup,
    updateGroup,
    updateGroupWorkflow,
    deleteGroup,
    saveMemberRole,
    saveSharedContext,
    appendSharedContext,
    startGroupNewTopic,
    clearGroupMessages,
    setLightweightChat,
    batchSetLightweightChat,
    saveProxyPool,
    deleteProxyPool,
    testProxyPool,
    fetchSubscriptionNodes,
    discoverLocalClashSources,
    importLocalClashFile,
    selectClashControllerProxy,
    updateRelayProxySettings,
    rotateAccountProxySession,
    testSavedAccountRoute,
  };
}
