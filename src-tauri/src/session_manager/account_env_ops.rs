//! 账号级环境与代理治理命令实现：
//! - 代理测活结果补全（协议 / 出口 / 令牌）
//! - 账号设置抽屉保存（三模式代理 + 标签颜色 + 环境开关 + 保存门禁）
//! - 账号环境检测（出口 IP / 地区 / 时区 / 语言 / WebRTC / 指纹）
//! - 重置指纹 / 一键对齐时区语言
//! - 切号前真实出口校验阻断

use super::*;
use crate::account_env::{self, FingerprintProfile};
use crate::storage::{
  normalize_account_color, normalize_account_tags, normalize_sidebar_group, PROXY_MODE_MANUAL,
  PROXY_MODE_POOL, PROXY_MODE_SYSTEM,
};
use serde::{Deserialize, Serialize};
use std::sync::OnceLock;

const PROBE_VERIFY_TTL_MS: u64 = 10 * 60 * 1000;
const EXIT_GUARD_TTL_MS: u64 = 10 * 60 * 1000;
const ALIGN_REGION_TTL_MS: u64 = 6 * 60 * 60 * 1000;
const DIRECT_EXIT_IP_CACHE_TTL_MS: u64 = 120_000;

fn probe_verifications() -> &'static std::sync::Mutex<HashMap<String, (String, u64)>> {
  static MAP: OnceLock<std::sync::Mutex<HashMap<String, (String, u64)>>> = OnceLock::new();
  MAP.get_or_init(|| std::sync::Mutex::new(HashMap::new()))
}

fn exit_guard_cache() -> &'static std::sync::Mutex<HashMap<String, u64>> {
  static MAP: OnceLock<std::sync::Mutex<HashMap<String, u64>>> = OnceLock::new();
  MAP.get_or_init(|| std::sync::Mutex::new(HashMap::new()))
}

#[derive(Default)]
struct DirectExitIpCacheState {
  ip: Option<String>,
  expires_at_ms: u64,
}

fn direct_exit_ip_cache() -> &'static std::sync::Mutex<DirectExitIpCacheState> {
  static CACHE: OnceLock<std::sync::Mutex<DirectExitIpCacheState>> = OnceLock::new();
  CACHE.get_or_init(|| std::sync::Mutex::new(DirectExitIpCacheState::default()))
}

fn cached_direct_exit_ip_at(now: u64) -> Option<String> {
  let mut guard = direct_exit_ip_cache().lock().ok()?;
  if guard.expires_at_ms > now {
    guard.ip.clone()
  } else {
    guard.ip = None;
    guard.expires_at_ms = 0;
    None
  }
}

fn cache_direct_exit_ip_at(ip: String, now: u64) {
  if let Ok(mut guard) = direct_exit_ip_cache().lock() {
    guard.ip = Some(ip);
    guard.expires_at_ms = now.saturating_add(DIRECT_EXIT_IP_CACHE_TTL_MS);
  }
}

pub(super) fn invalidate_direct_exit_ip_cache() {
  if let Ok(mut guard) = direct_exit_ip_cache().lock() {
    guard.ip = None;
    guard.expires_at_ms = 0;
  }
}

pub(super) async fn warm_direct_exit_ip_cache() {
  if cached_direct_exit_ip_at(now_ms()).is_some() {
    return;
  }
  if let Some((ip, _)) = platform::probe_proxy_exit_ip("").await {
    cache_direct_exit_ip_at(ip, now_ms());
  }
}

fn account_key_string(provider_id: &str, uuid: &str) -> String {
  format!("{provider_id}:{uuid}")
}

fn clear_exit_guard_for(uuid: &str) {
  if let Ok(mut map) = exit_guard_cache().lock() {
    map.retain(|k, _| !k.contains(&format!(":{uuid}:")));
  }
}

/// 账号显式代理模式（旧数据按字段推导）。
pub(super) fn account_proxy_mode(acc: &AccountRecord) -> String {
  account_env::effective_proxy_mode(
    acc.proxy_pool_id.as_deref(),
    acc.proxy_url.as_deref(),
    acc.proxy_mode.as_deref(),
  )
}

pub(super) fn resolve_pool_protocol_from_store(
  store: &AccountsStoreFile,
  pool_id: &str,
  node_id: Option<&str>,
) -> String {
  let Some(pool) = store.proxy_pools.iter().find(|p| p.id == pool_id) else {
    return "pool".to_string();
  };
  if let Some(raw_manual) = node_id.and_then(|n| n.strip_prefix("manual:")) {
    return account_env::proxy_protocol_label(raw_manual);
  }
  if let Some(node) = node_id.and_then(|nid| {
    pool
      .subscription_nodes
      .iter()
      .find(|n| n.id == nid && n.enabled)
  }) {
    if let Some(kind) = node.outbound.get("type").and_then(|v| v.as_str()) {
      return kind.to_string();
    }
  }
  if let Some(first_node) = pool
    .subscription_nodes
    .iter()
    .find(|n| n.enabled && n.unsupported.is_none())
  {
    if let Some(kind) = first_node.outbound.get("type").and_then(|v| v.as_str()) {
      return kind.to_string();
    }
  }
  if let Some(first_manual) = pool.proxies.first() {
    return account_env::proxy_protocol_label(first_manual);
  }
  "pool".to_string()
}

/// 覆盖更新代理池时，按节点名称把旧节点 ID 重映射到新节点 ID
/// （机场换中转域名后 server 变了，stable id 随之变化，但节点名不变）。
pub(super) fn remap_pool_node_ids(
  old_pool: &ProxyPool,
  new_pool: &ProxyPool,
) -> HashMap<String, String> {
  let mut remap = HashMap::new();
  for old_node in &old_pool.subscription_nodes {
    if new_pool.subscription_nodes.iter().any(|n| n.enabled && n.id == old_node.id) {
      continue;
    }
    if let Some(new_node) = new_pool
      .subscription_nodes
      .iter()
      .find(|n| n.enabled && n.name == old_node.name)
    {
      if new_node.id != old_node.id {
        remap.insert(old_node.id.clone(), new_node.id.clone());
      }
    }
  }
  remap
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct AccountWorkspacePatch {
  #[serde(default)]
  pub alias: Option<String>,
  #[serde(default)]
  pub tags: Option<Vec<String>>,
  #[serde(default)]
  pub color: Option<String>,
  /// 账号默认角色 / 人设提示词（空字符串表示清除）。
  #[serde(default)]
  pub default_role: Option<String>,
  /// 侧栏分组名（None 表示不改动，空字符串表示清除，其他值按规范化后保存）。
  #[serde(default)]
  pub sidebar_group: Option<String>,
  #[serde(default)]
  pub custom_avatar: Option<String>,
  #[serde(default)]
  pub proxy_mode: Option<String>,
  #[serde(default)]
  pub proxy_url: Option<String>,
  #[serde(default)]
  pub proxy_pool_id: Option<String>,
  #[serde(default)]
  pub proxy_pool_node_id: Option<String>,
  #[serde(default)]
  pub proxy_via_relay: Option<bool>,
  #[serde(default)]
  pub timezone: Option<String>,
  #[serde(default)]
  pub locale: Option<String>,
  #[serde(default)]
  pub proxy_auto_align: Option<bool>,
  #[serde(default)]
  pub proxy_dns_remote: Option<bool>,
  #[serde(default)]
  pub proxy_block_ipv6: Option<bool>,
  #[serde(default)]
  pub webrtc_guard: Option<bool>,
  #[serde(default)]
  pub proxy_verified: Option<bool>,
  #[serde(default)]
  pub proxy_probe_token: Option<String>,
  #[serde(default)]
  pub keep_ready: Option<bool>,
  #[serde(default)]
  pub lightweight_chat: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountEnvironmentReport {
  pub provider_id: String,
  pub uuid: String,
  pub proxy_mode: String,
  pub route_label: Option<String>,
  pub protocol: String,
  pub latency_ms: Option<u64>,
  pub exit_ip: Option<String>,
  pub exit_region: Option<String>,
  pub exit_ok: bool,
  pub leak_detected: bool,
  pub direct_ip: Option<String>,
  pub timezone: Option<String>,
  pub locale: Option<String>,
  pub system_timezone: String,
  pub system_locale: String,
  pub timezone_aligned: bool,
  pub locale_aligned: bool,
  pub webrtc_guard: bool,
  pub dns_remote: bool,
  pub block_ipv6: bool,
  pub auto_align: bool,
  pub fingerprint: FingerprintProfile,
  pub fingerprint_reset_nonce: u64,
  pub issues: Vec<String>,
  pub checked_at_ms: u64,
  pub message: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountEnvironmentResponse {
  pub snapshot: ManagerSnapshot,
  pub report: AccountEnvironmentReport,
}

impl SessionManager {
  async fn persist_and_emit(self: &Arc<Self>, app: &AppHandle) -> ManagerSnapshot {
    let save_rev = self.bump_store_disk_revision();
    let snap = {
      let locked = self.inner.lock().await;
      Self::snapshot_from_locked(&locked)
    };
    let _ = self.persist_store_serialized(save_rev).await;
    self.mark_store_dirty();
    self.emit_snapshot(app, &snap);
    snap
  }

  #[allow(clippy::too_many_arguments)]
  pub async fn test_account_proxy(
    self: &Arc<Self>,
    app: &AppHandle,
    raw_provider: &str,
    raw_proxy_url: &str,
    account_uuid: Option<&str>,
    proxy_pool_id: Option<&str>,
    proxy_pool_node_id: Option<&str>,
    proxy_via_relay: Option<bool>,
  ) -> Result<ProxyTestResult, String> {
    let provider = ProviderId::parse(raw_provider).ok_or_else(|| "无效的服务标识".to_string())?;
    invalidate_direct_exit_ip_cache();
    let clean_pool = proxy_pool_id.map(str::trim).filter(|s| !s.is_empty());
    let clean_url = raw_proxy_url.trim();
    let mode = account_env::effective_proxy_mode(
      clean_pool,
      (!clean_url.is_empty()).then_some(clean_url),
      None,
    );
    let protocol = if mode == PROXY_MODE_POOL {
      let locked = self.inner.lock().await;
      resolve_pool_protocol_from_store(
        &locked.store,
        clean_pool.unwrap_or_default(),
        proxy_pool_node_id,
      )
    } else {
      account_env::proxy_protocol_label(clean_url)
    };
    let mut result = self
      .test_account_proxy_raw(
        app,
        raw_provider,
        raw_proxy_url,
        account_uuid,
        proxy_pool_id,
        proxy_pool_node_id,
        proxy_via_relay,
      )
      .await?;
    result.protocol = Some(protocol);
    if result.ok {
      if let Some(uid) = account_uuid.map(str::trim).filter(|s| !s.is_empty()) {
        let token = account_env::proxy_config_fingerprint(
          provider.as_str(),
          uid,
          &mode,
          clean_url,
          clean_pool.unwrap_or(""),
          proxy_pool_node_id.map(str::trim).unwrap_or(""),
          proxy_via_relay.unwrap_or(false),
        );
        if let Ok(mut map) = probe_verifications().lock() {
          map.insert(
            account_key_string(provider.as_str(), uid),
            (token.clone(), now_ms().saturating_add(PROBE_VERIFY_TTL_MS)),
          );
        }
        result.probe_token = Some(token);
      }
    }
    Ok(result)
  }

  pub async fn update_account_workspace_settings(
    self: &Arc<Self>,
    app: &AppHandle,
    raw_provider: &str,
    raw_uuid: &str,
    patch: AccountWorkspacePatch,
  ) -> Result<ManagerSnapshot, String> {
    self
      .update_account_workspace_settings_with_app(Some(app), raw_provider, raw_uuid, patch)
      .await
  }

  pub(super) async fn update_account_workspace_settings_with_app(
    self: &Arc<Self>,
    app: Option<&AppHandle>,
    raw_provider: &str,
    raw_uuid: &str,
    patch: AccountWorkspacePatch,
  ) -> Result<ManagerSnapshot, String> {
    let provider_id =
      ProviderId::parse(raw_provider).ok_or_else(|| "无效的服务标识".to_string())?;
    let uuid = normalize_uuid(raw_uuid).ok_or_else(|| "无效的账号 UUID".to_string())?;
    if let Some(lw) = patch.lightweight_chat {
      Self::ensure_lightweight_chat_allowed(&provider_id, lw)?;
    }
    let prev = {
      let locked = self.inner.lock().await;
      locked
        .store
        .accounts
        .iter()
        .find(|a| a.provider_id == provider_id && a.uuid == uuid)
        .cloned()
        .ok_or_else(|| "未找到匹配的账号记录".to_string())?
    };
    let alias_patch = patch
      .alias
      .as_deref()
      .map(str::trim)
      .filter(|s| !s.is_empty());
    let alias_changed = alias_patch.is_some_and(|alias| alias != prev.alias);
    let tags_update = patch.tags.clone().map(normalize_account_tags);
    let color_update: Option<Option<String>> = match patch.color.as_deref() {
      Some("") => Some(None),
      Some(raw) => Some(Some(
        normalize_account_color(Some(raw))
          .ok_or_else(|| "强调色需为 #RRGGBB 十六进制格式".to_string())?,
      )),
      None => None,
    };
    let default_role_update: Option<Option<String>> = patch.default_role.as_ref().map(|raw| {
      let trimmed = raw.trim();
      if trimmed.is_empty() {
        None
      } else {
        Some(trimmed.chars().take(800).collect::<String>())
      }
    });
    let custom_avatar_update: Option<Option<String>> = match patch.custom_avatar.as_deref() {
      Some(raw) => Some(crate::storage::validate_and_normalize_custom_avatar(raw)?),
      None => None,
    };
    let sidebar_group_update: Option<Option<String>> = patch
      .sidebar_group
      .as_deref()
      .map(normalize_sidebar_group);
    let env_patch_requested = patch.proxy_mode.is_some()
      || patch.proxy_url.is_some()
      || patch.proxy_pool_id.is_some()
      || patch.proxy_pool_node_id.is_some()
      || patch.proxy_via_relay.is_some()
      || patch.timezone.is_some()
      || patch.locale.is_some()
      || patch.proxy_auto_align.is_some()
      || patch.proxy_dns_remote.is_some()
      || patch.proxy_block_ipv6.is_some()
      || patch.webrtc_guard.is_some()
      || patch.proxy_verified.is_some()
      || patch.proxy_probe_token.is_some();
    // 纯资料字段更新（sidebarGroup / 标签 / 颜色 / 默认角色 / 头像，且别名未变）：
    // 不进入代理测活门禁、出口校验或 WebView 重建流程，直接原子落盘并回滚失败变更。
    if !env_patch_requested
      && patch.keep_ready.is_none()
      && patch.lightweight_chat.is_none()
      && !alias_changed
    {
      let mut locked = self.inner.lock().await;
      let Some(cur) = locked
        .store
        .accounts
        .iter_mut()
        .find(|a| a.provider_id == provider_id && a.uuid == uuid)
      else {
        return Err("未找到匹配的账号记录".to_string());
      };
      let prev_sidebar_group = cur.sidebar_group.clone();
      let prev_tags = cur.tags.clone();
      let prev_color = cur.color.clone();
      let prev_default_role = cur.default_role.clone();
      let prev_custom_avatar = cur.custom_avatar.clone();
      let mut changed = false;
      if let Some(group) = &sidebar_group_update {
        if cur.sidebar_group != *group {
          cur.sidebar_group = group.clone();
          changed = true;
        }
      }
      if let Some(tags) = &tags_update {
        if cur.tags != *tags {
          cur.tags = tags.clone();
          changed = true;
        }
      }
      if let Some(color) = &color_update {
        if cur.color != *color {
          cur.color = color.clone();
          changed = true;
        }
      }
      if let Some(role) = &default_role_update {
        if cur.default_role != *role {
          cur.default_role = role.clone();
          changed = true;
        }
      }
      if let Some(avatar) = &custom_avatar_update {
        if cur.custom_avatar != *avatar {
          cur.custom_avatar = avatar.clone();
          changed = true;
        }
      }
      if !changed {
        return Ok(Self::snapshot_from_locked(&locked));
      }
      let save_rev = self.bump_store_disk_revision();
      drop(locked);
      if let Err(err) = self.persist_store_serialized(save_rev).await {
        let mut locked = self.inner.lock().await;
        if let Some(cur) = locked
          .store
          .accounts
          .iter_mut()
          .find(|a| a.provider_id == provider_id && a.uuid == uuid)
        {
          cur.sidebar_group = prev_sidebar_group;
          cur.tags = prev_tags;
          cur.color = prev_color;
          cur.default_role = prev_default_role;
          cur.custom_avatar = prev_custom_avatar;
        }
        return Err(err);
      }
      self.mark_store_dirty();
      let snap = {
        let locked = self.inner.lock().await;
        Self::snapshot_from_locked(&locked)
      };
      if let Some(app) = app {
        self.emit_snapshot(app, &snap);
      }
      return Ok(snap);
    }
    let Some(app) = app else {
      return Err("缺少应用运行时上下文".to_string());
    };
    let prev_mode = account_proxy_mode(&prev);
    let requested_mode = patch
      .proxy_mode
      .as_deref()
      .map(|s| s.trim().to_ascii_lowercase())
      .filter(|s| {
        matches!(
          s.as_str(),
          PROXY_MODE_POOL | PROXY_MODE_MANUAL | PROXY_MODE_SYSTEM
        )
      })
      .unwrap_or_else(|| prev_mode.clone());
    let (proxy_url, pool_id, pool_node_id, via_relay) = match requested_mode.as_str() {
      PROXY_MODE_POOL => {
        let pid = patch
          .proxy_pool_id
          .clone()
          .or_else(|| prev.proxy_pool_id.clone())
          .unwrap_or_default()
          .trim()
          .to_string();
        if pid.is_empty() {
          return Err("请选择要使用的代理池".to_string());
        }
        let nid = patch
          .proxy_pool_node_id
          .clone()
          .or_else(|| prev.proxy_pool_node_id.clone())
          .unwrap_or_default()
          .trim()
          .to_string();
        (None, Some(pid), (!nid.is_empty()).then_some(nid), false)
      }
      PROXY_MODE_MANUAL => {
        let raw = patch
          .proxy_url
          .clone()
          .or_else(|| prev.proxy_url.clone())
          .unwrap_or_default()
          .trim()
          .to_string();
        if raw.is_empty() {
          return Err("请填写代理地址（http:// 或 socks5://，支持 user:pass@主机:端口）".to_string());
        }
        platform::parse_account_proxy(&raw)
          .map_err(|e| redact_proxy_credentials_in_text(&e))?;
        let via = if cfg!(mobile) {
          false
        } else {
          patch.proxy_via_relay.unwrap_or(prev.proxy_via_relay)
        };
        (Some(raw), None, None, via)
      }
      _ => (None, None, None, false),
    };

    let tz_explicit = patch.timezone.as_deref().map(platform::parse_account_timezone).transpose()?;
    let locale_explicit = patch.locale.as_deref().map(platform::parse_account_locale).transpose()?;
    let auto_align = patch
      .proxy_auto_align
      .or(prev.proxy_auto_align)
      .unwrap_or(false);
    let dns_remote = patch.proxy_dns_remote.or(prev.proxy_dns_remote).unwrap_or(true);
    let block_ipv6 = patch
      .proxy_block_ipv6
      .or(prev.proxy_block_ipv6)
      .unwrap_or(true);
    let webrtc_guard = patch
      .webrtc_guard
      .or(prev.webrtc_guard)
      .unwrap_or(requested_mode != PROXY_MODE_SYSTEM);

    let mut final_timezone = tz_explicit.clone().unwrap_or_else(|| prev.timezone.clone());
    let mut final_locale = locale_explicit.clone().unwrap_or_else(|| prev.locale.clone());
    if auto_align {
      if let Some((tz, loc)) = account_env::alignment_for_region(prev.exit_region.as_deref()) {
        if patch.timezone.is_none() {
          final_timezone = Some(tz.to_string());
        }
        if patch.locale.is_none() {
          final_locale = Some(loc.to_string());
        }
      }
    }

    let proxy_changed = requested_mode != prev_mode
      || proxy_url != prev.proxy_url
      || pool_id != prev.proxy_pool_id
      || pool_node_id != prev.proxy_pool_node_id
      || via_relay != prev.proxy_via_relay;

    if proxy_changed && requested_mode != PROXY_MODE_SYSTEM {
      let expected = account_env::proxy_config_fingerprint(
        provider_id.as_str(),
        &uuid,
        &requested_mode,
        proxy_url.as_deref().unwrap_or(""),
        pool_id.as_deref().unwrap_or(""),
        pool_node_id.as_deref().unwrap_or(""),
        via_relay,
      );
      let token = patch.proxy_probe_token.as_deref().unwrap_or("");
      let now = now_ms();
      let verified = patch.proxy_verified == Some(true)
        && token == expected
        && probe_verifications()
          .lock()
          .ok()
          .is_some_and(|map| match map.get(&account_key_string(provider_id.as_str(), &uuid)) {
            Some((stored, expires)) if stored == &expected && *expires >= now => true,
            _ => false,
          });
      if !verified {
        return Err(
          "代理测活未通过或配置已变更，请先点击「测活」并在通过后再保存".to_string(),
        );
      }
    }

    let prev_webrtc_guard = prev.webrtc_guard;
    let webrtc_guard_changed = prev_webrtc_guard != Some(webrtc_guard);
    // 先落盘环境开关/标签/颜色，确保随后 update_account_settings 重建 WebView 时
    // 新注入的 WebRTC / 指纹档读取到最新值（tags/color/flags 由 prev_record.clone() 保留）。
    {
      let mut locked = self.inner.lock().await;
      if let Some(cur) = locked
        .store
        .accounts
        .iter_mut()
        .find(|a| a.provider_id == provider_id && a.uuid == uuid)
      {
        if let Some(tags) = &tags_update {
          cur.tags = tags.clone();
        }
        if let Some(color) = &color_update {
          cur.color = color.clone();
        }
        if let Some(role) = &default_role_update {
          cur.default_role = role.clone();
        }
        if let Some(group) = &sidebar_group_update {
          cur.sidebar_group = group.clone();
        }
        if let Some(avatar) = &custom_avatar_update {
          cur.custom_avatar = avatar.clone();
        }
        cur.proxy_auto_align = Some(auto_align);
        cur.proxy_dns_remote = Some(dns_remote);
        cur.proxy_block_ipv6 = Some(block_ipv6);
        cur.webrtc_guard = Some(webrtc_guard);
      }
    }

    let core_tz_changed = final_timezone != prev.timezone;
    let core_locale_changed = final_locale != prev.locale;
    let core_needed = alias_patch.is_some()
      || proxy_changed
      || core_tz_changed
      || core_locale_changed
      || patch.keep_ready.is_some()
      || patch.lightweight_chat.is_some();

    if core_needed {
      let (pool_arg, url_arg, node_arg, via_arg): (
        Option<String>,
        Option<String>,
        Option<String>,
        Option<bool>,
      ) = match requested_mode.as_str() {
        PROXY_MODE_POOL => (
          Some(pool_id.clone().unwrap_or_default()),
          None,
          Some(pool_node_id.clone().unwrap_or_default()),
          Some(false),
        ),
        PROXY_MODE_MANUAL => (
          Some(String::new()),
          Some(proxy_url.clone().unwrap_or_default()),
          Some(String::new()),
          Some(via_relay),
        ),
        _ => (Some(String::new()), Some(String::new()), Some(String::new()), Some(false)),
      };
      let tz_arg = if core_tz_changed || patch.timezone.is_some() {
        Some(final_timezone.as_deref().unwrap_or(""))
      } else {
        None
      };
      let locale_arg = if core_locale_changed || patch.locale.is_some() {
        Some(final_locale.as_deref().unwrap_or(""))
      } else {
        None
      };
      if let Err(err) = self
        .update_account_settings(
          app,
          provider_id.as_str(),
          &uuid,
          alias_patch.unwrap_or(""),
          url_arg.as_deref(),
          tz_arg,
          locale_arg,
          pool_arg.as_deref(),
          node_arg.as_deref(),
          via_arg,
          patch.lightweight_chat,
          patch.keep_ready,
        )
        .await
      {
        let mut locked = self.inner.lock().await;
        if let Some(cur) = locked
          .store
          .accounts
          .iter_mut()
          .find(|a| a.provider_id == provider_id && a.uuid == uuid)
        {
          cur.sidebar_group = prev.sidebar_group.clone();
        }
        return Err(err);
      }
    }

    {
      let mut locked = self.inner.lock().await;
      let Some(cur) = locked
        .store
        .accounts
        .iter_mut()
        .find(|a| a.provider_id == provider_id && a.uuid == uuid)
      else {
        return Err("未找到匹配的账号记录".to_string());
      };
      cur.proxy_mode = Some(requested_mode.clone());
      cur.proxy_url = proxy_url.clone();
      cur.proxy_pool_id = pool_id.clone();
      cur.proxy_pool_node_id = pool_node_id.clone();
      cur.proxy_via_relay = via_relay;
      cur.timezone = final_timezone.clone();
      cur.locale = final_locale.clone();
      if let Some(tags) = &tags_update {
        cur.tags = tags.clone();
      }
      if let Some(color) = &color_update {
        cur.color = color.clone();
      }
      if let Some(role) = &default_role_update {
        cur.default_role = role.clone();
      }
      if let Some(group) = &sidebar_group_update {
        cur.sidebar_group = group.clone();
      }
      if let Some(avatar) = &custom_avatar_update {
        cur.custom_avatar = avatar.clone();
      }
      cur.proxy_auto_align = Some(auto_align);
      cur.proxy_dns_remote = Some(dns_remote);
      cur.proxy_block_ipv6 = Some(block_ipv6);
      cur.webrtc_guard = Some(webrtc_guard);
      if proxy_changed {
        cur.exit_ip = None;
        cur.exit_region = None;
        cur.exit_checked_at_ms = None;
        cur.exit_latency_ms = None;
        cur.exit_protocol = None;
      }
    }
    if proxy_changed {
      clear_exit_guard_for(&uuid);
      invalidate_direct_exit_ip_cache();
      if let Ok(mut map) = probe_verifications().lock() {
        map.remove(&account_key_string(provider_id.as_str(), &uuid));
      }
    }
    self.mark_store_dirty();
    let base_snapshot = self.persist_and_emit(app).await;
    let core_rebuilds_webview = proxy_changed || core_tz_changed || core_locale_changed;
    #[cfg(desktop)]
    if webrtc_guard_changed && !core_rebuilds_webview {
      if let Some(rebuilt) = self
        .rebuild_desktop_account_webview(app, &provider_id, &uuid)
        .await?
      {
        return Ok(rebuilt);
      }
    }
    Ok(base_snapshot)
  }

  pub async fn detect_account_environment(
    self: &Arc<Self>,
    app: &AppHandle,
    raw_provider: &str,
    raw_uuid: &str,
  ) -> Result<AccountEnvironmentResponse, String> {
    let provider_id =
      ProviderId::parse(raw_provider).ok_or_else(|| "无效的服务标识".to_string())?;
    let uuid = normalize_uuid(raw_uuid).ok_or_else(|| "无效的账号 UUID".to_string())?;
    invalidate_direct_exit_ip_cache();
    let (account, effective_proxy, pool_protocol, entry_url) = {
      let locked = self.inner.lock().await;
      let spec = resolve_provider(&provider_id)
        .ok_or_else(|| "未找到对应的服务配置".to_string())?;
      let account = locked
        .store
        .accounts
        .iter()
        .find(|a| a.provider_id == provider_id && a.uuid == uuid)
        .cloned()
        .ok_or_else(|| "未找到匹配的账号记录".to_string())?;
      let effective = Self::resolve_account_effective_proxy_strict(&locked.store, &account)
        .map_err(|e| redact_proxy_credentials_in_text(&e))?;
      let pool_protocol = account
        .proxy_pool_id
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .map(|pid| {
          resolve_pool_protocol_from_store(&locked.store, pid, account.proxy_pool_node_id.as_deref())
        });
      (account, effective, pool_protocol, spec.info.entry_url)
    };
    let proxy_str = effective_proxy.as_ref().map(|u| u.to_string()).unwrap_or_default();
    let proxied = effective_proxy.is_some();
    let mode = account_proxy_mode(&account);
    let (test_res, exit_info, direct_info) = if proxied {
      let (a, b, c) = tokio::join!(
        platform::test_account_proxy(&entry_url, &proxy_str),
        platform::probe_proxy_exit_ip(&proxy_str),
        platform::probe_proxy_exit_ip("")
      );
      (a, b, c)
    } else {
      let (a, b) = tokio::join!(
        platform::test_account_proxy(&entry_url, ""),
        platform::probe_proxy_exit_ip("")
      );
      (a, b, None)
    };
    let test_ok = test_res.as_ref().is_ok_and(|r| r.ok);
    let exit_ok = test_ok;
    let (exit_ip, exit_region) = match exit_info {
      Some((ip, loc)) => (Some(ip), loc),
      None => (None, None),
    };
    let direct_ip = direct_info.map(|(ip, _)| ip);
    if let Some(ref ip) = direct_ip {
      cache_direct_exit_ip_at(ip.clone(), now_ms());
    }
    let mut leak_detected = false;
    let mut issues: Vec<String> = Vec::new();
    if !test_ok {
      issues.push("exit_unreachable".to_string());
    }
    if proxied {
      if let Some(ref ip) = exit_ip {
        if account_env::is_private_or_local_ip(ip) {
          leak_detected = true;
        }
        if direct_ip.as_deref() == Some(ip.as_str()) {
          leak_detected = true;
        }
      }
      if leak_detected {
        issues.push("exit_leak".to_string());
      }
    }
    let webrtc_guard = account
      .webrtc_guard
      .unwrap_or(mode != PROXY_MODE_SYSTEM || proxied);
    let dns_remote = account.proxy_dns_remote.unwrap_or(true);
    let block_ipv6 = account.proxy_block_ipv6.unwrap_or(true);
    let auto_align = account.proxy_auto_align.unwrap_or(false);
    if proxied && !webrtc_guard {
      issues.push("webrtc_off".to_string());
    }
    if proxied && !block_ipv6 {
      issues.push("ipv6_unprotected".to_string());
    }
    if proxied && !dns_remote {
      issues.push("dns_local".to_string());
    }
    let system_timezone = account_env::system_timezone();
    let system_locale = account_env::system_locale();
    let mapped = account_env::alignment_for_region(exit_region.as_deref());
    let mut timezone = account.timezone.clone();
    let mut locale = account.locale.clone();
    if auto_align && exit_ok && !leak_detected {
      if let Some((tz, loc)) = mapped {
        timezone = Some(tz.to_string());
        locale = Some(loc.to_string());
      }
    }
    let timezone_aligned = mapped.is_none_or(|(tz, _)| match timezone.as_deref() {
      Some(cur) => cur.eq_ignore_ascii_case(tz),
      None => system_timezone.eq_ignore_ascii_case(tz),
    });
    let locale_aligned = mapped.is_none_or(|(_, loc)| match locale.as_deref() {
      Some(cur) => cur.eq_ignore_ascii_case(loc),
      None => system_locale.eq_ignore_ascii_case(loc),
    });
    if mapped.is_some() && !timezone_aligned && !auto_align {
      issues.push("timezone_drift".to_string());
    }
    if mapped.is_some() && !locale_aligned && !auto_align {
      issues.push("locale_drift".to_string());
    }
    let fingerprint_reset_nonce = account.fingerprint_reset_nonce.unwrap_or(0);
    let fingerprint = account_env::fingerprint_profile_for(
      &uuid,
      fingerprint_reset_nonce,
      current_platform_name(),
    );
    let protocol = pool_protocol.unwrap_or_else(|| {
      if proxied {
        account_env::proxy_protocol_from_url(&effective_proxy)
      } else {
        "system".to_string()
      }
    });
    let route_label = test_res
      .as_ref()
      .ok()
      .and_then(|r| r.route_label.clone());
    let latency_ms = test_res.as_ref().ok().and_then(|r| r.ok.then_some(r.latency_ms));
    let test_message = match &test_res {
      Ok(r) => redact_proxy_credentials_in_text(&r.message),
      Err(err) => redact_proxy_credentials_in_text(err),
    };
    let checked_at_ms = now_ms();
    let mut message = if leak_detected {
      "出口校验未通过：检测到出口 IP 泄漏风险".to_string()
    } else if !exit_ok {
      format!("出口检测未通过：{test_message}")
    } else if let Some(ref ip) = exit_ip {
      let region_part = exit_region
        .as_ref()
        .map(|r| format!(" · {r}"))
        .unwrap_or_default();
      format!("出口正常：{ip}{region_part}")
    } else {
      "连通正常，但未获取到出口 IP".to_string()
    };
    if proxied && auto_align && mapped.is_some() && exit_ok && !leak_detected {
      message.push_str(" · 已按出口自动对齐时区与语言");
    }

    let report = AccountEnvironmentReport {
      provider_id: provider_id.as_str().to_string(),
      uuid: uuid.clone(),
      proxy_mode: mode.clone(),
      route_label,
      protocol,
      latency_ms,
      exit_ip: exit_ip.clone(),
      exit_region: exit_region.clone(),
      exit_ok,
      leak_detected,
      direct_ip,
      timezone: timezone.clone(),
      locale: locale.clone(),
      system_timezone,
      system_locale,
      timezone_aligned,
      locale_aligned,
      webrtc_guard,
      dns_remote,
      block_ipv6,
      auto_align,
      fingerprint,
      fingerprint_reset_nonce,
      issues,
      checked_at_ms,
      message,
    };

    let mut aligned_changed = false;
    {
      let mut locked = self.inner.lock().await;
      if let Some(cur) = locked
        .store
        .accounts
        .iter_mut()
        .find(|a| a.provider_id == provider_id && a.uuid == uuid)
      {
        cur.exit_ip = exit_ip;
        cur.exit_region = exit_region;
        cur.exit_checked_at_ms = Some(checked_at_ms);
        cur.exit_latency_ms = latency_ms;
        cur.exit_protocol = Some(report.protocol.clone());
        if auto_align && exit_ok && !report.leak_detected {
          aligned_changed = cur.timezone != timezone || cur.locale != locale;
          cur.timezone = timezone;
          cur.locale = locale;
          cur.proxy_mode = Some(mode);
        }
      }
    }
    let mut snapshot = self.persist_and_emit(app).await;
    #[cfg(desktop)]
    if aligned_changed {
      if let Some(rebuilt) = self
        .rebuild_desktop_account_webview(app, &provider_id, &uuid)
        .await?
      {
        snapshot = rebuilt;
      }
    }
    Ok(AccountEnvironmentResponse { snapshot, report })
  }

  pub async fn reset_account_fingerprint(
    self: &Arc<Self>,
    app: &AppHandle,
    raw_provider: &str,
    raw_uuid: &str,
  ) -> Result<ManagerSnapshot, String> {
    let provider_id =
      ProviderId::parse(raw_provider).ok_or_else(|| "无效的服务标识".to_string())?;
    let uuid = normalize_uuid(raw_uuid).ok_or_else(|| "无效的账号 UUID".to_string())?;
    {
      let mut locked = self.inner.lock().await;
      let cur = locked
        .store
        .accounts
        .iter_mut()
        .find(|a| a.provider_id == provider_id && a.uuid == uuid)
        .ok_or_else(|| "未找到匹配的账号记录".to_string())?;
      let prev = cur.fingerprint_reset_nonce.unwrap_or(0);
      cur.fingerprint_reset_nonce = Some(now_ms().max(prev.saturating_add(1)));
    }
    self.mark_store_dirty();
    let base_snapshot = self.persist_and_emit(app).await;
    #[cfg(desktop)]
    if let Some(rebuilt) = self
      .rebuild_desktop_account_webview(app, &provider_id, &uuid)
      .await?
    {
      return Ok(rebuilt);
    }
    Ok(base_snapshot)
  }

  /// 环境开关 / 指纹重置后关闭暖池中的旧 WebView；若该账号正在前台则按最新注入脚本重建。
  #[cfg(desktop)]
  async fn rebuild_desktop_account_webview(
    self: &Arc<Self>,
    app: &AppHandle,
    provider_id: &ProviderId,
    uuid: &str,
  ) -> Result<Option<ManagerSnapshot>, String> {
    let key = AccountKey {
      provider_id: provider_id.clone(),
      uuid: uuid.to_string(),
    };
    let mut locked = self.inner.lock().await;
    let Some(account) = locked
      .store
      .accounts
      .iter()
      .find(|a| a.provider_id == *provider_id && a.uuid == uuid)
      .cloned()
    else {
      return Ok(None);
    };
    if Self::uses_native_direct_stage(&account) {
      return Ok(None);
    }
    if let Some(entry) = locked.warm_pool.remove(&key) {
      Self::close_warm_entry(app, entry);
    }
    let was_active = locked
      .active_slot
      .as_ref()
      .is_some_and(|slot| slot.account_key == key);
    if was_active && account.auth_state == AuthState::Authenticated {
      let next_seq = self.current_seq.fetch_add(1, Ordering::SeqCst) + 1;
      self.hide_foreground_slot(app, next_seq, &mut locked).await;
      locked.notice = None;
      let app_data_dir = locked.app_data_dir.clone();
      let view_instance_id = self.view_counter.fetch_add(1, Ordering::SeqCst);
      drop(locked);
      let snap = self
        .open_desktop_session(app, account, app_data_dir, next_seq, view_instance_id, false)
        .await?;
      return Ok(Some(snap));
    }
    Self::apply_desktop_layout_locked(app, &locked);
    Ok(None)
  }

  pub async fn apply_account_environment_alignment(
    self: &Arc<Self>,
    app: &AppHandle,
    raw_provider: &str,
    raw_uuid: &str,
  ) -> Result<ManagerSnapshot, String> {
    let provider_id =
      ProviderId::parse(raw_provider).ok_or_else(|| "无效的服务标识".to_string())?;
    let uuid = normalize_uuid(raw_uuid).ok_or_else(|| "无效的账号 UUID".to_string())?;
    let (account, effective) = {
      let locked = self.inner.lock().await;
      let account = locked
        .store
        .accounts
        .iter()
        .find(|a| a.provider_id == provider_id && a.uuid == uuid)
        .cloned()
        .ok_or_else(|| "未找到匹配的账号记录".to_string())?;
      let effective = Self::resolve_account_effective_proxy_strict(&locked.store, &account)
        .map_err(|e| redact_proxy_credentials_in_text(&e))?;
      (account, effective)
    };
    let stale = account
      .exit_checked_at_ms
      .is_none_or(|t| now_ms().saturating_sub(t) > ALIGN_REGION_TTL_MS);
    let mut region = account.exit_region.clone();
    if region.is_none() || stale {
      let proxy_str = effective.as_ref().map(|u| u.to_string()).unwrap_or_default();
      if let Some((_ip, loc)) = platform::probe_proxy_exit_ip(&proxy_str).await {
        region = loc;
      }
    }
    let (tz, loc) = account_env::alignment_for_region(region.as_deref())
      .ok_or_else(|| "未能识别出口地区对应时区，请先点击「重新检测」".to_string())?;
    let mut changed = false;
    {
      let mut locked = self.inner.lock().await;
      if let Some(cur) = locked
        .store
        .accounts
        .iter_mut()
        .find(|a| a.provider_id == provider_id && a.uuid == uuid)
      {
        changed = cur.timezone.as_deref() != Some(tz.to_string().as_str())
          || cur.locale.as_deref() != Some(loc.to_string().as_str());
        cur.timezone = Some(tz.to_string());
        cur.locale = Some(loc.to_string());
        if region.is_some() {
          cur.exit_region = region;
        }
      }
    }
    self.mark_store_dirty();
    let mut snapshot = self.persist_and_emit(app).await;
    #[cfg(desktop)]
    if changed {
      if let Some(rebuilt) = self
        .rebuild_desktop_account_webview(app, &provider_id, &uuid)
        .await?
      {
        snapshot = rebuilt;
      }
    }
    Ok(snapshot)
  }

  /// 并行探测代理出口与本机直连出口，缩短切号前校验耗时。
  /// 代理先返回失败（None 或内网/保留 IP）时立即提前返回，不再等待直连超时。
  pub(super) async fn probe_exit_pair_with<F, Fut>(
    proxy_str: String,
    probe: F,
  ) -> (Option<(String, Option<String>)>, Option<(String, Option<String>)>)
  where
    F: Fn(String) -> Fut,
    Fut: std::future::Future<Output = Option<(String, Option<String>)>>,
  {
    let mut proxy_fut = std::pin::pin!(probe(proxy_str));
    let mut direct_fut = std::pin::pin!(probe(String::new()));
    tokio::select! {
      proxy = &mut proxy_fut => {
        if proxy
          .as_ref()
          .is_none_or(|(ip, _)| account_env::is_private_or_local_ip(ip))
        {
          return (proxy, None);
        }
        let direct = direct_fut.await;
        (proxy, direct)
      }
      direct = &mut direct_fut => {
        let proxy = proxy_fut.await;
        (proxy, direct)
      }
    }
  }

  /// 命中未过期直连 IP 缓存时只探测代理出口；未命中时并发探测两者。
  pub(super) async fn probe_exit_guard_pair_with_cache<F, Fut>(
    proxy_str: String,
    cached_direct_ip: Option<String>,
    probe: F,
  ) -> (Option<(String, Option<String>)>, Option<(String, Option<String>)>)
  where
    F: Fn(String) -> Fut,
    Fut: std::future::Future<Output = Option<(String, Option<String>)>>,
  {
    if let Some(ip) = cached_direct_ip {
      let proxy = probe(proxy_str).await;
      return (proxy, Some((ip, None)));
    }
    Self::probe_exit_pair_with(proxy_str, probe).await
  }

  /// 保持既有安全边界：无法连通 / 内网地址 / 与直连出口相同均阻断。
  pub(super) fn evaluate_proxy_exit_guard_probes(
    proxy_probe: Option<(String, Option<String>)>,
    direct_probe: Option<(String, Option<String>)>,
  ) -> Result<(), String> {
    let remedy = "请前往「线路管理」定位该账号，检查节点是否可用并「测速查 IP」；若使用本地 Clash 配置，请先覆盖更新为最新配置，或切换为系统网络后重试";
    let Some((exit_ip, _loc)) = proxy_probe else {
      return Err(format!("出口校验未通过：代理线路无法连通或未获取到出口 IP。{remedy}"));
    };
    if account_env::is_private_or_local_ip(&exit_ip) {
      return Err(format!(
        "出口校验未通过：代理出口为内网/保留地址（{exit_ip}），疑似未走代理。{remedy}"
      ));
    }
    if let Some((direct_ip, _)) = direct_probe {
      if direct_ip == exit_ip {
        return Err(format!(
          "出口校验未通过：代理出口与本机直连出口相同（{exit_ip}，存在 IP 泄漏）。{remedy}"
        ));
      }
    }
    Ok(())
  }

  /// 切号前真实出口校验：代理账号必须能探测到公网出口，且不能与本机直连出口相同。
  /// 成功结果按路由指纹缓存 10 分钟；失败 / 泄漏立即阻断并返回修复动作提示。
  pub(super) async fn ensure_proxy_exit_guard(
    self: &Arc<Self>,
    key: &AccountKey,
  ) -> Result<(), String> {
    let (mode, proxy_str, pool_id, node_id, via_relay) = {
      let locked = self.inner.lock().await;
      let Some(acc) = locked
        .store
        .accounts
        .iter()
        .find(|a| a.provider_id == key.provider_id && a.uuid == key.uuid)
        .cloned()
      else {
        return Ok(());
      };
      let mode = account_proxy_mode(&acc);
      if mode == PROXY_MODE_SYSTEM {
        return Ok(());
      }
      let effective = match Self::resolve_account_effective_proxy_strict(&locked.store, &acc) {
        Ok(Some(url)) => url,
        Ok(None) => return Ok(()),
        Err(err) => {
          return Err(format!(
            "出口校验未通过：{}。请前往「线路管理」定位该账号，重新配置可用节点/代理并测速通过后重试。",
            redact_proxy_credentials_in_text(&err)
          ));
        }
      };
      (
        mode,
        effective.to_string(),
        acc.proxy_pool_id.clone().unwrap_or_default(),
        acc.proxy_pool_node_id.clone().unwrap_or_default(),
        acc.proxy_via_relay,
      )
    };
    let fp = account_env::proxy_config_fingerprint(
      key.provider_id.as_str(),
      &key.uuid,
      &mode,
      if pool_id.is_empty() { proxy_str.as_str() } else { "" },
      &pool_id,
      &node_id,
      via_relay,
    );
    let cache_key = format!("{}:{}:{fp}", key.provider_id.as_str(), key.uuid);
    let now = now_ms();
    if let Ok(map) = exit_guard_cache().lock() {
      if let Some(until) = map.get(&cache_key) {
        if *until >= now {
          return Ok(());
        }
      }
    }
    let cached_direct_ip = cached_direct_exit_ip_at(now);
    let had_direct_cache = cached_direct_ip.is_some();
    let (proxy_probe, direct_probe) = Self::probe_exit_guard_pair_with_cache(
      proxy_str.clone(),
      cached_direct_ip,
      |addr| async move { platform::probe_proxy_exit_ip(&addr).await },
    )
    .await;
    if !had_direct_cache {
      if let Some((ip, _)) = &direct_probe {
        cache_direct_exit_ip_at(ip.clone(), now_ms());
      }
    }
    Self::evaluate_proxy_exit_guard_probes(proxy_probe, direct_probe)?;
    if let Ok(mut map) = exit_guard_cache().lock() {
      map.insert(cache_key, now.saturating_add(EXIT_GUARD_TTL_MS));
    }
    Ok(())
  }
}

#[cfg(test)]
mod pool_remap_tests {
  use super::*;
  use serde_json::json;

  fn node(id: &str, name: &str, server: &str) -> SubscriptionNode {
    SubscriptionNode {
      id: id.to_string(),
      name: name.to_string(),
      protocol: "vless".to_string(),
      server: server.to_string(),
      port: 443,
      outbound: json!({}),
      enabled: true,
      unsupported: None,
    }
  }

  fn pool(id: &str, nodes: Vec<SubscriptionNode>) -> ProxyPool {
    ProxyPool {
      id: id.to_string(),
      name: "测试池".to_string(),
      proxies: Vec::new(),
      timezone: None,
      subscription_url: None,
      node_filter: None,
      subscription_nodes: nodes,
      subscription_updated_at_ms: None,
      bypass_tun: true,
      dynamic_rotating: false,
      ipv6_enabled: false,
      updated_at_ms: 0,
    }
  }

  #[test]
  fn remap_pool_node_ids_matches_by_name_when_server_domain_changes() {
    let old = pool(
      "p1",
      vec![
        node("old-jp", "日本|01", "old.example.com"),
        node("same-hk", "香港|01", "hk.example.com"),
      ],
    );
    let new = pool(
      "p1",
      vec![
        node("new-jp", "日本|01", "new.example.com"),
        node("same-hk", "香港|01", "hk.example.com"),
      ],
    );
    let remap = remap_pool_node_ids(&old, &new);
    assert_eq!(remap.get("old-jp").map(String::as_str), Some("new-jp"));
    assert!(!remap.contains_key("same-hk"));
  }

  #[test]
  fn remap_pool_node_ids_ignores_disabled_or_missing_new_nodes() {
    let old = pool("p1", vec![node("old-jp", "日本|01", "old.example.com")]);
    let mut new_node = node("new-jp", "日本|01", "new.example.com");
    new_node.enabled = false;
    let new = pool("p1", vec![new_node]);
    assert!(remap_pool_node_ids(&old, &new).is_empty());
    let empty = pool("p1", Vec::new());
    assert!(remap_pool_node_ids(&old, &empty).is_empty());
  }
  #[test]
  fn direct_exit_ip_cache_respects_ttl_and_invalidation() {
    invalidate_direct_exit_ip_cache();
    assert_eq!(cached_direct_exit_ip_at(1_000), None);
    cache_direct_exit_ip_at("203.0.113.9".to_string(), 1_000);
    assert_eq!(cached_direct_exit_ip_at(1_000).as_deref(), Some("203.0.113.9"));
    assert_eq!(
      cached_direct_exit_ip_at(1_000 + DIRECT_EXIT_IP_CACHE_TTL_MS - 1).as_deref(),
      Some("203.0.113.9")
    );
    assert_eq!(cached_direct_exit_ip_at(1_000 + DIRECT_EXIT_IP_CACHE_TTL_MS), None);
    // The expired read clears the stale value.
    assert_eq!(cached_direct_exit_ip_at(1_000 + DIRECT_EXIT_IP_CACHE_TTL_MS + 1), None);
    cache_direct_exit_ip_at("203.0.113.10".to_string(), 2_000);
    invalidate_direct_exit_ip_cache();
    assert_eq!(cached_direct_exit_ip_at(2_000), None);
  }

  #[tokio::test]
  async fn cached_direct_probe_only_queries_proxy_and_still_blocks_leaks() {
    use std::sync::{Arc, Mutex};
    let calls = Arc::new(Mutex::new(Vec::<String>::new()));
    let calls_for_probe = Arc::clone(&calls);
    let (proxy, direct) = SessionManager::probe_exit_guard_pair_with_cache(
      "http://127.0.0.1:7890".to_string(),
      Some("198.51.100.7".to_string()),
      move |addr| {
        let calls = Arc::clone(&calls_for_probe);
        async move {
          calls.lock().unwrap().push(addr);
          Some(("1.1.1.1".to_string(), Some("US".to_string())))
        }
      },
    )
    .await;
    assert_eq!(
      calls.lock().unwrap().as_slice(),
      &["http://127.0.0.1:7890".to_string()],
      "cache hit must only probe the proxy exit"
    );
    assert_eq!(proxy.as_ref().map(|p| p.0.as_str()), Some("1.1.1.1"));
    assert_eq!(direct.as_ref().map(|p| p.0.as_str()), Some("198.51.100.7"));
    assert!(SessionManager::evaluate_proxy_exit_guard_probes(proxy.clone(), direct).is_ok());

    // Cached direct IP still participates in leak blocking.
    let leaked = SessionManager::evaluate_proxy_exit_guard_probes(
      Some(("198.51.100.7".to_string(), None)),
      Some(("198.51.100.7".to_string(), None)),
    )
    .unwrap_err();
    assert!(leaked.contains("IP 泄漏"));
    let unreachable = SessionManager::evaluate_proxy_exit_guard_probes(
      None,
      Some(("198.51.100.7".to_string(), None)),
    )
    .unwrap_err();
    assert!(unreachable.contains("无法连通"));
  }

  #[tokio::test]
  async fn proxy_probe_failure_aborts_without_waiting_for_direct_timeout() {
    use std::time::Duration;
    let failed_proxy = tokio::time::timeout(
      Duration::from_millis(250),
      SessionManager::probe_exit_pair_with(
        "http://127.0.0.1:7890".to_string(),
        |addr| async move {
          if addr.is_empty() {
            tokio::time::sleep(Duration::from_secs(5)).await;
            Some(("198.51.100.7".to_string(), None))
          } else {
            None
          }
        },
      ),
    )
    .await
    .expect("proxy failure must abort the direct probe early");
    assert_eq!(failed_proxy, (None, None));

    let private_proxy = tokio::time::timeout(
      Duration::from_millis(250),
      SessionManager::probe_exit_pair_with(
        "http://127.0.0.1:7890".to_string(),
        |addr| async move {
          if addr.is_empty() {
            tokio::time::sleep(Duration::from_secs(5)).await;
            Some(("198.51.100.7".to_string(), None))
          } else {
            Some(("10.0.0.8".to_string(), None))
          }
        },
      ),
    )
    .await
    .expect("private proxy exit must abort the direct probe early");
    assert_eq!(private_proxy.0.as_ref().map(|p| p.0.as_str()), Some("10.0.0.8"));
    assert_eq!(private_proxy.1, None);
  }
}
