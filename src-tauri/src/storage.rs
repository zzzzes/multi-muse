use crate::providers::ProviderId;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::borrow::Cow;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs::{self, File};
use std::hash::{Hash, Hasher};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};
use uuid::Uuid;

pub const STORE_VERSION: u32 = 2;

fn default_true() -> bool {
  true
}

fn default_relay_hops() -> u8 {
  2
}

fn default_silent_sync_interval_mins() -> u16 {
  15
}

fn default_webdav_filename() -> String {
  "maam-sync.maam".to_string()
}

fn default_auto_push_interval_mins() -> u16 {
  10
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CloudSyncProvider {
  #[default]
  Webdav,
  Http,
  Cloudflare,
  GithubGist,
  SelfHosted,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WebDavConfig {
  #[serde(default)]
  pub provider: CloudSyncProvider,
  #[serde(default)]
  pub url: String,
  #[serde(default)]
  pub username: String,
  #[serde(default)]
  pub password: String,
  #[serde(default = "default_webdav_filename")]
  pub filename: String,
  #[serde(default)]
  pub auth_header_name: String,
  #[serde(default)]
  pub auth_token: String,
  #[serde(default)]
  pub gist_id: String,
  #[serde(default)]
  pub slot_id: String,
  #[serde(default)]
  pub sync_device_id: String,
  #[serde(default)]
  pub sync_events_cursor: u64,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub sync_failed_event_seq: Option<u64>,
  #[serde(default = "default_true")]
  pub sync_realtime_enabled: bool,
  #[serde(default)]
  pub auto_sync_enabled: bool,
  #[serde(default = "default_true")]
  pub auto_pull_on_startup: bool,
  #[serde(default = "default_true")]
  pub auto_push_on_auth: bool,
  #[serde(default = "default_true")]
  pub auto_pull_on_resume: bool,
  #[serde(default = "default_auto_push_interval_mins")]
  pub auto_push_interval_mins: u16,
  #[serde(default)]
  pub auto_include_proxy: bool,
  #[serde(default)]
  pub sync_passphrase: String,
  #[serde(default)]
  pub last_sync_at_ms: u64,
  #[serde(default)]
  pub last_remote_exported_at_ms: u64,
  #[serde(default)]
  pub last_remote_snapshot_revision: Option<u64>,
  #[serde(default)]
  pub last_sync_status: String,
}

impl Default for WebDavConfig {
  fn default() -> Self {
    Self {
      provider: CloudSyncProvider::Webdav,
      url: String::new(),
      username: String::new(),
      password: String::new(),
      filename: default_webdav_filename(),
      auth_header_name: String::new(),
      auth_token: String::new(),
      gist_id: String::new(),
      slot_id: "default".to_string(),
      sync_device_id: String::new(),
      sync_events_cursor: 0,
      sync_failed_event_seq: None,
      sync_realtime_enabled: true,
      auto_sync_enabled: false,
      auto_pull_on_startup: true,
      auto_push_on_auth: true,
      auto_pull_on_resume: true,
      auto_push_interval_mins: default_auto_push_interval_mins(),
      auto_include_proxy: false,
      sync_passphrase: String::new(),
      last_sync_at_ms: 0,
      last_remote_exported_at_ms: 0,
      last_remote_snapshot_revision: None,
      last_sync_status: String::new(),
    }
  }
}

pub fn default_global_shortcut() -> String {
  #[cfg(target_os = "macos")]
  {
    "CommandOrControl+Shift+M".to_string()
  }
  #[cfg(not(target_os = "macos"))]
  {
    "CommandOrControl+Shift+M".to_string()
  }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RelayProxyConfig {
  #[serde(default)]
  pub enabled: bool,
  #[serde(default)]
  pub pool_id: Option<String>,
  #[serde(default)]
  pub node_id: Option<String>,
  #[serde(default)]
  pub manual_url: Option<String>,
  #[serde(default = "default_true")]
  pub bypass_tun: bool,
}

impl Default for RelayProxyConfig {
  fn default() -> Self {
    Self {
      enabled: false,
      pool_id: None,
      node_id: None,
      manual_url: None,
      bypass_tun: true,
    }
  }
}

pub const VALID_REPLY_SOUND_PRESETS: &[&str] = &["crystal", "pop", "marimba", "piano"];

pub fn normalize_reply_sound_preset(raw: &str) -> String {
  let normalized = raw.trim().to_ascii_lowercase();
  if VALID_REPLY_SOUND_PRESETS.contains(&normalized.as_str()) {
    normalized
  } else {
    "crystal".to_string()
  }
}

fn default_reply_sound_preset() -> String {
  "crystal".to_string()
}

pub const MIN_UI_ZOOM_PERCENT: u16 = 70;
pub const MAX_UI_ZOOM_PERCENT: u16 = 150;
pub const MIN_WARM_DESKTOP_VIEWS: u8 = 1;
pub const MAX_WARM_DESKTOP_VIEWS_LIMIT: u8 = 24;
pub const DEFAULT_WARM_DESKTOP_VIEWS: u8 = 6;
pub const DEFAULT_IDLE_RECLAIM_MINS: u16 = 30;
pub const MAX_IDLE_RECLAIM_MINS: u16 = 180;
pub const VALID_MEMORY_PRESSURE_POLICIES: &[&str] = &["critical_only", "auto", "off"];
pub const DEFAULT_MEMORY_PRESSURE_POLICY: &str = "critical_only";

pub fn normalize_memory_pressure_policy(raw: &str) -> String {
  let normalized = raw.trim().to_ascii_lowercase();
  if VALID_MEMORY_PRESSURE_POLICIES.contains(&normalized.as_str()) {
    normalized
  } else {
    String::from(DEFAULT_MEMORY_PRESSURE_POLICY)
  }
}

pub fn normalize_max_warm_desktop_views(raw: u8) -> u8 {
  raw.clamp(MIN_WARM_DESKTOP_VIEWS, MAX_WARM_DESKTOP_VIEWS_LIMIT)
}

pub fn normalize_idle_reclaim_mins(raw: u16) -> u16 {
  raw.min(MAX_IDLE_RECLAIM_MINS)
}

fn default_max_warm_desktop_views() -> u8 {
  DEFAULT_WARM_DESKTOP_VIEWS
}

fn default_idle_reclaim_mins() -> u16 {
  DEFAULT_IDLE_RECLAIM_MINS
}

fn default_memory_pressure_policy() -> String {
  String::from(DEFAULT_MEMORY_PRESSURE_POLICY)
}

fn default_low_quota_alert_threshold_pct() -> u8 {
  10
}

fn default_builtin_browser_proxy_mode() -> String {
  "system".to_string()
}

pub const DEFAULT_MUSE_PLUGIN_LOCAL_PORT: u16 = 17892;

fn default_muse_plugin_relay_mode() -> String {
  "native_muse".to_string()
}

fn default_muse_plugin_local_port() -> u16 {
  DEFAULT_MUSE_PLUGIN_LOCAL_PORT
}

pub fn is_valid_muse_plugin_secret(raw: &str) -> bool {
  let len = raw.len();
  (32..=160).contains(&len)
    && raw
      .bytes()
      .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

pub fn normalize_muse_plugin_relay_mode(_raw: &str) -> String {
  "native_muse".to_string()
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MuseBrowserPluginConfig {
  #[serde(default = "default_true")]
  pub enabled: bool,
  #[serde(default)]
  pub read_only: bool,
  #[serde(default = "default_true")]
  pub allow_all_muse_background: bool,
  #[serde(default = "default_muse_plugin_relay_mode")]
  pub relay_mode: String,
  #[serde(default)]
  pub custom_relay_url: String,
  #[serde(default)]
  pub device_key: String,
  #[serde(default)]
  pub muse_key: String,
  #[serde(default = "default_muse_plugin_local_port")]
  pub local_port: u16,
  #[serde(default)]
  pub public_mcp_url: String,
  #[serde(default)]
  pub auto_start_tunnel: bool,
  #[serde(default)]
  pub user_configured: bool,
  #[serde(default)]
  pub bound_muse_uuids: Vec<String>,
}

impl Default for MuseBrowserPluginConfig {
  fn default() -> Self {
    Self {
      enabled: true,
      read_only: false,
      allow_all_muse_background: true,
      relay_mode: default_muse_plugin_relay_mode(),
      custom_relay_url: String::new(),
      device_key: String::new(),
      muse_key: String::new(),
      local_port: default_muse_plugin_local_port(),
      public_mcp_url: String::new(),
      auto_start_tunnel: false,
      user_configured: false,
      bound_muse_uuids: Vec::new(),
    }
  }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BuiltinBrowserBookmark {
  pub id: String,
  pub title: String,
  pub url: String,
}

pub fn normalize_ui_zoom_percent(raw: u16) -> u16 {
  raw.clamp(MIN_UI_ZOOM_PERCENT, MAX_UI_ZOOM_PERCENT)
}

fn default_ui_zoom_percent() -> u16 {
  100
}

fn default_reply_sound_volume() -> u8 {
  85
}

pub const DEFAULT_BROWSER_BRIDGE_PORT: u16 = 17895;
pub const DEFAULT_BROWSER_BRIDGE_MAX_STEPS: u8 = 12;

fn default_browser_bridge_port() -> u16 {
  DEFAULT_BROWSER_BRIDGE_PORT
}

fn default_browser_bridge_max_steps() -> u8 {
  DEFAULT_BROWSER_BRIDGE_MAX_STEPS
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserBridgeConfig {
  #[serde(default)]
  pub enabled: bool,
  #[serde(default = "default_browser_bridge_port")]
  pub port: u16,
  #[serde(default)]
  pub token: String,
  #[serde(default = "default_browser_bridge_max_steps")]
  pub max_agent_steps: u8,
  #[serde(default = "default_true")]
  pub require_approval_for_sensitive: bool,
}

impl Default for BrowserBridgeConfig {
  fn default() -> Self {
    Self {
      enabled: false,
      port: DEFAULT_BROWSER_BRIDGE_PORT,
      token: String::new(),
      max_agent_steps: DEFAULT_BROWSER_BRIDGE_MAX_STEPS,
      require_approval_for_sensitive: true,
    }
  }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserBridgeStatus {
  pub supported: bool,
  pub enabled: bool,
  pub running: bool,
  pub port: u16,
  pub connected_clients: usize,
  pub last_error: Option<String>,
  pub extension_dir: Option<String>,
}

pub const DEFAULT_WECHAT_ILINK_BASE_URL: &str = "https://ilinkai.weixin.qq.com";

fn default_wechat_ilink_base_url() -> String {
  DEFAULT_WECHAT_ILINK_BASE_URL.to_string()
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ImChannelKind {
  WechatIlink,
  QqBot,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ImChannelTargetKind {
  #[default]
  Group,
  Direct,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ImChannelReplyMode {
  #[default]
  Summary,
  All,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImChannelConfig {
  pub id: String,
  pub name: String,
  pub kind: ImChannelKind,
  #[serde(default)]
  pub enabled: bool,
  #[serde(default)]
  pub target_kind: ImChannelTargetKind,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub target_group_id: Option<String>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub target_account: Option<AccountKey>,
  #[serde(default)]
  pub reply_mode: ImChannelReplyMode,
  #[serde(default)]
  pub allow_all_senders: bool,
  #[serde(default)]
  pub allowed_senders: Vec<String>,
  #[serde(default = "default_wechat_ilink_base_url")]
  pub wechat_base_url: String,
  #[serde(default)]
  pub wechat_bot_token: String,
  #[serde(default)]
  pub wechat_bot_id: String,
  #[serde(default)]
  pub wechat_user_id: String,
  #[serde(default)]
  pub wechat_updates_buf: String,
  #[serde(default)]
  pub qq_app_id: String,
  #[serde(default)]
  pub qq_client_secret: String,
  #[serde(default)]
  pub qq_sandbox: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImChannelRuntimeStatus {
  pub id: String,
  pub running: bool,
  pub connected: bool,
  pub state_label: String,
  pub last_error: Option<String>,
  pub last_inbound_at_ms: Option<u64>,
  pub last_sender_id: Option<String>,
  pub handled_count: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImWechatQrStartResult {
  pub qrcode: String,
  pub qr_svg_data_url: String,
  pub qrcode_url: String,
  pub base_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImWechatQrPollResult {
  pub status: String,
  pub bot_token: Option<String>,
  pub bot_id: Option<String>,
  pub user_id: Option<String>,
  pub base_url: Option<String>,
  pub message: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
  #[serde(default = "default_true")]
  pub minimize_to_tray: bool,
  #[serde(default = "default_global_shortcut")]
  pub global_shortcut: String,
  #[serde(default = "default_ui_zoom_percent")]
  pub ui_zoom_percent: u16,
  #[serde(default)]
  pub auto_approve: bool,
  /// 同代理隔离默认开启：同一代理出口的账号不再共享常驻暖池连接。
  #[serde(default = "default_true")]
  pub isolate_same_proxy_keep_alive: bool,
  #[serde(default = "default_max_warm_desktop_views")]
  pub max_warm_desktop_views: u8,
  #[serde(default = "default_idle_reclaim_mins")]
  pub idle_reclaim_mins: u16,
  #[serde(default = "default_memory_pressure_policy")]
  pub memory_pressure_policy: String,
  #[serde(default = "default_silent_sync_interval_mins")]
  pub silent_sync_interval_mins: u16,
  #[serde(default = "default_true")]
  pub enable_protocol_transport: bool,
  #[serde(default = "default_true")]
  pub reply_notification_enabled: bool,
  #[serde(default = "default_true")]
  pub reply_sound_enabled: bool,
  #[serde(default = "default_reply_sound_preset")]
  pub reply_sound_preset: String,
  #[serde(default = "default_reply_sound_volume")]
  pub reply_sound_volume: u8,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub reply_sound_custom_name: Option<String>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub reply_sound_custom_data_url: Option<String>,
  #[serde(default)]
  pub notify_only_when_background: bool,
  #[serde(default)]
  pub ai_note_access_enabled: bool,
  #[serde(default = "default_low_quota_alert_threshold_pct")]
  pub low_quota_alert_threshold_pct: u8,
  #[serde(default = "default_true")]
  pub auto_failover_enabled: bool,
  #[serde(default = "default_true")]
  pub persistent_keep_alive_enabled: bool,
  #[serde(default)]
  pub relay_proxy: RelayProxyConfig,
  #[serde(default)]
  pub webdav: WebDavConfig,
  #[serde(default)]
  pub browser_bridge: BrowserBridgeConfig,
  #[serde(default)]
  pub im_channels: Vec<ImChannelConfig>,
  #[serde(default = "default_builtin_browser_proxy_mode")]
  pub builtin_browser_proxy_mode: String,
  #[serde(default)]
  pub builtin_browser_bookmarks: Vec<BuiltinBrowserBookmark>,
  #[serde(default)]
  pub muse_browser_plugin: MuseBrowserPluginConfig,
}

impl Default for AppSettings {
  fn default() -> Self {
    Self {
      minimize_to_tray: true,
      global_shortcut: default_global_shortcut(),
      ui_zoom_percent: default_ui_zoom_percent(),
      auto_approve: false,
      isolate_same_proxy_keep_alive: true,
      max_warm_desktop_views: default_max_warm_desktop_views(),
      idle_reclaim_mins: default_idle_reclaim_mins(),
      memory_pressure_policy: default_memory_pressure_policy(),
      silent_sync_interval_mins: default_silent_sync_interval_mins(),
      enable_protocol_transport: true,
      reply_notification_enabled: true,
      reply_sound_enabled: true,
      reply_sound_preset: default_reply_sound_preset(),
      reply_sound_volume: default_reply_sound_volume(),
      reply_sound_custom_name: None,
      reply_sound_custom_data_url: None,
      notify_only_when_background: false,
      ai_note_access_enabled: false,
      low_quota_alert_threshold_pct: default_low_quota_alert_threshold_pct(),
      auto_failover_enabled: true,
      persistent_keep_alive_enabled: true,
      relay_proxy: RelayProxyConfig::default(),
      webdav: WebDavConfig::default(),
      browser_bridge: BrowserBridgeConfig::default(),
      im_channels: Vec::new(),
      builtin_browser_proxy_mode: default_builtin_browser_proxy_mode(),
      builtin_browser_bookmarks: Vec::new(),
      muse_browser_plugin: MuseBrowserPluginConfig::default(),
    }
  }
}

#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountKey {
  pub provider_id: ProviderId,
  pub uuid: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct QuotaDetail {
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub observed_at_ms: Option<u64>,
  #[serde(default)]
  pub plan_label: String,
  #[serde(default)]
  pub plan_value: String,
  #[serde(default)]
  pub plan_subtext: Option<String>,
  #[serde(default)]
  pub plan_used_percent: Option<u8>,
  #[serde(default)]
  pub extra_label: Option<String>,
  #[serde(default)]
  pub extra_value: Option<String>,
  #[serde(default)]
  pub extra_subtext: Option<String>,
  #[serde(default)]
  pub extra_used_percent: Option<u8>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum AuthState {
  #[default]
  Unknown,
  Authenticated,
  LoggedOut,
}

fn default_sub_node_enabled() -> bool {
  true
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SubscriptionNode {
  pub id: String,
  pub name: String,
  pub protocol: String,
  pub server: String,
  pub port: u16,
  pub outbound: serde_json::Value,
  #[serde(default = "default_sub_node_enabled")]
  pub enabled: bool,
  /// 当前双内核（Mihomo / Xray）均无法使用这个节点时的原因。这类节点保留在列表里供查看，
  /// 但不启动、不参与自动选择，测速直接返回这个原因，不再等待超时。
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub unsupported: Option<String>,
}

fn default_proxy_pool_bypass_tun() -> bool {
  true
}

/// 账号级代理模式（显式三选一）：
/// - `pool`：使用代理池节点（可固定池内节点或走动态模板 / 同地区容灾）
/// - `manual`：单独代理（http / https / socks5 + 账密）
/// - `system`：跟随系统网络（直连）
pub const PROXY_MODE_POOL: &str = "pool";
pub const PROXY_MODE_MANUAL: &str = "manual";
pub const PROXY_MODE_SYSTEM: &str = "system";

/// 按显式 `proxyMode` 归一账号代理模式；缺省或与旧字段不自洽时按旧字段推导，
/// 保证旧版 accounts.json（只有 proxyPoolId / proxyUrl）无损迁移。
pub fn normalize_account_proxy_mode(
  raw: Option<&str>,
  proxy_pool_id: Option<&str>,
  proxy_url: Option<&str>,
) -> String {
  let has_pool = proxy_pool_id.is_some_and(|s| !s.trim().is_empty());
  let has_url = proxy_url.is_some_and(|s| !s.trim().is_empty());
  let inferred = if has_pool {
    PROXY_MODE_POOL
  } else if has_url {
    PROXY_MODE_MANUAL
  } else {
    PROXY_MODE_SYSTEM
  };
  match raw.map(|s| s.trim().to_ascii_lowercase()).as_deref() {
    Some(PROXY_MODE_POOL) if has_pool => PROXY_MODE_POOL.to_string(),
    Some(PROXY_MODE_MANUAL) if has_url => PROXY_MODE_MANUAL.to_string(),
    Some(PROXY_MODE_SYSTEM) => PROXY_MODE_SYSTEM.to_string(),
    Some(PROXY_MODE_POOL | PROXY_MODE_MANUAL) => inferred.to_string(),
    _ => inferred.to_string(),
  }
}

/// 侧栏分组名归一：去除控制字符与首尾空白，截断到 16 个字符；空串返回 None。
pub fn normalize_sidebar_group(raw: &str) -> Option<String> {
  let cleaned: String = raw.chars().filter(|ch| !ch.is_control()).collect();
  let taken: String = cleaned.trim().chars().take(16).collect();
  let value = taken.trim();
  if value.is_empty() {
    None
  } else {
    Some(value.to_string())
  }
}

/// 账号标签归一：去空白、去重、截断到 8 个 × 24 字符。
pub fn normalize_account_tags(raw: Vec<String>) -> Vec<String> {
  let mut out = Vec::new();
  for value in raw {
    let tag: String = value.trim().chars().take(24).collect();
    if tag.is_empty() || out.iter().any(|t| t == &tag) {
      continue;
    }
    out.push(tag);
    if out.len() >= 8 {
      break;
    }
  }
  out
}

/// 账号强调色（十六进制 `#rrggbb`）；非法值回退 None。
pub fn normalize_account_color(raw: Option<&str>) -> Option<String> {
  let value = raw?.trim();
  let hex = value.strip_prefix('#')?;
  if hex.len() != 6 || !hex.bytes().all(|b| b.is_ascii_hexdigit()) {
    return None;
  }
  Some(format!("#{}", hex.to_ascii_lowercase()))
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProxyPool {
  pub id: String,
  pub name: String,
  #[serde(default)]
  pub proxies: Vec<String>,
  #[serde(default)]
  pub timezone: Option<String>,
  #[serde(default)]
  pub subscription_url: Option<String>,
  #[serde(default)]
  pub node_filter: Option<String>,
  #[serde(default)]
  pub subscription_nodes: Vec<SubscriptionNode>,
  #[serde(default)]
  pub subscription_updated_at_ms: Option<u64>,
  #[serde(default = "default_proxy_pool_bypass_tun")]
  pub bypass_tun: bool,
  #[serde(default)]
  pub dynamic_rotating: bool,
  /// 池级 IPv6 路由开关：默认关闭（仅 IPv4 出站，防真实 IPv6 泄漏）。
  #[serde(default)]
  pub ipv6_enabled: bool,
  #[serde(default)]
  pub updated_at_ms: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CueAgentProfile {
  pub agent_uid: String,
  pub session_uid: String,
  pub name: String,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub description: Option<String>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub avatar_url: Option<String>,
  #[serde(default)]
  pub is_manus: bool,
  #[serde(default)]
  pub is_custom: bool,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub role_prompt: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountRecord {
  pub provider_id: ProviderId,
  pub uuid: String,
  pub alias: String,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub agent_name: Option<String>,
  pub created_at_ms: u64,
  #[serde(default)]
  pub auto_alias: bool,
  #[serde(default)]
  pub proxy_url: Option<String>,
  #[serde(default)]
  pub proxy_via_relay: bool,
  #[serde(default)]
  pub proxy_pool_id: Option<String>,
  #[serde(default)]
  pub proxy_pool_node_id: Option<String>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub proxy_session_nonce: Option<String>,
  #[serde(default)]
  pub timezone: Option<String>,
  /// 账号语言标签（BCP-47，如 en-US / zh-CN / ja-JP）。设置后对齐 WebView locale、
  /// navigator.language 与原生协议 Accept-Language；未设置时保持系统默认。
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub locale: Option<String>,
  #[serde(default)]
  pub avatar_url: Option<String>,
  /// 用户手动上传并经后端魔数与尺寸校验的自定义头像（仅允许 data:image/{png,jpeg,webp};base64,...），
  /// 独立于站点探测的 avatar_url，不会被网页元数据探测覆盖。
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub custom_avatar: Option<String>,
  #[serde(default)]
  pub quota_text: Option<String>,
  #[serde(default)]
  pub quota_percent: Option<u8>,
  #[serde(default)]
  pub quota_detail: Option<QuotaDetail>,
  #[serde(default)]
  pub auth_state: AuthState,
  #[serde(default)]
  pub auth_updated_at_ms: u64,
  #[serde(default)]
  pub cookie_expires_at_ms: Option<u64>,
  #[serde(default)]
  pub cookie_session_only: bool,
  #[serde(default)]
  pub lightweight_chat: bool,
  #[serde(default)]
  pub keep_ready: bool,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub keep_ready_updated_at_ms: Option<u64>,
  #[serde(default, skip_serializing_if = "Vec::is_empty")]
  pub cue_agents: Vec<CueAgentProfile>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub active_cue_agent_uid: Option<String>,
  /// 显式代理模式：pool / manual / system（旧数据加载时由 proxyPoolId / proxyUrl 推导回写）。
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub proxy_mode: Option<String>,
  #[serde(default, skip_serializing_if = "Vec::is_empty")]
  pub tags: Vec<String>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub color: Option<String>,
  /// 账号默认角色 / 人设提示词：协作群未单独设置本群分工时作为默认角色（原生对话平台如 Dot 同步生效）。
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub default_role: Option<String>,
  /// 侧栏自定义分组名（可选，如「主力工作」「日常聊天」「备用」；None 表示未分组）。
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub sidebar_group: Option<String>,
  /// 随出口地区自动对齐时区 / 语言。
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub proxy_auto_align: Option<bool>,
  /// 代理账号 DNS 经远端代理解析（socks5h / 远端解析语义）。
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub proxy_dns_remote: Option<bool>,
  /// 禁用 IPv6 出站，防止真实 IPv6 绕过代理泄漏。
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub proxy_block_ipv6: Option<bool>,
  /// 带代理账号注入 WebRTC relay-only 防泄漏脚本。
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub webrtc_guard: Option<bool>,
  /// 重置指纹时递增；账号指纹由 uuid + nonce 确定性派生。
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub fingerprint_reset_nonce: Option<u64>,
  /// 最近一次真实出口检测缓存（供账号列表与切号前校验）。
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub exit_ip: Option<String>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub exit_region: Option<String>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub exit_checked_at_ms: Option<u64>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub exit_latency_ms: Option<u64>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub exit_protocol: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConflictItem {
  pub uuid: String,
  pub providers: Vec<ProviderId>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum GroupReplyStatus {
  Queued,
  Sending,
  Streaming,
  WaitingApproval,
  #[default]
  Done,
  NeedsAuth,
  Error,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GroupSharedSkill {
  pub id: String,
  pub name: String,
  #[serde(default)]
  pub description: String,
  #[serde(default)]
  pub content: String,
  #[serde(default = "default_true")]
  pub enabled: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GroupMemberRole {
  pub member: AccountKey,
  #[serde(default)]
  pub role: String,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub cue_agent_uid: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum GroupWorkflowMode {
  #[default]
  Parallel,
  Review,
  A2aRelay,
  Commander,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GroupThreadBinding {
  pub member: AccountKey,
  pub thread_url: String,
  #[serde(default)]
  pub updated_at_ms: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ExternalAgentKind {
  OpenaiApi,
  LocalCli,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExternalAgentRecord {
  pub id: String,
  pub kind: ExternalAgentKind,
  pub name: String,
  #[serde(default)]
  pub base_url: String,
  #[serde(default)]
  pub api_key: String,
  #[serde(default)]
  pub model: String,
  #[serde(default)]
  pub command: String,
  #[serde(default)]
  pub args: Vec<String>,
  #[serde(default)]
  pub workdir: Option<String>,
  #[serde(default)]
  pub created_at_ms: u64,
}

impl ExternalAgentRecord {
  pub fn account_key(&self) -> AccountKey {
    AccountKey {
      provider_id: match self.kind {
        ExternalAgentKind::OpenaiApi => ProviderId::api(),
        ExternalAgentKind::LocalCli => ProviderId::cli(),
      },
      uuid: self.id.clone(),
    }
  }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GroupMediaAttachment {
  pub kind: String,
  pub url: String,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub mime_type: Option<String>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub name: Option<String>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub local_path: Option<String>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub text_preview: Option<String>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub size_bytes: Option<u64>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub sync_blob_sha256: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DirectApprovalOption {
  pub label: String,
  pub decision: String,
  #[serde(default)]
  pub destructive: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DirectApprovalRequest {
  pub provider: String,
  pub approval_id: String,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub conversation_id: Option<String>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub dispatch_id: Option<String>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub display_hint: Option<String>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub message_revision: Option<i64>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub allow_always_scope: Option<String>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub input_mode: Option<String>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub input_placeholder: Option<String>,
  pub summary: String,
  #[serde(default)]
  pub options: Vec<DirectApprovalOption>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AiNoteActionKind {
  Create,
  Append,
  Replace,
  Delete,
  Read,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AiNoteActionStatus {
  Executed,
  PendingApproval,
  Rejected,
  Undone,
  Error,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiNoteActionRecord {
  pub id: String,
  pub kind: AiNoteActionKind,
  pub status: AiNoteActionStatus,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub note_id: Option<String>,
  #[serde(default)]
  pub title: String,
  #[serde(default, skip_serializing_if = "String::is_empty")]
  pub content: String,
  #[serde(default, skip_serializing_if = "Vec::is_empty")]
  pub tags: Vec<String>,
  #[serde(default)]
  pub pinned: Option<bool>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub previous_note: Option<NoteRecord>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub summary: Option<String>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub error: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GroupChatMessage {
  pub id: String,
  pub role: String,
  #[serde(default)]
  pub sender: Option<AccountKey>,
  #[serde(default)]
  pub sender_name: String,
  #[serde(default)]
  pub content: String,
  #[serde(default)]
  pub created_at_ms: u64,
  #[serde(default)]
  pub status: GroupReplyStatus,
  #[serde(default)]
  pub targets: Vec<AccountKey>,
  #[serde(default)]
  pub error: Option<String>,
  #[serde(default)]
  pub stage_label: Option<String>,
  #[serde(default)]
  pub hop_depth: u8,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub auto_routed_channel: Option<String>,
  #[serde(default, skip_serializing_if = "Vec::is_empty")]
  pub media: Vec<GroupMediaAttachment>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub pending_approval: Option<DirectApprovalRequest>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub remote_id: Option<String>,
  #[serde(default, skip_serializing_if = "Vec::is_empty")]
  pub note_actions: Vec<AiNoteActionRecord>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GroupChatRecord {
  pub id: String,
  pub name: String,
  #[serde(default)]
  pub members: Vec<AccountKey>,
  #[serde(default)]
  pub created_at_ms: u64,
  #[serde(default)]
  pub messages: Vec<GroupChatMessage>,
  #[serde(default)]
  pub shared_context: String,
  #[serde(default)]
  pub shared_skills: Vec<GroupSharedSkill>,
  #[serde(default)]
  pub member_roles: Vec<GroupMemberRole>,
  #[serde(default)]
  pub workflow_mode: GroupWorkflowMode,
  #[serde(default = "default_relay_hops")]
  pub max_relay_hops: u8,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub commander: Option<AccountKey>,
  #[serde(default)]
  pub thread_bindings: Vec<GroupThreadBinding>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteRecord {
  pub id: String,
  pub title: String,
  #[serde(default)]
  pub content: String,
  #[serde(default, skip_serializing_if = "Vec::is_empty")]
  pub tags: Vec<String>,
  #[serde(default)]
  pub pinned: bool,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub source_label: Option<String>,
  #[serde(default)]
  pub created_at_ms: u64,
  #[serde(default)]
  pub updated_at_ms: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DirectChatTopic {
  pub id: String,
  pub title: String,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub thread_url: Option<String>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub last_remote_event_id: Option<String>,
  #[serde(default)]
  pub updated_at_ms: u64,
  #[serde(default)]
  pub messages: Vec<GroupChatMessage>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PromptTemplate {
  pub id: String,
  pub shortcut: String,
  pub title: String,
  pub content: String,
}

pub fn default_prompt_templates() -> Vec<PromptTemplate> {
  vec![
    PromptTemplate {
      id: "builtin-sum".to_string(),
      shortcut: "sum".to_string(),
      title: "总结核心要点".to_string(),
      content: "请用条理清晰的分点方式总结以上内容的核心结论、关键数据与待办事项：\n".to_string(),
    },
    PromptTemplate {
      id: "builtin-tr".to_string(),
      shortcut: "tr".to_string(),
      title: "中英专业翻译".to_string(),
      content: "请将以下内容自然准确地翻译为简体中文（如原文已是中文则译为地道英文），保留专业术语：\n".to_string(),
    },
    PromptTemplate {
      id: "builtin-code".to_string(),
      shortcut: "code".to_string(),
      title: "代码审查与优化".to_string(),
      content: "请审查以下代码或报错信息，指出潜在 bug、性能隐患并给出直接可运行的修改方案：\n".to_string(),
    },
    PromptTemplate {
      id: "builtin-polish".to_string(),
      shortcut: "polish".to_string(),
      title: "润色与精简表达".to_string(),
      content: "请在不改变原意的前提下润色以下文案，使表达更简洁、专业且重点突出：\n".to_string(),
    },
  ]
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomProviderRecord {
  pub id: String,
  pub name: String,
  #[serde(default)]
  pub short_name: String,
  pub entry_url: String,
  #[serde(default)]
  pub allowed_hosts: Vec<String>,
  #[serde(default)]
  pub created_at_ms: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CueDirectChatRecord {
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub provider_id: Option<ProviderId>,
  pub account_uuid: String,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub thread_url: Option<String>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub last_remote_event_id: Option<String>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub active_topic_id: Option<String>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub active_topic_title: Option<String>,
  #[serde(default, skip_serializing_if = "Vec::is_empty")]
  pub archived_topics: Vec<DirectChatTopic>,
  #[serde(default)]
  pub messages: Vec<GroupChatMessage>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum ScheduledTaskSchedule {
  Daily {
    #[serde(default)]
    hour: u8,
    #[serde(default)]
    minute: u8,
  },
  Interval {
    #[serde(rename = "everyMins", alias = "every_mins", default)]
    every_mins: u16,
  },
}

impl Default for ScheduledTaskSchedule {
  fn default() -> Self {
    Self::Daily { hour: 9, minute: 0 }
  }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScheduledTaskRecord {
  pub id: String,
  pub title: String,
  pub provider_id: ProviderId,
  pub account_uuid: String,
  #[serde(default)]
  pub prompt: String,
  #[serde(default)]
  pub schedule: ScheduledTaskSchedule,
  #[serde(default = "default_true")]
  pub enabled: bool,
  #[serde(default = "default_true")]
  pub auto_failover_on_limit: bool,
  #[serde(default = "default_true")]
  pub notify_on_finish: bool,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub last_run_at_ms: Option<u64>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub last_status: Option<String>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub last_summary: Option<String>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub monitor_url: Option<String>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub monitor_condition: Option<String>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub last_content_hash: Option<String>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub last_excerpt: Option<String>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub prev_excerpt: Option<String>,
  #[serde(default)]
  pub notify_im_channels: bool,
  #[serde(default)]
  pub created_at_ms: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountUsageSample {
  pub provider_id: ProviderId,
  pub account_uuid: String,
  pub timestamp_ms: u64,
  pub latency_ms: u64,
  pub ok: bool,
  #[serde(default)]
  pub source: String,
}

// Store copies, pending disk writes and UI snapshots share immutable history.
// Each mutable borrow invalidates its version, including edits to an existing message.
// Versions are process-local. Only the original JSON array goes to disk or sync.
#[derive(Debug, Clone)]
pub struct ChatHistory<T> {
  records: Arc<Vec<T>>,
  version: u64,
}

impl<T> ChatHistory<T> {
  fn next_version() -> u64 {
    static NEXT: AtomicU64 = AtomicU64::new(1);
    NEXT.fetch_add(1, Ordering::Relaxed)
  }

  pub fn version(&self) -> String {
    self.version.to_string()
  }
}

impl<T> From<Vec<T>> for ChatHistory<T> {
  fn from(records: Vec<T>) -> Self {
    Self { records: Arc::new(records), version: Self::next_version() }
  }
}

impl<T> Default for ChatHistory<T> {
  fn default() -> Self {
    Vec::new().into()
  }
}

impl<T> std::ops::Deref for ChatHistory<T> {
  type Target = Vec<T>;
  fn deref(&self) -> &Self::Target {
    &self.records
  }
}

impl<T: Clone> std::ops::DerefMut for ChatHistory<T> {
  fn deref_mut(&mut self) -> &mut Self::Target {
    self.version = Self::next_version();
    Arc::make_mut(&mut self.records)
  }
}

impl<'a, T> IntoIterator for &'a ChatHistory<T> {
  type Item = &'a T;
  type IntoIter = std::slice::Iter<'a, T>;
  fn into_iter(self) -> Self::IntoIter {
    self.iter()
  }
}

impl<'a, T: Clone> IntoIterator for &'a mut ChatHistory<T> {
  type Item = &'a mut T;
  type IntoIter = std::slice::IterMut<'a, T>;
  fn into_iter(self) -> Self::IntoIter {
    self.iter_mut()
  }
}

impl<T: Serialize> Serialize for ChatHistory<T> {
  fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
    self.as_slice().serialize(serializer)
  }
}

impl<'de, T: Deserialize<'de>> Deserialize<'de> for ChatHistory<T> {
  fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
    Vec::<T>::deserialize(deserializer).map(Self::from)
  }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountsStoreFile {
  pub version: u32,
  pub accounts: Vec<AccountRecord>,
  pub last_committed: Option<AccountKey>,
  pub pending_cleanup: Vec<AccountKey>,
  #[serde(default)]
  pub pending_login_clear: Vec<AccountKey>,
  #[serde(default)]
  pub group_chats: ChatHistory<GroupChatRecord>,
  #[serde(default)]
  pub external_agents: Vec<ExternalAgentRecord>,
  #[serde(default)]
  pub cue_direct_chats: ChatHistory<CueDirectChatRecord>,
  #[serde(default)]
  pub proxy_pools: Vec<ProxyPool>,
  #[serde(default)]
  pub custom_providers: Vec<CustomProviderRecord>,
  #[serde(default = "default_prompt_templates")]
  pub prompt_templates: Vec<PromptTemplate>,
  #[serde(default)]
  pub notes: Vec<NoteRecord>,
  #[serde(default)]
  pub scheduled_tasks: Vec<ScheduledTaskRecord>,
  #[serde(default)]
  pub usage_metrics: Vec<AccountUsageSample>,
  #[serde(default)]
  pub settings: AppSettings,
}

impl AccountsStoreFile {
  pub(crate) fn finish_imported_logins(&mut self, written: &HashSet<AccountKey>) -> bool {
    let before = self.pending_login_clear.len();
    self.pending_login_clear.retain(|key| !written.contains(key));
    self.pending_login_clear.len() != before
  }

  pub(crate) fn profile_cleanup_pending(&self, key: &AccountKey) -> bool {
    self.pending_cleanup.contains(key) || self.pending_login_clear.contains(key)
  }
}

impl Default for AccountsStoreFile {
  fn default() -> Self {
    Self {
      version: STORE_VERSION,
      accounts: Vec::new(),
      last_committed: None,
      pending_cleanup: Vec::new(),
      pending_login_clear: Vec::new(),
      group_chats: ChatHistory::default(),
      external_agents: Vec::new(),
      cue_direct_chats: ChatHistory::default(),
      proxy_pools: Vec::new(),
      custom_providers: Vec::new(),
      prompt_templates: default_prompt_templates(),
      notes: Vec::new(),
      scheduled_tasks: Vec::new(),
      usage_metrics: Vec::new(),
      settings: AppSettings::default(),
    }
  }
}

pub struct LoadedAccountsStore {
  pub store: AccountsStoreFile,
  pub conflicts: Vec<ConflictItem>,
  pub startup_notice: Option<String>,
}

pub fn now_ms() -> u64 {
  SystemTime::now()
    .duration_since(UNIX_EPOCH)
    .map(|d| d.as_millis() as u64)
    .unwrap_or(0)
}

pub fn normalize_uuid(raw: &str) -> Option<String> {
  Uuid::parse_str(raw.trim()).ok().map(|u| u.hyphenated().to_string())
}

pub fn parse_cue_role_uuid(raw: &str) -> Option<(String, Option<String>)> {
  let trimmed = raw.trim();
  if let Some((acc_part, role_part)) = trimmed.split_once('#') {
    let base = normalize_uuid(acc_part)?;
    let role_uid = role_part.trim();
    if role_uid.is_empty()
      || role_uid.chars().count() > 128
      || role_uid.chars().any(char::is_whitespace)
    {
      return None;
    }
    Some((base, Some(role_uid.to_string())))
  } else {
    normalize_uuid(trimmed).map(|u| (u, None))
  }
}

pub fn format_cue_role_uuid(account_uuid: &str, agent_uid: &str) -> String {
  format!("{}#{}", account_uuid.trim(), agent_uid.trim())
}

pub fn base_account_key(key: &AccountKey) -> AccountKey {
  if key.provider_id.is_cue() {
    if let Some((base_uuid, _)) = parse_cue_role_uuid(&key.uuid) {
      return AccountKey {
        provider_id: key.provider_id.clone(),
        uuid: base_uuid,
      };
    }
  }
  key.clone()
}

pub fn cue_role_uid_from_key(key: &AccountKey) -> Option<&str> {
  if !key.provider_id.is_cue() {
    return None;
  }
  let (_, role_part) = key.uuid.split_once('#')?;
  let clean = role_part.trim();
  if clean.is_empty() {
    None
  } else {
    Some(clean)
  }
}

pub fn detect_conflicts(accounts: &[AccountRecord]) -> Vec<ConflictItem> {
  let mut by_uuid: BTreeMap<String, Vec<ProviderId>> = BTreeMap::new();
  for acc in accounts {
    let entry = by_uuid.entry(acc.uuid.clone()).or_default();
    if !entry.contains(&acc.provider_id) {
      entry.push(acc.provider_id.clone());
    }
  }
  let mut count_by_uuid: BTreeMap<String, usize> = BTreeMap::new();
  for acc in accounts {
    *count_by_uuid.entry(acc.uuid.clone()).or_insert(0) += 1;
  }
  let mut conflicts = Vec::new();
  for (uuid, providers) in by_uuid {
    let total = count_by_uuid.get(&uuid).copied().unwrap_or(0);
    if providers.len() > 1 || total > 1 {
      conflicts.push(ConflictItem { uuid, providers });
    }
  }
  conflicts
}

fn parse_key_or_legacy_muse(val: &Value) -> Option<AccountKey> {
  if let Some(raw_uuid) = val.as_str() {
    return normalize_uuid(raw_uuid).map(|uuid| AccountKey {
      provider_id: ProviderId::muse(),
      uuid,
    });
  }
  let obj = val.as_object()?;
  let raw_uuid = obj
    .get("uuid")
    .or_else(|| obj.get("accountUuid"))
    .or_else(|| obj.get("id"))
    .and_then(|v| v.as_str())?;
  let provider_id = match obj.get("providerId").or_else(|| obj.get("provider_id")) {
    Some(v) => ProviderId::parse(v.as_str()?)?,
    None => ProviderId::muse(),
  };
  let uuid = if provider_id.is_cue() {
    let (base, role) = parse_cue_role_uuid(raw_uuid)?;
    match role {
      Some(uid) => format_cue_role_uuid(&base, &uid),
      None => base,
    }
  } else {
    normalize_uuid(raw_uuid)?
  };
  Some(AccountKey { provider_id, uuid })
}

fn migrate_from_value(root: Value) -> Result<(AccountsStoreFile, bool), String> {
  let obj = root
    .as_object()
    .ok_or_else(|| "accounts.json 根节点不是对象".to_string())?;

  let file_version = obj
    .get("version")
    .and_then(|v| v.as_u64())
    .map(|v| v as u32)
    .unwrap_or(1);

  let mut dirty = file_version < STORE_VERSION;
  let is_legacy = dirty;

  let mut custom_providers = Vec::new();
  let mut valid_custom_ids = HashSet::new();
  if let Some(cp_arr) = obj
    .get("customProviders")
    .or_else(|| obj.get("custom_providers"))
    .and_then(|v| v.as_array())
  {
    for cp_val in cp_arr {
      if custom_providers.len() >= 30 {
        dirty = true;
        break;
      }
      let Some(cp_obj) = cp_val.as_object() else {
        dirty = true;
        continue;
      };
      let raw_id = cp_obj.get("id").and_then(|v| v.as_str()).unwrap_or("").trim();
      let Some(pid) = ProviderId::parse(raw_id).filter(|p| p.is_custom()) else {
        dirty = true;
        continue;
      };
      if !valid_custom_ids.insert(pid.as_str().to_string()) {
        dirty = true;
        continue;
      }
      let name = cp_obj
        .get("name")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().chars().take(40).collect::<String>())
        .unwrap_or_default();
      let entry_url = cp_obj
        .get("entryUrl")
        .or_else(|| cp_obj.get("entry_url"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .unwrap_or("");
      let Ok(parsed_url) = url::Url::parse(entry_url) else {
        valid_custom_ids.remove(pid.as_str());
        dirty = true;
        continue;
      };
      if parsed_url.scheme() != "https" || parsed_url.host_str().is_none_or(|h| h.trim().is_empty()) {
        valid_custom_ids.remove(pid.as_str());
        dirty = true;
        continue;
      }
      let short_name = cp_obj
        .get("shortName")
        .or_else(|| cp_obj.get("short_name"))
        .and_then(|v| v.as_str())
        .map(|s| s.trim().chars().take(16).collect::<String>())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| name.chars().take(12).collect());
      if name.is_empty() {
        valid_custom_ids.remove(pid.as_str());
        dirty = true;
        continue;
      }
      let allowed_hosts = cp_obj
        .get("allowedHosts")
        .or_else(|| cp_obj.get("allowed_hosts"))
        .and_then(|v| v.as_array())
        .map(|arr| {
          arr
            .iter()
            .filter_map(|v| v.as_str())
            .map(|s| s.trim().trim_start_matches('.').to_ascii_lowercase())
            .filter(|s| !s.is_empty())
            .collect::<Vec<_>>()
        })
        .unwrap_or_default();
      let created_at_ms = cp_obj
        .get("createdAtMs")
        .or_else(|| cp_obj.get("created_at_ms"))
        .and_then(|v| v.as_u64())
        .unwrap_or_else(now_ms);
      custom_providers.push(CustomProviderRecord {
        id: pid.as_str().to_string(),
        name,
        short_name,
        entry_url: parsed_url.to_string(),
        allowed_hosts,
        created_at_ms,
      });
    }
  }

  let mut accounts = Vec::new();

  if let Some(arr) = obj.get("accounts").and_then(|v| v.as_array()) {
    for item in arr {
      let item_obj = item
        .as_object()
        .ok_or_else(|| "账号条目格式错误".to_string())?;
      let raw_uuid = item_obj
        .get("uuid")
        .or_else(|| item_obj.get("id"))
        .and_then(|v| v.as_str())
        .ok_or_else(|| "账号缺少 UUID".to_string())?;
      let uuid = normalize_uuid(raw_uuid).ok_or_else(|| "账号 UUID 非法".to_string())?;
      let provider_id = match item_obj.get("providerId").or_else(|| item_obj.get("provider_id")) {
        Some(v) => {
          let s = v.as_str().ok_or_else(|| "providerId 非法".to_string())?;
          match ProviderId::parse(s) {
            Some(pid) => pid,
            None if s.trim().to_ascii_lowercase().starts_with("custom-") => {
              dirty = true;
              continue;
            }
            None => return Err(format!("未知服务标识: {s}")),
          }
        }
        None if is_legacy => ProviderId::muse(),
        None => return Err("新版配置账号缺少 providerId".to_string()),
      };
      if !provider_id.is_builtin() && !valid_custom_ids.contains(provider_id.as_str()) {
        dirty = true;
        continue;
      }
      let alias = item_obj
        .get("alias")
        .or_else(|| item_obj.get("name"))
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| format!("账号 {}", &uuid[..8]));
      let created_at_ms = item_obj
        .get("createdAtMs")
        .or_else(|| item_obj.get("created_at_ms"))
        .and_then(|v| v.as_u64())
        .unwrap_or_else(now_ms);

      let auto_alias = item_obj
        .get("autoAlias")
        .or_else(|| item_obj.get("auto_alias"))
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
      let proxy_url = item_obj
        .get("proxyUrl")
        .or_else(|| item_obj.get("proxy_url"))
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
      let timezone = item_obj
        .get("timezone")
        .or_else(|| item_obj.get("timeZone"))
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
      // 账号语言标签：缺省为 None；非法值不丢弃整条账号，仅置空并标记回写。
      let raw_locale = item_obj
        .get("locale")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
      let locale = match raw_locale {
        Some(raw) => match crate::platform::parse_account_locale(&raw) {
          Ok(loc) => loc,
          Err(_) => {
            dirty = true;
            None
          }
        },
        None => None,
      };
      let avatar_url = item_obj
        .get("avatarUrl")
        .or_else(|| item_obj.get("avatar_url"))
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .filter(|s| !s.is_empty());
      let auth_state = item_obj
        .get("authState")
        .or_else(|| item_obj.get("auth_state"))
        .and_then(|v| serde_json::from_value::<AuthState>(v.clone()).ok())
        .unwrap_or_default();
      let mut quota_detail = item_obj
        .get("quotaDetail")
        .or_else(|| item_obj.get("quota_detail"))
        .and_then(|v| serde_json::from_value::<QuotaDetail>(v.clone()).ok())
        .filter(|d| !d.plan_label.trim().is_empty() || !d.plan_value.trim().is_empty());
      let mut quota_text = item_obj
        .get("quotaText")
        .or_else(|| item_obj.get("quota_text"))
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .filter(|s| !s.is_empty());
      let mut quota_percent = item_obj
        .get("quotaPercent")
        .or_else(|| item_obj.get("quota_percent"))
        .and_then(|v| v.as_u64())
        .map(|n| n.min(100) as u8);
      if quota_detail.is_none() && quota_text.as_deref() == Some("剩余额度 100%") {
        quota_text = None;
        quota_percent = None;
      }
      let mut cookie_expires_at_ms = item_obj
        .get("cookieExpiresAtMs")
        .or_else(|| item_obj.get("cookie_expires_at_ms"))
        .and_then(|v| v.as_u64());
      let mut cookie_session_only = item_obj
        .get("cookieSessionOnly")
        .or_else(|| item_obj.get("cookie_session_only"))
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
      let lightweight_chat = item_obj
        .get("lightweightChat")
        .or_else(|| item_obj.get("lightweight_chat"))
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
      let keep_ready = item_obj
        .get("keepReady")
        .or_else(|| item_obj.get("keep_ready"))
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
      let keep_ready_updated_at_ms = item_obj
        .get("keepReadyUpdatedAtMs")
        .or_else(|| item_obj.get("keep_ready_updated_at_ms"))
        .and_then(|v| v.as_u64());
      if cookie_expires_at_ms.is_some() {
        cookie_session_only = false;
      }
      if auth_state == AuthState::LoggedOut {
        quota_detail = None;
        quota_text = None;
        quota_percent = None;
        cookie_expires_at_ms = None;
        cookie_session_only = false;
      }

      let proxy_pool_id = item_obj
        .get("proxyPoolId")
        .or_else(|| item_obj.get("proxy_pool_id"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string);
      let proxy_pool_node_id = if proxy_pool_id.is_some() {
        item_obj
          .get("proxyPoolNodeId")
          .or_else(|| item_obj.get("proxy_pool_node_id"))
          .and_then(|v| v.as_str())
          .map(str::trim)
          .filter(|s| !s.is_empty())
          .map(ToString::to_string)
      } else {
        None
      };
      let proxy_session_nonce = item_obj
        .get("proxySessionNonce")
        .or_else(|| item_obj.get("proxy_session_nonce"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string);
      let proxy_via_relay = if proxy_pool_id.is_none() && proxy_url.is_some() {
        item_obj
          .get("proxyViaRelay")
          .or_else(|| item_obj.get("proxy_via_relay"))
          .and_then(|v| v.as_bool())
          .unwrap_or(false)
      } else {
        false
      };
      let raw_proxy_mode = item_obj
        .get("proxyMode")
        .or_else(|| item_obj.get("proxy_mode"))
        .and_then(|v| v.as_str());
      let proxy_mode = normalize_account_proxy_mode(
        raw_proxy_mode,
        proxy_pool_id.as_deref(),
        proxy_url.as_deref(),
      );
      if !raw_proxy_mode.is_some_and(|s| s.trim().eq_ignore_ascii_case(&proxy_mode)) {
        dirty = true;
      }
      let (proxy_url, proxy_pool_id, proxy_pool_node_id, proxy_via_relay) = match proxy_mode.as_str() {
        PROXY_MODE_SYSTEM => {
          if proxy_url.is_some() || proxy_pool_id.is_some() || proxy_via_relay {
            dirty = true;
          }
          (None, None, None, false)
        }
        PROXY_MODE_MANUAL => {
          if proxy_pool_id.is_some() || proxy_pool_node_id.is_some() {
            dirty = true;
          }
          (proxy_url, None, None, proxy_via_relay)
        }
        _ => {
          if proxy_url.is_some() || proxy_via_relay {
            dirty = true;
          }
          (None, proxy_pool_id, proxy_pool_node_id, false)
        }
      };
      let tags = normalize_account_tags(
        item_obj
          .get("tags")
          .and_then(|v| v.as_array())
          .map(|arr| {
            arr
              .iter()
              .filter_map(|v| v.as_str().map(ToString::to_string))
              .collect::<Vec<_>>()
          })
          .unwrap_or_default(),
      );
      let raw_color = item_obj.get("color").and_then(|v| v.as_str());
      let color = normalize_account_color(raw_color);
      if raw_color.is_some() && color.is_none() {
        dirty = true;
      }
      let raw_custom_avatar = item_obj
        .get("customAvatar")
        .or_else(|| item_obj.get("custom_avatar"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty());
      let custom_avatar = match raw_custom_avatar {
        None => None,
        Some(raw) if raw.starts_with(AVATAR_FILE_PREFIX) => Some(raw.to_string()),
        Some(raw) => match validate_and_normalize_custom_avatar(raw) {
          Ok(valid) => valid,
          Err(_) => {
            dirty = true;
            None
          }
        },
      };
      let default_role = item_obj
        .get("defaultRole")
        .or_else(|| item_obj.get("default_role"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.chars().take(800).collect::<String>());
      let proxy_auto_align = item_obj
        .get("proxyAutoAlign")
        .or_else(|| item_obj.get("proxy_auto_align"))
        .and_then(|v| v.as_bool());
      let proxy_dns_remote = item_obj
        .get("proxyDnsRemote")
        .or_else(|| item_obj.get("proxy_dns_remote"))
        .and_then(|v| v.as_bool());
      let proxy_block_ipv6 = item_obj
        .get("proxyBlockIpv6")
        .or_else(|| item_obj.get("proxy_block_ipv6"))
        .and_then(|v| v.as_bool());
      let webrtc_guard = item_obj
        .get("webrtcGuard")
        .or_else(|| item_obj.get("webrtc_guard"))
        .and_then(|v| v.as_bool());
      let fingerprint_reset_nonce = item_obj
        .get("fingerprintResetNonce")
        .or_else(|| item_obj.get("fingerprint_reset_nonce"))
        .and_then(|v| v.as_u64());
      let exit_ip = item_obj
        .get("exitIp")
        .or_else(|| item_obj.get("exit_ip"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string);
      let exit_region = item_obj
        .get("exitRegion")
        .or_else(|| item_obj.get("exit_region"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string);
      let exit_checked_at_ms = item_obj
        .get("exitCheckedAtMs")
        .or_else(|| item_obj.get("exit_checked_at_ms"))
        .and_then(|v| v.as_u64());
      let exit_latency_ms = item_obj
        .get("exitLatencyMs")
        .or_else(|| item_obj.get("exit_latency_ms"))
        .and_then(|v| v.as_u64());
      let exit_protocol = item_obj
        .get("exitProtocol")
        .or_else(|| item_obj.get("exit_protocol"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string);
      let cue_agents = item_obj
        .get("cueAgents")
        .or_else(|| item_obj.get("cue_agents"))
        .and_then(|v| serde_json::from_value::<Vec<CueAgentProfile>>(v.clone()).ok())
        .unwrap_or_default();
      let active_cue_agent_uid = item_obj
        .get("activeCueAgentUid")
        .or_else(|| item_obj.get("active_cue_agent_uid"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string);
      let sidebar_group = item_obj
        .get("sidebarGroup")
        .or_else(|| item_obj.get("sidebar_group"))
        .and_then(|v| v.as_str())
        .and_then(normalize_sidebar_group);
      let agent_name = item_obj
        .get("agentName")
        .or_else(|| item_obj.get("agent_name"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string);
      let auth_updated_at_ms = item_obj
        .get("authUpdatedAtMs")
        .or_else(|| item_obj.get("auth_updated_at_ms"))
        .and_then(|v| v.as_u64())
        .unwrap_or(0);

      accounts.push(AccountRecord {
        provider_id,
        uuid,
        alias,
        agent_name,
        created_at_ms,
        auto_alias,
        proxy_url,
        proxy_via_relay,
        proxy_pool_id,
        proxy_pool_node_id,
        proxy_session_nonce,
        timezone,
        locale,
        avatar_url,
        custom_avatar,
        quota_text,
        quota_percent,
        quota_detail,
        auth_state,
        auth_updated_at_ms,
        cookie_expires_at_ms,
        cookie_session_only,
        lightweight_chat,
        keep_ready,
        keep_ready_updated_at_ms,
        cue_agents,
        active_cue_agent_uid,
        proxy_mode: Some(proxy_mode),
        tags,
        color,
        default_role,
        sidebar_group,
        proxy_auto_align,
        proxy_dns_remote,
        proxy_block_ipv6,
        webrtc_guard,
        fingerprint_reset_nonce,
        exit_ip,
        exit_region,
        exit_checked_at_ms,
        exit_latency_ms,
        exit_protocol,
      });
    }
  }

  let last_committed_raw = obj
    .get("lastCommitted")
    .or_else(|| obj.get("last_committed"))
    .or_else(|| obj.get("lastOpened"))
    .or_else(|| obj.get("last_opened"))
    .filter(|v| !v.is_null());
  let last_committed = last_committed_raw
    .and_then(parse_key_or_legacy_muse)
    .filter(|k| k.provider_id.is_builtin() || valid_custom_ids.contains(k.provider_id.as_str()));
  if last_committed_raw.is_some() && last_committed.is_none() {
    dirty = true;
  }

  let mut pending_cleanup = Vec::new();
  if let Some(arr) = obj
    .get("pendingCleanup")
    .or_else(|| obj.get("pending_cleanup"))
    .and_then(|v| v.as_array())
  {
    for v in arr {
      if let Some(key) = parse_key_or_legacy_muse(v)
        .filter(|k| k.provider_id.is_builtin() || valid_custom_ids.contains(k.provider_id.as_str()))
      {
        if !pending_cleanup.contains(&key) {
          pending_cleanup.push(key);
        }
      } else if !v.is_null() {
        dirty = true;
      }
    }
  }

  let mut pending_login_clear = Vec::new();
  if let Some(arr) = obj
    .get("pendingLoginClear")
    .or_else(|| obj.get("pending_login_clear"))
    .and_then(|v| v.as_array())
  {
    for v in arr {
      if let Some(key) = parse_key_or_legacy_muse(v)
        .filter(|k| k.provider_id.is_builtin() || valid_custom_ids.contains(k.provider_id.as_str()))
      {
        if !pending_login_clear.contains(&key) {
          pending_login_clear.push(key);
        }
      } else if !v.is_null() {
        dirty = true;
      }
    }
  }

  let mut settings = AppSettings::default();
  if let Some(settings_obj) = obj.get("settings").and_then(|v| v.as_object()) {
    if let Some(minimize) = settings_obj
      .get("minimizeToTray")
      .or_else(|| settings_obj.get("minimize_to_tray"))
      .and_then(|v| v.as_bool())
    {
      settings.minimize_to_tray = minimize;
    }
    if let Some(shortcut) = settings_obj
      .get("globalShortcut")
      .or_else(|| settings_obj.get("global_shortcut"))
      .and_then(|v| v.as_str())
    {
      settings.global_shortcut = shortcut.trim().to_string();
    }
    if let Some(auto_approve) = settings_obj
      .get("autoApprove")
      .or_else(|| settings_obj.get("auto_approve"))
      .and_then(|v| v.as_bool())
    {
      settings.auto_approve = auto_approve;
    }
    if let Some(isolate) = settings_obj
      .get("isolateSameProxyKeepAlive")
      .or_else(|| settings_obj.get("isolate_same_proxy_keep_alive"))
      .and_then(|v| v.as_bool())
    {
      settings.isolate_same_proxy_keep_alive = isolate;
    }
    if let Some(max_warm) = settings_obj
      .get("maxWarmDesktopViews")
      .or_else(|| settings_obj.get("max_warm_desktop_views"))
      .and_then(|v| v.as_u64())
    {
      settings.max_warm_desktop_views = normalize_max_warm_desktop_views(max_warm.min(u8::MAX as u64) as u8);
    }
    if let Some(reclaim_mins) = settings_obj
      .get("idleReclaimMins")
      .or_else(|| settings_obj.get("idle_reclaim_mins"))
      .and_then(|v| v.as_u64())
    {
      settings.idle_reclaim_mins = normalize_idle_reclaim_mins(reclaim_mins.min(u16::MAX as u64) as u16);
    }
    if let Some(policy) = settings_obj
      .get("memoryPressurePolicy")
      .or_else(|| settings_obj.get("memory_pressure_policy"))
      .and_then(|v| v.as_str())
    {
      settings.memory_pressure_policy = normalize_memory_pressure_policy(policy);
    }
    if let Some(interval) = settings_obj
      .get("silentSyncIntervalMins")
      .or_else(|| settings_obj.get("silent_sync_interval_mins"))
      .and_then(|v| v.as_u64())
    {
      settings.silent_sync_interval_mins = interval.min(120) as u16;
    }
    if let Some(proto) = settings_obj
      .get("enableProtocolTransport")
      .or_else(|| settings_obj.get("enable_protocol_transport"))
      .and_then(|v| v.as_bool())
    {
      settings.enable_protocol_transport = proto;
    }
    if let Some(notif) = settings_obj
      .get("replyNotificationEnabled")
      .or_else(|| settings_obj.get("reply_notification_enabled"))
      .and_then(|v| v.as_bool())
    {
      settings.reply_notification_enabled = notif;
    }
    if let Some(sound) = settings_obj
      .get("replySoundEnabled")
      .or_else(|| settings_obj.get("reply_sound_enabled"))
      .and_then(|v| v.as_bool())
    {
      settings.reply_sound_enabled = sound;
    }
    if let Some(preset) = settings_obj
      .get("replySoundPreset")
      .or_else(|| settings_obj.get("reply_sound_preset"))
      .and_then(|v| v.as_str())
    {
      settings.reply_sound_preset = normalize_reply_sound_preset(preset);
    }
    if let Some(vol) = settings_obj
      .get("replySoundVolume")
      .or_else(|| settings_obj.get("reply_sound_volume"))
      .and_then(|v| v.as_u64())
    {
      settings.reply_sound_volume = vol.min(100) as u8;
    }
    if let Some(name) = settings_obj
      .get("replySoundCustomName")
      .or_else(|| settings_obj.get("reply_sound_custom_name"))
      .and_then(|v| v.as_str())
      .map(str::trim)
      .filter(|s| !s.is_empty())
    {
      settings.reply_sound_custom_name = Some(name.chars().take(120).collect());
    }
    if let Some(data_url) = settings_obj
      .get("replySoundCustomDataUrl")
      .or_else(|| settings_obj.get("reply_sound_custom_data_url"))
      .and_then(|v| v.as_str())
      .map(str::trim)
      .filter(|s| {
        (s.starts_with("data:audio/") && s.len() <= 2_900_000)
          || *s == CUSTOM_REPLY_SOUND_FILE_SENTINEL
      })
    {
      settings.reply_sound_custom_data_url = Some(data_url.to_string());
    }
    if settings.reply_sound_custom_data_url.is_none() {
      settings.reply_sound_custom_name = None;
    }
    if let Some(zoom) = settings_obj
      .get("uiZoomPercent")
      .or_else(|| settings_obj.get("ui_zoom_percent"))
      .and_then(|v| v.as_u64())
    {
      settings.ui_zoom_percent = normalize_ui_zoom_percent(zoom.min(u16::MAX as u64) as u16);
    }
    if let Some(bg_only) = settings_obj
      .get("notifyOnlyWhenBackground")
      .or_else(|| settings_obj.get("notify_only_when_background"))
      .and_then(|v| v.as_bool())
    {
      settings.notify_only_when_background = bg_only;
    }
    if let Some(ai_notes) = settings_obj
      .get("aiNoteAccessEnabled")
      .or_else(|| settings_obj.get("ai_note_access_enabled"))
      .and_then(|v| v.as_bool())
    {
      settings.ai_note_access_enabled = ai_notes;
    }
    if let Some(v) = settings_obj
      .get("lowQuotaAlertThresholdPct")
      .or_else(|| settings_obj.get("low_quota_alert_threshold_pct"))
      .and_then(|v| v.as_u64())
    {
      settings.low_quota_alert_threshold_pct = v.clamp(0, 95) as u8;
    }
    if let Some(v) = settings_obj
      .get("autoFailoverEnabled")
      .or_else(|| settings_obj.get("auto_failover_enabled"))
      .and_then(|v| v.as_bool())
    {
      settings.auto_failover_enabled = v;
    }
    if let Some(v) = settings_obj
      .get("persistentKeepAliveEnabled")
      .or_else(|| settings_obj.get("persistent_keep_alive_enabled"))
      .and_then(|v| v.as_bool())
    {
      settings.persistent_keep_alive_enabled = v;
    }
    if let Some(relay_val) = settings_obj
      .get("relayProxy")
      .or_else(|| settings_obj.get("relay_proxy"))
    {
      if let Ok(parsed_relay) = serde_json::from_value::<RelayProxyConfig>(relay_val.clone()) {
        settings.relay_proxy = RelayProxyConfig {
          enabled: parsed_relay.enabled,
          pool_id: parsed_relay.pool_id.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()),
          node_id: parsed_relay.node_id.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()),
          manual_url: parsed_relay.manual_url.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()),
          bypass_tun: parsed_relay.bypass_tun,
        };
      }
    }
    if let Some(webdav_obj) = settings_obj.get("webdav").and_then(|v| v.as_object()) {
      if let Some(p) = webdav_obj
        .get("provider")
        .and_then(|v| serde_json::from_value::<CloudSyncProvider>(v.clone()).ok())
      {
        settings.webdav.provider = p;
      }
      if let Some(u) = webdav_obj.get("url").and_then(|v| v.as_str()) {
        settings.webdav.url = u.trim().to_string();
      }
      if let Some(u) = webdav_obj.get("username").and_then(|v| v.as_str()) {
        settings.webdav.username = u.trim().to_string();
      }
      if let Some(p) = webdav_obj.get("password").and_then(|v| v.as_str()) {
        settings.webdav.password = p.to_string();
      }
      if let Some(h) = webdav_obj
        .get("authHeaderName")
        .or_else(|| webdav_obj.get("auth_header_name"))
        .and_then(|v| v.as_str())
      {
        settings.webdav.auth_header_name = h.trim().to_string();
      }
      if let Some(t) = webdav_obj
        .get("authToken")
        .or_else(|| webdav_obj.get("auth_token"))
        .and_then(|v| v.as_str())
      {
        settings.webdav.auth_token = t.to_string();
      }
      if let Some(g) = webdav_obj
        .get("gistId")
        .or_else(|| webdav_obj.get("gist_id"))
        .and_then(|v| v.as_str())
      {
        settings.webdav.gist_id = g.trim().to_string();
      }
      if let Some(s) = webdav_obj
        .get("slotId")
        .or_else(|| webdav_obj.get("slot_id"))
        .and_then(|v| v.as_str())
      {
        settings.webdav.slot_id = s.trim().to_string();
      }
      if let Some(v) = webdav_obj
        .get("syncDeviceId")
        .or_else(|| webdav_obj.get("sync_device_id"))
        .and_then(|v| v.as_str())
      {
        settings.webdav.sync_device_id = v.trim().to_string();
      }
      if let Some(v) = webdav_obj
        .get("syncEventsCursor")
        .or_else(|| webdav_obj.get("sync_events_cursor"))
        .and_then(|v| v.as_u64())
      {
        settings.webdav.sync_events_cursor = v;
      }
      if let Some(v) = webdav_obj
        .get("syncFailedEventSeq")
        .or_else(|| webdav_obj.get("sync_failed_event_seq"))
        .and_then(|v| v.as_u64())
      {
        settings.webdav.sync_failed_event_seq = Some(v);
      }
      if let Some(v) = webdav_obj
        .get("syncRealtimeEnabled")
        .or_else(|| webdav_obj.get("sync_realtime_enabled"))
        .and_then(|v| v.as_bool())
      {
        settings.webdav.sync_realtime_enabled = v;
      }
      if let Some(f) = webdav_obj
        .get("filename")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
      {
        settings.webdav.filename = f.to_string();
      }
      if let Some(v) = webdav_obj
        .get("autoSyncEnabled")
        .or_else(|| webdav_obj.get("auto_sync_enabled"))
        .and_then(|v| v.as_bool())
      {
        settings.webdav.auto_sync_enabled = v;
      }
      if let Some(v) = webdav_obj
        .get("autoPushOnAuth")
        .or_else(|| webdav_obj.get("auto_push_on_auth"))
        .and_then(|v| v.as_bool())
      {
        settings.webdav.auto_push_on_auth = v;
      }
      if let Some(v) = webdav_obj
        .get("autoPullOnStartup")
        .or_else(|| webdav_obj.get("auto_pull_on_startup"))
        .and_then(|v| v.as_bool())
      {
        settings.webdav.auto_pull_on_startup = v;
      }
      if let Some(v) = webdav_obj
        .get("autoPullOnResume")
        .or_else(|| webdav_obj.get("auto_pull_on_resume"))
        .and_then(|v| v.as_bool())
      {
        settings.webdav.auto_pull_on_resume = v;
      }
      if let Some(v) = webdav_obj
        .get("autoPushIntervalMins")
        .or_else(|| webdav_obj.get("auto_push_interval_mins"))
        .and_then(|v| v.as_u64())
      {
        settings.webdav.auto_push_interval_mins = v.clamp(1, 1440) as u16;
      }
      if let Some(v) = webdav_obj
        .get("autoIncludeProxy")
        .or_else(|| webdav_obj.get("auto_include_proxy"))
        .and_then(|v| v.as_bool())
      {
        settings.webdav.auto_include_proxy = v;
      }
      if let Some(v) = webdav_obj
        .get("syncPassphrase")
        .or_else(|| webdav_obj.get("sync_passphrase"))
        .and_then(|v| v.as_str())
      {
        settings.webdav.sync_passphrase = v.to_string();
      }
      if let Some(v) = webdav_obj
        .get("lastSyncAtMs")
        .or_else(|| webdav_obj.get("last_sync_at_ms"))
        .and_then(|v| v.as_u64())
      {
        settings.webdav.last_sync_at_ms = v;
      }
      if let Some(v) = webdav_obj
        .get("lastRemoteExportedAtMs")
        .or_else(|| webdav_obj.get("last_remote_exported_at_ms"))
        .and_then(|v| v.as_u64())
      {
        settings.webdav.last_remote_exported_at_ms = v;
      }
      if let Some(v) = webdav_obj
        .get("lastRemoteSnapshotRevision")
        .or_else(|| webdav_obj.get("last_remote_snapshot_revision"))
        .and_then(|v| v.as_u64())
      {
        settings.webdav.last_remote_snapshot_revision = Some(v);
      }
      if let Some(v) = webdav_obj
        .get("lastSyncStatus")
        .or_else(|| webdav_obj.get("last_sync_status"))
        .and_then(|v| v.as_str())
      {
        settings.webdav.last_sync_status = v.to_string();
      }
    }
    if let Some(bridge_obj) = settings_obj
      .get("browserBridge")
      .or_else(|| settings_obj.get("browser_bridge"))
      .and_then(|v| v.as_object())
    {
      if let Some(v) = bridge_obj.get("enabled").and_then(|v| v.as_bool()) {
        settings.browser_bridge.enabled = v;
      }
      if let Some(v) = bridge_obj.get("port").and_then(|v| v.as_u64()) {
        if (1024..=65535).contains(&v) {
          settings.browser_bridge.port = v as u16;
        }
      }
      if let Some(v) = bridge_obj.get("token").and_then(|v| v.as_str()) {
        settings.browser_bridge.token = v.trim().to_string();
      }
      if let Some(v) = bridge_obj
        .get("maxAgentSteps")
        .or_else(|| bridge_obj.get("max_agent_steps"))
        .and_then(|v| v.as_u64())
      {
        settings.browser_bridge.max_agent_steps = v.clamp(1, 30) as u8;
      }
      if let Some(v) = bridge_obj
        .get("requireApprovalForSensitive")
        .or_else(|| bridge_obj.get("require_approval_for_sensitive"))
        .and_then(|v| v.as_bool())
      {
        settings.browser_bridge.require_approval_for_sensitive = v;
      }
    }
    if let Some(im_arr) = settings_obj
      .get("imChannels")
      .or_else(|| settings_obj.get("im_channels"))
      .and_then(|v| v.as_array())
    {
      let mut seen_im_ids = HashSet::new();
      for item in im_arr {
        if let Ok(mut ch) = serde_json::from_value::<ImChannelConfig>(item.clone()) {
          ch.id = ch.id.trim().to_string();
          ch.name = ch.name.trim().to_string();
          if ch.id.is_empty() || !seen_im_ids.insert(ch.id.clone()) {
            dirty = true;
            continue;
          }
          if ch.wechat_base_url.trim().is_empty() {
            ch.wechat_base_url = DEFAULT_WECHAT_ILINK_BASE_URL.to_string();
          }
          ch.allowed_senders = ch
            .allowed_senders
            .into_iter()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .collect();
          settings.im_channels.push(ch);
        } else {
          dirty = true;
        }
      }
    }
  }

  let mut external_agents = Vec::new();
  let mut seen_external_ids = HashSet::new();
  if let Some(ext_arr) = obj
    .get("externalAgents")
    .or_else(|| obj.get("external_agents"))
    .and_then(|v| v.as_array())
  {
    for ext_val in ext_arr {
      let Some(ext_obj) = ext_val.as_object() else {
        dirty = true;
        continue;
      };
      let Some(kind) = ext_obj
        .get("kind")
        .and_then(|v| serde_json::from_value::<ExternalAgentKind>(v.clone()).ok())
      else {
        dirty = true;
        continue;
      };
      let raw_ext_id = ext_obj
        .get("id")
        .and_then(|v| v.as_str())
        .and_then(normalize_uuid);
      let ext_id = match raw_ext_id {
        Some(eid) if !seen_external_ids.contains(&eid) => eid,
        _ => {
          dirty = true;
          continue;
        }
      };
      let ext_name: String = ext_obj
        .get("name")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().chars().take(40).collect())
        .unwrap_or_default();
      if ext_name.is_empty() {
        dirty = true;
        continue;
      }
      seen_external_ids.insert(ext_id.clone());
      let base_url = ext_obj
        .get("baseUrl")
        .or_else(|| ext_obj.get("base_url"))
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .unwrap_or_default();
      let api_key = ext_obj
        .get("apiKey")
        .or_else(|| ext_obj.get("api_key"))
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .unwrap_or_default();
      let model = ext_obj
        .get("model")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().chars().take(120).collect())
        .unwrap_or_default();
      let command = ext_obj
        .get("command")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().chars().take(260).collect())
        .unwrap_or_default();
      let args = ext_obj
        .get("args")
        .and_then(|v| v.as_array())
        .map(|arr| {
          arr
            .iter()
            .filter_map(|v| v.as_str())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .take(24)
            .collect::<Vec<_>>()
        })
        .unwrap_or_default();
      let workdir = ext_obj
        .get("workdir")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
      let ext_created = ext_obj
        .get("createdAtMs")
        .or_else(|| ext_obj.get("created_at_ms"))
        .and_then(|v| v.as_u64())
        .unwrap_or_else(now_ms);
      external_agents.push(ExternalAgentRecord {
        id: ext_id,
        kind,
        name: ext_name,
        base_url,
        api_key,
        model,
        command,
        args,
        workdir,
        created_at_ms: ext_created,
      });
    }
  }

  let mut valid_account_keys: HashSet<(ProviderId, String)> = accounts
    .iter()
    .map(|a| (a.provider_id.clone(), a.uuid.clone()))
    .collect();
  for ext in &external_agents {
    let k = ext.account_key();
    valid_account_keys.insert((k.provider_id, k.uuid));
  }
  let mut group_chats = Vec::new();
  let mut seen_group_ids = HashSet::new();
  if let Some(arr) = obj
    .get("groupChats")
    .or_else(|| obj.get("group_chats"))
    .and_then(|v| v.as_array())
  {
    for item in arr {
      let Some(item_obj) = item.as_object() else {
        dirty = true;
        continue;
      };
      let raw_name = item_obj
        .get("name")
        .and_then(|v| v.as_str())
        .map(|s| s.trim())
        .unwrap_or("");
      if raw_name.is_empty() {
        dirty = true;
        continue;
      }
      let name: String = raw_name.chars().take(32).collect();
      let raw_id = item_obj
        .get("id")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
      let id = match raw_id {
        Some(existing) if !seen_group_ids.contains(&existing) => existing,
        _ => {
          dirty = true;
          Uuid::new_v4().hyphenated().to_string()
        }
      };
      seen_group_ids.insert(id.clone());

      let mut members = Vec::new();
      if let Some(m_arr) = item_obj.get("members").and_then(|v| v.as_array()) {
        for mv in m_arr {
          if let Some(key) = parse_key_or_legacy_muse(mv) {
            let base = base_account_key(&key);
            if valid_account_keys.contains(&(base.provider_id, base.uuid))
              && !members.contains(&key)
            {
              members.push(key);
            } else {
              dirty = true;
            }
          } else {
            dirty = true;
          }
        }
      }

      let created_at_ms = item_obj
        .get("createdAtMs")
        .or_else(|| item_obj.get("created_at_ms"))
        .and_then(|v| v.as_u64())
        .unwrap_or_else(now_ms);

      let mut messages = Vec::new();
      if let Some(msg_arr) = item_obj.get("messages").and_then(|v| v.as_array()) {
        for msg_val in msg_arr {
          let Some(msg_obj) = msg_val.as_object() else {
            dirty = true;
            continue;
          };
          let role = msg_obj
            .get("role")
            .and_then(|v| v.as_str())
            .map(|s| s.trim())
            .filter(|s| *s == "user" || *s == "assistant")
            .unwrap_or("assistant")
            .to_string();
          let msg_id = msg_obj
            .get("id")
            .and_then(|v| v.as_str())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| Uuid::new_v4().hyphenated().to_string());
          let sender = msg_obj
            .get("sender")
            .filter(|v| !v.is_null())
            .and_then(parse_key_or_legacy_muse);
          let sender_name = msg_obj
            .get("senderName")
            .or_else(|| msg_obj.get("sender_name"))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
          let content = msg_obj
            .get("content")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
          let msg_created = msg_obj
            .get("createdAtMs")
            .or_else(|| msg_obj.get("created_at_ms"))
            .and_then(|v| v.as_u64())
            .unwrap_or(created_at_ms);
          let raw_status = msg_obj
            .get("status")
            .and_then(|v| serde_json::from_value::<GroupReplyStatus>(v.clone()).ok())
            .unwrap_or(GroupReplyStatus::Done);
          let mut error = msg_obj
            .get("error")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string())
            .filter(|s| !s.is_empty());
          let status = match raw_status {
            GroupReplyStatus::Queued | GroupReplyStatus::Sending | GroupReplyStatus::Streaming => {
              dirty = true;
              if content.trim().is_empty() {
                error.get_or_insert_with(|| "上次应用退出时未完成生成".to_string());
                GroupReplyStatus::Error
              } else {
                GroupReplyStatus::Done
              }
            }
            other => other,
          };
          let mut targets = Vec::new();
          if let Some(t_arr) = msg_obj.get("targets").and_then(|v| v.as_array()) {
            for tv in t_arr {
              if let Some(k) = parse_key_or_legacy_muse(tv) {
                if !targets.contains(&k) {
                  targets.push(k);
                }
              }
            }
          }
          let stage_label = msg_obj
            .get("stageLabel")
            .or_else(|| msg_obj.get("stage_label"))
            .and_then(|v| v.as_str())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
          let hop_depth = msg_obj
            .get("hopDepth")
            .or_else(|| msg_obj.get("hop_depth"))
            .and_then(|v| v.as_u64())
            .map(|n| n.min(8) as u8)
            .unwrap_or(0);
          let auto_routed_channel = msg_obj
            .get("autoRoutedChannel")
            .or_else(|| msg_obj.get("auto_routed_channel"))
            .and_then(|v| v.as_str())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
          let pending_approval = msg_obj
            .get("pendingApproval")
            .or_else(|| msg_obj.get("pending_approval"))
            .and_then(|v| serde_json::from_value::<DirectApprovalRequest>(v.clone()).ok());
          let note_actions = msg_obj
            .get("noteActions")
            .or_else(|| msg_obj.get("note_actions"))
            .and_then(|v| serde_json::from_value::<Vec<AiNoteActionRecord>>(v.clone()).ok())
            .unwrap_or_default();
          let mut media = Vec::new();
          if let Some(m_arr) = msg_obj.get("media").and_then(|v| v.as_array()) {
            for mv in m_arr {
              if media.len() >= 16 {
                dirty = true;
                break;
              }
              if let Ok(item) = serde_json::from_value::<GroupMediaAttachment>(mv.clone()) {
                let has_url = !item.url.trim().is_empty();
                let has_local = item
                  .local_path
                  .as_deref()
                  .is_some_and(|p| !p.trim().is_empty());
                if has_url || has_local {
                  media.push(item);
                } else {
                  dirty = true;
                }
              } else {
                dirty = true;
              }
            }
          }
          let remote_id = msg_obj
            .get("remoteId")
            .or_else(|| msg_obj.get("remote_id"))
            .and_then(|v| v.as_str())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
          let status = if status == GroupReplyStatus::WaitingApproval && pending_approval.is_none() {
            dirty = true;
            error.get_or_insert_with(|| "上次授权请求状态不完整".to_string());
            GroupReplyStatus::Error
          } else {
            status
          };
          messages.push(GroupChatMessage {
            id: msg_id,
            role,
            sender,
            sender_name,
            content,
            created_at_ms: msg_created,
            status,
            targets,
            error,
            stage_label,
            hop_depth,
            auto_routed_channel,
            media,
            pending_approval,
            remote_id,
            note_actions,
          });
        }
      }
      if messages.len() > 120 {
        let excess = messages.len() - 120;
        messages.drain(..excess);
        dirty = true;
      }

      let shared_context: String = item_obj
        .get("sharedContext")
        .or_else(|| item_obj.get("shared_context"))
        .and_then(|v| v.as_str())
        .map(|s| s.trim().chars().take(8000).collect())
        .unwrap_or_default();

      let mut shared_skills = Vec::new();
      let mut seen_skill_ids = HashSet::new();
      if let Some(sk_arr) = item_obj
        .get("sharedSkills")
        .or_else(|| item_obj.get("shared_skills"))
        .and_then(|v| v.as_array())
      {
        for sk_val in sk_arr {
          if shared_skills.len() >= 30 {
            dirty = true;
            break;
          }
          let Some(sk_obj) = sk_val.as_object() else {
            dirty = true;
            continue;
          };
          let sk_name: String = sk_obj
            .get("name")
            .and_then(|v| v.as_str())
            .map(|s| s.trim().chars().take(40).collect())
            .unwrap_or_default();
          let sk_content: String = sk_obj
            .get("content")
            .and_then(|v| v.as_str())
            .map(|s| s.trim().chars().take(2000).collect())
            .unwrap_or_default();
          if sk_name.is_empty() || sk_content.is_empty() {
            dirty = true;
            continue;
          }
          let sk_desc: String = sk_obj
            .get("description")
            .and_then(|v| v.as_str())
            .map(|s| s.trim().chars().take(120).collect())
            .unwrap_or_default();
          let sk_enabled = sk_obj
            .get("enabled")
            .and_then(|v| v.as_bool())
            .unwrap_or(true);
          let raw_sk_id = sk_obj
            .get("id")
            .and_then(|v| v.as_str())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
          let sk_id = match raw_sk_id {
            Some(existing) if !seen_skill_ids.contains(&existing) => existing,
            _ => {
              dirty = true;
              Uuid::new_v4().hyphenated().to_string()
            }
          };
          seen_skill_ids.insert(sk_id.clone());
          shared_skills.push(GroupSharedSkill {
            id: sk_id,
            name: sk_name,
            description: sk_desc,
            content: sk_content,
            enabled: sk_enabled,
          });
        }
      }

      let mut member_roles = Vec::new();
      if let Some(r_arr) = item_obj
        .get("memberRoles")
        .or_else(|| item_obj.get("member_roles"))
        .and_then(|v| v.as_array())
      {
        for r_val in r_arr {
          let Some(r_obj) = r_val.as_object() else {
            dirty = true;
            continue;
          };
          let Some(m_key) = r_obj.get("member").and_then(parse_key_or_legacy_muse) else {
            dirty = true;
            continue;
          };
          if !members.contains(&m_key)
            || member_roles
              .iter()
              .any(|mr: &GroupMemberRole| mr.member == m_key)
          {
            dirty = true;
            continue;
          }
          let role_str: String = r_obj
            .get("role")
            .and_then(|v| v.as_str())
            .map(|s| s.trim().chars().take(120).collect())
            .unwrap_or_default();
          let cue_agent_uid = r_obj
            .get("cueAgentUid")
            .or_else(|| r_obj.get("cue_agent_uid"))
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string);
          if !role_str.is_empty() || cue_agent_uid.is_some() {
            member_roles.push(GroupMemberRole {
              member: m_key,
              role: role_str,
              cue_agent_uid,
            });
          }
        }
      }

      let workflow_mode = item_obj
        .get("workflowMode")
        .or_else(|| item_obj.get("workflow_mode"))
        .and_then(|v| serde_json::from_value::<GroupWorkflowMode>(v.clone()).ok())
        .unwrap_or_default();
      let max_relay_hops = item_obj
        .get("maxRelayHops")
        .or_else(|| item_obj.get("max_relay_hops"))
        .and_then(|v| v.as_u64())
        .map(|n| n.clamp(1, 3) as u8)
        .unwrap_or_else(default_relay_hops);
      let commander = item_obj
        .get("commander")
        .filter(|v| !v.is_null())
        .and_then(parse_key_or_legacy_muse)
        .filter(|k| members.contains(k));

      let mut thread_bindings = Vec::new();
      if let Some(tb_arr) = item_obj
        .get("threadBindings")
        .or_else(|| item_obj.get("thread_bindings"))
        .and_then(|v| v.as_array())
      {
        for tb_val in tb_arr {
          let Some(tb_obj) = tb_val.as_object() else {
            dirty = true;
            continue;
          };
          let Some(m_key) = tb_obj.get("member").and_then(parse_key_or_legacy_muse) else {
            dirty = true;
            continue;
          };
          let thread_url = tb_obj
            .get("threadUrl")
            .or_else(|| tb_obj.get("thread_url"))
            .and_then(|v| v.as_str())
            .map(|s| s.trim().to_string())
            .filter(|s| s.starts_with("https://") || s.starts_with("http://"))
            .unwrap_or_default();
          if thread_url.is_empty()
            || !members.contains(&m_key)
            || thread_bindings
              .iter()
              .any(|tb: &GroupThreadBinding| tb.member == m_key)
          {
            dirty = true;
            continue;
          }
          let updated_at_ms = tb_obj
            .get("updatedAtMs")
            .or_else(|| tb_obj.get("updated_at_ms"))
            .and_then(|v| v.as_u64())
            .unwrap_or_else(now_ms);
          thread_bindings.push(GroupThreadBinding {
            member: m_key,
            thread_url,
            updated_at_ms,
          });
        }
      }

      if let Some(mm) = item_obj
        .get("memberModels")
        .or_else(|| item_obj.get("member_models"))
      {
        if mm.as_array().is_some_and(|a| !a.is_empty()) {
          dirty = true;
        }
      }

      group_chats.push(GroupChatRecord {
        id,
        name,
        members,
        created_at_ms,
        messages,
        shared_context,
        shared_skills,
        member_roles,
        workflow_mode,
        max_relay_hops,
        commander,
        thread_bindings,
      });
    }
  }

  let mut cue_direct_chats = root
    .get("cueDirectChats")
    .or_else(|| root.get("cue_direct_chats"))
    .and_then(|v| serde_json::from_value::<Vec<CueDirectChatRecord>>(v.clone()).ok())
    .unwrap_or_default();
  cue_direct_chats.retain(|chat| {
    let target_pid = chat.provider_id.clone().unwrap_or_else(ProviderId::cue);
    let keep = if target_pid.is_external() {
      external_agents.iter().any(|e| {
        e.account_key()
          == AccountKey {
            provider_id: target_pid.clone(),
            uuid: chat.account_uuid.clone(),
          }
      })
    } else {
      accounts
        .iter()
        .any(|a| a.provider_id == target_pid && a.uuid == chat.account_uuid)
    };
    if !keep {
      dirty = true;
    }
    keep
  });
  for chat in &mut cue_direct_chats {
    for msg in &mut chat.messages {
      if matches!(
        msg.status,
        GroupReplyStatus::Queued | GroupReplyStatus::Sending | GroupReplyStatus::Streaming
      ) {
        dirty = true;
        if msg.content.trim().is_empty() {
          msg.error.get_or_insert_with(|| "上次应用退出时未完成生成".to_string());
          msg.status = GroupReplyStatus::Error;
        } else {
          msg.status = GroupReplyStatus::Done;
        }
      } else if msg.status == GroupReplyStatus::WaitingApproval && msg.pending_approval.is_none() {
        dirty = true;
        msg.error.get_or_insert_with(|| "上次授权请求状态不完整".to_string());
        msg.status = GroupReplyStatus::Error;
      }
    }
    if chat.messages.len() > 80 {
      let excess = chat.messages.len() - 80;
      chat.messages.drain(..excess);
      dirty = true;
    }
    for topic in &mut chat.archived_topics {
      for msg in &mut topic.messages {
        if matches!(
          msg.status,
          GroupReplyStatus::Queued | GroupReplyStatus::Sending | GroupReplyStatus::Streaming
        ) {
          dirty = true;
          if msg.content.trim().is_empty() {
            msg.error.get_or_insert_with(|| "上次应用退出时未完成生成".to_string());
            msg.status = GroupReplyStatus::Error;
          } else {
            msg.status = GroupReplyStatus::Done;
          }
        }
      }
    }
    if chat.archived_topics.len() > 30 {
      chat.archived_topics.truncate(30);
      dirty = true;
    }
  }

  let proxy_pools = root
    .get("proxyPools")
    .or_else(|| root.get("proxy_pools"))
    .and_then(|v| serde_json::from_value::<Vec<ProxyPool>>(v.clone()).ok())
    .unwrap_or_default();

  let prompt_templates = root
    .get("promptTemplates")
    .or_else(|| root.get("prompt_templates"))
    .and_then(|v| serde_json::from_value::<Vec<PromptTemplate>>(v.clone()).ok())
    .unwrap_or_else(default_prompt_templates);

  let mut seen_note_ids = std::collections::HashSet::new();
  let mut notes: Vec<NoteRecord> = root
    .get("notes")
    .and_then(|v| v.as_array())
    .map(|arr| {
      arr
        .iter()
        .filter_map(|item| serde_json::from_value::<NoteRecord>(item.clone()).ok())
        .filter(|n| !n.id.trim().is_empty() && seen_note_ids.insert(n.id.clone()))
        .collect()
    })
    .unwrap_or_default();
  notes.sort_by(|a, b| {
    b.pinned
      .cmp(&a.pinned)
      .then_with(|| b.updated_at_ms.cmp(&a.updated_at_ms))
  });
  if notes.len() > 500 {
    notes.truncate(500);
  }

  let mut seen_task_ids = std::collections::HashSet::new();
  let mut scheduled_tasks: Vec<ScheduledTaskRecord> = root
    .get("scheduledTasks")
    .or_else(|| root.get("scheduled_tasks"))
    .and_then(|v| v.as_array())
    .map(|arr| {
      arr
        .iter()
        .filter_map(|item| serde_json::from_value::<ScheduledTaskRecord>(item.clone()).ok())
        .filter(|t| !t.id.trim().is_empty() && seen_task_ids.insert(t.id.clone()))
        .collect()
    })
    .unwrap_or_default();
  if scheduled_tasks.len() > 200 {
    scheduled_tasks.truncate(200);
  }

  let seven_days_ago_ms = now_ms().saturating_sub(7 * 24 * 60 * 60 * 1000);
  let mut usage_metrics: Vec<AccountUsageSample> = root
    .get("usageMetrics")
    .or_else(|| root.get("usage_metrics"))
    .and_then(|v| v.as_array())
    .map(|arr| {
      arr
        .iter()
        .filter_map(|item| serde_json::from_value::<AccountUsageSample>(item.clone()).ok())
        .filter(|m| m.timestamp_ms >= seven_days_ago_ms)
        .collect()
    })
    .unwrap_or_default();
  if usage_metrics.len() > 2000 {
    let excess = usage_metrics.len() - 2000;
    usage_metrics.drain(0..excess);
  }

  Ok((
    AccountsStoreFile {
      version: STORE_VERSION,
      accounts,
      last_committed,
      pending_cleanup,
      pending_login_clear,
      group_chats: group_chats.into(),
      external_agents,
      cue_direct_chats: cue_direct_chats.into(),
      proxy_pools,
      custom_providers,
      prompt_templates,
      notes,
      scheduled_tasks,
      usage_metrics,
      settings,
    },
    dirty,
  ))
}

const AVATAR_FILE_PREFIX: &str = "file:avatars/";
const AVATAR_OFFLOAD_THRESHOLD_BYTES: usize = 2048;
const MAX_CUSTOM_AVATAR_INPUT_CHARS: usize = 750_000;
const MAX_CUSTOM_AVATAR_BYTES: usize = 512 * 1024;
const MAX_CUSTOM_AVATAR_DIMENSION: u32 = 512;

fn contains_ascii_case_insensitive(haystack: &[u8], needle: &[u8]) -> bool {
  if needle.is_empty() || haystack.len() < needle.len() {
    return false;
  }
  haystack
    .windows(needle.len())
    .any(|w| w.eq_ignore_ascii_case(needle))
}

fn validate_png_avatar(bytes: &[u8]) -> Result<(), String> {
  if bytes.len() < 33 || !bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
    return Err("PNG 头像文件头无效".to_string());
  }
  let mut pos = 8usize;
  let mut seen_ihdr = false;
  let mut seen_idat = false;
  let mut seen_iend = false;
  while pos + 12 <= bytes.len() {
    let chunk_len = u32::from_be_bytes([bytes[pos], bytes[pos + 1], bytes[pos + 2], bytes[pos + 3]]) as usize;
    let chunk_type = &bytes[pos + 4..pos + 8];
    let data_start = pos + 8;
    let Some(chunk_end) = data_start.checked_add(chunk_len).and_then(|v| v.checked_add(4)) else {
      return Err("PNG 头像数据块长度异常".to_string());
    };
    if chunk_end > bytes.len() {
      return Err("PNG 头像文件已截断或损坏".to_string());
    }
    if !seen_ihdr {
      if chunk_type != b"IHDR" || chunk_len != 13 {
        return Err("PNG 头像缺少有效的 IHDR 信息头".to_string());
      }
      let width = u32::from_be_bytes([
        bytes[data_start],
        bytes[data_start + 1],
        bytes[data_start + 2],
        bytes[data_start + 3],
      ]);
      let height = u32::from_be_bytes([
        bytes[data_start + 4],
        bytes[data_start + 5],
        bytes[data_start + 6],
        bytes[data_start + 7],
      ]);
      if width == 0
        || height == 0
        || width > MAX_CUSTOM_AVATAR_DIMENSION
        || height > MAX_CUSTOM_AVATAR_DIMENSION
      {
        return Err(format!(
          "头像尺寸超出限制（需在 1×1 至 {MAX_CUSTOM_AVATAR_DIMENSION}×{MAX_CUSTOM_AVATAR_DIMENSION} 像素之间）"
        ));
      }
      seen_ihdr = true;
    } else if chunk_type == b"IDAT" {
      seen_idat = true;
    } else if chunk_type == b"IEND" {
      if chunk_len != 0 || chunk_end != bytes.len() {
        return Err("PNG 头像包含非法尾部附加数据".to_string());
      }
      seen_iend = true;
      break;
    }
    pos = chunk_end;
  }
  if !seen_ihdr || !seen_idat || !seen_iend {
    return Err("PNG 头像结构不完整".to_string());
  }
  Ok(())
}

fn validate_jpeg_avatar(bytes: &[u8]) -> Result<(), String> {
  if bytes.len() < 24 || !bytes.starts_with(&[0xFF, 0xD8, 0xFF]) || !bytes.ends_with(&[0xFF, 0xD9]) {
    return Err("JPEG 头像格式无效或包含尾部附加数据".to_string());
  }
  let mut pos = 2usize;
  let mut dims: Option<(u32, u32)> = None;
  while pos + 4 <= bytes.len() {
    if bytes[pos] != 0xFF {
      break;
    }
    while pos < bytes.len() && bytes[pos] == 0xFF {
      pos += 1;
    }
    if pos >= bytes.len() {
      break;
    }
    let marker = bytes[pos];
    pos += 1;
    if marker == 0xD9 || marker == 0xDA {
      break;
    }
    if marker == 0x01 || (0xD0..=0xD7).contains(&marker) {
      continue;
    }
    if pos + 2 > bytes.len() {
      return Err("JPEG 头像分段损坏".to_string());
    }
    let seg_len = u16::from_be_bytes([bytes[pos], bytes[pos + 1]]) as usize;
    if seg_len < 2 || pos + seg_len > bytes.len() {
      return Err("JPEG 头像分段长度异常".to_string());
    }
    if matches!(marker, 0xC0 | 0xC1 | 0xC2) {
      if seg_len < 7 {
        return Err("JPEG 头像尺寸头损坏".to_string());
      }
      let height = u16::from_be_bytes([bytes[pos + 3], bytes[pos + 4]]) as u32;
      let width = u16::from_be_bytes([bytes[pos + 5], bytes[pos + 6]]) as u32;
      dims = Some((width, height));
      break;
    }
    pos += seg_len;
  }
  let Some((width, height)) = dims else {
    return Err("无法解析 JPEG 头像尺寸".to_string());
  };
  if width == 0
    || height == 0
    || width > MAX_CUSTOM_AVATAR_DIMENSION
    || height > MAX_CUSTOM_AVATAR_DIMENSION
  {
    return Err(format!(
      "头像尺寸超出限制（需在 1×1 至 {MAX_CUSTOM_AVATAR_DIMENSION}×{MAX_CUSTOM_AVATAR_DIMENSION} 像素之间）"
    ));
  }
  Ok(())
}

fn validate_webp_avatar(bytes: &[u8]) -> Result<(), String> {
  if bytes.len() < 30 || &bytes[0..4] != b"RIFF" || &bytes[8..12] != b"WEBP" {
    return Err("WebP 头像文件头无效".to_string());
  }
  let riff_size = u32::from_le_bytes([bytes[4], bytes[5], bytes[6], bytes[7]]) as usize;
  if riff_size + 8 != bytes.len() {
    return Err("WebP 头像长度不匹配或包含尾部附加数据".to_string());
  }
  let chunk = &bytes[12..16];
  let (width, height) = if chunk == b"VP8 " && bytes.len() >= 30 {
    let w = (u16::from_le_bytes([bytes[26], bytes[27]]) & 0x3FFF) as u32;
    let h = (u16::from_le_bytes([bytes[28], bytes[29]]) & 0x3FFF) as u32;
    (w, h)
  } else if chunk == b"VP8L" && bytes.len() >= 25 && bytes[20] == 0x2F {
    let bits = u32::from_le_bytes([bytes[21], bytes[22], bytes[23], bytes[24]]);
    let w = (bits & 0x3FFF) + 1;
    let h = ((bits >> 14) & 0x3FFF) + 1;
    (w, h)
  } else if chunk == b"VP8X" && bytes.len() >= 30 {
    let w = 1 + (bytes[24] as u32 | ((bytes[25] as u32) << 8) | ((bytes[26] as u32) << 16));
    let h = 1 + (bytes[27] as u32 | ((bytes[28] as u32) << 8) | ((bytes[29] as u32) << 16));
    (w, h)
  } else {
    return Err("不支持的 WebP 编码格式".to_string());
  };
  if width == 0
    || height == 0
    || width > MAX_CUSTOM_AVATAR_DIMENSION
    || height > MAX_CUSTOM_AVATAR_DIMENSION
  {
    return Err(format!(
      "头像尺寸超出限制（需在 1×1 至 {MAX_CUSTOM_AVATAR_DIMENSION}×{MAX_CUSTOM_AVATAR_DIMENSION} 像素之间）"
    ));
  }
  Ok(())
}

/// 严格校验并规范化自定义头像：
/// 1) 拒绝 SVG / HTML / 脚本 / 外链 URL / 任意文件协议；
/// 2) 限制体积（<= 512 KiB）与像素尺寸（<= 512×512，防解压炸弹）；
/// 3) 基于二进制魔数与结构块完整校验（PNG 块链 + 无 IEND 后缀、JPEG EOI、WebP RIFF 长度），
///    防止多态文件与 MIME 伪造，并以实测 MIME 重新生成标准 data URL。
pub fn validate_and_normalize_custom_avatar(raw: &str) -> Result<Option<String>, String> {
  use base64::Engine as _;
  let trimmed = raw.trim();
  if trimmed.is_empty() {
    return Ok(None);
  }
  if trimmed.len() > MAX_CUSTOM_AVATAR_INPUT_CHARS {
    return Err("头像图片过大，请控制在 512KB 以内".to_string());
  }
  let b64_payload = if let Some(rest) = trimmed.strip_prefix("data:") {
    let Some((meta, data)) = rest.split_once(',') else {
      return Err("头像数据格式无效".to_string());
    };
    let meta_lower = meta.trim().to_ascii_lowercase();
    if !matches!(
      meta_lower.as_str(),
      "image/png;base64" | "image/jpeg;base64" | "image/webp;base64"
    ) {
      return Err("仅支持 PNG / JPEG / WebP 头像图片，不支持 SVG 或其他类型".to_string());
    }
    data.trim()
  } else if trimmed.contains("://") || trimmed.contains(':') {
    return Err("自定义头像仅支持本地上传的 PNG / JPEG / WebP 图片，不允许外部链接".to_string());
  } else {
    trimmed
  };
  if b64_payload.is_empty() {
    return Err("头像图片内容为空".to_string());
  }
  let compact: String = b64_payload
    .chars()
    .filter(|c| !c.is_ascii_whitespace())
    .collect();
  let bytes = base64::engine::general_purpose::STANDARD
    .decode(&compact)
    .map_err(|_| "头像图片 Base64 解码失败".to_string())?;
  if bytes.len() < 24 || bytes.len() > MAX_CUSTOM_AVATAR_BYTES {
    return Err("头像图片体积超出安全限制（需在 24B 至 512KB 之间）".to_string());
  }
  for forbidden in [
    b"<svg".as_slice(),
    b"<?xml".as_slice(),
    b"<script".as_slice(),
    b"<html".as_slice(),
    b"<!doctype".as_slice(),
    b"javascript:".as_slice(),
  ] {
    if contains_ascii_case_insensitive(&bytes, forbidden) {
      return Err("检测到不安全文件内容，已拒绝保存该头像".to_string());
    }
  }
  let canonical_mime = if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
    validate_png_avatar(&bytes)?;
    "image/png"
  } else if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
    validate_jpeg_avatar(&bytes)?;
    "image/jpeg"
  } else if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
    validate_webp_avatar(&bytes)?;
    "image/webp"
  } else {
    return Err("仅支持 PNG / JPEG / WebP 头像图片，文件头校验未通过".to_string());
  };
  let normalized = base64::engine::general_purpose::STANDARD.encode(&bytes);
  Ok(Some(format!("data:{canonical_mime};base64,{normalized}")))
}

fn safe_avatar_uuid_prefix(uuid: &str) -> String {
  let clean: String = uuid
    .chars()
    .filter(|c| c.is_ascii_alphanumeric() || *c == '-')
    .take(48)
    .collect();
  if clean.is_empty() {
    "acc".to_string()
  } else {
    clean
  }
}

fn offload_single_avatar_file(
  avatars_dir: &Path,
  uuid_part: &str,
  kind_tag: &str,
  raw_avatar: &str,
) -> Option<String> {
  let mut hasher = Sha256::new();
  hasher.update(raw_avatar.as_bytes());
  let digest = hasher.finalize();
  let hash16: String = digest.iter().take(8).map(|b| format!("{b:02x}")).collect();
  let filename = if kind_tag.is_empty() {
    format!("{uuid_part}_{hash16}.b64")
  } else {
    format!("{uuid_part}_{kind_tag}_{hash16}.b64")
  };
  let target_path = avatars_dir.join(&filename);
  if !target_path.exists() {
    let tmp_path = avatars_dir.join(format!(".{filename}.tmp.{}", Uuid::new_v4().simple()));
    let wrote = File::create(&tmp_path)
      .and_then(|mut f| {
        f.write_all(raw_avatar.as_bytes())?;
        f.sync_all()
      })
      .and_then(|_| fs::rename(&tmp_path, &target_path));
    if wrote.is_err() {
      let _ = fs::remove_file(&tmp_path);
      return None;
    }
    if let Ok(entries) = fs::read_dir(avatars_dir) {
      let prefix = if kind_tag.is_empty() {
        format!("{uuid_part}_")
      } else {
        format!("{uuid_part}_{kind_tag}_")
      };
      let custom_prefix = format!("{uuid_part}_custom_");
      for entry in entries.flatten() {
        if let Some(name) = entry.file_name().to_str() {
          if !name.starts_with(&prefix) || !name.ends_with(".b64") || name == filename {
            continue;
          }
          if kind_tag.is_empty() && name.starts_with(&custom_prefix) {
            continue;
          }
          let _ = fs::remove_file(entry.path());
        }
      }
    }
  }
  Some(format!("{AVATAR_FILE_PREFIX}{filename}"))
}

fn offload_avatars_for_disk<'a>(
  store_path: &Path,
  store: &'a AccountsStoreFile,
) -> Cow<'a, AccountsStoreFile> {
  let Some(base_dir) = store_path.parent() else {
    return Cow::Borrowed(store);
  };
  let needs_offload = store.accounts.iter().any(|acc| {
    acc
      .avatar_url
      .as_deref()
      .is_some_and(|u| u.starts_with("data:image/") && u.len() >= AVATAR_OFFLOAD_THRESHOLD_BYTES)
      || acc
        .custom_avatar
        .as_deref()
        .is_some_and(|u| u.starts_with("data:image/") && u.len() >= AVATAR_OFFLOAD_THRESHOLD_BYTES)
  });
  if !needs_offload {
    return Cow::Borrowed(store);
  }

  let avatars_dir = base_dir.join("avatars");
  if fs::create_dir_all(&avatars_dir).is_err() {
    return Cow::Borrowed(store);
  }

  let mut cloned = store.clone();
  for acc in &mut cloned.accounts {
    let uuid_part = safe_avatar_uuid_prefix(&acc.uuid);
    if let Some(ref raw_avatar) = acc.avatar_url {
      if raw_avatar.starts_with("data:image/") && raw_avatar.len() >= AVATAR_OFFLOAD_THRESHOLD_BYTES {
        if let Some(offloaded) = offload_single_avatar_file(&avatars_dir, &uuid_part, "", raw_avatar) {
          acc.avatar_url = Some(offloaded);
        }
      }
    }
    if let Some(ref raw_custom) = acc.custom_avatar {
      if raw_custom.starts_with("data:image/") && raw_custom.len() >= AVATAR_OFFLOAD_THRESHOLD_BYTES {
        if let Some(offloaded) =
          offload_single_avatar_file(&avatars_dir, &uuid_part, "custom", raw_custom)
        {
          acc.custom_avatar = Some(offloaded);
        }
      }
    }
  }
  Cow::Owned(cloned)
}

fn hydrate_offloaded_avatars(store_path: &Path, store: &mut AccountsStoreFile) {
  let Some(base_dir) = store_path.parent() else {
    return;
  };
  let avatars_dir = base_dir.join("avatars");
  for acc in &mut store.accounts {
    if let Some(ref raw_avatar) = acc.avatar_url {
      if let Some(filename) = raw_avatar.strip_prefix(AVATAR_FILE_PREFIX) {
        if filename.is_empty()
          || filename.contains('/')
          || filename.contains('\\')
          || filename.contains("..")
        {
          acc.avatar_url = None;
        } else {
          let path = avatars_dir.join(filename);
          let is_symlink = fs::symlink_metadata(&path)
            .map(|m| m.file_type().is_symlink())
            .unwrap_or(true);
          if is_symlink {
            acc.avatar_url = None;
          } else {
            match fs::read_to_string(&path) {
              Ok(data_url) if data_url.starts_with("data:image/") => {
                acc.avatar_url = Some(data_url);
              }
              _ => {
                acc.avatar_url = None;
              }
            }
          }
        }
      }
    }
    if let Some(ref raw_custom) = acc.custom_avatar {
      if let Some(filename) = raw_custom.strip_prefix(AVATAR_FILE_PREFIX) {
        if filename.is_empty()
          || filename.contains('/')
          || filename.contains('\\')
          || filename.contains("..")
        {
          acc.custom_avatar = None;
        } else {
          let path = avatars_dir.join(filename);
          let is_symlink = fs::symlink_metadata(&path)
            .map(|m| m.file_type().is_symlink())
            .unwrap_or(true);
          if is_symlink {
            acc.custom_avatar = None;
          } else {
            match fs::read_to_string(&path)
              .ok()
              .and_then(|s| validate_and_normalize_custom_avatar(&s).ok().flatten())
            {
              Some(valid_data_url) => {
                acc.custom_avatar = Some(valid_data_url);
              }
              None => {
                acc.custom_avatar = None;
              }
            }
          }
        }
      }
    }
  }
}

pub fn remove_offloaded_avatars_for_uuid(store_path: &Path, uuid: &str) {
  let Some(base_dir) = store_path.parent() else {
    return;
  };
  let avatars_dir = base_dir.join("avatars");
  if !avatars_dir.is_dir() {
    return;
  }
  let prefix = format!("{}_", safe_avatar_uuid_prefix(uuid));
  if let Ok(entries) = fs::read_dir(&avatars_dir) {
    for entry in entries.flatten() {
      if let Some(name) = entry.file_name().to_str() {
        if name.starts_with(&prefix) && name.ends_with(".b64") {
          let _ = fs::remove_file(entry.path());
        }
      }
    }
  }
}

pub const CUSTOM_REPLY_SOUND_FILE_SENTINEL: &str = "file:custom_reply_sound";

pub fn write_offloaded_custom_reply_sound(
  app_data_dir: &Path,
  data_url: &str,
) -> Result<(), String> {
  fs::create_dir_all(app_data_dir).map_err(|e| format!("创建配置目录失败: {e}"))?;
  let target = app_data_dir.join("custom_reply_sound.dataurl");
  let tmp = app_data_dir.join(format!(".custom_reply_sound.tmp.{}", Uuid::new_v4().simple()));
  {
    let mut file = File::create(&tmp).map_err(|e| format!("创建音效缓存失败: {e}"))?;
    file
      .write_all(data_url.as_bytes())
      .map_err(|e| format!("写入音效缓存失败: {e}"))?;
    file
      .sync_all()
      .map_err(|e| format!("同步音效缓存失败: {e}"))?;
  }
  fs::rename(&tmp, &target).map_err(|e| {
    let _ = fs::remove_file(&tmp);
    format!("保存音效缓存失败: {e}")
  })
}

pub fn load_offloaded_custom_reply_sound(app_data_dir: &Path) -> Option<String> {
  let target = app_data_dir.join("custom_reply_sound.dataurl");
  let content = fs::read_to_string(target).ok()?;
  if content.starts_with("data:audio/") && content.len() <= 2_900_000 {
    Some(content)
  } else {
    None
  }
}

pub fn remove_offloaded_custom_reply_sound(app_data_dir: &Path) {
  let _ = fs::remove_file(app_data_dir.join("custom_reply_sound.dataurl"));
}

static LAST_SAVED_STORE_HASHES: OnceLock<Mutex<HashMap<PathBuf, (u64, u64)>>> = OnceLock::new();

pub fn save_store_atomic(path: &Path, store: &AccountsStoreFile) -> Result<(), String> {
  if let Some(parent) = path.parent() {
    fs::create_dir_all(parent).map_err(|e| format!("创建配置目录失败: {e}"))?;
  }
  let disk_store = offload_avatars_for_disk(path, store);
  let bytes =
    serde_json::to_vec(disk_store.as_ref()).map_err(|e| format!("序列化配置失败: {e}"))?;
  let mut hasher = std::collections::hash_map::DefaultHasher::new();
  bytes.hash(&mut hasher);
  let sig = (hasher.finish(), bytes.len() as u64);
  if let Ok(meta) = fs::metadata(path) {
    if meta.len() == sig.1 {
      let cache = LAST_SAVED_STORE_HASHES.get_or_init(|| Mutex::new(HashMap::new()));
      let guard = cache.lock().unwrap_or_else(|e| e.into_inner());
      if guard.get(path) == Some(&sig) {
        #[cfg(unix)]
        {
          use std::os::unix::fs::PermissionsExt;
          if meta.permissions().mode() & 0o777 != 0o600 {
            fs::set_permissions(path, fs::Permissions::from_mode(0o600))
              .map_err(|e| format!("设置配置文件权限失败: {e}"))?;
          }
        }
        return Ok(());
      }
    }
  }
  let tmp_name = format!(
    ".accounts.json.tmp.{}",
    Uuid::new_v4().simple()
  );
  let tmp_path = path.with_file_name(tmp_name);

  {
    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
      use std::os::unix::fs::OpenOptionsExt;
      options.mode(0o600);
    }
    let mut file = options.open(&tmp_path).map_err(|e| format!("创建临时配置文件失败: {e}"))?;
    #[cfg(unix)]
    {
      use std::os::unix::fs::PermissionsExt;
      file.set_permissions(fs::Permissions::from_mode(0o600))
        .map_err(|e| format!("设置临时配置文件权限失败: {e}"))?;
    }
    file
      .write_all(&bytes)
      .map_err(|e| format!("写入临时配置文件失败: {e}"))?;
    file
      .sync_all()
      .map_err(|e| format!("同步临时配置文件失败: {e}"))?;
  }

  fs::rename(&tmp_path, path).map_err(|e| {
    let _ = fs::remove_file(&tmp_path);
    format!("原子替换 accounts.json 失败: {e}")
  })?;
  let cache = LAST_SAVED_STORE_HASHES.get_or_init(|| Mutex::new(HashMap::new()));
  cache
    .lock()
    .unwrap_or_else(|e| e.into_inner())
    .insert(path.to_path_buf(), sig);
  Ok(())
}

pub fn load_or_migrate_store(path: &Path) -> LoadedAccountsStore {
  if !path.exists() {
    return LoadedAccountsStore {
      store: AccountsStoreFile::default(),
      conflicts: Vec::new(),
      startup_notice: None,
    };
  }

  let raw = match fs::read_to_string(path) {
    Ok(content) => content,
    Err(err) => {
      return LoadedAccountsStore {
        store: AccountsStoreFile::default(),
        conflicts: Vec::new(),
        startup_notice: Some(format!("读取 accounts.json 失败，已回退管理页: {err}")),
      };
    }
  };

  let parsed: Value = match serde_json::from_str(&raw) {
    Ok(v) => v,
    Err(_) => {
      return LoadedAccountsStore {
        store: AccountsStoreFile::default(),
        conflicts: Vec::new(),
        startup_notice: Some("本地 accounts.json 配置损坏，已回退管理页".to_string()),
      };
    }
  };

  let (mut store, migrated) = match migrate_from_value(parsed) {
    Ok(res) => res,
    Err(reason) => {
      return LoadedAccountsStore {
        store: AccountsStoreFile::default(),
        conflicts: Vec::new(),
        startup_notice: Some(format!("解析 accounts.json 失败（{reason}），已回退管理页")),
      };
    }
  };
  hydrate_offloaded_avatars(path, &mut store);

  let conflicts = detect_conflicts(&store.accounts);
  if !conflicts.is_empty() {
    store.last_committed = None;
    return LoadedAccountsStore {
      store,
      conflicts,
      startup_notice: Some("检测到账号 UUID 归属冲突，已停留在管理页等待处理".to_string()),
    };
  }

  if migrated {
    if let Err(err) = save_store_atomic(path, &store) {
      return LoadedAccountsStore {
        store,
        conflicts: Vec::new(),
        startup_notice: Some(format!("旧版 Muse 配置原子迁移写盘失败: {err}")),
      };
    }
  }

  LoadedAccountsStore {
    store,
    conflicts: Vec::new(),
    startup_notice: None,
  }
}

#[cfg(test)]
mod tests {
  use super::{
    format_cue_role_uuid, migrate_from_value, parse_cue_role_uuid, GroupWorkflowMode, STORE_VERSION,
  };
  use serde_json::json;

  #[test]
  fn migrate_proxy_url_accepts_camel_snake_and_malformed_types() {
    let raw = json!({
      "version": 2,
      "accounts": [
        {
          "providerId": "muse",
          "uuid": "00000000-0000-4000-8000-000000000001",
          "alias": "camel",
          "proxyUrl": " http://127.0.0.1:7890 "
        },
        {
          "providerId": "muse",
          "uuid": "00000000-0000-4000-8000-000000000002",
          "alias": "snake",
          "proxy_url": "http://127.0.0.1:8888"
        },
        {
          "providerId": "muse",
          "uuid": "00000000-0000-4000-8000-000000000003",
          "alias": "null_and_empty",
          "proxyUrl": null,
          "proxy_url": "   "
        },
        {
          "providerId": "muse",
          "uuid": "00000000-0000-4000-8000-000000000004",
          "alias": "bad_type",
          "proxyUrl": 12345
        }
      ]
    });

    let (store, _) = migrate_from_value(raw).expect("migrate should tolerate malformed proxyUrl");
    assert_eq!(store.accounts.len(), 4);
    assert_eq!(store.accounts[0].proxy_url.as_deref(), Some("http://127.0.0.1:7890"));
    assert_eq!(store.accounts[1].proxy_url.as_deref(), Some("http://127.0.0.1:8888"));
    assert_eq!(store.accounts[2].proxy_url, None);
    assert_eq!(store.accounts[3].proxy_url, None);
    assert!(store.settings.minimize_to_tray);
    assert!(!store.settings.global_shortcut.is_empty());
  }

  #[test]
  fn migrate_custom_providers_settings_and_drops_orphans() {
    let raw = json!({
      "version": 2,
      "customProviders": [
        {
          "id": "custom-abcd1234",
          "name": "Gemini",
          "entryUrl": "https://gemini.google.com/"
        }
      ],
      "lastCommitted": {
        "providerId": "custom-abcd1234",
        "uuid": "00000000-0000-4000-8000-000000000010"
      },
      "settings": {
        "minimizeToTray": false,
        "globalShortcut": "Alt+Space"
      },
      "accounts": [
        {
          "providerId": "muse",
          "uuid": "00000000-0000-4000-8000-000000000001",
          "alias": "m1"
        },
        {
          "providerId": "custom-abcd1234",
          "uuid": "00000000-0000-4000-8000-000000000010",
          "alias": "gemini1"
        },
        {
          "providerId": "custom-deleted99",
          "uuid": "00000000-0000-4000-8000-000000000011",
          "alias": "orphan"
        }
      ]
    });

    let (store, dirty) = migrate_from_value(raw).expect("custom provider store should migrate cleanly");
    assert!(dirty);
    assert_eq!(store.custom_providers.len(), 1);
    assert_eq!(store.custom_providers[0].id, "custom-abcd1234");
    assert_eq!(
      store.last_committed.as_ref().map(|k| k.provider_id.as_str()),
      Some("custom-abcd1234")
    );
    assert_eq!(store.accounts.len(), 2);
    assert_eq!(store.accounts[0].alias, "m1");
    assert_eq!(store.accounts[1].alias, "gemini1");
    assert!(!store.settings.minimize_to_tray);
    assert_eq!(store.settings.global_shortcut, "Alt+Space");
  }

  #[test]
  fn migrate_topics_templates_and_webdav_auto_sync() {
    let raw = json!({
      "version": 2,
      "accounts": [
        {
          "providerId": "cue",
          "uuid": "00000000-0000-4000-8000-000000000077",
          "alias": "c1",
          "authState": "authenticated"
        }
      ],
      "cueDirectChats": [
        {
          "accountUuid": "00000000-0000-4000-8000-000000000077",
          "activeTopicId": "t-cur",
          "activeTopicTitle": "当前话题",
          "archivedTopics": [
            {
              "id": "t-1",
              "title": "旧话题",
              "updatedAtMs": 1700000000000u64,
              "messages": [
                {
                  "id": "m1",
                  "role": "user",
                  "content": "hello",
                  "createdAtMs": 1700000000000u64,
                  "status": "done"
                }
              ]
            }
          ],
          "messages": []
        }
      ],
      "promptTemplates": [
        {
          "id": "p1",
          "shortcut": "tldr",
          "title": "一句话总结",
          "content": "请总结："
        }
      ],
      "settings": {
        "webdav": {
          "url": "https://dav.example.com/dav/",
          "autoSyncEnabled": true,
          "autoPullOnStartup": false,
          "autoPushIntervalMins": 5,
          "autoIncludeProxy": true,
          "syncPassphrase": "secret"
        }
      }
    });
    let (store, _) = migrate_from_value(raw).expect("migrate topics/templates/webdav");
    assert_eq!(store.cue_direct_chats[0].active_topic_id.as_deref(), Some("t-cur"));
    assert_eq!(store.cue_direct_chats[0].archived_topics.len(), 1);
    assert_eq!(store.prompt_templates.len(), 1);
    assert_eq!(store.prompt_templates[0].shortcut, "tldr");
    assert!(store.settings.webdav.auto_sync_enabled);
    assert!(!store.settings.webdav.auto_pull_on_startup);
    assert_eq!(store.settings.webdav.auto_push_interval_mins, 5);
    assert!(store.settings.webdav.auto_include_proxy);
    assert_eq!(store.settings.webdav.sync_passphrase, "secret");
  }

  #[test]
  fn migrate_cookie_expiry_supports_camel_snake_and_clears_logged_out() {
    let raw = json!({
      "version": 2,
      "accounts": [
        {
          "providerId": "muse",
          "uuid": "00000000-0000-4000-8000-000000000021",
          "alias": "auth_camel",
          "authState": "authenticated",
          "cookieExpiresAtMs": 1800000000000u64,
          "cookieSessionOnly": false
        },
        {
          "providerId": "muse",
          "uuid": "00000000-0000-4000-8000-000000000022",
          "alias": "session_snake",
          "auth_state": "authenticated",
          "cookie_session_only": true
        },
        {
          "providerId": "muse",
          "uuid": "00000000-0000-4000-8000-000000000023",
          "alias": "logged_out_cleared",
          "authState": "logged_out",
          "cookieExpiresAtMs": 1800000000000u64,
          "cookieSessionOnly": true
        }
      ]
    });

    let (store, _) = migrate_from_value(raw).expect("migrate cookie expiry should succeed");
    assert_eq!(store.accounts.len(), 3);
    assert_eq!(store.accounts[0].cookie_expires_at_ms, Some(1_800_000_000_000));
    assert!(!store.accounts[0].cookie_session_only);
    assert_eq!(store.accounts[1].cookie_expires_at_ms, None);
    assert!(store.accounts[1].cookie_session_only);
    assert_eq!(store.accounts[2].cookie_expires_at_ms, None);
    assert!(!store.accounts[2].cookie_session_only);
  }

  #[test]
  fn migrate_group_chats_prunes_orphans_and_recovers_inflight_messages() {
    use super::GroupReplyStatus;

    let raw = json!({
      "version": 2,
      "accounts": [
        {
          "providerId": "muse",
          "uuid": "00000000-0000-4000-8000-000000000031",
          "alias": "m1",
          "authState": "authenticated"
        }
      ],
      "groupChats": [
        {
          "id": "g1",
          "name": "研究群",
          "members": [
            { "providerId": "muse", "uuid": "00000000-0000-4000-8000-000000000031" },
            { "providerId": "muse", "uuid": "00000000-0000-4000-8000-000000000031" },
            { "providerId": "hark", "uuid": "00000000-0000-4000-8000-000000000099" }
          ],
          "sharedContext": "  使用简体中文回答  ",
          "sharedSkills": [
            {
              "id": "sk1",
              "name": "严谨校验",
              "description": "检查边界条件",
              "content": "给出结论前说明前置条件",
              "enabled": true
            }
          ],
          "memberRoles": [
            {
              "member": { "providerId": "muse", "uuid": "00000000-0000-4000-8000-000000000031" },
              "role": "主架构师"
            },
            {
              "member": { "providerId": "hark", "uuid": "00000000-0000-4000-8000-000000000099" },
              "role": "已移除成员角色"
            }
          ],
          "messages": [
            {
              "id": "m_stream_partial",
              "role": "assistant",
              "senderName": "m1",
              "content": "partial reply",
              "status": "streaming"
            },
            {
              "id": "m_sending_empty",
              "role": "assistant",
              "senderName": "m1",
              "content": "",
              "status": "sending"
            },
            {
              "id": "m_queued_empty",
              "role": "assistant",
              "senderName": "m1",
              "content": "",
              "status": "queued"
            }
          ]
        }
      ]
    });

    let (store, dirty) = migrate_from_value(raw).expect("migrate groupChats should succeed");
    assert!(dirty);
    assert_eq!(store.group_chats.len(), 1);
    let g = &store.group_chats[0];
    assert_eq!(g.members.len(), 1);
    assert_eq!(g.members[0].uuid, "00000000-0000-4000-8000-000000000031");
    assert_eq!(g.shared_context, "使用简体中文回答");
    assert_eq!(g.shared_skills.len(), 1);
    assert_eq!(g.shared_skills[0].name, "严谨校验");
    assert_eq!(g.member_roles.len(), 1);
    assert_eq!(g.member_roles[0].role, "主架构师");
    assert_eq!(g.messages.len(), 3);
    assert_eq!(g.messages[0].status, GroupReplyStatus::Done);
    assert_eq!(g.messages[1].status, GroupReplyStatus::Error);
    assert!(g.messages[1].error.is_some());
    assert_eq!(g.messages[2].status, GroupReplyStatus::Error);
  }

  #[test]
  fn migrate_external_agents_workflow_and_thread_bindings_roundtrip() {
    use super::{ExternalAgentKind, GroupWorkflowMode};

    let raw = json!({
      "version": 2,
      "accounts": [
        {
          "providerId": "muse",
          "uuid": "00000000-0000-4000-8000-000000000041",
          "alias": "m1",
          "authState": "authenticated"
        }
      ],
      "externalAgents": [
        {
          "id": "00000000-0000-4000-8000-000000000051",
          "kind": "openai_api",
          "name": "DeepSeek-R",
          "baseUrl": "https://api.deepseek.com/v1",
          "apiKey": "sk-test",
          "model": "deepseek-chat"
        },
        {
          "id": "00000000-0000-4000-8000-000000000052",
          "kind": "local_cli",
          "name": "ClaudeCLI",
          "command": "claude",
          "args": ["-p"],
          "workdir": "/tmp"
        },
        {
          "id": "invalid-id",
          "kind": "local_cli",
          "name": "BadAgent"
        }
      ],
      "groupChats": [
        {
          "id": "g_hybrid",
          "name": "混合协同群",
          "members": [
            { "providerId": "muse", "uuid": "00000000-0000-4000-8000-000000000041" },
            { "providerId": "api", "uuid": "00000000-0000-4000-8000-000000000051" },
            { "providerId": "cli", "uuid": "00000000-0000-4000-8000-000000000052" }
          ],
          "workflowMode": "review",
          "maxRelayHops": 9,
          "threadBindings": [
            {
              "member": { "providerId": "muse", "uuid": "00000000-0000-4000-8000-000000000041" },
              "threadUrl": "https://muse.ai/c/thread-123",
              "updatedAtMs": 12345
            },
            {
              "member": { "providerId": "hark", "uuid": "00000000-0000-4000-8000-000000000099" },
              "threadUrl": "https://app.hark.com/chat"
            }
          ],
          "messages": [
            {
              "id": "m1",
              "role": "assistant",
              "sender": { "providerId": "api", "uuid": "00000000-0000-4000-8000-000000000051" },
              "senderName": "DeepSeek-R",
              "content": "review ok",
              "stageLabel": "交叉评审",
              "hopDepth": 1
            }
          ]
        }
      ]
    });

    let (store, dirty) = migrate_from_value(raw).expect("migrate hybrid store should succeed");
    assert!(dirty);
    assert_eq!(store.external_agents.len(), 2);
    assert_eq!(store.external_agents[0].kind, ExternalAgentKind::OpenaiApi);
    assert_eq!(store.external_agents[1].kind, ExternalAgentKind::LocalCli);
    assert_eq!(store.group_chats.len(), 1);
    let g = &store.group_chats[0];
    assert_eq!(g.members.len(), 3);
    assert_eq!(g.workflow_mode, GroupWorkflowMode::Review);
    assert_eq!(g.max_relay_hops, 3);
    assert_eq!(g.thread_bindings.len(), 1);
    assert_eq!(g.thread_bindings[0].thread_url, "https://muse.ai/c/thread-123");
    assert_eq!(g.messages[0].stage_label.as_deref(), Some("交叉评审"));
    assert_eq!(g.messages[0].hop_depth, 1);

    let reserialized = serde_json::to_value(&store).expect("serialize store");
    let (roundtrip, dirty2) = migrate_from_value(reserialized).expect("roundtrip migrate");
    assert!(!dirty2);
    assert_eq!(roundtrip.external_agents, store.external_agents);
    assert_eq!(roundtrip.group_chats[0].workflow_mode, GroupWorkflowMode::Review);
    assert_eq!(roundtrip.group_chats[0].thread_bindings, g.thread_bindings);
    assert!(!roundtrip.settings.auto_approve);

    let with_auto = serde_json::json!({
      "version": 1,
      "accounts": [],
      "settings": { "minimizeToTray": false, "autoApprove": true }
    });
    let (migrated_auto, _) = migrate_from_value(with_auto).expect("migrate settings with autoApprove");
    assert!(!migrated_auto.settings.minimize_to_tray);
    assert!(migrated_auto.settings.auto_approve);
  }

  #[test]
  fn migrate_lightweight_chat_and_multi_provider_direct_chats() {
    let raw = json!({
      "version": 2,
      "accounts": [
        {
          "providerId": "cue",
          "uuid": "00000000-0000-4000-8000-000000000061",
          "alias": "c1",
          "authState": "authenticated"
        },
        {
          "providerId": "hark",
          "uuid": "00000000-0000-4000-8000-000000000062",
          "alias": "h1",
          "authState": "authenticated",
          "lightweightChat": true
        },
        {
          "providerId": "muse",
          "uuid": "00000000-0000-4000-8000-000000000063",
          "alias": "m1",
          "authState": "authenticated",
          "lightweight_chat": true
        }
      ],
      "cueDirectChats": [
        {
          "accountUuid": "00000000-0000-4000-8000-000000000061",
          "messages": []
        },
        {
          "providerId": "hark",
          "accountUuid": "00000000-0000-4000-8000-000000000062",
          "threadUrl": "https://app.hark.com/chat/1",
          "messages": []
        },
        {
          "providerId": "muse",
          "accountUuid": "00000000-0000-4000-8000-000000000099",
          "messages": []
        }
      ]
    });

    let (store, _) = migrate_from_value(raw).expect("migrate lightweight direct chats");
    assert!(!store.accounts[0].lightweight_chat);
    assert!(store.accounts[1].lightweight_chat);
    assert!(store.accounts[2].lightweight_chat);
    assert_eq!(store.cue_direct_chats.len(), 2);
    assert_eq!(store.cue_direct_chats[0].provider_id, None);
    assert_eq!(
      store.cue_direct_chats[1].provider_id,
      Some(crate::providers::ProviderId::hark())
    );
  }

  #[test]
  fn migrate_notification_settings_defaults_and_preserves_overrides() {
    let legacy = json!({
      "version": 2,
      "accounts": [],
      "settings": { "minimizeToTray": true }
    });
    let (migrated, _) = migrate_from_value(legacy).expect("migrate legacy settings");
    assert!(migrated.settings.reply_notification_enabled);
    assert_eq!(migrated.settings.ui_zoom_percent, 100);
    assert!(migrated.settings.reply_sound_enabled);
    assert_eq!(migrated.settings.reply_sound_preset, "crystal");
    assert_eq!(migrated.settings.reply_sound_volume, 85);
    assert!(migrated.settings.reply_sound_custom_name.is_none());
    assert!(migrated.settings.reply_sound_custom_data_url.is_none());
    assert!(!migrated.settings.notify_only_when_background);

    let custom = json!({
      "version": 2,
      "accounts": [],
      "settings": {
        "uiZoomPercent": 85,
        "replyNotificationEnabled": false,
        "replySoundEnabled": false,
        "replySoundPreset": "marimba",
        "replySoundVolume": 95,
        "replySoundCustomName": "ding.wav",
        "replySoundCustomDataUrl": "data:audio/wav;base64,AAAA",
        "notifyOnlyWhenBackground": true
      }
    });
    let (migrated_custom, _) = migrate_from_value(custom).expect("migrate custom notification settings");
    assert!(!migrated_custom.settings.reply_notification_enabled);
    assert_eq!(migrated_custom.settings.ui_zoom_percent, 85);
    assert!(!migrated_custom.settings.reply_sound_enabled);
    assert_eq!(migrated_custom.settings.reply_sound_preset, "marimba");
    assert_eq!(migrated_custom.settings.reply_sound_volume, 95);
    assert_eq!(migrated_custom.settings.reply_sound_custom_name.as_deref(), Some("ding.wav"));
    assert_eq!(
      migrated_custom.settings.reply_sound_custom_data_url.as_deref(),
      Some("data:audio/wav;base64,AAAA")
    );
    assert!(migrated_custom.settings.notify_only_when_background);

    let invalid_preset = json!({
      "version": 2,
      "accounts": [],
      "settings": {
        "replySoundPreset": "unknown-tone"
      }
    });
    let (migrated_invalid, _) = migrate_from_value(invalid_preset).expect("migrate invalid preset");
    assert_eq!(migrated_invalid.settings.reply_sound_preset, "crystal");

    let bridge_cfg = json!({
      "version": 2,
      "accounts": [],
      "settings": {
        "browserBridge": {
          "enabled": true,
          "port": 18888,
          "token": "abc123token",
          "maxAgentSteps": 20,
          "requireApprovalForSensitive": false
        },
        "imChannels": [{
          "id": "im_wx_1",
          "name": "微信个人助手",
          "kind": "wechat_ilink",
          "enabled": true,
          "targetKind": "group",
          "targetGroupId": "g1",
          "replyMode": "summary",
          "allowedSenders": ["o9cq@im.wechat"],
          "wechatBotToken": "wx_tok_1"
        }]
      }
    });
    let (migrated_bridge, _) = migrate_from_value(bridge_cfg).expect("migrate browser bridge settings");
    assert!(migrated_bridge.settings.browser_bridge.enabled);
    assert_eq!(migrated_bridge.settings.browser_bridge.port, 18888);
    assert_eq!(migrated_bridge.settings.browser_bridge.token, "abc123token");
    assert_eq!(migrated_bridge.settings.browser_bridge.max_agent_steps, 20);
    assert!(!migrated_bridge.settings.browser_bridge.require_approval_for_sensitive);
    assert_eq!(migrated_bridge.settings.im_channels.len(), 1);
    assert_eq!(migrated_bridge.settings.im_channels[0].kind, super::ImChannelKind::WechatIlink);
    assert_eq!(migrated_bridge.settings.im_channels[0].wechat_bot_token, "wx_tok_1");

    let zoom_clamp = json!({
      "version": 2,
      "accounts": [],
      "settings": { "uiZoomPercent": 40 }
    });
    let (migrated_low, _) = migrate_from_value(zoom_clamp).expect("migrate low zoom");
    assert_eq!(migrated_low.settings.ui_zoom_percent, 70);
    let zoom_high = json!({
      "version": 2,
      "accounts": [],
      "settings": { "uiZoomPercent": 220 }
    });
    let (migrated_high, _) = migrate_from_value(zoom_high).expect("migrate high zoom");
    assert_eq!(migrated_high.settings.ui_zoom_percent, 150);
  }

  #[test]
  fn parse_cue_role_uuid_commander_and_notes_roundtrip() {
    let base = "11111111-1111-4111-8111-111111111111";
    assert_eq!(
      parse_cue_role_uuid(base),
      Some((base.to_string(), None))
    );
    let composite = format_cue_role_uuid(base, "agent_writer");
    assert_eq!(
      parse_cue_role_uuid(&composite),
      Some((base.to_string(), Some("agent_writer".to_string())))
    );
    assert!(parse_cue_role_uuid(&format!("{base}#")).is_none());

    let val = json!({
      "version": STORE_VERSION,
      "accounts": [{
        "providerId": "cue",
        "uuid": base,
        "alias": "Cue主号",
        "authState": "authenticated"
      }],
      "groupChats": [{
        "id": "g1",
        "name": "指挥团",
        "members": [
          { "providerId": "cue", "uuid": format!("{base}#role_a") },
          { "providerId": "cue", "uuid": format!("{base}#role_b") }
        ],
        "workflowMode": "commander",
        "commander": { "providerId": "cue", "uuid": format!("{base}#role_a") }
      }],
      "notes": [{
        "id": "n1",
        "title": "项目备忘",
        "content": "# 正文",
        "tags": ["arch"],
        "pinned": true,
        "createdAtMs": 100,
        "updatedAtMs": 200
      }]
    });
    let (migrated, _) = migrate_from_value(val).expect("migrate cue roles & notes");
    assert_eq!(migrated.group_chats.len(), 1);
    assert_eq!(migrated.group_chats[0].members.len(), 2);
    assert_eq!(migrated.group_chats[0].workflow_mode, GroupWorkflowMode::Commander);
    assert_eq!(
      migrated.group_chats[0]
        .commander
        .as_ref()
        .map(|k| k.uuid.as_str()),
      Some("11111111-1111-4111-8111-111111111111#role_a")
    );
    assert_eq!(migrated.notes.len(), 1);
    assert_eq!(migrated.notes[0].title, "项目备忘");
  }

  #[test]
  fn group_chat_message_media_and_remote_id_roundtrip() {
    use super::*;
    let base = "11111111-1111-4111-8111-111111111111";
    let temp_dir = std::env::temp_dir().join(format!("maam-storage-media-test-{}", Uuid::new_v4()));
    std::fs::create_dir_all(&temp_dir).expect("create temp dir");
    let store_path = temp_dir.join("accounts.json");

    let expected_media = vec![
      GroupMediaAttachment {
        kind: "image".to_string(),
        url: String::new(),
        mime_type: Some("image/png".to_string()),
        name: Some("paris_photo.png".to_string()),
        local_path: Some("abc.png".to_string()),
        text_preview: None,
        size_bytes: Some(5529730),
        sync_blob_sha256: None,
      },
      GroupMediaAttachment {
        kind: "document".to_string(),
        url: String::new(),
        mime_type: Some("application/pdf".to_string()),
        name: Some("测试文档.pdf".to_string()),
        local_path: Some("def.pdf".to_string()),
        text_preview: None,
        size_bytes: Some(134867),
        sync_blob_sha256: None,
      },
    ];
    let val = json!({
      "version": STORE_VERSION,
      "accounts": [{
        "providerId": "cue",
        "uuid": base,
        "alias": "Cue测试"
      }],
      "groupChats": [{
        "id": "grp-media-1",
        "name": "测试群",
        "members": [{ "providerId": "cue", "uuid": base }],
        "createdAtMs": 100,
        "messages": [{
          "id": "msg-media-1",
          "role": "assistant",
          "sender": { "providerId": "cue", "uuid": base },
          "senderName": "Cue测试",
          "content": "已生成",
          "createdAtMs": 200,
          "status": "done",
          "media": expected_media,
          "remoteId": "LIXVTg5yhUo24pyKHNNdei"
        }]
      }]
    });

    let (migrated, _) = migrate_from_value(val).expect("migrate_from_value");
    let mig_msg = &migrated.group_chats[0].messages[0];
    assert_eq!(mig_msg.media, expected_media);
    assert_eq!(mig_msg.remote_id.as_deref(), Some("LIXVTg5yhUo24pyKHNNdei"));

    save_store_atomic(&store_path, &migrated).expect("save store");
    let reloaded = load_or_migrate_store(&store_path).store;
    let msg = &reloaded.group_chats[0].messages[0];
    assert_eq!(msg.media, expected_media);
    assert_eq!(msg.remote_id.as_deref(), Some("LIXVTg5yhUo24pyKHNNdei"));

    let _ = std::fs::remove_dir_all(&temp_dir);
  }

  #[test]
  fn migrate_keep_alive_settings_defaults_and_clamps() {
    let empty_val = json!({
      "version": STORE_VERSION,
      "accounts": [],
      "settings": {}
    });
    let (def_store, _) = migrate_from_value(empty_val).expect("migrate defaults");
    assert_eq!(def_store.settings.max_warm_desktop_views, super::DEFAULT_WARM_DESKTOP_VIEWS);
    assert_eq!(def_store.settings.idle_reclaim_mins, super::DEFAULT_IDLE_RECLAIM_MINS);
    assert!(def_store.settings.persistent_keep_alive_enabled);

    let low_val = json!({
      "version": STORE_VERSION,
      "accounts": [],
      "settings": {
        "maxWarmDesktopViews": 0,
        "idleReclaimMins": 0,
        "persistentKeepAliveEnabled": false
      }
    });
    let (low_store, _) = migrate_from_value(low_val).expect("migrate low");
    assert_eq!(low_store.settings.max_warm_desktop_views, 1);
    assert_eq!(low_store.settings.idle_reclaim_mins, 0);
    assert!(!low_store.settings.persistent_keep_alive_enabled);

    let high_val = json!({
      "version": STORE_VERSION,
      "accounts": [],
      "settings": {
        "max_warm_desktop_views": 99,
        "idle_reclaim_mins": 300
      }
    });
    let (high_store, _) = migrate_from_value(high_val).expect("migrate high");
    assert_eq!(high_store.settings.max_warm_desktop_views, 24);
    assert_eq!(high_store.settings.idle_reclaim_mins, 180);
  }

  #[test]
  fn memory_pressure_policy_defaults_normalizes_and_roundtrips() {
    assert_eq!(
      super::AppSettings::default().memory_pressure_policy,
      super::DEFAULT_MEMORY_PRESSURE_POLICY
    );
    let from_empty: super::AppSettings =
      serde_json::from_value(json!({})).expect("settings must deserialize with policy default");
    assert_eq!(from_empty.memory_pressure_policy, "critical_only");
    let explicit: super::AppSettings =
      serde_json::from_value(json!({ "memoryPressurePolicy": "auto" })).expect("explicit policy");
    assert_eq!(explicit.memory_pressure_policy, "auto");
    let roundtrip: super::AppSettings =
      serde_json::from_str(&serde_json::to_string(&explicit).unwrap()).unwrap();
    assert_eq!(roundtrip.memory_pressure_policy, "auto");
    assert_eq!(
      serde_json::to_value(&roundtrip)
        .unwrap()
        .get("memoryPressurePolicy")
        .and_then(|v| v.as_str()),
      Some("auto"),
      "settings serialize as camelCase memoryPressurePolicy"
    );
    assert_eq!(
      super::normalize_memory_pressure_policy(super::DEFAULT_MEMORY_PRESSURE_POLICY),
      "critical_only"
    );
    assert_eq!(super::normalize_memory_pressure_policy(" Auto "), "auto");
    assert_eq!(super::normalize_memory_pressure_policy("OFF"), "off");
    assert_eq!(super::normalize_memory_pressure_policy(" legacy "), "critical_only");
    assert_eq!(super::normalize_memory_pressure_policy(""), "critical_only");
  }

  #[test]
  fn migrate_memory_pressure_policy_from_camel_snake_and_disk() {
    let (camel, _) = migrate_from_value(json!({
      "version": STORE_VERSION,
      "accounts": [],
      "settings": { "memoryPressurePolicy": " AUTO " }
    }))
    .expect("migrate camel policy");
    assert_eq!(camel.settings.memory_pressure_policy, "auto");

    let (snake, _) = migrate_from_value(json!({
      "version": STORE_VERSION,
      "accounts": [],
      "settings": { "memory_pressure_policy": "off" }
    }))
    .expect("migrate snake policy");
    assert_eq!(snake.settings.memory_pressure_policy, "off");

    let (invalid, _) = migrate_from_value(json!({
      "version": STORE_VERSION,
      "accounts": [],
      "settings": { "memoryPressurePolicy": "always" }
    }))
    .expect("migrate invalid policy");
    assert_eq!(
      invalid.settings.memory_pressure_policy,
      super::DEFAULT_MEMORY_PRESSURE_POLICY
    );

    let (missing, _) = migrate_from_value(json!({
      "version": STORE_VERSION,
      "accounts": [],
      "settings": {}
    }))
    .expect("migrate missing policy");
    assert_eq!(
      missing.settings.memory_pressure_policy,
      super::DEFAULT_MEMORY_PRESSURE_POLICY
    );

    let dir = std::env::temp_dir().join(format!("maam-pressure-policy-{}", super::Uuid::new_v4()));
    let store_path = dir.join("accounts.json");
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(
      &store_path,
      serde_json::to_vec(&json!({
        "version": STORE_VERSION,
        "accounts": [],
        "settings": { "memoryPressurePolicy": "auto" }
      }))
      .unwrap(),
    )
    .unwrap();
    let loaded = super::load_or_migrate_store(&store_path).store;
    assert_eq!(loaded.settings.memory_pressure_policy, "auto");
    let _ = std::fs::remove_dir_all(&dir);
  }

  #[test]
  fn migrate_webdav_extra_fields_and_corrupt_note_resilience() {
    let val = json!({
      "version": STORE_VERSION,
      "accounts": [],
      "settings": {
        "webdav": {
          "provider": "github_gist",
          "url": "https://api.github.com",
          "authHeaderName": "X-Custom-Auth",
          "authToken": "tok_secret_123",
          "gistId": "gist_456",
          "slotId": "slot_789",
          "autoPushOnAuth": false,
          "autoPullOnResume": true
        }
      },
      "notes": [
        {
          "id": "n1",
          "title": "Valid Note",
          "content": "hello",
          "tags": [],
          "pinned": true,
          "createdAtMs": 100,
          "updatedAtMs": 200
        },
        {
          "broken": "missing required fields"
        }
      ]
    });
    let (store, _) = migrate_from_value(val).expect("migrate_from_value");
    assert_eq!(store.settings.webdav.provider, super::CloudSyncProvider::GithubGist);
    assert_eq!(store.settings.webdav.auth_header_name, "X-Custom-Auth");
    assert_eq!(store.settings.webdav.auth_token, "tok_secret_123");
    assert_eq!(store.settings.webdav.gist_id, "gist_456");
    assert_eq!(store.settings.webdav.slot_id, "slot_789");
    assert!(!store.settings.webdav.auto_push_on_auth);
    assert!(store.settings.webdav.auto_pull_on_resume);
    assert_eq!(store.notes.len(), 1);
    assert_eq!(store.notes[0].id, "n1");
  }

  #[cfg(unix)]
  #[test]
  fn accounts_file_stays_private_even_on_cached_save() {
    use std::os::unix::fs::PermissionsExt;
    let dir = std::env::temp_dir().join(format!("maam-perms-{}", super::Uuid::new_v4()));
    let path = dir.join("accounts.json");
    let store = super::AccountsStoreFile::default();
    let mode = || std::fs::metadata(&path).unwrap().permissions().mode() & 0o777;
    super::save_store_atomic(&path, &store).unwrap();
    assert_eq!(mode(), 0o600);
    std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o644)).unwrap();
    super::save_store_atomic(&path, &store).unwrap();
    assert_eq!(mode(), 0o600);
    std::fs::remove_dir_all(dir).unwrap();
  }

  #[test]
  fn save_and_load_offloads_large_data_url_avatars_transparently() {
    let dir = std::env::temp_dir().join(format!("maam-avatar-offload-{}", super::Uuid::new_v4()));
    let store_path = dir.join("accounts.json");
    let big_avatar = format!("data:image/png;base64,{}", "A".repeat(4096));
    let mut store = super::AccountsStoreFile::default();
    store.accounts.push(super::AccountRecord {
      provider_id: super::ProviderId::muse(),
      uuid: "22222222-2222-2222-2222-222222222222".to_string(),
      alias: "皮卡丘".to_string(),
      agent_name: Some("皮卡丘".to_string()),
      created_at_ms: 100,
      auto_alias: false,
      proxy_url: None,
      proxy_via_relay: false,
      proxy_pool_id: None,
      proxy_pool_node_id: None,
      proxy_session_nonce: None,
      timezone: None,
      locale: None,
      avatar_url: Some(big_avatar.clone()),
      custom_avatar: None,
      quota_text: None,
      quota_percent: None,
      quota_detail: None,
      auth_state: super::AuthState::Authenticated,
      auth_updated_at_ms: 100,
      cookie_expires_at_ms: None,
      cookie_session_only: false,
      lightweight_chat: false,
      keep_ready: false,
      keep_ready_updated_at_ms: None,
      cue_agents: Vec::new(),
      active_cue_agent_uid: None,
      proxy_mode: None,
      tags: Vec::new(),
      color: None,
      default_role: None,
      sidebar_group: None,
      proxy_auto_align: None,
      proxy_dns_remote: None,
      proxy_block_ipv6: None,
      webrtc_guard: None,
      fingerprint_reset_nonce: None,
      exit_ip: None,
      exit_region: None,
      exit_checked_at_ms: None,
      exit_latency_ms: None,
      exit_protocol: None,
    });

    super::save_store_atomic(&store_path, &store).expect("save with offload");
    let raw_json = std::fs::read_to_string(&store_path).expect("read accounts.json");
    assert!(raw_json.contains("\"file:avatars/22222222-2222-2222-2222-222222222222_"));
    assert!(!raw_json.contains(&"A".repeat(256)));

    let reloaded = super::load_or_migrate_store(&store_path).store;
    assert_eq!(reloaded.accounts.len(), 1);
    assert_eq!(reloaded.accounts[0].avatar_url.as_deref(), Some(big_avatar.as_str()));

    super::remove_offloaded_avatars_for_uuid(&store_path, "22222222-2222-2222-2222-222222222222");
    let remaining_b64 = std::fs::read_dir(dir.join("avatars"))
      .unwrap()
      .flatten()
      .filter(|e| e.file_name().to_string_lossy().ends_with(".b64"))
      .count();
    assert_eq!(remaining_b64, 0);

    let _ = std::fs::remove_dir_all(&dir);
  }

  #[test]
  fn app_settings_isolate_same_proxy_keep_alive_defaults_true() {
    assert!(super::AppSettings::default().isolate_same_proxy_keep_alive);
    let from_empty: super::AppSettings =
      serde_json::from_value(json!({})).expect("settings must deserialize from defaults");
    assert!(from_empty.isolate_same_proxy_keep_alive);
    let explicit_false: super::AppSettings =
      serde_json::from_value(json!({ "isolateSameProxyKeepAlive": false })).expect("explicit false");
    assert!(!explicit_false.isolate_same_proxy_keep_alive);
    let roundtrip: super::AppSettings =
      serde_json::from_str(&serde_json::to_string(&from_empty).unwrap()).unwrap();
    assert!(roundtrip.isolate_same_proxy_keep_alive);
    // 迁移：显式写过 false 的旧 accounts.json 尊重原值，缺省字段自动启用。
    let (store_false, _) = migrate_from_value(
      json!({ "version": 2, "accounts": [], "settings": { "isolateSameProxyKeepAlive": false } }),
    )
    .unwrap();
    assert!(!store_false.settings.isolate_same_proxy_keep_alive);
    let (store_missing, _) = migrate_from_value(json!({ "version": 2, "accounts": [] })).unwrap();
    assert!(store_missing.settings.isolate_same_proxy_keep_alive);
  }

  #[test]
  fn account_locale_migrates_and_omits_when_unset() {
    let raw = json!({
      "version": 2,
      "accounts": [
        { "providerId": "muse", "uuid": "00000000-0000-4000-8000-0000000000a1", "alias": "ja", "locale": " ja-jp " },
        { "providerId": "hark", "uuid": "00000000-0000-4000-8000-0000000000a2", "alias": "none" },
        { "providerId": "dot", "uuid": "00000000-0000-4000-8000-0000000000a3", "alias": "bad", "locale": "en US" }
      ]
    });
    let (store, dirty) = migrate_from_value(raw).expect("migrate locale");
    assert_eq!(store.accounts[0].locale.as_deref(), Some("ja-JP"));
    assert_eq!(store.accounts[1].locale, None);
    assert_eq!(store.accounts[2].locale, None);
    assert!(dirty, "invalid locale should mark the store dirty for rewrite");
    let serialized = serde_json::to_value(&store.accounts[1]).unwrap();
    assert!(serialized.get("locale").is_none());
    let serialized_ja = serde_json::to_value(&store.accounts[0]).unwrap();
    assert_eq!(serialized_ja.get("locale").and_then(|v| v.as_str()), Some("ja-JP"));
    let reloaded: super::AccountRecord = serde_json::from_value(serialized_ja).unwrap();
    assert_eq!(reloaded.locale.as_deref(), Some("ja-JP"));
  }

  #[test]
  fn account_proxy_mode_migrates_from_legacy_fields_and_is_explicit() {
    let raw = json!({
      "version": 2,
      "accounts": [
        { "providerId": "muse", "uuid": "00000000-0000-4000-8000-0000000000b1", "alias": "pool", "proxyPoolId": "pool-a", "proxyPoolNodeId": "node-1" },
        { "providerId": "muse", "uuid": "00000000-0000-4000-8000-0000000000b2", "alias": "manual", "proxyUrl": "http://127.0.0.1:7890" },
        { "providerId": "muse", "uuid": "00000000-0000-4000-8000-0000000000b3", "alias": "direct" },
        { "providerId": "muse", "uuid": "00000000-0000-4000-8000-0000000000b4", "alias": "explicit-system", "proxyMode": "system", "proxyUrl": "http://127.0.0.1:7890", "proxyPoolId": "stale-pool" },
        { "providerId": "muse", "uuid": "00000000-0000-4000-8000-0000000000b5", "alias": "explicit-manual", "proxyMode": "manual", "proxyPoolId": "stale-pool", "proxyUrl": "socks5://127.0.0.1:1080" },
        { "providerId": "muse", "uuid": "00000000-0000-4000-8000-0000000000b6", "alias": "tags", "tags": [" 主力 ", "主力", "", "123456789012345678901234567890"], "color": "#AABBCC", "proxyAutoAlign": true, "proxyBlockIpv6": false, "webrtcGuard": true, "fingerprintResetNonce": 42, "exitIp": "1.1.1.1", "exitRegion": "HK · Hong Kong" },
        { "providerId": "muse", "uuid": "00000000-0000-4000-8000-0000000000b7", "alias": "bad-color", "color": "red" }
      ],
      "proxyPools": [
        { "id": "pool-a", "name": "池 A", "proxies": ["http://127.0.0.1:8080"] }
      ]
    });
    let (store, dirty) = migrate_from_value(raw).expect("migrate proxy modes");
    assert!(dirty);
    assert_eq!(store.accounts[0].proxy_mode.as_deref(), Some("pool"));
    assert_eq!(store.accounts[0].proxy_pool_id.as_deref(), Some("pool-a"));
    assert_eq!(store.accounts[1].proxy_mode.as_deref(), Some("manual"));
    assert_eq!(store.accounts[1].proxy_url.as_deref(), Some("http://127.0.0.1:7890"));
    assert_eq!(store.accounts[2].proxy_mode.as_deref(), Some("system"));
    assert_eq!(store.accounts[3].proxy_mode.as_deref(), Some("system"));
    assert_eq!(store.accounts[3].proxy_url, None, "explicit system clears stale proxy fields");
    assert_eq!(store.accounts[3].proxy_pool_id, None);
    assert_eq!(store.accounts[4].proxy_mode.as_deref(), Some("manual"));
    assert_eq!(store.accounts[4].proxy_pool_id, None);
    assert_eq!(store.accounts[4].proxy_url.as_deref(), Some("socks5://127.0.0.1:1080"));
    assert_eq!(store.accounts[5].tags, vec!["主力".to_string(), "123456789012345678901234".to_string()]);
    assert_eq!(store.accounts[5].color.as_deref(), Some("#aabbcc"));
    assert_eq!(store.accounts[5].proxy_auto_align, Some(true));
    assert_eq!(store.accounts[5].proxy_block_ipv6, Some(false));
    assert_eq!(store.accounts[5].webrtc_guard, Some(true));
    assert_eq!(store.accounts[5].fingerprint_reset_nonce, Some(42));
    assert_eq!(store.accounts[5].exit_ip.as_deref(), Some("1.1.1.1"));
    assert_eq!(store.accounts[5].exit_region.as_deref(), Some("HK · Hong Kong"));
    assert_eq!(store.accounts[6].color, None, "invalid color falls back to None");
    assert!(store.accounts[0].proxy_dns_remote.is_none(), "unset guard flags stay None for default-on semantics");
    assert!(!store.proxy_pools[0].ipv6_enabled, "pool IPv6 route default off");
    // 回写后的账号再序列化时省略缺省字段，但显式模式保留。
    let roundtrip = serde_json::to_value(&store.accounts[0]).unwrap();
    assert_eq!(roundtrip.get("proxyMode").and_then(|v| v.as_str()), Some("pool"));
    let roundtrip_system = serde_json::to_value(&store.accounts[2]).unwrap();
    assert_eq!(roundtrip_system.get("proxyMode").and_then(|v| v.as_str()), Some("system"));
  }

  #[test]
  fn proxy_mode_normalization_helpers_reject_unknown_modes() {
    assert_eq!(super::normalize_account_proxy_mode(Some("pool"), Some("p"), None), "pool");
    assert_eq!(super::normalize_account_proxy_mode(Some("manual"), None, Some("http://h:1")), "manual");
    assert_eq!(super::normalize_account_proxy_mode(Some("system"), Some("p"), Some("http://h:1")), "system");
    assert_eq!(super::normalize_account_proxy_mode(Some("pool"), None, Some("http://h:1")), "manual");
    assert_eq!(super::normalize_account_proxy_mode(Some("manual"), None, None), "system");
    assert_eq!(super::normalize_account_proxy_mode(Some("weird"), Some("p"), None), "pool");
    assert_eq!(super::normalize_account_color(Some("#12AbCd")), Some("#12abcd".to_string()));
    assert_eq!(super::normalize_account_color(Some("blue")), None);
    assert!(super::normalize_account_tags(vec!["a".into(), " a ".into(), "b".into()]) == vec!["a".to_string(), "b".to_string()]);
  }
}

#[cfg(test)]
mod default_role_migration_tests {
  use super::*;
  use serde_json::json;

  #[test]
  fn migrate_preserves_and_trims_account_default_role() {
    let uuid = "22222222-2222-4222-8222-222222222222";
    let val = json!({
      "version": STORE_VERSION,
      "accounts": [{
        "providerId": "muse",
        "uuid": uuid,
        "alias": "测试账号",
        "defaultRole": "  资深编辑，先给结论  "
      }]
    });
    let (store, _) = migrate_from_value(val).expect("migrate_from_value");
    assert_eq!(store.accounts[0].default_role.as_deref(), Some("资深编辑，先给结论"));
  }

  #[test]
  fn account_default_role_serializes_camel_case_and_skips_empty() {
    let uuid = "22222222-2222-4222-8222-222222222222";
    let val = json!({
      "version": STORE_VERSION,
      "accounts": [{
        "providerId": "muse",
        "uuid": uuid,
        "alias": "测试账号"
      }]
    });
    let (mut store, _) = migrate_from_value(val).expect("migrate_from_value");
    let text = serde_json::to_string(&store).expect("serialize");
    assert!(!text.contains("defaultRole"));
    store.accounts[0].default_role = Some("文案专家".to_string());
    let text = serde_json::to_string(&store).expect("serialize");
    assert!(text.contains("\"defaultRole\":\"文案专家\""));
  }
}

#[cfg(test)]
mod custom_avatar_security_tests {
  use super::*;
  use base64::Engine as _;
  use serde_json::json;

  fn make_png(width: u32, height: u32, idat_payload: &[u8]) -> Vec<u8> {
    let mut out = Vec::new();
    out.extend_from_slice(b"\x89PNG\r\n\x1a\n");
    let push_chunk = |buf: &mut Vec<u8>, kind: &[u8; 4], data: &[u8]| {
      buf.extend_from_slice(&(data.len() as u32).to_be_bytes());
      buf.extend_from_slice(kind);
      buf.extend_from_slice(data);
      buf.extend_from_slice(&[0u8; 4]);
    };
    let mut ihdr = Vec::with_capacity(13);
    ihdr.extend_from_slice(&width.to_be_bytes());
    ihdr.extend_from_slice(&height.to_be_bytes());
    ihdr.extend_from_slice(&[8, 6, 0, 0, 0]);
    push_chunk(&mut out, b"IHDR", &ihdr);
    push_chunk(&mut out, b"IDAT", idat_payload);
    push_chunk(&mut out, b"IEND", &[]);
    out
  }

  #[test]
  fn custom_avatar_accepts_valid_png_and_clears_on_blank() {
    let png = make_png(64, 64, &[0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00, 0x05, 0x00, 0x01]);
    let b64 = base64::engine::general_purpose::STANDARD.encode(&png);
    let data_url = format!("data:image/jpeg;base64,{b64}"); // spoofed MIME must normalize to image/png
    let normalized = validate_and_normalize_custom_avatar(&data_url)
      .expect("valid png")
      .expect("some avatar");
    assert!(normalized.starts_with("data:image/png;base64,"));
    assert_eq!(validate_and_normalize_custom_avatar("   ").unwrap(), None);
  }

  #[test]
  fn custom_avatar_rejects_svg_polyglot_bomb_and_urls() {
    let svg_b64 = base64::engine::general_purpose::STANDARD
      .encode(b"<svg xmlns='http://www.w3.org/2000/svg' onload='alert(1)'></svg>");
    assert!(validate_and_normalize_custom_avatar(&format!("data:image/svg+xml;base64,{svg_b64}")).is_err());
    assert!(validate_and_normalize_custom_avatar(&format!("data:image/png;base64,{svg_b64}")).is_err());
    assert!(validate_and_normalize_custom_avatar("https://evil.example/avatar.png").is_err());
    assert!(validate_and_normalize_custom_avatar("javascript:alert(1)").is_err());

    // Polyglot trailing payload after IEND must fail.
    let mut polyglot = make_png(32, 32, &[1, 2, 3, 4]);
    polyglot.extend_from_slice(b"<script>alert(1)</script>");
    let poly_b64 = base64::engine::general_purpose::STANDARD.encode(&polyglot);
    assert!(validate_and_normalize_custom_avatar(&format!("data:image/png;base64,{poly_b64}")).is_err());

    // Oversized dimensions (decompression bomb) must fail.
    let bomb = make_png(4096, 4096, &[1, 2, 3, 4]);
    let bomb_b64 = base64::engine::general_purpose::STANDARD.encode(&bomb);
    assert!(validate_and_normalize_custom_avatar(&format!("data:image/png;base64,{bomb_b64}")).is_err());
  }

  #[test]
  fn custom_avatar_offloads_to_avatars_dir_and_drops_malicious_migration() {
    let tmp = std::env::temp_dir().join(format!("mm-avatar-test-{}", Uuid::new_v4().simple()));
    std::fs::create_dir_all(&tmp).expect("mkdir");
    let store_path = tmp.join("accounts.json");
    let big_png = make_png(128, 128, &vec![0x42u8; 3000]);
    let big_b64 = base64::engine::general_purpose::STANDARD.encode(&big_png);
    let data_url = validate_and_normalize_custom_avatar(&format!("data:image/png;base64,{big_b64}"))
      .unwrap()
      .unwrap();

    let (mut store, _) = migrate_from_value(serde_json::json!({
      "version": STORE_VERSION,
      "accounts": [{
        "providerId": "muse",
        "uuid": "33333333-3333-4333-8333-333333333333",
        "alias": "A",
        "customAvatar": "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4="
      }]
    }))
    .expect("migrate");
    assert_eq!(store.accounts[0].custom_avatar, None);

    store.accounts[0].custom_avatar = Some(data_url.clone());
    save_store_atomic(&store_path, &store).expect("save");
    let raw = std::fs::read_to_string(&store_path).expect("read");
    assert!(raw.contains("\"file:avatars/33333333-3333-4333-8333-333333333333_custom_"));

    let reloaded = load_or_migrate_store(&store_path).store;
    assert_eq!(reloaded.accounts[0].custom_avatar.as_deref(), Some(data_url.as_str()));
    let _ = std::fs::remove_dir_all(&tmp);
  }

  #[test]
  fn sidebar_group_normalizes_and_serializes_camel_case_compatibly() {
    assert_eq!(super::normalize_sidebar_group(""), None);
    assert_eq!(super::normalize_sidebar_group(" \t\r\n "), None);
    assert_eq!(super::normalize_sidebar_group("  主力\r\n工作\t "), Some("主力工作".to_owned()));
    assert_eq!(
      super::normalize_sidebar_group("ABCDEFGHIJKLMNOPQRSTUV"),
      Some("ABCDEFGHIJKLMNOP".to_owned())
    );
    assert_eq!(
      super::normalize_sidebar_group("一二三四五六七八九十一二三四五六七八"),
      Some("一二三四五六七八九十一二三四五六".to_owned())
    );
    assert_eq!(super::normalize_sidebar_group("123456789012345 678"), Some("123456789012345".to_owned()));

    // 旧数据缺少 sidebarGroup 字段时按 None 反序列化。
    let legacy: super::AccountRecord = serde_json::from_value(json!({
      "providerId": "muse",
      "uuid": "00000000-0000-4000-8000-000000000001",
      "alias": "测试账号 A",
      "createdAtMs": 1
    }))
    .expect("legacy account without sidebarGroup");
    assert_eq!(legacy.sidebar_group, None);

    let mut acc = legacy;
    acc.sidebar_group = Some("主力工作".to_owned());
    let serialized = serde_json::to_value(&acc).expect("serialize account");
    assert_eq!(
      serialized.get("sidebarGroup").and_then(|v| v.as_str()),
      Some("主力工作")
    );
    let roundtrip: super::AccountRecord =
      serde_json::from_value(serialized).expect("deserialize account");
    assert_eq!(roundtrip.sidebar_group.as_deref(), Some("主力工作"));

    acc.sidebar_group = None;
    let without_group = serde_json::to_value(&acc).expect("serialize account without group");
    assert!(without_group.get("sidebarGroup").is_none());
  }

  #[test]
  fn migrate_from_value_parses_normalizes_and_keeps_sidebar_group() {
    let raw = json!({
      "version": 2,
      "accounts": [
        {
          "providerId": "muse",
          "uuid": "00000000-0000-4000-8000-000000000011",
          "alias": "camel",
          "sidebarGroup": "  主力\r\n工作  "
        },
        {
          "providerId": "muse",
          "uuid": "00000000-0000-4000-8000-000000000012",
          "alias": "snake",
          "sidebar_group": "日常聊天"
        },
        {
          "providerId": "muse",
          "uuid": "00000000-0000-4000-8000-000000000013",
          "alias": "blank",
          "sidebarGroup": " \n\t "
        },
        {
          "providerId": "muse",
          "uuid": "00000000-0000-4000-8000-000000000014",
          "alias": "truncate",
          "sidebarGroup": "ABCDEFGHIJKLMNOPQRSTUV"
        },
        {
          "providerId": "muse",
          "uuid": "00000000-0000-4000-8000-000000000015",
          "alias": "missing"
        },
        {
          "providerId": "muse",
          "uuid": "00000000-0000-4000-8000-000000000016",
          "alias": "bad_type",
          "sidebarGroup": 42
        }
      ]
    });

    let (store, _) = migrate_from_value(raw).expect("migrate sidebarGroup accounts");
    assert_eq!(store.accounts.len(), 6);
    assert_eq!(store.accounts[0].sidebar_group.as_deref(), Some("主力工作"));
    assert_eq!(store.accounts[1].sidebar_group.as_deref(), Some("日常聊天"));
    assert_eq!(store.accounts[2].sidebar_group, None);
    assert_eq!(store.accounts[3].sidebar_group.as_deref(), Some("ABCDEFGHIJKLMNOP"));
    assert_eq!(store.accounts[4].sidebar_group, None);
    assert_eq!(store.accounts[5].sidebar_group, None);
  }
}
