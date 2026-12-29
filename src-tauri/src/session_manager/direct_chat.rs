use super::*;

type DirectCancelKey = (ProviderId, String, String);

#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) enum DirectCookieState {
  Present(String),
  Missing,
  ReadError(String),
}

impl DirectCookieState {
  pub(super) fn from_result(result: Result<String, String>) -> Self {
    match result {
      Ok(header) if !header.trim().is_empty() => Self::Present(header),
      Ok(_) => Self::Missing,
      Err(err) => Self::ReadError(err),
    }
  }
}

#[cfg(any(target_os = "macos", test))]
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) enum MacProtocolCookieSource {
  Live,
  Vault,
  Missing,
  ReadError,
}

#[cfg(any(target_os = "macos", test))]
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct MacProtocolCookieResolution {
  pub result: Result<String, String>,
  pub source: MacProtocolCookieSource,
  pub backup_from_live: bool,
  pub write_back_specs: Option<Vec<platform::ImportedCookieSpec>>,
}

static DIRECT_INFLIGHT_TASK_SEQ: std::sync::atomic::AtomicU64 =
  std::sync::atomic::AtomicU64::new(1);
static DIRECT_INFLIGHT_MUTATION_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
static DIRECT_INFLIGHT_TASK_IDS: std::sync::OnceLock<
  std::sync::Mutex<HashMap<DirectCancelKey, u64>>,
> = std::sync::OnceLock::new();

fn next_direct_inflight_task_id() -> u64 {
  DIRECT_INFLIGHT_TASK_SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
}

fn direct_task_ids() -> &'static std::sync::Mutex<HashMap<DirectCancelKey, u64>> {
  DIRECT_INFLIGHT_TASK_IDS.get_or_init(|| std::sync::Mutex::new(HashMap::new()))
}

impl SessionManager {
  fn register_direct_inflight_cancel(
    &self,
    key: DirectCancelKey,
    tx: tokio::sync::oneshot::Sender<()>,
  ) -> u64 {
    let task_id = next_direct_inflight_task_id();
    let _guard = DIRECT_INFLIGHT_MUTATION_LOCK
      .lock()
      .unwrap_or_else(|e| e.into_inner());
    if let Ok(mut map) = self.direct_inflight_cancels.lock() {
      map.insert(key.clone(), tx);
    }
    direct_task_ids()
      .lock()
      .unwrap_or_else(|e| e.into_inner())
      .insert(key, task_id);
    task_id
  }

  fn remove_direct_inflight_cancel_if_current(&self, key: &DirectCancelKey, task_id: u64) {
    let _guard = DIRECT_INFLIGHT_MUTATION_LOCK
      .lock()
      .unwrap_or_else(|e| e.into_inner());
    let is_current = {
      let mut ids = direct_task_ids().lock().unwrap_or_else(|e| e.into_inner());
      if ids.get(key).copied() == Some(task_id) {
        ids.remove(key);
        true
      } else {
        false
      }
    };
    if is_current {
      if let Ok(mut map) = self.direct_inflight_cancels.lock() {
        map.remove(key);
      }
    }
  }

  fn cancel_direct_inflight_task(
    &self,
    key: &DirectCancelKey,
  ) -> Option<tokio::sync::oneshot::Sender<()>> {
    let _guard = DIRECT_INFLIGHT_MUTATION_LOCK
      .lock()
      .unwrap_or_else(|e| e.into_inner());
    direct_task_ids()
      .lock()
      .unwrap_or_else(|e| e.into_inner())
      .remove(key);
    self
      .direct_inflight_cancels
      .lock()
      .ok()
      .and_then(|mut map| map.remove(key))
  }
  pub(super) fn uses_native_direct_stage(acc: &AccountRecord) -> bool {
    #[cfg(desktop)]
    {
      // 桌面端 Muse / Hark 固定使用独立隔离的原版网页；即使历史数据残留
      // lightweight_chat=true，也绝不走原生单聊舞台。
      acc.provider_id.is_xiaodou()
        || acc.provider_id.is_dot()
        || acc.provider_id.is_external()
        || (acc.auth_state == AuthState::Authenticated && acc.provider_id.is_cue())
    }
    #[cfg(mobile)]
    {
      acc.provider_id.is_xiaodou()
        || acc.provider_id.is_dot()
        || (acc.auth_state == AuthState::Authenticated
          && (acc.provider_id.is_cue()
            || ((acc.provider_id.is_hark() || acc.provider_id.is_muse())
              && acc.lightweight_chat)))
    }
  }

  #[cfg(desktop)]
  pub(super) fn desktop_muse_single_chat_disabled_error() -> String {
    "桌面端 Muse / Hark 固定使用原版网页模式，不再提供单聊切换".to_string()
  }

  pub(super) fn ensure_lightweight_chat_allowed(
    provider_id: &ProviderId,
    enabled: bool,
  ) -> Result<(), String> {
    #[cfg(desktop)]
    if enabled && (provider_id.is_muse() || provider_id.is_hark()) {
      return Err(Self::desktop_muse_single_chat_disabled_error());
    }
    #[cfg(not(desktop))]
    let _ = (provider_id, enabled);
    Ok(())
  }

  /// 桌面端启动 / 同步合并后的数据修复：Muse / Hark 的旧单聊标记归零。
  #[cfg(desktop)]
  pub(super) fn zero_desktop_muse_hark_lightweight_chat(
    accounts: &mut [AccountRecord],
  ) -> Vec<AccountKey> {
    let mut changed = Vec::new();
    for acc in accounts.iter_mut() {
      if (acc.provider_id.is_muse() || acc.provider_id.is_hark()) && acc.lightweight_chat {
        acc.lightweight_chat = false;
        changed.push(AccountKey {
          provider_id: acc.provider_id.clone(),
          uuid: acc.uuid.clone(),
        });
      }
    }
    changed
  }

  pub(super) fn should_internal_switch_after_mode_change(
    enabled: bool,
    is_active: bool,
    seq_at_entry: u64,
    current_seq: u64,
  ) -> bool {
    !enabled && is_active && seq_at_entry == current_seq
  }

  pub(super) fn direct_cookie_read_failure_hint() -> String {
    "读取本机登录 Cookie 失败，请稍后重试".to_string()
  }

  pub(super) fn direct_missing_cookie_hint(provider_id: &ProviderId) -> String {
    if provider_id.is_cue() {
      "缺少 Cue 登录凭据，请重新授权".to_string()
    } else if provider_id.is_dot() {
      "请点击「打开系统浏览器登录」完成 OpenAI 授权".to_string()
    } else if provider_id.is_xiaodou() {
      "缺少小豆（豆包）登录 Cookie，请切回网页登录或导入 Cookie".to_string()
    } else {
      "未读取到登录 Cookie，请切回网页端刷新或重新登录".to_string()
    }
  }

  pub(super) fn direct_retry_cookie_after_needs_auth(
    provider_id: &ProviderId,
    failed_header: &str,
    refreshed: &Result<String, String>,
    already_retried: bool,
  ) -> Option<String> {
    if already_retried || !(provider_id.is_muse() || provider_id.is_hark()) {
      return None;
    }
    let Ok(new_header) = refreshed else {
      return None;
    };
    let clean_new = new_header.trim();
    if clean_new.is_empty() || clean_new == failed_header.trim() {
      return None;
    }
    Some(new_header.clone())
  }

  #[cfg(any(target_os = "macos", test))]
  pub(super) fn filter_unexpired_vault_cookies(
    entry: &crate::cookie_vault::VaultAccountEntry,
    now: u64,
  ) -> Vec<platform::ImportedCookieSpec> {
    let age_ms = now.saturating_sub(entry.saved_at_ms);
    entry
      .cookies
      .iter()
      .filter(|spec| {
        if spec.name.trim().is_empty() || spec.value.is_empty() {
          return false;
        }
        match spec.max_age_secs {
          None => true,
          Some(secs) if secs <= 0 => false,
          Some(secs) => {
            let ttl_ms = (secs as u64).saturating_mul(1000);
            age_ms < ttl_ms
          }
        }
      })
      .cloned()
      .collect()
  }

  #[cfg(any(target_os = "macos", test))]
  pub(super) fn mac_live_cookie_needs_vault_fallback(
    live_result: &Result<String, String>,
  ) -> bool {
    !matches!(live_result, Ok(header) if !header.trim().is_empty())
  }

  #[cfg(test)]
  pub(super) fn resolve_protocol_cookie_with_lazy_vault<F>(
    live_result: Result<String, String>,
    load_vault: F,
    host: &str,
    now: u64,
  ) -> MacProtocolCookieResolution
  where
    F: FnOnce() -> Option<crate::cookie_vault::VaultAccountEntry>,
  {
    if !Self::mac_live_cookie_needs_vault_fallback(&live_result) {
      return Self::resolve_protocol_cookie_header_sources(live_result, None, host, now);
    }
    Self::resolve_protocol_cookie_header_sources(live_result, load_vault(), host, now)
  }

  #[cfg(any(target_os = "macos", test))]
  pub(super) fn mac_cookie_write_back_specs_for_outcome<T>(
    vault_write_back_specs: Option<Vec<platform::ImportedCookieSpec>>,
    outcome: &crate::protocol_client::ProtocolOutcome<T>,
  ) -> Option<Vec<platform::ImportedCookieSpec>> {
    let specs = vault_write_back_specs?;
    if specs.is_empty() {
      return None;
    }
    match outcome {
      crate::protocol_client::ProtocolOutcome::Ok(_) => Some(specs),
      crate::protocol_client::ProtocolOutcome::NeedsAuth(_)
      | crate::protocol_client::ProtocolOutcome::NeedsApproval { .. }
      | crate::protocol_client::ProtocolOutcome::FallbackWebView(_) => None,
    }
  }

  #[cfg(any(target_os = "macos", test))]
  pub(super) fn resolve_protocol_cookie_header_sources(
    live_header: Result<String, String>,
    vault_entry: Option<crate::cookie_vault::VaultAccountEntry>,
    host: &str,
    now: u64,
  ) -> MacProtocolCookieResolution {
    if matches!(&live_header, Ok(h) if !h.trim().is_empty()) {
      return MacProtocolCookieResolution {
        result: live_header,
        source: MacProtocolCookieSource::Live,
        backup_from_live: true,
        write_back_specs: None,
      };
    }
    let valid_vault_specs = vault_entry
      .as_ref()
      .map(|entry| Self::filter_unexpired_vault_cookies(entry, now))
      .unwrap_or_default();
    let vault_header = if valid_vault_specs.is_empty() {
      String::new()
    } else {
      crate::cookie_vault::cookie_specs_to_header(&valid_vault_specs, host)
    };
    if !vault_header.trim().is_empty() {
      let write_back_specs = match &live_header {
        Ok(_) => Some(valid_vault_specs),
        Err(_) => None,
      };
      return MacProtocolCookieResolution {
        result: Ok(vault_header),
        source: MacProtocolCookieSource::Vault,
        backup_from_live: false,
        write_back_specs,
      };
    }
    match live_header {
      Err(err) => MacProtocolCookieResolution {
        result: Err(err),
        source: MacProtocolCookieSource::ReadError,
        backup_from_live: false,
        write_back_specs: None,
      },
      Ok(_) => MacProtocolCookieResolution {
        result: Ok(String::new()),
        source: MacProtocolCookieSource::Missing,
        backup_from_live: false,
        write_back_specs: None,
      },
    }
  }

  #[cfg(desktop)]
  fn keep_warm_entry_for_lightweight_inner_locked(
    locked: &mut InnerState,
    key: &AccountKey,
    cur_url: Option<&str>,
    now: u64,
  ) -> bool {
    let mut store_dirty = false;
    if let Some(raw_url) = cur_url {
      if Self::is_direct_thread_url(&key.provider_id, raw_url) {
        let url_str = raw_url.to_string();
        if let Some(chat) = locked.store.cue_direct_chats.iter_mut().find(|c| {
          c.provider_id.as_ref().unwrap_or(&ProviderId::cue()) == &key.provider_id
            && c.account_uuid == key.uuid
        }) {
          if chat.thread_url.as_deref() != Some(url_str.as_str()) {
            chat.thread_url = Some(url_str);
            store_dirty = true;
          }
        } else {
          locked.store.cue_direct_chats.push(CueDirectChatRecord {
            provider_id: Some(key.provider_id.clone()),
            account_uuid: key.uuid.clone(),
            thread_url: Some(url_str),
            last_remote_event_id: None,
            active_topic_id: None,
            active_topic_title: None,
            archived_topics: Vec::new(),
            messages: Vec::new(),
          });
          store_dirty = true;
        }
      }
    }
    if let Some(entry) = locked.warm_pool.get_mut(key) {
      entry.last_used_ms = now;
    }
    locked.pending_open_urls.remove(key);
    store_dirty
  }

  #[cfg(desktop)]
  pub(super) fn keep_warm_entry_for_lightweight_locked(
    locked: &mut InnerState,
    key: &AccountKey,
    cur_url: Option<&str>,
    now: u64,
  ) -> bool {
    Self::keep_warm_entry_for_lightweight_inner_locked(locked, key, cur_url, now)
  }

  #[cfg(desktop)]
  pub(super) fn keep_warm_entries_for_lightweight_batch_locked(
    locked: &mut InnerState,
    key_urls: &[(AccountKey, Option<String>)],
    now: u64,
  ) -> bool {
    let mut store_dirty = false;
    for (key, cur_url) in key_urls {
      if Self::keep_warm_entry_for_lightweight_inner_locked(locked, key, cur_url.as_deref(), now) {
        store_dirty = true;
      }
    }
    store_dirty
  }

  pub(super) async fn read_protocol_cookie_header_for_key(
    self: &Arc<Self>,
    app: &AppHandle,
    key: &AccountKey,
  ) -> Result<String, String> {
    self
      .read_protocol_cookie_header_with_source_for_key(app, key)
      .await
      .0
  }

  pub(super) async fn read_protocol_cookie_header_with_source_for_key(
    self: &Arc<Self>,
    app: &AppHandle,
    key: &AccountKey,
  ) -> (Result<String, String>, Option<Vec<platform::ImportedCookieSpec>>) {
    if key.provider_id.is_cue() {
      return (self.read_cue_cookie_header_for_key(app, key).await, None);
    }
    if key.provider_id.is_xiaodou() {
      return (self.read_xiaodou_cookie_header_for_key(app, key).await, None);
    }
    let spec = match resolve_provider(&key.provider_id) {
      Some(spec) => spec,
      None => return (Err("未找到对应的服务配置".to_string()), None),
    };
    #[cfg(target_os = "macos")]
    {
      let url = match Url::parse(&spec.info.entry_url) {
        Ok(url) => url,
        Err(_) => return (Err("服务入口地址无效".to_string()), None),
      };
      let parsed_uuid = match Uuid::parse_str(&key.uuid) {
        Ok(uuid) => uuid,
        Err(_) => return (Err("无效的账号 UUID".to_string()), None),
      };
      let host = url.host_str().unwrap_or("").to_ascii_lowercase();
      let app_data_dir = {
        let locked = self.inner.lock().await;
        locked.app_data_dir.clone()
      };
      let live_result = platform::read_macos_cookies_for_url(app, parsed_uuid, url)
        .await
        .map(|(header, _)| header);
      let vault_entry = if Self::mac_live_cookie_needs_vault_fallback(&live_result) {
        let dir = app_data_dir.clone();
        let key_owned = key.clone();
        tauri::async_runtime::spawn_blocking(move || {
          crate::cookie_vault::load_account_cookies(&dir, &key_owned)
        })
        .await
        .ok()
        .flatten()
      } else {
        None
      };
      let resolution = Self::resolve_protocol_cookie_header_sources(
        live_result,
        vault_entry,
        &host,
        now_ms(),
      );
      let MacProtocolCookieResolution {
        result,
        backup_from_live,
        write_back_specs,
        ..
      } = resolution;
      if backup_from_live {
        let mgr = Arc::clone(self);
        let app_bg = app.clone();
        let key_bg = key.clone();
        tauri::async_runtime::spawn(async move {
          mgr
            .backup_account_cookies_to_vault(&app_bg, key_bg, false)
            .await;
        });
      }
      // 读路径只读不写：vault 回退 Cookie 只有在协议请求确认有效（ProtocolOutcome::Ok）
      // 后，才由调用方回写同步到 macOS WKWebsiteDataStore。
      return (result, write_back_specs);
    }
    #[cfg(windows)]
    {
      let result = async {
        let url = Url::parse(&spec.info.entry_url).map_err(|_| "服务入口地址无效".to_string())?;
        let urls = Self::collect_provider_cookie_urls(&spec);
        let specs = self
          .read_windows_cookie_specs_fast(app, key, spec.allowed_hosts.clone(), urls, true)
          .await?;
        let host = url.host_str().unwrap_or("");
        let header = crate::cookie_vault::cookie_specs_to_header(&specs, host);
        if !header.is_empty() || host.is_empty() {
          return Ok(header);
        }
        return Ok(
          specs
            .into_iter()
            .filter(|c| !c.name.trim().is_empty())
            .map(|c| format!("{}={}", c.name.trim(), c.value))
            .collect::<Vec<_>>()
            .join("; "),
        );
      }
      .await;
      return (result, None);
    }
    #[cfg(mobile)]
    {
      let result = async {
        let urls = Self::collect_provider_cookie_urls(&spec)
          .into_iter()
          .map(|u| u.to_string())
          .collect::<Vec<_>>();
        let specs = platform::mobile::export_profile_cookies(app, &key.uuid, spec.allowed_hosts, urls).await?;
        return Ok(
          specs
            .into_iter()
            .filter(|c| !c.name.trim().is_empty())
            .map(|c| format!("{}={}", c.name.trim(), c.value))
            .collect::<Vec<_>>()
            .join("; "),
        );
      }
      .await;
      return (result, None);
    }
    #[cfg(not(any(target_os = "macos", windows, mobile)))]
    {
      let _ = (app, spec);
      (Err("当前平台暂不支持协议 Cookie 读取".to_string()), None)
    }
  }

  pub(super) fn is_direct_thread_url(provider_id: &ProviderId, raw_url: &str) -> bool {
    let Ok(u) = Url::parse(raw_url.trim()) else {
      return false;
    };
    if u.scheme() != "https" {
      return false;
    }
    let host = u.host_str().unwrap_or("").to_ascii_lowercase();
    let path = u.path();
    if provider_id.is_hark() {
      return (host == "app.hark.com" || host.ends_with(".hark.com"))
        && path.starts_with("/chat/")
        && path.len() > 6;
    }
    if provider_id.is_muse() {
      return (host == "muse.ai" || host.ends_with(".muse.ai"))
        && ((path.starts_with("/c/") && path.len() > 3)
          || (path.starts_with("/chat/") && path.len() > 6)
          || (path.starts_with("/hatch/") && path.len() > 7));
    }
    if provider_id.is_cue() {
      return (host == "cue.im"
        || host.ends_with(".cue.im")
        || host == "manus.im"
        || host.ends_with(".manus.im"))
        && ((path.starts_with("/app/") && path.len() > 5)
          || (path.starts_with("/task/") && path.len() > 6)
          || (path.starts_with("/chat/") && path.len() > 6));
    }
    if provider_id.is_xiaodou() {
      return (host == "doubao.com" || host.ends_with(".doubao.com"))
        && path.starts_with("/chat/")
        && path.len() > 6;
    }
    if provider_id.is_dot() {
      return (host == "chatgpt.com" || host.ends_with(".chatgpt.com"))
        && ((path.starts_with("/dots/") && path.len() > 6)
          || (path.starts_with("/c/") && path.len() > 3));
    }
    false
  }

  /// Canonicalize a provider conversation URL down to origin + safe conversation path.
  /// Query/fragment (potential tokens), credentials, ports, auth/login routes and
  /// abnormal path characters are rejected or stripped; only the minimal identifier
  /// survives for transient in-memory restoration.
  pub(super) fn sanitize_direct_thread_url(provider_id: &ProviderId, raw_url: &str) -> Option<String> {
    let trimmed = raw_url.trim();
    if trimmed.is_empty()
      || trimmed.len() > 512
      || trimmed.chars().any(|c| c.is_control() || c.is_whitespace())
    {
      return None;
    }
    if !Self::is_direct_thread_url(provider_id, trimmed) {
      return None;
    }
    let parsed = Url::parse(trimmed).ok()?;
    if parsed.scheme() != "https"
      || !parsed.username().is_empty()
      || parsed.password().is_some()
    {
      return None;
    }
    if let Some(port) = parsed.port() {
      if port != 443 {
        return None;
      }
    }
    let host = parsed.host_str()?.trim().to_ascii_lowercase();
    if host.is_empty() || !Self::is_strict_direct_thread_host(provider_id, &host) {
      return None;
    }
    let spec = resolve_provider(provider_id)?;
    if classify_top_level_url(&spec, &parsed, false) != NavigationDecision::AllowHttps {
      return None;
    }
    let segments: Vec<&str> = parsed
      .path()
      .split('/')
      .filter(|segment| !segment.is_empty())
      .collect();
    if segments.len() != 2 {
      return None;
    }
    let prefix = segments[0].to_ascii_lowercase();
    let conversation_id = segments[1].to_string();
    let prefix_ok = if provider_id.is_hark() {
      prefix == "chat"
    } else if provider_id.is_muse() {
      prefix == "c" || prefix == "chat" || prefix == "hatch"
    } else if provider_id.is_cue() {
      prefix == "app" || prefix == "task" || prefix == "chat"
    } else if provider_id.is_xiaodou() {
      prefix == "chat"
    } else if provider_id.is_dot() {
      prefix == "dots" || prefix == "c"
    } else {
      false
    };
    if !prefix_ok || !Self::is_safe_conversation_identifier(&conversation_id) {
      return None;
    }
    let mut clean = parsed;
    let _ = clean.set_port(None);
    clean.set_query(None);
    clean.set_fragment(None);
    clean.set_path(&format!("/{prefix}/{conversation_id}"));
    Some(clean.to_string())
  }

  fn is_strict_direct_thread_host(provider_id: &ProviderId, host: &str) -> bool {
    if provider_id.is_hark() {
      host == "app.hark.com"
    } else if provider_id.is_muse() {
      host == "muse.ai" || host == "www.muse.ai"
    } else if provider_id.is_cue() {
      matches!(host, "cue.im" | "www.cue.im" | "manus.im" | "www.manus.im")
    } else if provider_id.is_xiaodou() {
      host == "doubao.com" || host == "www.doubao.com"
    } else if provider_id.is_dot() {
      host == "chatgpt.com" || host == "www.chatgpt.com"
    } else {
      false
    }
  }

  fn is_safe_conversation_identifier(segment: &str) -> bool {
    if segment.is_empty() || segment.len() > 128 || segment.starts_with('.') {
      return false;
    }
    if !segment
      .chars()
      .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
    {
      return false;
    }
    if segment.contains("..") {
      return false;
    }
    let lower = segment.to_ascii_lowercase();
    !matches!(
      lower.as_str(),
      "login"
        | "signin"
        | "signup"
        | "logout"
        | "auth"
        | "authorize"
        | "oauth"
        | "callback"
        | "token"
        | "secret"
        | "password"
        | "cookie"
        | "session"
    )
  }

  pub(super) fn set_sanitized_pending_open_url_locked(
    locked: &mut InnerState,
    key: &AccountKey,
    raw_url: &str,
    now: u64,
  ) -> bool {
    match Self::sanitize_direct_thread_url(&key.provider_id, raw_url) {
      Some(url) => {
        locked.pending_open_urls.insert(
          key.clone(),
          PendingOpenUrl {
            url,
            expires_at_ms: now.saturating_add(PENDING_OPEN_URL_TTL_MS),
          },
        );
        true
      }
      None => {
        locked.pending_open_urls.remove(key);
        false
      }
    }
  }

  pub(super) fn take_pending_open_url_for_navigation_locked(
    locked: &mut InnerState,
    key: &AccountKey,
    spec: &ProviderSpec,
    now: u64,
  ) -> String {
    let Some(pending) = locked.pending_open_urls.remove(key) else {
      return spec.info.entry_url.clone();
    };
    if now > pending.expires_at_ms {
      return spec.info.entry_url.clone();
    }
    Self::sanitize_direct_thread_url(&key.provider_id, &pending.url)
      .unwrap_or_else(|| spec.info.entry_url.clone())
  }

  #[cfg(desktop)]
  pub(super) fn route_change_rebuilds_desktop_webview(
    proxy_changed: bool,
    timezone_changed: bool,
    locale_changed: bool,
    acc: &AccountRecord,
  ) -> bool {
    (proxy_changed || timezone_changed || locale_changed)
      && !Self::uses_native_direct_stage(acc)
  }

  #[cfg(desktop)]
  pub(super) fn capture_route_rebuild_resume_url_locked(
    locked: &InnerState,
    key: &AccountKey,
    current_seq: u64,
    cur_url: Option<&str>,
  ) -> Option<String> {
    if locked.account_page_errors.contains_key(key) {
      return None;
    }
    let slot = locked.active_slot.as_ref()?;
    if slot.account_key != *key || !slot.committed || slot.switch_seq != current_seq {
      return None;
    }
    let entry = locked.warm_pool.get(key)?;
    if entry.account_key != *key
      || entry.view_instance_id != slot.view_instance_id
      || !entry.profile_verified
      || !entry.paint_ready
    {
      return None;
    }
    Self::sanitize_direct_thread_url(&key.provider_id, cur_url?)
  }

  pub(super) fn build_external_direct_prompt(
    messages: &[GroupChatMessage],
    latest_user_content: &str,
  ) -> Option<String> {
    let latest_trimmed = latest_user_content.trim();
    let mut completed: Vec<&GroupChatMessage> = Vec::new();
    let mut i = 0usize;
    while i < messages.len() {
      let m = &messages[i];
      if m.role == "user" {
        let paired_done = messages.get(i + 1).is_some_and(|next| {
          next.role == "assistant"
            && next.status == GroupReplyStatus::Done
            && !next.content.trim().is_empty()
        });
        if paired_done && !m.content.trim().is_empty() {
          completed.push(m);
          if let Some(next) = messages.get(i + 1) {
            completed.push(next);
          }
          i += 2;
          continue;
        }
        i += 1;
        continue;
      }
      if m.role == "assistant"
        && m.status == GroupReplyStatus::Done
        && !m.content.trim().is_empty()
      {
        completed.push(m);
      }
      i += 1;
    }
    while completed.last().is_some_and(|m| {
      m.role == "user" && !latest_trimmed.is_empty() && m.content.trim() == latest_trimmed
    }) {
      completed.pop();
    }
    let history: Vec<String> = completed
      .iter()
      .rev()
      .take(6)
      .collect::<Vec<_>>()
      .into_iter()
      .rev()
      .map(|m| {
        let speaker = if m.role == "user" { "用户" } else { "助手" };
        let snippet = m.content.trim().chars().take(600).collect::<String>();
        format!("{}: {}", speaker, snippet)
      })
      .collect();
    if history.is_empty() {
      None
    } else {
      Some(format!(
        "以下是同一会话中的近期上下文，请承接语境继续回复用户最新问题：\n{}\n\n用户最新问题：{}",
        history.join("\n"),
        latest_user_content
      ))
    }
  }

  pub(super) fn build_direct_context_prompt(
    provider_id: &ProviderId,
    messages: &[GroupChatMessage],
    latest_user_content: &str,
  ) -> Option<String> {
    if provider_id.is_external() {
      Self::build_external_direct_prompt(messages, latest_user_content)
    } else {
      // Muse keeps conversation context in its own daemon session; local
      // history must not be pasted into the outbound user message body.
      None
    }
  }

  fn apply_account_default_role(
    ctx_prompt: Option<String>,
    fallback_user_content: &str,
    default_role: Option<&str>,
  ) -> Option<String> {
    let Some(role) = default_role.map(str::trim).filter(|r| !r.is_empty()) else {
      return ctx_prompt;
    };
    let base = ctx_prompt.unwrap_or_else(|| fallback_user_content.to_string());
    Some(format!("[角色设定]\n{role}\n\n{base}"))
  }

  async fn note_lightweight_status_skipped(
    &self,
    app: &AppHandle,
    emit_notice: bool,
    notice: &str,
  ) -> Result<ManagerSnapshot, String> {
    let mut locked = self.inner.lock().await;
    if emit_notice {
      locked.notice = Some(notice.to_string());
    }
    let snap = Self::snapshot_from_locked(&locked);
    drop(locked);
    if emit_notice {
      self.emit_snapshot(app, &snap);
    }
    Ok(snap)
  }

  pub async fn refresh_lightweight_account_status(
    self: &Arc<Self>,
    app: &AppHandle,
    key: AccountKey,
    emit_notice: bool,
  ) -> Result<ManagerSnapshot, String> {
    let (proxy_url, locale, profile_dir, bound_thread_url) = {
      let locked = self.inner.lock().await;
      let acc = locked
        .store
        .accounts
        .iter()
        .find(|a| a.provider_id == key.provider_id && a.uuid == key.uuid)
        .ok_or_else(|| "未找到对应的账号记录".to_string())?
        .clone();
      let bound_thread_url = locked
        .store
        .cue_direct_chats
        .iter()
        .find(|c| {
          c.provider_id.as_ref().unwrap_or(&ProviderId::cue()) == &key.provider_id
            && c.account_uuid == key.uuid
        })
        .and_then(|c| c.thread_url.clone());
      (
        Self::resolve_account_effective_proxy(&locked.store, &acc)?,
        acc.locale.clone(),
        locked.app_data_dir.join("profiles").join(&key.uuid),
        bound_thread_url,
      )
    };
    let dot_oauth_ready =
      key.provider_id.is_dot() && crate::protocol_dot::has_oauth_credentials(&profile_dir);
    let cookie_state = DirectCookieState::from_result(
      self.read_protocol_cookie_header_for_key(app, &key).await,
    );
    let cookie_header = match cookie_state {
      DirectCookieState::Present(header) => header,
      DirectCookieState::Missing | DirectCookieState::ReadError(_) if dot_oauth_ready => String::new(),
      DirectCookieState::Missing => {
        return self
          .note_lightweight_status_skipped(
            app,
            emit_notice,
            "暂未读取到本机登录 Cookie，已保留当前登录状态",
          )
          .await;
      }
      DirectCookieState::ReadError(_) => {
        return self
          .note_lightweight_status_skipped(
            app,
            emit_notice,
            "读取本机登录 Cookie 失败，已保留当前登录状态",
          )
          .await;
      }
    };

    // 账号显式设置 locale 时，状态刷新的原生协议请求同样对齐 Accept-Language。
    crate::protocol_client::with_account_locale(locale, async {
    if key.provider_id.is_hark() {
      match crate::protocol_hark::fetch_account_status(proxy_url.as_ref(), &cookie_header).await {
        crate::protocol_client::ProtocolOutcome::Ok(st) => {
          let resolved_id = st.email.or(st.name);
          let _ = self
            .apply_detected_metadata(
              app,
              key.clone(),
              0,
              resolved_id,
              None,
              None,
              st.quota_text,
              st.quota_percent,
              st.quota_detail,
            )
            .await;
          #[cfg(target_os = "macos")]
          self.refresh_account_cookie_expiry(app, key.clone(), emit_notice).await;
          let mut locked = self.inner.lock().await;
          if emit_notice {
            locked.notice = Some("已同步 Hark 轻量协议状态与额度".to_string());
          }
          let snap = Self::snapshot_from_locked(&locked);
          drop(locked);
          self.emit_snapshot(app, &snap);
          Ok(snap)
        }
        crate::protocol_client::ProtocolOutcome::NeedsAuth(msg) => {
          self.apply_logged_out_state(app, key, 0).await;
          let mut locked = self.inner.lock().await;
          if emit_notice {
            locked.notice = Some(msg);
          }
          let snap = Self::snapshot_from_locked(&locked);
          drop(locked);
          self.emit_snapshot(app, &snap);
          Ok(snap)
        }
        crate::protocol_client::ProtocolOutcome::FallbackWebView(err) => {
          let mut locked = self.inner.lock().await;
          if emit_notice {
            locked.notice = Some(err);
          }
          let snap = Self::snapshot_from_locked(&locked);
          drop(locked);
          self.emit_snapshot(app, &snap);
          Ok(snap)
        }
        crate::protocol_client::ProtocolOutcome::NeedsApproval { .. } => Ok(self.get_snapshot().await),
      }
    } else if key.provider_id.is_muse() {
      match crate::protocol_muse::fetch_account_status(proxy_url.as_ref(), &cookie_header).await {
        crate::protocol_client::ProtocolOutcome::Ok(st) => {
          let _ = self
            .apply_detected_metadata(
              app,
              key.clone(),
              0,
              None,
              None,
              None,
              st.quota_text,
              st.quota_percent,
              st.quota_detail,
            )
            .await;
          #[cfg(target_os = "macos")]
          self.refresh_account_cookie_expiry(app, key.clone(), emit_notice).await;
          let mut locked = self.inner.lock().await;
          if emit_notice {
            locked.notice = Some("已同步 Muse 轻量协议状态与额度".to_string());
          }
          let snap = Self::snapshot_from_locked(&locked);
          drop(locked);
          self.emit_snapshot(app, &snap);
          Ok(snap)
        }
        crate::protocol_client::ProtocolOutcome::NeedsAuth(msg) => {
          self.apply_logged_out_state(app, key, 0).await;
          let mut locked = self.inner.lock().await;
          if emit_notice {
            locked.notice = Some(msg);
          }
          let snap = Self::snapshot_from_locked(&locked);
          drop(locked);
          self.emit_snapshot(app, &snap);
          Ok(snap)
        }
        crate::protocol_client::ProtocolOutcome::FallbackWebView(err) => {
          let mut locked = self.inner.lock().await;
          if emit_notice {
            locked.notice = Some(err);
          }
          let snap = Self::snapshot_from_locked(&locked);
          drop(locked);
          self.emit_snapshot(app, &snap);
          Ok(snap)
        }
        crate::protocol_client::ProtocolOutcome::NeedsApproval { .. } => Ok(self.get_snapshot().await),
      }
    } else if key.provider_id.is_xiaodou() {
      match crate::protocol_xiaodou::fetch_account_status(proxy_url.as_ref(), &cookie_header).await {
        crate::protocol_client::ProtocolOutcome::Ok(st) => {
          let resolved_id = st.name.or(st.mobile);
          let _ = self
            .apply_detected_metadata(
              app,
              key.clone(),
              0,
              resolved_id,
              None,
              st.avatar_url,
              st.quota_text,
              st.quota_percent,
              st.quota_detail,
            )
            .await;
          #[cfg(target_os = "macos")]
          self.refresh_account_cookie_expiry(app, key.clone(), emit_notice).await;
          let mut locked = self.inner.lock().await;
          if emit_notice {
            locked.notice = Some("已同步小豆协议状态与额度".to_string());
          }
          let snap = Self::snapshot_from_locked(&locked);
          drop(locked);
          self.emit_snapshot(app, &snap);
          Ok(snap)
        }
        crate::protocol_client::ProtocolOutcome::NeedsAuth(msg) => {
          self.apply_logged_out_state(app, key, 0).await;
          let mut locked = self.inner.lock().await;
          if emit_notice {
            locked.notice = Some(msg);
          }
          let snap = Self::snapshot_from_locked(&locked);
          drop(locked);
          self.emit_snapshot(app, &snap);
          Ok(snap)
        }
        crate::protocol_client::ProtocolOutcome::FallbackWebView(err) => {
          let mut locked = self.inner.lock().await;
          if emit_notice {
            locked.notice = Some(err);
          }
          let snap = Self::snapshot_from_locked(&locked);
          drop(locked);
          self.emit_snapshot(app, &snap);
          Ok(snap)
        }
        crate::protocol_client::ProtocolOutcome::NeedsApproval { .. } => Ok(self.get_snapshot().await),
      }
    } else if key.provider_id.is_dot() {
      match crate::protocol_dot::resolve_session_info(
        &profile_dir,
        proxy_url.as_ref(),
        &cookie_header,
      )
      .await
      {
        crate::protocol_client::ProtocolOutcome::Ok(st) => {
          let (dot_avatar, dot_quota) = tokio::join!(
            crate::protocol_dot::fetch_dot_avatar_data_url(
              proxy_url.as_ref(),
              &st,
              bound_thread_url.as_deref(),
            ),
            crate::protocol_dot::fetch_dot_quota(proxy_url.as_ref(), &st),
          );
          let resolved_id = st.email.or(st.display_name);
          let _ = self
            .apply_detected_metadata(
              app,
              key.clone(),
              0,
              resolved_id,
              None,
              dot_avatar.or(st.avatar_url),
              dot_quota.summary,
              dot_quota.remaining_percent,
              dot_quota.detail,
            )
            .await;
          #[cfg(target_os = "macos")]
          self.refresh_account_cookie_expiry(app, key.clone(), emit_notice).await;
          let mut locked = self.inner.lock().await;
          if emit_notice {
            locked.notice = Some("已同步 ChatGPT Dot 协议状态与额度信息".to_string());
          }
          let snap = Self::snapshot_from_locked(&locked);
          drop(locked);
          self.emit_snapshot(app, &snap);
          Ok(snap)
        }
        crate::protocol_client::ProtocolOutcome::NeedsAuth(msg) => {
          self.apply_logged_out_state(app, key, 0).await;
          let mut locked = self.inner.lock().await;
          if emit_notice {
            locked.notice = Some(msg);
          }
          let snap = Self::snapshot_from_locked(&locked);
          drop(locked);
          self.emit_snapshot(app, &snap);
          Ok(snap)
        }
        crate::protocol_client::ProtocolOutcome::FallbackWebView(err) => {
          let mut locked = self.inner.lock().await;
          if emit_notice {
            locked.notice = Some(err);
          }
          let snap = Self::snapshot_from_locked(&locked);
          drop(locked);
          self.emit_snapshot(app, &snap);
          Ok(snap)
        }
        crate::protocol_client::ProtocolOutcome::NeedsApproval { .. } => Ok(self.get_snapshot().await),
      }
    } else {
      self.refresh_cue_account_status(app, &key.uuid).await
    }
    }).await
  }

  pub async fn set_account_lightweight_chat(
    self: &Arc<Self>,
    app: &AppHandle,
    raw_provider: &str,
    raw_uuid: &str,
    enabled: bool,
  ) -> Result<ManagerSnapshot, String> {
    let provider_id = ProviderId::parse(raw_provider).ok_or_else(|| "无效的服务标识".to_string())?;
    let uuid = normalize_uuid(raw_uuid).ok_or_else(|| "无效的账号 UUID".to_string())?;
    if !provider_id.is_hark() && !provider_id.is_muse() && !provider_id.is_dot() {
      return Err("仅 Hark、Muse 与 Dot 账号支持切换原生轻量单聊模式".to_string());
    }
    Self::ensure_lightweight_chat_allowed(&provider_id, enabled)?;
    let key = AccountKey {
      provider_id: provider_id.clone(),
      uuid: uuid.clone(),
    };
    let seq_at_entry = self
      .current_seq
      .load(std::sync::atomic::Ordering::SeqCst);
    #[cfg(desktop)]
    if enabled {
      let pre_evict_keys = {
        let locked = self.inner.lock().await;
        if locked.store.settings.isolate_same_proxy_keep_alive {
          Self::same_proxy_warm_victims_locked(&locked, &key)
        } else {
          Vec::new()
        }
      };
      if !pre_evict_keys.is_empty() {
        self
          .backup_warm_cookies_before_evict(app, &pre_evict_keys)
          .await;
      }
    }
    let (is_active, is_authed, save_rev, snap) = {
      let mut locked = self.inner.lock().await;
      let idx = locked
        .store
        .accounts
        .iter()
        .position(|a| a.provider_id == provider_id && a.uuid == uuid)
        .ok_or_else(|| "未找到对应的账号记录".to_string())?;
      let changed = locked.store.accounts[idx].lightweight_chat != enabled;
      let mut store_dirty = false;
      if changed {
        locked.store.accounts[idx].lightweight_chat = enabled;
        store_dirty = true;
      }
      let is_active = locked
        .active_slot
        .as_ref()
        .is_some_and(|s| s.account_key == key);
      let is_authed = locked.store.accounts[idx].auth_state == AuthState::Authenticated;
      let alias = locked.store.accounts[idx].alias.clone();
      if enabled {
        #[cfg(desktop)]
        {
          let cur_url = locked
            .warm_pool
            .get(&key)
            .and_then(|entry| app.get_webview(&entry.webview_label))
            .and_then(|wv| wv.url().ok())
            .map(|u| u.to_string());
          if Self::keep_warm_entry_for_lightweight_locked(
            &mut locked,
            &key,
            cur_url.as_deref(),
            now_ms(),
          ) {
            store_dirty = true;
          }
          if locked.store.settings.isolate_same_proxy_keep_alive {
            Self::evict_same_proxy_group_warm_entries(app, &mut locked, &key);
          }
          if is_active && is_authed {
            Self::apply_desktop_layout_locked(app, &locked);
          }
        }
        locked.pending_open_urls.remove(&key);
        if changed {
          locked.notice = Some(format!("已为「{}」开启原生轻量单聊（网页已后台挂起）", alias));
        }
      } else {
        if let Some(thread_url) = locked
          .store
          .cue_direct_chats
          .iter()
          .find(|c| {
            c.provider_id.as_ref().unwrap_or(&ProviderId::cue()) == &provider_id
              && c.account_uuid == uuid
          })
          .and_then(|c| c.thread_url.clone())
          .filter(|tu| Self::is_direct_thread_url(&provider_id, tu))
        {
          Self::set_sanitized_pending_open_url_locked(
            &mut locked,
            &key,
            &thread_url,
            now_ms(),
          );
        }
        if changed {
          locked.notice = Some(format!("已将「{}」切换回网页端模式", alias));
        }
      }
      let save_rev = if store_dirty {
        Some(self.bump_store_disk_revision())
      } else {
        None
      };
      let snap = Self::snapshot_from_locked(&locked);
      (is_active, is_authed, save_rev, snap)
    };
    if let Some(rev) = save_rev {
      self.persist_store_serialized(rev).await?;
    }
    self.emit_snapshot(app, &snap);
    if enabled {
      Self::invalidate_account_cookie_cache(&key);
      if is_authed {
        let mgr_cookie = Arc::clone(self);
        let app_cookie = app.clone();
        let key_cookie = key.clone();
        tauri::async_runtime::spawn(async move {
          mgr_cookie
            .backup_account_cookies_to_vault(&app_cookie, key_cookie, true)
            .await;
        });
      }
    }
    if !enabled && is_active {
      let current_seq = self
        .current_seq
        .load(std::sync::atomic::Ordering::SeqCst);
      if Self::should_internal_switch_after_mode_change(enabled, is_active, seq_at_entry, current_seq) {
        {
          let mut locked = self.inner.lock().await;
          if locked
            .active_slot
            .as_ref()
            .is_some_and(|slot| slot.account_key == key)
          {
            locked.active_slot = None;
            self.active_view_id.store(0, Ordering::SeqCst);
          }
        }
        return self.switch_account_internal(app, key, true).await;
      }
      // A newer explicit account switch started while the mode change was
      // persisting; do not steal the active stage back from that switch.
      return Ok(self.get_snapshot().await);
    }
    if enabled && !is_authed {
      let _ = self.refresh_lightweight_account_status(app, key, false).await;
      return Ok(self.get_snapshot().await);
    }
    Ok(snap)
  }

  pub async fn batch_set_lightweight_chat(
    self: &Arc<Self>,
    app: &AppHandle,
    enabled: bool,
  ) -> Result<ManagerSnapshot, String> {
    #[cfg(desktop)]
    Self::ensure_lightweight_chat_allowed(&ProviderId::muse(), enabled)?;
    let seq_at_entry = self
      .current_seq
      .load(std::sync::atomic::Ordering::SeqCst);
    #[cfg(desktop)]
    if enabled {
      let pre_evict_keys = {
        let locked = self.inner.lock().await;
        if locked.store.settings.isolate_same_proxy_keep_alive {
          locked
            .active_slot
            .as_ref()
            .map(|slot| Self::same_proxy_warm_victims_locked(&locked, &slot.account_key))
            .unwrap_or_default()
        } else {
          Vec::new()
        }
      };
      if !pre_evict_keys.is_empty() {
        self
          .backup_warm_cookies_before_evict(app, &pre_evict_keys)
          .await;
      }
    }
    let (changed_count, need_switch_key, save_rev, snap, all_keys, authed_keys) = {
      let mut locked = self.inner.lock().await;
      let mut target_keys: Vec<(ProviderId, String)> = Vec::new();
      let mut changed_count = 0usize;
      for acc in &mut locked.store.accounts {
        if !acc.provider_id.is_muse() && !acc.provider_id.is_hark() {
          continue;
        }
        target_keys.push((acc.provider_id.clone(), acc.uuid.clone()));
        if acc.lightweight_chat != enabled {
          acc.lightweight_chat = enabled;
          changed_count += 1;
        }
      }
      let all_keys: Vec<AccountKey> = target_keys
        .iter()
        .map(|(provider_id, uuid)| AccountKey {
          provider_id: provider_id.clone(),
          uuid: uuid.clone(),
        })
        .collect();
      let authed_keys: Vec<AccountKey> = target_keys
        .iter()
        .filter(|(provider_id, uuid)| {
          locked.store.accounts.iter().any(|a| {
            a.provider_id == *provider_id
              && a.uuid == *uuid
              && a.auth_state == AuthState::Authenticated
          })
        })
        .map(|(provider_id, uuid)| AccountKey {
          provider_id: provider_id.clone(),
          uuid: uuid.clone(),
        })
        .collect();
      #[allow(unused_mut)]
      let mut store_dirty = false;
      if enabled {
        #[cfg(desktop)]
        {
          let key_urls: Vec<(AccountKey, Option<String>)> = all_keys
            .iter()
            .map(|key| {
              let cur_url = locked
                .warm_pool
                .get(key)
                .and_then(|entry| app.get_webview(&entry.webview_label))
                .and_then(|wv| wv.url().ok())
                .map(|u| u.to_string());
              (key.clone(), cur_url)
            })
            .collect();
          if Self::keep_warm_entries_for_lightweight_batch_locked(
            &mut locked,
            &key_urls,
            now_ms(),
          ) {
            store_dirty = true;
          }
          if locked.store.settings.isolate_same_proxy_keep_alive {
            if let Some(active_key) = locked.active_slot.as_ref().map(|slot| slot.account_key.clone())
            {
              Self::evict_same_proxy_group_warm_entries(app, &mut locked, &active_key);
            }
          }
          Self::apply_desktop_layout_locked(app, &locked);
        }
        #[cfg(not(desktop))]
        {
          for key in &all_keys {
            locked.pending_open_urls.remove(key);
          }
        }
      } else {
        for (provider_id, uuid) in &target_keys {
          let key = AccountKey {
            provider_id: provider_id.clone(),
            uuid: uuid.clone(),
          };
          if let Some(thread_url) = locked
            .store
            .cue_direct_chats
            .iter()
            .find(|c| {
              c.provider_id.as_ref().unwrap_or(&ProviderId::cue()) == provider_id
                && c.account_uuid == *uuid
            })
            .and_then(|c| c.thread_url.clone())
            .filter(|tu| Self::is_direct_thread_url(provider_id, tu))
          {
            Self::set_sanitized_pending_open_url_locked(
              &mut locked,
              &key,
              &thread_url,
              now_ms(),
            );
          }
        }
      }
      let save_rev = if changed_count > 0 || store_dirty {
        locked.notice = Some(if changed_count > 0 {
          if enabled {
            format!("已将 {changed_count} 个账号切换为原生轻量模式")
          } else {
            format!("已将 {changed_count} 个账号切回网页端模式")
          }
        } else {
          "当前没有需要切换的账号".to_string()
        });
        self.mark_store_dirty();
        Some(self.bump_store_disk_revision())
      } else {
        locked.notice = Some("当前没有需要切换的账号".to_string());
        None
      };
      let need_switch_key = if !enabled {
        locked
          .active_slot
          .as_ref()
          .map(|s| s.account_key.clone())
          .filter(|k| k.provider_id.is_muse() || k.provider_id.is_hark())
      } else {
        None
      };
      (
        changed_count,
        need_switch_key,
        save_rev,
        Self::snapshot_from_locked(&locked),
        all_keys,
        authed_keys,
      )
    };
    if let Some(rev) = save_rev {
      self.persist_store_serialized(rev).await?;
    }
    self.emit_snapshot(app, &snap);
    if enabled {
      for key in &all_keys {
        Self::invalidate_account_cookie_cache(key);
      }
      for key in authed_keys {
        let mgr_cookie = Arc::clone(self);
        let app_cookie = app.clone();
        tauri::async_runtime::spawn(async move {
          mgr_cookie
            .backup_account_cookies_to_vault(&app_cookie, key, true)
            .await;
        });
      }
    }
    if let Some(active_key) = need_switch_key {
      if changed_count > 0 {
        let current_seq = self
          .current_seq
          .load(std::sync::atomic::Ordering::SeqCst);
        if Self::should_internal_switch_after_mode_change(false, true, seq_at_entry, current_seq) {
          {
            let mut locked = self.inner.lock().await;
            if locked
              .active_slot
              .as_ref()
              .is_some_and(|slot| slot.account_key == active_key)
            {
              locked.active_slot = None;
              self.active_view_id.store(0, Ordering::SeqCst);
            }
          }
          return self.switch_account_internal(app, active_key, true).await;
        }
        return Ok(self.get_snapshot().await);
      }
    }
    Ok(snap)
  }

  #[allow(clippy::too_many_arguments)]
  pub(super) async fn update_direct_reply(
    self: &Arc<Self>,
    app: &AppHandle,
    provider_id: &ProviderId,
    account_uuid: &str,
    msg_id: &str,
    status: GroupReplyStatus,
    content: Option<String>,
    error: Option<Option<String>>,
    media: Option<Vec<GroupMediaAttachment>>,
    thread_url: Option<String>,
    pending_approval: Option<Option<DirectApprovalRequest>>,
    persist: bool,
  ) {
    enum DirectUpdateDispatch {
      Snapshot(ManagerSnapshot, Option<(String, String)>),
      StreamDelta(ChatStreamDeltaEvent),
    }

    let dispatch = {
      let mut locked = self.inner.lock().await;
      let display_alias = locked
        .store
        .accounts
        .iter()
        .find(|a| &a.provider_id == provider_id && a.uuid == account_uuid)
        .map(|a| a.alias.clone())
        .or_else(|| {
          locked
            .store
            .external_agents
            .iter()
            .find(|e| provider_id.is_external() && e.id == account_uuid)
            .map(|e| e.name.clone())
        })
        .unwrap_or_else(|| account_uuid.chars().take(6).collect());
      let provider_label = resolve_provider(provider_id)
        .map(|s| s.info.short_name)
        .unwrap_or_else(|| {
          if provider_id.is_external() {
            "外部 Agent".to_string()
          } else {
            provider_id.as_str().to_string()
          }
        });
      let Some(chat) = locked.store.cue_direct_chats.iter_mut().find(|c| {
        c.provider_id.as_ref().unwrap_or(&ProviderId::cue()) == provider_id
          && c.account_uuid == account_uuid
      }) else {
        return;
      };
      let mut changed = false;
      if let Some(tu) = thread_url.filter(|s| !s.trim().is_empty()) {
        if chat.thread_url.as_deref() != Some(tu.as_str()) {
          chat.thread_url = Some(tu);
          changed = true;
        }
      }
      let has_extra_updates =
        changed || error.is_some() || media.is_some() || pending_approval.is_some();
      let Some(msg) = chat.messages.iter_mut().find(|m| m.id == msg_id) else {
        return;
      };
      let prev_status = msg.status;
      if prev_status != status {
        changed = true;
      }
      msg.status = status;
      msg.stage_label = match status {
        GroupReplyStatus::Sending => Some("思考中…".to_string()),
        GroupReplyStatus::Streaming => Some("输入中…".to_string()),
        GroupReplyStatus::WaitingApproval => Some("等待授权…".to_string()),
        _ => None,
      };
      if let Some(txt) = content {
        if msg.content != txt {
          msg.content = txt;
          changed = true;
        }
      }
      if let Some(err_opt) = error {
        if msg.error != err_opt {
          msg.error = err_opt;
          changed = true;
        }
      }
      if let Some(items) = media {
        if msg.media != items {
          msg.media = items;
          changed = true;
        }
      }
      if let Some(ap_opt) = pending_approval {
        if msg.pending_approval != ap_opt {
          msg.pending_approval = ap_opt;
          changed = true;
        }
      }
      if !changed && !persist {
        return;
      }
      if is_pure_stream_delta(persist, prev_status, status, has_extra_updates) {
        DirectUpdateDispatch::StreamDelta(ChatStreamDeltaEvent {
          kind: "direct",
          provider_id: Some(provider_id.as_str().to_string()),
          account_uuid: Some(account_uuid.to_string()),
          group_id: None,
          msg_id: msg_id.to_string(),
          content: msg.content.clone(),
          history_version: locked.store.cue_direct_chats.version(),
        })
      } else {
        let has_content = !msg.content.trim().is_empty() || !msg.media.is_empty();
        let notify_info = if prev_status != GroupReplyStatus::Done
          && status == GroupReplyStatus::Done
          && msg.role == "assistant"
          && has_content
        {
          let preview = Self::format_notification_preview(&msg.content, !msg.media.is_empty());
          Some((format!("{provider_label} · {display_alias}"), preview))
        } else {
          None
        };
        let direct_sync_item = if persist && status == GroupReplyStatus::Done {
          Some((
            Self::sanitize_sync_message_for_event(msg),
            chat.thread_url.clone(),
          ))
        } else {
          None
        };
        if persist {
          self.schedule_debounced_store_save();
          if let Some((sync_msg, tid)) = direct_sync_item {
            self.mark_store_dirty();
            Self::spawn_self_hosted_event_push_with_media(
              app,
              &locked.store.settings.webdav,
              &self.self_hosted_rt,
              Some(locked.app_data_dir.clone()),
              "direct_message_upsert",
              format!("{}:{}:{}", provider_id.as_str(), account_uuid, sync_msg.id),
              crate::self_hosted_sync::SyncEventPayload::DirectMessageUpsert {
                provider_id: provider_id.clone(),
                account_uuid: account_uuid.to_string(),
                thread_url: tid,
                message: sync_msg,
              },
            );
          }
        }
        DirectUpdateDispatch::Snapshot(Self::snapshot_from_locked(&locked), notify_info)
      }
    };
    match dispatch {
      DirectUpdateDispatch::StreamDelta(delta) => {
        self.emit_stream_delta(app, &delta);
      }
      DirectUpdateDispatch::Snapshot(snap, notify_info) => {
        self.emit_snapshot(app, &snap);
        if let Some((title, body)) = notify_info {
          self
            .notify_ai_reply(
              app,
              "direct",
              title,
              body,
              Some(provider_id.as_str().to_string()),
              Some(account_uuid.to_string()),
              None,
            )
            .await;
        }
      }
    }
  }

  pub async fn send_cue_direct_message(
    self: &Arc<Self>,
    app: &AppHandle,
    raw_uuid: &str,
    raw_content: &str,
  ) -> Result<ManagerSnapshot, String> {
    self.send_direct_message(app, "cue", raw_uuid, raw_content, None).await
  }

  pub async fn send_direct_message(
    self: &Arc<Self>,
    app: &AppHandle,
    raw_provider: &str,
    raw_uuid: &str,
    raw_content: &str,
    attachments: Option<Vec<crate::protocol_client::DirectUploadAttachment>>,
  ) -> Result<ManagerSnapshot, String> {
    let provider_id = ProviderId::parse(raw_provider).ok_or_else(|| "无效的服务标识".to_string())?;
    if !provider_id.is_cue()
      && !provider_id.is_hark()
      && !provider_id.is_muse()
      && !provider_id.is_xiaodou()
      && !provider_id.is_dot()
      && !provider_id.is_external()
    {
      return Err("该服务暂不支持原生协议单聊".to_string());
    }
    let uuid = normalize_uuid(raw_uuid).ok_or_else(|| "无效的账号 UUID".to_string())?;
    let content = raw_content.trim().chars().take(20000).collect::<String>();
    let atts = attachments.unwrap_or_default();
    if atts.len() > 3 {
      return Err("单次最多附加 3 个文件".to_string());
    }
    let mut user_media = Vec::with_capacity(atts.len());
    for att in &atts {
      if att.data_base64.len() > 14_000_000 {
        return Err(format!("文件「{}」体积超过 10MB 限制", att.name));
      }
      let is_img = att.mime_type.trim().to_ascii_lowercase().starts_with("image/");
      if is_img && att.data_base64.len() <= 350_000 {
        user_media.push(GroupMediaAttachment {
          kind: "image".to_string(),
          url: format!("data:{};base64,{}", att.mime_type.trim(), att.data_base64.trim()),
          mime_type: Some(att.mime_type.clone()),
          name: Some(att.name.clone()),
          local_path: None,
          text_preview: None,
          size_bytes: Some(att.size as u64),
          sync_blob_sha256: None,
        });
      } else {
        user_media.push(GroupMediaAttachment {
          kind: "file".to_string(),
          url: String::new(),
          mime_type: Some(att.mime_type.clone()),
          name: Some(att.name.clone()),
          local_path: None,
          text_preview: None,
          size_bytes: Some(att.size as u64),
          sync_blob_sha256: None,
        });
      }
    }
    if content.is_empty() && atts.is_empty() {
      return Err("请输入要发送的消息内容".to_string());
    }

    let key = AccountKey {
      provider_id: provider_id.clone(),
      uuid: uuid.clone(),
    };
    let (proxy_url, timezone, locale, external_agent, bound_thread_url, last_remote_event_id, context_prompt, user_msg_id, assistant_msg_id, snap) = {
      let mut locked = self.inner.lock().await;
      let (alias, proxy_url, timezone, locale, external_agent, active_cue_agent, default_role) = if provider_id.is_external() {
        let ext = locked
          .store
          .external_agents
          .iter()
          .find(|e| e.account_key() == key)
          .ok_or_else(|| "未找到对应的 API / CLI 成员配置".to_string())?
          .clone();
        (ext.name.clone(), None, None, None, Some(ext), None, None)
      } else {
        let spec = resolve_provider(&provider_id)
          .ok_or_else(|| "未找到对应的服务配置".to_string())?;
        let acc = locked
          .store
          .accounts
          .iter()
          .find(|a| a.provider_id == key.provider_id && a.uuid == key.uuid)
          .ok_or_else(|| format!("未找到对应的 {} 账号", spec.info.short_name))?
          .clone();
        if acc.auth_state != AuthState::Authenticated {
          return Err(format!("请先完成该 {} 账号的登录授权", spec.info.short_name));
        }
        let proxy_url = Self::resolve_account_effective_proxy(&locked.store, &acc)?;
        let timezone = acc.timezone.clone().or_else(|| {
          acc.proxy_pool_id.as_deref().and_then(|pid| {
            locked
              .store
              .proxy_pools
              .iter()
              .find(|p| p.id == pid)
              .and_then(|p| p.timezone.clone())
          })
        });
        let locale = acc.locale.clone();
        let cue_prof = if key.provider_id.is_cue() {
          acc.active_cue_agent_uid
            .as_deref()
            .and_then(|aid| acc.cue_agents.iter().find(|p| p.agent_uid == aid))
            .or_else(|| acc.cue_agents.first())
            .cloned()
        } else {
          None
        };
        let default_role = acc
          .default_role
          .clone()
          .map(|r| r.trim().to_string())
          .filter(|r| !r.is_empty());
        (acc.alias, proxy_url, timezone, locale, None, cue_prof, default_role)
      };

      let now = now_ms();
      let user_msg_id = Uuid::new_v4().hyphenated().to_string();
      let user_msg = GroupChatMessage {
        id: user_msg_id.clone(),
        role: "user".to_string(),
        sender: None,
        sender_name: "我".to_string(),
        content: content.clone(),
        created_at_ms: now,
        status: GroupReplyStatus::Done,
        targets: vec![key.clone()],
        error: None,
        stage_label: None,
        hop_depth: 0,
        auto_routed_channel: None,
        media: user_media,
        pending_approval: None,
        remote_id: None,
        note_actions: Vec::new(),
      };
      let assistant_id = Uuid::new_v4().hyphenated().to_string();
      let assistant_msg = GroupChatMessage {
        id: assistant_id.clone(),
        role: "assistant".to_string(),
        sender: Some(key.clone()),
        sender_name: alias,
        content: String::new(),
        created_at_ms: now.saturating_add(1),
        status: GroupReplyStatus::Sending,
        targets: Vec::new(),
        error: None,
        stage_label: Some("思考中…".to_string()),
        hop_depth: 0,
        auto_routed_channel: None,
        media: Vec::new(),
        pending_approval: None,
        remote_id: None,
        note_actions: Vec::new(),
      };

      let pos = locked
        .store
        .cue_direct_chats
        .iter()
        .position(|c| {
          c.provider_id.as_ref().unwrap_or(&ProviderId::cue()) == &key.provider_id
            && c.account_uuid == uuid
        })
        .unwrap_or_else(|| {
          locked.store.cue_direct_chats.push(CueDirectChatRecord {
            provider_id: if key.provider_id.is_cue() {
              None
            } else {
              Some(key.provider_id.clone())
            },
            account_uuid: uuid.clone(),
            thread_url: None,
            last_remote_event_id: None,
            active_topic_id: None,
            active_topic_title: None,
            archived_topics: Vec::new(),
            messages: Vec::new(),
          });
          locked.store.cue_direct_chats.len() - 1
        });
      if key.provider_id.is_cue() {
        if let Some(ref prof) = active_cue_agent {
          let chat_ref = &mut locked.store.cue_direct_chats[pos];
          if chat_ref.thread_url.is_none() && !prof.session_uid.is_empty() {
            chat_ref.thread_url = Some(format!("https://cue.im/chat/{}", prof.session_uid));
          }
          if chat_ref.active_topic_id.is_none() {
            chat_ref.active_topic_id = Some(format!("cue-agent-{}", prof.agent_uid));
            chat_ref.active_topic_title = Some(prof.name.clone());
          }
        }
      }
      let bound_thread = locked.store.cue_direct_chats[pos].thread_url.clone();
      let last_remote_event_id = locked.store.cue_direct_chats[pos].last_remote_event_id.clone();
      let mut ctx_prompt = if key.provider_id.is_external() {
        let base_p = if content.is_empty() && !atts.is_empty() {
          "请查看并处理我上传的附件。"
        } else {
          content.as_str()
        };
        Self::build_direct_context_prompt(
          &key.provider_id,
          &locked.store.cue_direct_chats[pos].messages,
          base_p,
        )
      } else if key.provider_id.is_muse() {
        // Muse carries conversation state in its own session; keep the
        // outbound user message limited to what the user actually asked.
        if content.is_empty() && !atts.is_empty() {
          Some("请查看并处理我上传的附件。".to_string())
        } else {
          None
        }
      } else if key.provider_id.is_cue() {
        active_cue_agent
          .as_ref()
          .and_then(|prof| Self::format_cue_role_prompt(prof, &content))
      } else {
        None
      };
      let attachment_fallback = if content.is_empty() && !atts.is_empty() {
        "请查看并处理我上传的附件。"
      } else {
        content.as_str()
      };
      ctx_prompt = Self::apply_account_default_role(
        ctx_prompt,
        attachment_fallback,
        default_role.as_deref(),
      );
      if locked.store.settings.ai_note_access_enabled {
        let note_prefix = note_agent::build_note_index_prompt(&locked.store.notes);
        let base_user = ctx_prompt.take().unwrap_or_else(|| {
          if content.is_empty() && !atts.is_empty() {
            "请查看并处理我上传的附件。".to_string()
          } else {
            content.clone()
          }
        });
        ctx_prompt = Some(format!("{note_prefix}\n\n{base_user}"));
      }
      let sync_user_msg = Self::sanitize_sync_message_for_event(&user_msg);
      let msgs = &mut locked.store.cue_direct_chats[pos].messages;
      msgs.push(user_msg);
      msgs.push(assistant_msg);
      if msgs.len() > 80 {
        let excess = msgs.len() - 80;
        msgs.drain(..excess);
      }
      self.schedule_debounced_store_save();
      Self::spawn_self_hosted_event_push_with_media(
        app,
        &locked.store.settings.webdav,
        &self.self_hosted_rt,
        Some(locked.app_data_dir.clone()),
        "direct_message_upsert",
        format!("{}:{}:{}", key.provider_id.as_str(), uuid, sync_user_msg.id),
        crate::self_hosted_sync::SyncEventPayload::DirectMessageUpsert {
          provider_id: key.provider_id.clone(),
          account_uuid: uuid.clone(),
          thread_url: bound_thread.clone(),
          message: sync_user_msg,
        },
      );
      let snap = Self::snapshot_from_locked(&locked);
      (proxy_url, timezone, locale, external_agent, bound_thread, last_remote_event_id, ctx_prompt, user_msg_id, assistant_id, snap)
    };
    if key.provider_id.is_cue() {
      self.cancel_group_cue_watcher_for_account(&key.uuid);
    }
    self.emit_snapshot(app, &snap);
    self.dispatch_direct_turn(
      app,
      key,
      proxy_url,
      timezone,
      locale,
      external_agent,
      content,
      atts,
      bound_thread_url,
      last_remote_event_id,
      context_prompt,
      Some(user_msg_id),
      assistant_msg_id,
      true,
    );

    Ok(snap)
  }

  #[allow(clippy::too_many_arguments)]
  pub(super) fn dispatch_direct_turn(
    self: &Arc<Self>,
    app: &AppHandle,
    key: AccountKey,
    proxy_url: Option<Url>,
    timezone: Option<String>,
    locale: Option<String>,
    external_agent: Option<ExternalAgentRecord>,
    content: String,
    attachments: Vec<crate::protocol_client::DirectUploadAttachment>,
    bound_thread_url: Option<String>,
    last_remote_event_id: Option<String>,
    context_prompt: Option<String>,
    user_msg_id: Option<String>,
    assistant_msg_id: String,
    allow_read_followup: bool,
  ) {
    let (cancel_tx, mut cancel_rx) = tokio::sync::oneshot::channel::<()>();
    let cancel_key = (key.provider_id.clone(), key.uuid.clone(), assistant_msg_id.clone());
    let cancel_task_id = self.register_direct_inflight_cancel(cancel_key.clone(), cancel_tx);

    let mgr = Arc::clone(self);
    let app_handle = app.clone();
    let orig_content = content.clone();
    tauri::async_runtime::spawn(async move {
      // 账号显式设置 locale 时，本次对话的全部原生协议请求对齐 Accept-Language。
      crate::protocol_client::with_account_locale(locale.clone(), async move {
      let turn_started = std::time::Instant::now();
      if let Some(ext) = external_agent {
        let (prog_tx, mut prog_rx) = tokio::sync::mpsc::unbounded_channel::<String>();
        let mgr_prog = Arc::clone(&mgr);
        let app_prog = app_handle.clone();
        let pid_prog = key.provider_id.clone();
        let uuid_prog = key.uuid.clone();
        let mid_prog = assistant_msg_id.clone();
        let fwd_handle = tauri::async_runtime::spawn(async move {
          while let Some(partial) = prog_rx.recv().await {
            mgr_prog
              .update_direct_reply(
                &app_prog,
                &pid_prog,
                &uuid_prog,
                &mid_prog,
                GroupReplyStatus::Streaming,
                Some(partial),
                None,
                None,
                None,
                None,
                false,
              )
              .await;
          }
        });

        let prompt_to_send = context_prompt.unwrap_or(content);
        let ext_res = tokio::select! {
          _ = &mut cancel_rx => None,
          res = async {
            match ext.kind {
              ExternalAgentKind::OpenaiApi => {
                crate::group_transport::execute_openai_api_turn(
                  &ext,
                  "你是运行在多智能体管理台中的直连单聊助手，请使用清晰结构化的中文或用户语言直接回复。",
                  &prompt_to_send,
                  |partial| {
                    let _ = prog_tx.send(partial);
                  },
                )
                .await
              }
              ExternalAgentKind::LocalCli => {
                #[cfg(desktop)]
                {
                  crate::group_transport::execute_local_cli_turn(&ext, &prompt_to_send, |partial| {
                    let _ = prog_tx.send(partial);
                  })
                  .await
                }
                #[cfg(not(desktop))]
                {
                  let _ = &prog_tx;
                  Err("移动端暂不支持执行本地 CLI 成员".to_string())
                }
              }
            }
          } => Some(res),
        };
        drop(prog_tx);
        mgr.remove_direct_inflight_cancel_if_current(&cancel_key, cancel_task_id);
        let Some(ext_res) = ext_res else {
          fwd_handle.abort();
          let _ = mgr.finalize_cancelled_direct_reply(&app_handle, &key, &assistant_msg_id).await;
          return;
        };
        let _ = fwd_handle.await;
        match ext_res {
          Ok(final_text) => {
            mgr
              .record_usage_sample(
                &app_handle,
                &key,
                turn_started.elapsed().as_millis() as u64,
                true,
                "direct",
              )
              .await;
            let media = crate::protocol_client::extract_markdown_media(&final_text);
            let final_reply_copy = final_text.clone();
            mgr
              .update_direct_reply(
                &app_handle,
                &key.provider_id,
                &key.uuid,
                &assistant_msg_id,
                GroupReplyStatus::Done,
                Some(final_text),
                Some(None),
                if media.is_empty() { None } else { Some(media) },
                None,
                Some(None),
                true,
              )
              .await;
            mgr
              .handle_direct_reply_note_actions(
                &app_handle,
                &key,
                &proxy_url,
                &timezone,
                &locale,
                &Some(ext),
                &orig_content,
                &assistant_msg_id,
                &final_reply_copy,
                allow_read_followup,
              )
              .await;
          }
          Err(err_msg) => {
            mgr
              .record_usage_sample(
                &app_handle,
                &key,
                turn_started.elapsed().as_millis() as u64,
                false,
                "direct",
              )
              .await;
            mgr
              .update_direct_reply(
                &app_handle,
                &key.provider_id,
                &key.uuid,
                &assistant_msg_id,
                GroupReplyStatus::Error,
                None,
                Some(Some(err_msg)),
                None,
                None,
                Some(None),
                true,
              )
              .await;
          }
        }
        return;
      }

      let dot_profile_dir = {
        let locked = mgr.inner.lock().await;
        locked.app_data_dir.join("profiles").join(&key.uuid)
      };
      let dot_oauth_ready = key.provider_id.is_dot()
        && crate::protocol_dot::has_oauth_credentials(&dot_profile_dir);
      let (cookie_result, mut vault_write_back_specs) = mgr
        .read_protocol_cookie_header_with_source_for_key(&app_handle, &key)
        .await;
      let cookie_state = DirectCookieState::from_result(cookie_result);
      let mut cookie_header = match cookie_state {
        DirectCookieState::Present(header) => header,
        DirectCookieState::Missing | DirectCookieState::ReadError(_) if dot_oauth_ready => {
          String::new()
        }
        DirectCookieState::ReadError(_) => {
          mgr.remove_direct_inflight_cancel_if_current(&cancel_key, cancel_task_id);
          mgr
            .update_direct_reply(
              &app_handle,
              &key.provider_id,
              &key.uuid,
              &assistant_msg_id,
              GroupReplyStatus::Error,
              None,
              Some(Some(Self::direct_cookie_read_failure_hint().to_string())),
              None,
              None,
              Some(None),
              true,
            )
            .await;
          return;
        }
        DirectCookieState::Missing => {
          mgr.remove_direct_inflight_cancel_if_current(&cancel_key, cancel_task_id);
          let hint = Self::direct_missing_cookie_hint(&key.provider_id);
          mgr
            .update_direct_reply(
              &app_handle,
              &key.provider_id,
              &key.uuid,
              &assistant_msg_id,
              GroupReplyStatus::NeedsAuth,
              None,
              Some(Some(hint)),
              None,
              None,
              Some(None),
              true,
            )
            .await;
          return;
        }
      };
      let has_dot_auth = key.provider_id.is_dot()
        && (dot_oauth_ready || crate::protocol_dot::has_dot_auth_cookie(&cookie_header));
      let missing_auth = if key.provider_id.is_dot() {
        !has_dot_auth
      } else {
        cookie_header.trim().is_empty()
          || (key.provider_id.is_cue()
            && crate::protocol_cue::extract_cue_token(&cookie_header).is_none())
          || (key.provider_id.is_xiaodou()
            && crate::protocol_xiaodou::extract_xiaodou_session(&cookie_header).is_none())
      };
      if missing_auth {
        mgr.remove_direct_inflight_cancel_if_current(&cancel_key, cancel_task_id);
        let hint = Self::direct_missing_cookie_hint(&key.provider_id);
        mgr
          .update_direct_reply(
            &app_handle,
            &key.provider_id,
            &key.uuid,
            &assistant_msg_id,
            GroupReplyStatus::NeedsAuth,
            None,
            Some(Some(hint)),
            None,
            None,
            Some(None),
            true,
          )
          .await;
        return;
      }

      let (prog_tx, mut prog_rx) = tokio::sync::mpsc::unbounded_channel::<String>();
      let mgr_prog = Arc::clone(&mgr);
      let app_prog = app_handle.clone();
      let pid_prog = key.provider_id.clone();
      let uuid_prog = key.uuid.clone();
      let mid_prog = assistant_msg_id.clone();
      let fwd_handle = tauri::async_runtime::spawn(async move {
        let mut last_emit = std::time::Instant::now()
          .checked_sub(std::time::Duration::from_secs(1))
          .unwrap_or_else(std::time::Instant::now);
        let mut latest_text: Option<String> = None;
        while let Some(partial) = prog_rx.recv().await {
          latest_text = Some(partial);
          if last_emit.elapsed() >= std::time::Duration::from_millis(120) {
            if let Some(txt) = latest_text.take() {
              last_emit = std::time::Instant::now();
              mgr_prog
                .update_direct_reply(
                  &app_prog,
                  &pid_prog,
                  &uuid_prog,
                  &mid_prog,
                  GroupReplyStatus::Streaming,
                  Some(txt),
                  None,
                  None,
                  None,
                  None,
                  false,
                )
                .await;
            }
          }
        }
        if let Some(txt) = latest_text {
          mgr_prog
            .update_direct_reply(
              &app_prog,
              &pid_prog,
              &uuid_prog,
              &mid_prog,
              GroupReplyStatus::Streaming,
              Some(txt),
              None,
              None,
              None,
              None,
              false,
            )
            .await;
        }
      });

      let mut cue_meta: Option<(Option<String>, Option<String>, Option<String>)> = None;
      let mut retried_after_needs_auth = false;
      let outcome_opt = loop {
        let attempt_header = cookie_header.clone();
        let prog_tx_attempt = prog_tx.clone();
        let attempt_outcome = tokio::select! {
          _ = &mut cancel_rx => None,
          res = async {
            let initial_outcome = if key.provider_id.is_hark() {
              let hark_prompt = context_prompt.as_deref().unwrap_or(&content);
              crate::protocol_hark::send_and_poll_reply(
                proxy_url.as_ref(),
                &attempt_header,
                timezone.as_deref(),
                hark_prompt,
                &attachments,
                bound_thread_url.as_deref(),
                Some(prog_tx_attempt.clone()),
              )
              .await
            } else if key.provider_id.is_muse() {
              let prompt_to_send = context_prompt.as_deref().unwrap_or(&content);
              mgr
                .send_muse_protocol_with_tracking(
                  &app_handle,
                  &key,
                  proxy_url.as_ref(),
                  &attempt_header,
                  prompt_to_send,
                  &attachments,
                  Some(prog_tx_attempt.clone()),
                )
                .await
            } else if key.provider_id.is_xiaodou() {
              let clear_ctx = {
                let mut locked = mgr.inner.lock().await;
                locked.xiaodou_pending_clear.remove(&key)
              };
              let xd_prompt = context_prompt.as_deref().unwrap_or(&content);
              crate::protocol_xiaodou::send_and_stream_reply(
                proxy_url.as_ref(),
                &attempt_header,
                xd_prompt,
                clear_ctx,
                Some(prog_tx_attempt.clone()),
              )
              .await
            } else if key.provider_id.is_dot() {
              let dot_prompt = context_prompt.as_deref().unwrap_or(&content);
              crate::protocol_dot::send_and_stream_reply_with_profile(
                &dot_profile_dir,
                proxy_url.as_ref(),
                &attempt_header,
                dot_prompt,
                bound_thread_url.as_deref(),
                Some(prog_tx_attempt.clone()),
              )
              .await
            } else {
              let cue_prompt = context_prompt.as_deref().unwrap_or(&content);
              match crate::protocol_cue::send_and_stream_reply_with_meta(
                proxy_url.as_ref(),
                &attempt_header,
                timezone.as_deref(),
                cue_prompt,
                bound_thread_url.as_deref(),
                last_remote_event_id.as_deref(),
                Some(prog_tx_attempt.clone()),
              )
              .await
              {
                crate::protocol_client::ProtocolOutcome::Ok(res) => {
                  cue_meta = Some((res.last_event_id, res.user_remote_id, res.assistant_remote_id));
                  crate::protocol_client::ProtocolOutcome::Ok(res.reply)
                }
                crate::protocol_client::ProtocolOutcome::NeedsAuth(m) => {
                  crate::protocol_client::ProtocolOutcome::NeedsAuth(m)
                }
                crate::protocol_client::ProtocolOutcome::FallbackWebView(m) => {
                  crate::protocol_client::ProtocolOutcome::FallbackWebView(m)
                }
                crate::protocol_client::ProtocolOutcome::NeedsApproval {
                  partial_text,
                  thread_url,
                  approval,
                } => crate::protocol_client::ProtocolOutcome::NeedsApproval {
                  partial_text,
                  thread_url,
                  approval,
                },
              }
            };
            auto_resolve_protocol_approvals(
              &key.provider_id,
              proxy_url.as_ref(),
              &attempt_header,
              bound_thread_url.as_deref(),
              &mgr.auto_approve,
              true,
              initial_outcome,
              Some(prog_tx_attempt),
            )
            .await
          } => Some(res),
        };
        let Some(outcome) = attempt_outcome else {
          break None;
        };
        if matches!(outcome, crate::protocol_client::ProtocolOutcome::NeedsAuth(_))
          && !retried_after_needs_auth
          && (key.provider_id.is_muse() || key.provider_id.is_hark())
        {
          Self::invalidate_account_cookie_cache(&key);
          let (refreshed, refreshed_specs) = mgr
            .read_protocol_cookie_header_with_source_for_key(&app_handle, &key)
            .await;
          if let Some(next_header) = Self::direct_retry_cookie_after_needs_auth(
            &key.provider_id,
            &attempt_header,
            &refreshed,
            retried_after_needs_auth,
          ) {
            retried_after_needs_auth = true;
            cookie_header = next_header;
            vault_write_back_specs = refreshed_specs;
            continue;
          }
        }
        break Some(outcome);
      };
      drop(prog_tx);

      mgr.remove_direct_inflight_cancel_if_current(&cancel_key, cancel_task_id);
      let Some(outcome) = outcome_opt else {
        fwd_handle.abort();
        let _ = mgr.finalize_cancelled_direct_reply(&app_handle, &key, &assistant_msg_id).await;
        return;
      };
      let _ = fwd_handle.await;

      #[cfg(target_os = "macos")]
      if let Some(specs) =
        Self::mac_cookie_write_back_specs_for_outcome(vault_write_back_specs, &outcome)
      {
        if let Ok(parsed_uuid) = Uuid::parse_str(&key.uuid) {
          let app_wb = app_handle.clone();
          tauri::async_runtime::spawn(async move {
            let _ = platform::write_macos_cookies_to_store(&app_wb, parsed_uuid, &specs).await;
          });
        }
      }
      #[cfg(not(target_os = "macos"))]
      let _ = vault_write_back_specs;

      match outcome {
        crate::protocol_client::ProtocolOutcome::Ok(reply) => {
          let mut combined_media = reply.media;
          for item in crate::protocol_client::extract_markdown_media(&reply.text) {
            if !combined_media.iter().any(|m| m.url == item.url) {
              combined_media.push(item);
            }
          }
          let cached_media = if combined_media.is_empty() {
            Vec::new()
          } else {
            let app_data_dir = {
              let locked = mgr.inner.lock().await;
              locked.app_data_dir.clone()
            };
            Self::cache_group_media_attachments(
              &app_data_dir,
              &key.provider_id,
              proxy_url.as_ref(),
              &cookie_header,
              combined_media,
            )
            .await
          };
          let media = if cached_media.is_empty() {
            None
          } else {
            Some(cached_media)
          };
          if let Some((last_ev_id, user_rid, asst_rid)) = cue_meta {
            let mut locked = mgr.inner.lock().await;
            if let Some(chat) = locked.store.cue_direct_chats.iter_mut().find(|c| {
              c.provider_id.as_ref().unwrap_or(&ProviderId::cue()) == &key.provider_id
                && c.account_uuid == key.uuid
            }) {
              let in_active_topic = chat.messages.iter().any(|m| m.id == assistant_msg_id);
              if let Some(eid) = last_ev_id {
                if in_active_topic {
                  chat.last_remote_event_id = Some(eid);
                } else if let Some(topic) = chat
                  .archived_topics
                  .iter_mut()
                  .find(|t| t.messages.iter().any(|m| m.id == assistant_msg_id))
                {
                  topic.last_remote_event_id = Some(eid);
                }
              }
              if let Some(ref urid) = user_rid {
                if let Some(uid) = user_msg_id.as_deref() {
                  if let Some(um) = chat.messages.iter_mut().find(|m| m.id == uid) {
                    um.remote_id = Some(urid.clone());
                  } else {
                    for topic in &mut chat.archived_topics {
                      if let Some(um) = topic.messages.iter_mut().find(|m| m.id == uid) {
                        um.remote_id = Some(urid.clone());
                        break;
                      }
                    }
                  }
                }
              }
              if let Some(rid) = asst_rid {
                if let Some(m) = chat.messages.iter_mut().find(|m| m.id == assistant_msg_id) {
                  m.remote_id = Some(rid);
                } else {
                  for topic in &mut chat.archived_topics {
                    if let Some(m) = topic.messages.iter_mut().find(|m| m.id == assistant_msg_id) {
                      m.remote_id = Some(rid);
                      break;
                    }
                  }
                }
              }
            }
          }
          let final_reply_copy = reply.text.clone();
          mgr
            .record_usage_sample(
              &app_handle,
              &key,
              turn_started.elapsed().as_millis() as u64,
              true,
              "direct",
            )
            .await;
          mgr
            .update_direct_reply(
              &app_handle,
              &key.provider_id,
              &key.uuid,
              &assistant_msg_id,
              GroupReplyStatus::Done,
              Some(reply.text),
              Some(None),
              media,
              reply.thread_url,
              Some(None),
              true,
            )
            .await;
          mgr
            .handle_direct_reply_note_actions(
              &app_handle,
              &key,
              &proxy_url,
              &timezone,
              &locale,
              &None,
              &orig_content,
              &assistant_msg_id,
              &final_reply_copy,
              allow_read_followup,
            )
            .await;
          let mgr_q = Arc::clone(&mgr);
          let app_q = app_handle.clone();
          let key_q = key.clone();
          tauri::async_runtime::spawn(async move {
            if key_q.provider_id.is_cue() {
              let _ = mgr_q.refresh_cue_account_status(&app_q, &key_q.uuid).await;
            } else {
              let _ = mgr_q.refresh_lightweight_account_status(&app_q, key_q, false).await;
            }
          });
        }
        crate::protocol_client::ProtocolOutcome::NeedsAuth(msg) => {
          mgr
            .record_usage_sample(
              &app_handle,
              &key,
              turn_started.elapsed().as_millis() as u64,
              false,
              "direct",
            )
            .await;
          if key.provider_id.is_cue() {
            mgr.stop_cue_realtime_listener(&key.uuid);
          }
          mgr
            .update_direct_reply(
              &app_handle,
              &key.provider_id,
              &key.uuid,
              &assistant_msg_id,
              GroupReplyStatus::NeedsAuth,
              None,
              Some(Some(msg)),
              None,
              None,
              Some(None),
              true,
            )
            .await;
        }
        crate::protocol_client::ProtocolOutcome::NeedsApproval {
          partial_text,
          thread_url,
          approval,
        } => {
          let partial_opt = if partial_text.trim().is_empty() {
            None
          } else {
            Some(partial_text)
          };
          mgr
            .update_direct_reply(
              &app_handle,
              &key.provider_id,
              &key.uuid,
              &assistant_msg_id,
              GroupReplyStatus::WaitingApproval,
              partial_opt,
              Some(None),
              None,
              thread_url,
              Some(Some(approval)),
              true,
            )
            .await;
        }
        crate::protocol_client::ProtocolOutcome::FallbackWebView(msg) => {
          mgr
            .record_usage_sample(
              &app_handle,
              &key,
              turn_started.elapsed().as_millis() as u64,
              false,
              "direct",
            )
            .await;
          mgr
            .update_direct_reply(
              &app_handle,
              &key.provider_id,
              &key.uuid,
              &assistant_msg_id,
              GroupReplyStatus::Error,
              None,
              Some(Some(msg)),
              None,
              None,
              Some(None),
              true,
            )
            .await;
          if key.provider_id.is_cue() {
            let is_custom = {
              let locked = mgr.inner.lock().await;
              locked
                .store
                .accounts
                .iter()
                .find(|a| a.provider_id == key.provider_id && a.uuid == key.uuid)
                .is_some_and(Self::is_active_cue_role_custom)
            };
            if !is_custom {
              mgr.sync_cue_direct_messages(&app_handle, &key.uuid).await;
              mgr.ensure_cue_realtime_listener(&app_handle, key.uuid.clone());
            }
          }
        }
      }
      }).await
    });
  }

  pub(super) fn apply_cancelled_direct_reply_status(msg: &mut GroupChatMessage) {
    if matches!(
      msg.status,
      GroupReplyStatus::Queued
        | GroupReplyStatus::Sending
        | GroupReplyStatus::Streaming
        | GroupReplyStatus::WaitingApproval
    ) {
      msg.stage_label = None;
      msg.pending_approval = None;
      if msg.content.trim().is_empty() {
        msg.status = GroupReplyStatus::Error;
        msg.error = Some("已手动停止生成".to_string());
      } else {
        msg.status = GroupReplyStatus::Done;
        msg.error = None;
      }
    }
  }

  pub(super) async fn finalize_cancelled_direct_reply(
    self: &Arc<Self>,
    app: &AppHandle,
    key: &AccountKey,
    msg_id: &str,
  ) -> ManagerSnapshot {
    let snap = {
      let mut locked = self.inner.lock().await;
      if let Some(chat) = locked.store.cue_direct_chats.iter_mut().find(|c| {
        c.provider_id.as_ref().unwrap_or(&ProviderId::cue()) == &key.provider_id
          && c.account_uuid == key.uuid
      }) {
        if let Some(msg) = chat.messages.iter_mut().find(|m| m.id == msg_id) {
          let before = msg.status;
          Self::apply_cancelled_direct_reply_status(msg);
          if msg.status != before {
            self.schedule_debounced_store_save();
          }
        }
      }
      Self::snapshot_from_locked(&locked)
    };
    self.emit_snapshot(app, &snap);
    snap
  }

  pub async fn cancel_direct_message(
    self: &Arc<Self>,
    app: &AppHandle,
    raw_provider: &str,
    raw_uuid: &str,
    msg_id: &str,
  ) -> Result<ManagerSnapshot, String> {
    let provider_id = ProviderId::parse(raw_provider).ok_or_else(|| "无效的服务标识".to_string())?;
    let uuid = normalize_uuid(raw_uuid).ok_or_else(|| "无效的账号 UUID".to_string())?;
    let key = AccountKey {
      provider_id: provider_id.clone(),
      uuid: uuid.clone(),
    };
    if let Some(tx) = self.cancel_direct_inflight_task(&(provider_id, uuid, msg_id.to_string())) {
      let _ = tx.send(());
    }
    Ok(self.finalize_cancelled_direct_reply(app, &key, msg_id).await)
  }

  pub async fn retry_direct_message(
    self: &Arc<Self>,
    app: &AppHandle,
    raw_provider: &str,
    raw_uuid: &str,
    msg_id: &str,
  ) -> Result<ManagerSnapshot, String> {
    let provider_id = ProviderId::parse(raw_provider).ok_or_else(|| "无效的服务标识".to_string())?;
    if !provider_id.is_cue()
      && !provider_id.is_hark()
      && !provider_id.is_muse()
      && !provider_id.is_xiaodou()
      && !provider_id.is_dot()
      && !provider_id.is_external()
    {
      return Err("该服务暂不支持原生协议单聊".to_string());
    }
    let uuid = normalize_uuid(raw_uuid).ok_or_else(|| "无效的账号 UUID".to_string())?;
    let key = AccountKey {
      provider_id: provider_id.clone(),
      uuid: uuid.clone(),
    };
    let (proxy_url, timezone, locale, external_agent, content, bound_thread_url, last_remote_event_id, context_prompt, retry_user_id, snap) = {
      let mut locked = self.inner.lock().await;
      let (proxy_url, timezone, locale, external_agent, default_role) = if provider_id.is_external() {
        let ext = locked
          .store
          .external_agents
          .iter()
          .find(|e| e.account_key() == key)
          .ok_or_else(|| "未找到对应的 API / CLI 成员配置".to_string())?
          .clone();
        (None, None, None, Some(ext), None)
      } else {
        let spec = resolve_provider(&provider_id)
          .ok_or_else(|| "未找到对应的服务配置".to_string())?;
        let acc = locked
          .store
          .accounts
          .iter()
          .find(|a| a.provider_id == key.provider_id && a.uuid == key.uuid)
          .ok_or_else(|| format!("未找到对应的 {} 账号", spec.info.short_name))?
          .clone();
        if acc.auth_state != AuthState::Authenticated {
          return Err(format!("请先完成该 {} 账号的登录授权", spec.info.short_name));
        }
        let proxy_url = Self::resolve_account_effective_proxy(&locked.store, &acc)?;
        let timezone = acc.timezone.clone().or_else(|| {
          acc.proxy_pool_id.as_deref().and_then(|pid| {
            locked
              .store
              .proxy_pools
              .iter()
              .find(|p| p.id == pid)
              .and_then(|p| p.timezone.clone())
          })
        });
        let locale = acc.locale.clone();
        let default_role = acc
          .default_role
          .clone()
          .map(|r| r.trim().to_string())
          .filter(|r| !r.is_empty());
        (proxy_url, timezone, locale, None, default_role)
      };
      let cue_role_prof = if key.provider_id.is_cue() {
        locked
          .store
          .accounts
          .iter()
          .find(|a| a.provider_id == key.provider_id && a.uuid == key.uuid)
          .and_then(|acc| {
            acc
              .active_cue_agent_uid
              .as_deref()
              .and_then(|aid| acc.cue_agents.iter().find(|p| p.agent_uid == aid))
              .or_else(|| acc.cue_agents.first())
              .cloned()
          })
      } else {
        None
      };
      let pos = locked
        .store
        .cue_direct_chats
        .iter()
        .position(|c| {
          c.provider_id.as_ref().unwrap_or(&ProviderId::cue()) == &key.provider_id
            && c.account_uuid == uuid
        })
        .ok_or_else(|| "未找到对应的单聊会话记录".to_string())?;
      let msg_idx = locked.store.cue_direct_chats[pos]
        .messages
        .iter()
        .position(|m| m.id == msg_id && m.role == "assistant")
        .ok_or_else(|| "未找到可重试的回复消息".to_string())?;
      if !matches!(
        locked.store.cue_direct_chats[pos].messages[msg_idx].status,
        GroupReplyStatus::Error | GroupReplyStatus::NeedsAuth
      ) {
        return Err("仅支持对失败或待授权的消息点击重试".to_string());
      }
      let user_msg_idx = locked.store.cue_direct_chats[pos].messages[..msg_idx]
        .iter()
        .rposition(|m| m.role == "user")
        .ok_or_else(|| "找不到该回复对应的用户消息".to_string())?;
      let retry_user_id = locked.store.cue_direct_chats[pos].messages[user_msg_idx].id.clone();
      let prompt = locked.store.cue_direct_chats[pos].messages[user_msg_idx]
        .content
        .trim()
        .chars()
        .take(20000)
        .collect::<String>();
      if prompt.is_empty() {
        return Err("纯附件消息请重新选择附件发送".to_string());
      }
      let mut ctx_prompt = if key.provider_id.is_external() {
        Self::build_external_direct_prompt(
          &locked.store.cue_direct_chats[pos].messages[..user_msg_idx],
          &prompt,
        )
      } else if key.provider_id.is_muse() {
        // Native Muse session already owns the conversation context; retrying
        // must send only the same user question, without pasted history.
        None
      } else if key.provider_id.is_cue() {
        cue_role_prof
          .as_ref()
          .and_then(|prof| Self::format_cue_role_prompt(prof, &prompt))
      } else {
        None
      };
      ctx_prompt = Self::apply_account_default_role(ctx_prompt, &prompt, default_role.as_deref());
      if locked.store.settings.ai_note_access_enabled {
        let note_prefix = note_agent::build_note_index_prompt(&locked.store.notes);
        let base_user = ctx_prompt.take().unwrap_or_else(|| prompt.clone());
        ctx_prompt = Some(format!("{note_prefix}\n\n{base_user}"));
      }
      let bound_thread = locked.store.cue_direct_chats[pos].thread_url.clone();
      let last_remote_event_id = locked.store.cue_direct_chats[pos].last_remote_event_id.clone();
      let target_msg = &mut locked.store.cue_direct_chats[pos].messages[msg_idx];
      target_msg.status = GroupReplyStatus::Sending;
      target_msg.content.clear();
      target_msg.error = None;
      target_msg.stage_label = Some("思考中…".to_string());
      target_msg.media.clear();
      target_msg.pending_approval = None;
      self.schedule_debounced_store_save();
      let snap = Self::snapshot_from_locked(&locked);
      (proxy_url, timezone, locale, external_agent, prompt, bound_thread, last_remote_event_id, ctx_prompt, retry_user_id, snap)
    };
    if key.provider_id.is_cue() {
      self.cancel_group_cue_watcher_for_account(&key.uuid);
    }
    self.emit_snapshot(app, &snap);
    self.dispatch_direct_turn(
      app,
      key,
      proxy_url,
      timezone,
      locale,
      external_agent,
      content,
      Vec::new(),
      bound_thread_url,
      last_remote_event_id,
      context_prompt,
      Some(retry_user_id),
      msg_id.to_string(),
      true,
    );
    Ok(snap)
  }

  pub async fn resolve_direct_approval(
    self: &Arc<Self>,
    app: &AppHandle,
    raw_provider: &str,
    raw_uuid: &str,
    msg_id: &str,
    decision: &str,
  ) -> Result<ManagerSnapshot, String> {
    let provider_id = ProviderId::parse(raw_provider).ok_or_else(|| "无效的服务标识".to_string())?;
    let uuid = normalize_uuid(raw_uuid).ok_or_else(|| "无效的账号 UUID".to_string())?;
    let clean_decision = decision.trim().to_string();
    if clean_decision.is_empty() {
      return Err("审批决策参数不能为空".to_string());
    }
    let key = AccountKey {
      provider_id: provider_id.clone(),
      uuid: uuid.clone(),
    };

    let (proxy_url, locale, bound_thread_url, approval, base_text, snap) = {
      let mut locked = self.inner.lock().await;
      let spec = resolve_provider(&provider_id)
        .ok_or_else(|| "未找到对应的服务配置".to_string())?;
      let acc = locked
        .store
        .accounts
        .iter()
        .find(|a| a.provider_id == key.provider_id && a.uuid == key.uuid)
        .ok_or_else(|| format!("未找到对应的 {} 账号", spec.info.short_name))?
        .clone();
      if acc.auth_state != AuthState::Authenticated {
        return Err(format!("请先完成该 {} 账号的登录授权", spec.info.short_name));
      }
      let proxy_url = Self::resolve_account_effective_proxy(&locked.store, &acc)?;
      let locale = acc.locale.clone();
      let pos = locked
        .store
        .cue_direct_chats
        .iter()
        .position(|c| {
          c.provider_id.as_ref().unwrap_or(&ProviderId::cue()) == &key.provider_id
            && c.account_uuid == uuid
        })
        .ok_or_else(|| "未找到对应的单聊会话记录".to_string())?;
      let bound_thread = locked.store.cue_direct_chats[pos].thread_url.clone();
      let msg_idx = locked.store.cue_direct_chats[pos]
        .messages
        .iter()
        .position(|m| m.id == msg_id && m.role == "assistant")
        .ok_or_else(|| "未找到对应的授权消息".to_string())?;
      let approval = locked.store.cue_direct_chats[pos].messages[msg_idx]
        .pending_approval
        .take()
        .ok_or_else(|| "当前消息没有待处理的授权请求".to_string())?;
      let base_text = locked.store.cue_direct_chats[pos].messages[msg_idx]
        .content
        .clone();
      let msg_mut = &mut locked.store.cue_direct_chats[pos].messages[msg_idx];
      msg_mut.status = GroupReplyStatus::Streaming;
      msg_mut.error = None;
      msg_mut.stage_label = Some(if clean_decision.to_ascii_lowercase().contains("deny") {
        "已拒绝，等待回复…".to_string()
      } else {
        "已授权，继续执行…".to_string()
      });
      self.schedule_debounced_store_save();
      let snap = Self::snapshot_from_locked(&locked);
      (proxy_url, locale, bound_thread, approval, base_text, snap)
    };
    self.emit_snapshot(app, &snap);

    let (cancel_tx, mut cancel_rx) = tokio::sync::oneshot::channel::<()>();
    let cancel_key = (key.provider_id.clone(), key.uuid.clone(), msg_id.to_string());
    let cancel_task_id = self.register_direct_inflight_cancel(cancel_key.clone(), cancel_tx);

    let mgr = Arc::clone(self);
    let app_handle = app.clone();
    let mid = msg_id.to_string();
    tauri::async_runtime::spawn(async move {
      // 账号显式设置 locale 时，授权续写的原生协议请求对齐 Accept-Language。
      crate::protocol_client::with_account_locale(locale, async move {
      let cancel_key = (key.provider_id.clone(), key.uuid.clone(), mid.clone());
      let cookie_state = DirectCookieState::from_result(
        mgr.read_protocol_cookie_header_for_key(&app_handle, &key).await,
      );
      let cookie_header = match cookie_state {
        DirectCookieState::Present(header) => header,
        DirectCookieState::ReadError(_) => {
          mgr.remove_direct_inflight_cancel_if_current(&cancel_key, cancel_task_id);
          mgr
            .update_direct_reply(
              &app_handle,
              &key.provider_id,
              &key.uuid,
              &mid,
              GroupReplyStatus::Error,
              None,
              Some(Some(Self::direct_cookie_read_failure_hint().to_string())),
              None,
              None,
              Some(None),
              true,
            )
            .await;
          return;
        }
        DirectCookieState::Missing => {
          mgr.remove_direct_inflight_cancel_if_current(&cancel_key, cancel_task_id);
          let hint = Self::direct_missing_cookie_hint(&key.provider_id);
          mgr
            .update_direct_reply(
              &app_handle,
              &key.provider_id,
              &key.uuid,
              &mid,
              GroupReplyStatus::NeedsAuth,
              None,
              Some(Some(hint)),
              None,
              None,
              Some(None),
              true,
            )
            .await;
          return;
        }
      };
      if cookie_header.trim().is_empty() {
        mgr.remove_direct_inflight_cancel_if_current(&cancel_key, cancel_task_id);
        mgr
          .update_direct_reply(
            &app_handle,
            &key.provider_id,
            &key.uuid,
            &mid,
            GroupReplyStatus::NeedsAuth,
            None,
            Some(Some(Self::direct_missing_cookie_hint(&key.provider_id))),
            None,
            None,
            Some(None),
            true,
          )
          .await;
        return;
      }

      let (prog_tx, mut prog_rx) = tokio::sync::mpsc::unbounded_channel::<String>();
      let mgr_prog = Arc::clone(&mgr);
      let app_prog = app_handle.clone();
      let pid_prog = key.provider_id.clone();
      let uuid_prog = key.uuid.clone();
      let mid_prog = mid.clone();
      let base_prog = base_text.clone();
      let fwd_handle = tauri::async_runtime::spawn(async move {
        let mut last_emit = std::time::Instant::now()
          .checked_sub(std::time::Duration::from_secs(1))
          .unwrap_or_else(std::time::Instant::now);
        let mut latest_text: Option<String> = None;
        while let Some(partial) = prog_rx.recv().await {
          let merged = merge_protocol_reply_text(&base_prog, &partial);
          latest_text = Some(merged);
          if last_emit.elapsed() >= std::time::Duration::from_millis(120) {
            if let Some(txt) = latest_text.take() {
              last_emit = std::time::Instant::now();
              mgr_prog
                .update_direct_reply(
                  &app_prog,
                  &pid_prog,
                  &uuid_prog,
                  &mid_prog,
                  GroupReplyStatus::Streaming,
                  Some(txt),
                  None,
                  None,
                  None,
                  None,
                  false,
                )
                .await;
            }
          }
        }
        if let Some(txt) = latest_text {
          mgr_prog
            .update_direct_reply(
              &app_prog,
              &pid_prog,
              &uuid_prog,
              &mid_prog,
              GroupReplyStatus::Streaming,
              Some(txt),
              None,
              None,
              None,
              None,
              false,
            )
            .await;
        }
      });

      let outcome_opt = tokio::select! {
        _ = &mut cancel_rx => None,
        res = async {
          let initial_outcome = if key.provider_id.is_hark() {
            let cid = approval
              .conversation_id
              .as_deref()
              .filter(|s| !s.trim().is_empty())
              .map(ToString::to_string)
              .or_else(|| bound_thread_url.as_deref().and_then(crate::protocol_hark::parse_hark_cid_from_thread_url))
              .unwrap_or_default();
            let did = approval.dispatch_id.as_deref().unwrap_or("");
            crate::protocol_hark::resolve_approval_and_resume(
              proxy_url.as_ref(),
              &cookie_header,
              &cid,
              did,
              &approval.approval_id,
              &clean_decision,
              Some(prog_tx.clone()),
            )
            .await
          } else if key.provider_id.is_muse() {
            crate::protocol_muse::resolve_approval_and_resume(
              proxy_url.as_ref(),
              &cookie_header,
              &approval.approval_id,
              &clean_decision,
              approval.message_revision,
              approval.allow_always_scope.as_deref(),
              Some(prog_tx.clone()),
            )
            .await
          } else {
            crate::protocol_client::ProtocolOutcome::FallbackWebView("该服务暂不支持原地授权确认".to_string())
          };
          auto_resolve_protocol_approvals(
            &key.provider_id,
            proxy_url.as_ref(),
            &cookie_header,
            bound_thread_url.as_deref(),
            &mgr.auto_approve,
            !clean_decision.contains("deny"),
            initial_outcome,
            Some(prog_tx),
          )
          .await
        } => Some(res),
      };

      mgr.remove_direct_inflight_cancel_if_current(&cancel_key, cancel_task_id);
      let Some(outcome) = outcome_opt else {
        fwd_handle.abort();
        let _ = mgr.finalize_cancelled_direct_reply(&app_handle, &key, &mid).await;
        return;
      };
      let _ = fwd_handle.await;

      match outcome {
        crate::protocol_client::ProtocolOutcome::Ok(reply) => {
          let final_text = merge_protocol_reply_text(&base_text, &reply.text);
          let media = if reply.media.is_empty() {
            None
          } else {
            Some(reply.media)
          };
          mgr
            .update_direct_reply(
              &app_handle,
              &key.provider_id,
              &key.uuid,
              &mid,
              GroupReplyStatus::Done,
              Some(final_text),
              Some(None),
              media,
              reply.thread_url,
              Some(None),
              true,
            )
            .await;
          let mgr_q = Arc::clone(&mgr);
          let app_q = app_handle.clone();
          let key_q = key.clone();
          tauri::async_runtime::spawn(async move {
            let _ = mgr_q.refresh_lightweight_account_status(&app_q, key_q, false).await;
          });
        }
        crate::protocol_client::ProtocolOutcome::NeedsAuth(msg) => {
          mgr
            .update_direct_reply(
              &app_handle,
              &key.provider_id,
              &key.uuid,
              &mid,
              GroupReplyStatus::NeedsAuth,
              None,
              Some(Some(msg)),
              None,
              None,
              Some(None),
              true,
            )
            .await;
        }
        crate::protocol_client::ProtocolOutcome::NeedsApproval {
          partial_text,
          thread_url,
          approval: next_ap,
        } => {
          let merged = merge_protocol_reply_text(&base_text, &partial_text);
          let partial_opt = if merged.trim().is_empty() {
            None
          } else {
            Some(merged)
          };
          mgr
            .update_direct_reply(
              &app_handle,
              &key.provider_id,
              &key.uuid,
              &mid,
              GroupReplyStatus::WaitingApproval,
              partial_opt,
              Some(None),
              None,
              thread_url,
              Some(Some(next_ap)),
              true,
            )
            .await;
        }
        crate::protocol_client::ProtocolOutcome::FallbackWebView(msg) => {
          mgr
            .update_direct_reply(
              &app_handle,
              &key.provider_id,
              &key.uuid,
              &mid,
              GroupReplyStatus::Error,
              None,
              Some(Some(msg)),
              None,
              None,
              Some(None),
              true,
            )
            .await;
        }
      }
      }).await
    });

    Ok(snap)
  }

  pub async fn resolve_group_approval(
    self: &Arc<Self>,
    app: &AppHandle,
    group_id: String,
    msg_id: String,
    decision: String,
    input_text: Option<String>,
  ) -> Result<ManagerSnapshot, String> {
    let clean_decision = decision.trim().to_string();
    if clean_decision.is_empty() {
      return Err("审批决策参数不能为空".to_string());
    }

    let (approval, member_key, base_text, bound_thread_url, proxy_url, locale, app_data_dir, snap) = {
      let mut locked = self.inner.lock().await;
      let g_idx = locked
        .store
        .group_chats
        .iter()
        .position(|g| g.id == group_id)
        .ok_or_else(|| "未找到对应的群聊".to_string())?;
      let msg_idx = locked.store.group_chats[g_idx]
        .messages
        .iter()
        .position(|m| m.id == msg_id && m.role == "assistant")
        .ok_or_else(|| "未找到对应的群聊消息".to_string())?;
      let pending_ref = locked.store.group_chats[g_idx].messages[msg_idx]
        .pending_approval
        .as_ref()
        .ok_or_else(|| "当前消息没有待处理的交互或授权请求".to_string())?;
      let member_key = locked.store.group_chats[g_idx].messages[msg_idx]
        .sender
        .clone()
        .ok_or_else(|| "找不到该消息对应的成员".to_string())?;
      let is_webview_bridge =
        pending_ref.provider == "webview_input" || pending_ref.provider == "webview_click";
      let proxy_url = if is_webview_bridge {
        None
      } else {
        let acc = Self::find_group_member_account_locked(&locked, &member_key)
          .ok_or_else(|| "未找到该成员对应的账号记录".to_string())?
          .clone();
        if acc.auth_state != AuthState::Authenticated {
          return Err("请先完成该账号的登录授权".to_string());
        }
        Self::resolve_account_effective_proxy(&locked.store, &acc)?
      };
      let approval = locked.store.group_chats[g_idx].messages[msg_idx]
        .pending_approval
        .take()
        .ok_or_else(|| "当前消息没有待处理的交互或授权请求".to_string())?;
      let base_text = locked.store.group_chats[g_idx].messages[msg_idx]
        .content
        .clone();
      let bound_thread = locked.store.group_chats[g_idx]
        .thread_bindings
        .iter()
        .find(|tb| tb.member == member_key)
        .map(|tb| tb.thread_url.clone());

      let msg_mut = &mut locked.store.group_chats[g_idx].messages[msg_idx];
      msg_mut.status = GroupReplyStatus::Streaming;
      msg_mut.error = None;
      self.schedule_debounced_store_save();
      let locale = Self::find_group_member_account_locked(&locked, &member_key)
        .and_then(|acc| acc.locale.clone());
      let snap = Self::snapshot_from_locked(&locked);
      (
        approval,
        member_key,
        base_text,
        bound_thread,
        proxy_url,
        locale,
        locked.app_data_dir.clone(),
        snap,
      )
    };
    self.emit_snapshot(app, &snap);

    if approval.provider == "webview_input" || approval.provider == "webview_click" {
      let sender_opt = self
        .group_webview_interactions
        .lock()
        .ok()
        .and_then(|mut map| map.remove(&msg_id));
      let Some(tx) = sender_opt else {
        let err_msg = "交互会话已失效，请点击重试或切回网页端处理".to_string();
        self
          .update_group_message_state(
            app,
            &group_id,
            &msg_id,
            GroupReplyStatus::Error,
            None,
            Some(Some(err_msg.clone())),
            true,
          )
          .await;
        return Err(err_msg);
      };
      let _ = tx.send((clean_decision, input_text));
      return Ok(self.get_snapshot().await);
    }

    let mgr = Arc::clone(self);
    let app_handle = app.clone();
    let gid = group_id.clone();
    let mid = msg_id.clone();
    tauri::async_runtime::spawn(async move {
      // 账号显式设置 locale 时，群聊授权续写的原生协议请求对齐 Accept-Language。
      crate::protocol_client::with_account_locale(locale, async move {
      let base_key = base_account_key(&member_key);
      let cookie_state = DirectCookieState::from_result(
        mgr.read_protocol_cookie_header_for_key(&app_handle, &base_key).await,
      );
      let cookie_header = match cookie_state {
        DirectCookieState::Present(header) => header,
        DirectCookieState::ReadError(_) => {
          mgr
            .update_group_message_state(
              &app_handle,
              &gid,
              &mid,
              GroupReplyStatus::Error,
              None,
              Some(Some(Self::direct_cookie_read_failure_hint().to_string())),
              true,
            )
            .await;
          return;
        }
        DirectCookieState::Missing => {
          let hint = Self::direct_missing_cookie_hint(&member_key.provider_id);
          mgr
            .update_group_message_state(
              &app_handle,
              &gid,
              &mid,
              GroupReplyStatus::NeedsAuth,
              None,
              Some(Some(hint)),
              true,
            )
            .await;
          return;
        }
      };
      if cookie_header.trim().is_empty() {
        let hint = Self::direct_missing_cookie_hint(&member_key.provider_id);
        mgr
          .update_group_message_state(
            &app_handle,
            &gid,
            &mid,
            GroupReplyStatus::NeedsAuth,
            None,
            Some(Some(hint)),
            true,
          )
          .await;
        return;
      }

      let (prog_tx, mut prog_rx) = tokio::sync::mpsc::unbounded_channel::<String>();
      let mgr_prog = Arc::clone(&mgr);
      let app_prog = app_handle.clone();
      let gid_prog = gid.clone();
      let mid_prog = mid.clone();
      let base_prog = base_text.clone();
      let fwd_handle = tauri::async_runtime::spawn(async move {
        let mut last_emit = std::time::Instant::now()
          .checked_sub(std::time::Duration::from_secs(1))
          .unwrap_or_else(std::time::Instant::now);
        let mut latest_text: Option<String> = None;
        while let Some(partial) = prog_rx.recv().await {
          latest_text = Some(merge_protocol_reply_text(&base_prog, &partial));
          if last_emit.elapsed() >= std::time::Duration::from_millis(120) {
            if let Some(txt) = latest_text.take() {
              last_emit = std::time::Instant::now();
              let _ = mgr_prog
                .update_group_message_state(
                  &app_prog,
                  &gid_prog,
                  &mid_prog,
                  GroupReplyStatus::Streaming,
                  Some(txt),
                  None,
                  false,
                )
                .await;
            }
          }
        }
        if let Some(txt) = latest_text {
          let _ = mgr_prog
            .update_group_message_state(
              &app_prog,
              &gid_prog,
              &mid_prog,
              GroupReplyStatus::Streaming,
              Some(txt),
              None,
              false,
            )
            .await;
        }
      });

      let initial_outcome = if member_key.provider_id.is_hark() {
        let cid = approval
          .conversation_id
          .as_deref()
          .filter(|s| !s.trim().is_empty())
          .map(ToString::to_string)
          .or_else(|| bound_thread_url.as_deref().and_then(crate::protocol_hark::parse_hark_cid_from_thread_url))
          .unwrap_or_default();
        let did = approval.dispatch_id.as_deref().unwrap_or("");
        crate::protocol_hark::resolve_approval_and_resume(
          proxy_url.as_ref(),
          &cookie_header,
          &cid,
          did,
          &approval.approval_id,
          &clean_decision,
          Some(prog_tx.clone()),
        )
        .await
      } else if member_key.provider_id.is_muse() {
        crate::protocol_muse::resolve_approval_and_resume(
          proxy_url.as_ref(),
          &cookie_header,
          &approval.approval_id,
          &clean_decision,
          approval.message_revision,
          approval.allow_always_scope.as_deref(),
          Some(prog_tx.clone()),
        )
        .await
      } else {
        crate::protocol_client::ProtocolOutcome::FallbackWebView("该服务暂不支持原地授权确认".to_string())
      };

      let outcome = auto_resolve_protocol_approvals(
        &member_key.provider_id,
        proxy_url.as_ref(),
        &cookie_header,
        bound_thread_url.as_deref(),
        &mgr.auto_approve,
        !clean_decision.contains("deny"),
        initial_outcome,
        Some(prog_tx),
      )
      .await;
      let _ = fwd_handle.await;

      match outcome {
        crate::protocol_client::ProtocolOutcome::Ok(reply) => {
          if let Some(new_thread) = reply.thread_url {
            mgr
              .save_group_thread_url_binding(&app_handle, &gid, &member_key, new_thread)
              .await;
          }
          if !reply.media.is_empty() {
            let cached = Self::cache_group_media_attachments(
              &app_data_dir,
              &member_key.provider_id,
              proxy_url.as_ref(),
              &cookie_header,
              reply.media,
            )
            .await;
            mgr
              .update_group_message_media(&app_handle, &gid, &mid, cached)
              .await;
          }
          let final_text = merge_protocol_reply_text(&base_text, &reply.text);
          mgr
            .update_group_message_state(
              &app_handle,
              &gid,
              &mid,
              GroupReplyStatus::Done,
              Some(final_text),
              Some(None),
              true,
            )
            .await;
        }
        crate::protocol_client::ProtocolOutcome::NeedsAuth(msg) => {
          mgr
            .update_group_message_state(
              &app_handle,
              &gid,
              &mid,
              GroupReplyStatus::NeedsAuth,
              None,
              Some(Some(msg)),
              true,
            )
            .await;
        }
        crate::protocol_client::ProtocolOutcome::NeedsApproval {
          partial_text,
          thread_url,
          approval: next_ap,
        } => {
          if let Some(new_thread) = thread_url {
            mgr
              .save_group_thread_url_binding(&app_handle, &gid, &member_key, new_thread)
              .await;
          }
          let merged = merge_protocol_reply_text(&base_text, &partial_text);
          let partial_opt = if merged.trim().is_empty() {
            None
          } else {
            Some(merged)
          };
          mgr
            .update_group_message_approval_state(
              &app_handle,
              &gid,
              &mid,
              GroupReplyStatus::WaitingApproval,
              partial_opt,
              Some(None),
              Some(Some(next_ap)),
              true,
            )
            .await;
        }
        crate::protocol_client::ProtocolOutcome::FallbackWebView(msg) => {
          mgr
            .update_group_message_state(
              &app_handle,
              &gid,
              &mid,
              GroupReplyStatus::Error,
              None,
              Some(Some(msg)),
              true,
            )
            .await;
        }
      }
      }).await
    });

    Ok(snap)
  }

  pub async fn clear_cue_direct_chat(
    self: &Arc<Self>,
    app: &AppHandle,
    raw_uuid: &str,
  ) -> Result<ManagerSnapshot, String> {
    self.clear_direct_chat(app, "cue", raw_uuid).await
  }

  pub(super) fn build_topic_title_from_messages(messages: &[crate::storage::GroupChatMessage]) -> String {
    let first_user = messages
      .iter()
      .find(|m| m.role == "user" && !m.content.trim().is_empty())
      .or_else(|| messages.iter().find(|m| !m.content.trim().is_empty()))
      .map(|m| m.content.split_whitespace().collect::<Vec<_>>().join(" "));
    match first_user {
      Some(txt) if !txt.trim().is_empty() => {
        let mut chars = txt.trim().chars();
        let head: String = chars.by_ref().take(24).collect();
        if chars.next().is_some() {
          format!("{head}…")
        } else {
          head
        }
      }
      _ => "历史话题".to_string(),
    }
  }

  pub(super) fn archive_current_direct_topic(chat: &mut CueDirectChatRecord) {
    if chat.messages.is_empty() {
      return;
    }
    let topic_id = chat
      .active_topic_id
      .take()
      .filter(|s| !s.trim().is_empty())
      .unwrap_or_else(|| format!("topic-{}", Uuid::new_v4().simple()));
    let title = chat
      .active_topic_title
      .take()
      .filter(|s| !s.trim().is_empty())
      .unwrap_or_else(|| Self::build_topic_title_from_messages(&chat.messages));
    let archived = DirectChatTopic {
      id: topic_id.clone(),
      title,
      thread_url: chat.thread_url.take(),
      last_remote_event_id: chat.last_remote_event_id.take(),
      updated_at_ms: now_ms(),
      messages: std::mem::take(&mut chat.messages),
    };
    chat.archived_topics.retain(|t| t.id != topic_id);
    chat.archived_topics.insert(0, archived);
    if chat.archived_topics.len() > 30 {
      chat.archived_topics.truncate(30);
    }
  }

  pub async fn clear_direct_chat(
    self: &Arc<Self>,
    app: &AppHandle,
    raw_provider: &str,
    raw_uuid: &str,
  ) -> Result<ManagerSnapshot, String> {
    let provider_id = ProviderId::parse(raw_provider).ok_or_else(|| "无效的服务标识".to_string())?;
    let uuid = normalize_uuid(raw_uuid).ok_or_else(|| "无效的账号 UUID".to_string())?;
    if provider_id.is_cue() {
      self.stop_cue_realtime_listener(&uuid);
    }
    let snap = {
      let mut locked = self.inner.lock().await;
      let display_label = if provider_id.is_external() {
        locked
          .store
          .external_agents
          .iter()
          .find(|e| e.account_key() == AccountKey { provider_id: provider_id.clone(), uuid: uuid.clone() })
          .map(|e| e.name.clone())
          .unwrap_or_else(|| "API / CLI".to_string())
      } else {
        resolve_provider(&provider_id)
          .ok_or_else(|| "未找到对应的服务配置".to_string())?
          .info
          .short_name
      };
      if let Some(chat) = locked.store.cue_direct_chats.iter_mut().find(|c| {
        c.provider_id.as_ref().unwrap_or(&ProviderId::cue()) == &provider_id
          && c.account_uuid == uuid
      }) {
        Self::archive_current_direct_topic(chat);
        chat.active_topic_id = Some(format!("topic-{}", Uuid::new_v4().simple()));
        chat.active_topic_title = None;
        chat.thread_url = None;
        chat.last_remote_event_id = None;
        chat.messages.clear();
      }
      if provider_id.is_xiaodou() {
        locked.xiaodou_pending_clear.insert(AccountKey {
          provider_id: provider_id.clone(),
          uuid: uuid.clone(),
        });
      }
      self.schedule_debounced_store_save();
      self.mark_store_dirty();
      locked.notice = Some(format!("已归档并开启新的 {} 对话", display_label));
      Self::snapshot_from_locked(&locked)
    };
    self.emit_snapshot(app, &snap);
    Ok(snap)
  }

  pub async fn switch_direct_chat_topic(
    self: &Arc<Self>,
    app: &AppHandle,
    raw_provider: &str,
    raw_uuid: &str,
    topic_id: &str,
  ) -> Result<ManagerSnapshot, String> {
    let provider_id = ProviderId::parse(raw_provider).ok_or_else(|| "无效的服务标识".to_string())?;
    let uuid = normalize_uuid(raw_uuid).ok_or_else(|| "无效的账号 UUID".to_string())?;
    if provider_id.is_cue() {
      self.stop_cue_realtime_listener(&uuid);
    }
    let snap = {
      let mut locked = self.inner.lock().await;
      let chat = locked
        .store
        .cue_direct_chats
        .iter_mut()
        .find(|c| {
          c.provider_id.as_ref().unwrap_or(&ProviderId::cue()) == &provider_id
            && c.account_uuid == uuid
        })
        .ok_or_else(|| "未找到对应的直聊记录".to_string())?;
      let pos = chat
        .archived_topics
        .iter()
        .position(|t| t.id == topic_id)
        .ok_or_else(|| "未找到目标历史话题".to_string())?;
      let target = chat.archived_topics.remove(pos);
      Self::archive_current_direct_topic(chat);
      chat.active_topic_id = Some(target.id);
      chat.active_topic_title = Some(target.title.clone());
      chat.thread_url = target.thread_url;
      chat.last_remote_event_id = target.last_remote_event_id;
      chat.messages = target.messages;
      self.schedule_debounced_store_save();
      self.mark_store_dirty();
      locked.notice = Some(format!("已切换到话题：{}", target.title));
      Self::snapshot_from_locked(&locked)
    };
    if provider_id.is_cue() {
      self.ensure_cue_realtime_listener(app, uuid);
    }
    self.emit_snapshot(app, &snap);
    Ok(snap)
  }

  pub async fn delete_direct_chat_topic(
    &self,
    app: &AppHandle,
    raw_provider: &str,
    raw_uuid: &str,
    topic_id: &str,
  ) -> Result<ManagerSnapshot, String> {
    let provider_id = ProviderId::parse(raw_provider).ok_or_else(|| "无效的服务标识".to_string())?;
    let uuid = normalize_uuid(raw_uuid).ok_or_else(|| "无效的账号 UUID".to_string())?;
    let snap = {
      let mut locked = self.inner.lock().await;
      if let Some(chat) = locked.store.cue_direct_chats.iter_mut().find(|c| {
        c.provider_id.as_ref().unwrap_or(&ProviderId::cue()) == &provider_id
          && c.account_uuid == uuid
      }) {
        if topic_id == "__current__" {
          chat.messages.clear();
          chat.thread_url = None;
          chat.last_remote_event_id = None;
          chat.active_topic_id = None;
          chat.active_topic_title = None;
        } else {
          chat.archived_topics.retain(|t| t.id != topic_id);
        }
        self.schedule_debounced_store_save();
        self.mark_store_dirty();
      }
      Self::snapshot_from_locked(&locked)
    };
    self.emit_snapshot(app, &snap);
    Ok(snap)
  }

  pub async fn save_prompt_template(
    &self,
    app: &AppHandle,
    id: Option<&str>,
    raw_shortcut: &str,
    raw_title: &str,
    raw_content: &str,
  ) -> Result<ManagerSnapshot, String> {
    let shortcut = raw_shortcut
      .trim()
      .trim_start_matches('/')
      .chars()
      .filter(|c| !c.is_whitespace())
      .take(24)
      .collect::<String>()
      .to_ascii_lowercase();
    let title = raw_title.trim().chars().take(40).collect::<String>();
    let content = raw_content.trim().chars().take(4000).collect::<String>();
    if shortcut.is_empty() {
      return Err("快捷命令不能为空".to_string());
    }
    if title.is_empty() {
      return Err("模板名称不能为空".to_string());
    }
    if content.is_empty() {
      return Err("模板内容不能为空".to_string());
    }
    let clean_id = id.map(str::trim).filter(|s| !s.is_empty());
    let snap = {
      let mut locked = self.inner.lock().await;
      if locked.store.prompt_templates.iter().any(|t| {
        t.shortcut.eq_ignore_ascii_case(&shortcut) && clean_id.is_none_or(|cid| t.id != cid)
      }) {
        return Err(format!("快捷指令 /{shortcut} 已存在"));
      }
      if let Some(target_id) = clean_id {
        if let Some(existing) = locked
          .store
          .prompt_templates
          .iter_mut()
          .find(|t| t.id == target_id)
        {
          existing.shortcut = shortcut;
          existing.title = title;
          existing.content = content;
        } else {
          locked.store.prompt_templates.push(PromptTemplate {
            id: target_id.to_string(),
            shortcut,
            title,
            content,
          });
        }
      } else {
        locked.store.prompt_templates.push(PromptTemplate {
          id: format!("tpl-{}", Uuid::new_v4().simple()),
          shortcut,
          title,
          content,
        });
      }
      self.mark_store_dirty();
      let save_rev = self.bump_store_disk_revision();
      (save_rev, Self::snapshot_from_locked(&locked))
    };
    let (save_rev, snap) = snap;
    self.persist_store_serialized(save_rev).await?;
    self.emit_snapshot(app, &snap);
    Ok(snap)
  }

  pub async fn delete_prompt_template(
    &self,
    app: &AppHandle,
    id: &str,
  ) -> Result<ManagerSnapshot, String> {
    let clean_id = id.trim();
    let snap = {
      let mut locked = self.inner.lock().await;
      let before = locked.store.prompt_templates.len();
      locked.store.prompt_templates.retain(|t| t.id != clean_id);
      let save_rev = if locked.store.prompt_templates.len() != before {
        self.mark_store_dirty();
        Some(self.bump_store_disk_revision())
      } else {
        None
      };
      (save_rev, Self::snapshot_from_locked(&locked))
    };
    let (save_rev, snap) = snap;
    if let Some(rev) = save_rev {
      self.persist_store_serialized(rev).await?;
    }
    self.emit_snapshot(app, &snap);
    Ok(snap)
  }

}

#[cfg(test)]
mod direct_inflight_tests {
  use super::*;

  fn sample_message(status: GroupReplyStatus, content: &str) -> GroupChatMessage {
    GroupChatMessage {
      id: "m1".to_string(),
      role: "assistant".to_string(),
      sender: None,
      sender_name: String::new(),
      content: content.to_string(),
      created_at_ms: 1,
      status,
      targets: Vec::new(),
      error: None,
      stage_label: Some("等待授权…".to_string()),
      hop_depth: 0,
      auto_routed_channel: None,
      media: Vec::new(),
      pending_approval: None,
      remote_id: None,
      note_actions: Vec::new(),
    }
  }

  #[test]
  fn stale_task_cleanup_does_not_remove_newer_cancel_channel() {
    let temp_dir = std::env::temp_dir().join(format!("agentme-direct-cancel-{}", Uuid::new_v4()));
    let mgr = SessionManager::new(temp_dir.clone());
    let key = (ProviderId::cue(), "uuid-1".to_string(), "msg-1".to_string());
    let (tx1, rx1) = tokio::sync::oneshot::channel::<()>();
    let id1 = mgr.register_direct_inflight_cancel(key.clone(), tx1);
    let (tx2, mut rx2) = tokio::sync::oneshot::channel::<()>();
    let id2 = mgr.register_direct_inflight_cancel(key.clone(), tx2);
    assert!(id2 > id1);

    mgr.remove_direct_inflight_cancel_if_current(&key, id1);
    assert!(
      mgr.direct_inflight_cancels.lock().unwrap().contains_key(&key),
      "old task cleanup must not delete the retry task's cancel sender"
    );
    drop(rx1);

    let sent = mgr.cancel_direct_inflight_task(&key);
    assert!(sent.is_some());
    sent.unwrap().send(()).unwrap();
    assert!(rx2.try_recv().is_ok());
    assert!(!mgr.direct_inflight_cancels.lock().unwrap().contains_key(&key));
    let _ = std::fs::remove_dir_all(&temp_dir);
  }

  #[test]
  fn waiting_approval_message_can_be_cancelled() {
    let mut msg = sample_message(GroupReplyStatus::WaitingApproval, "已有部分内容");
    SessionManager::apply_cancelled_direct_reply_status(&mut msg);
    assert_eq!(msg.status, GroupReplyStatus::Done);
    assert_eq!(msg.stage_label, None);
    assert!(msg.pending_approval.is_none());

    let mut empty = sample_message(GroupReplyStatus::WaitingApproval, "");
    SessionManager::apply_cancelled_direct_reply_status(&mut empty);
    assert_eq!(empty.status, GroupReplyStatus::Error);
    assert_eq!(empty.error.as_deref(), Some("已手动停止生成"));
  }
}

#[cfg(test)]
mod default_role_prompt_tests {
  use super::*;

  #[test]
  fn default_role_prepends_to_user_content_when_no_context_prompt() {
    let out = SessionManager::apply_account_default_role(None, "你好", Some("  资深产品经理  "));
    assert_eq!(out.as_deref(), Some("[角色设定]\n资深产品经理\n\n你好"));
  }

  #[test]
  fn default_role_wraps_existing_context_prompt_and_ignores_blank() {
    let out = SessionManager::apply_account_default_role(
      Some("历史上下文\n用户最新问题：继续".to_string()),
      "忽略",
      Some("文案专家"),
    );
    assert_eq!(
      out.as_deref(),
      Some("[角色设定]\n文案专家\n\n历史上下文\n用户最新问题：继续")
    );
    let none = SessionManager::apply_account_default_role(None, "你好", Some("   "));
    assert_eq!(none, None);
    let passthrough = SessionManager::apply_account_default_role(Some("ctx".to_string()), "x", None);
    assert_eq!(passthrough.as_deref(), Some("ctx"));
  }
}

#[cfg(test)]
mod direct_prompt_and_cookie_tests {
  use super::*;

  fn prompt_msg(id: &str, role: &str, status: GroupReplyStatus, content: &str) -> GroupChatMessage {
    GroupChatMessage {
      id: id.to_string(),
      role: role.to_string(),
      sender: None,
      sender_name: String::new(),
      content: content.to_string(),
      created_at_ms: 1,
      status,
      targets: Vec::new(),
      error: None,
      stage_label: None,
      hop_depth: 0,
      auto_routed_channel: None,
      media: Vec::new(),
      pending_approval: None,
      remote_id: None,
      note_actions: Vec::new(),
    }
  }

  #[test]
  fn muse_context_never_embeds_local_history_but_keeps_role_prompt() {
    let msgs = vec![
      prompt_msg("u1", "user", GroupReplyStatus::Done, "123"),
      prompt_msg("a1", "assistant", GroupReplyStatus::Done, "收到"),
      prompt_msg("u2", "user", GroupReplyStatus::Done, "你可以自动化操作电脑吗"),
    ];
    assert_eq!(
      SessionManager::build_direct_context_prompt(
        &ProviderId::muse(),
        &msgs,
        "你可以自动化操作电脑吗"
      ),
      None,
      "Muse relies on its native session context and must not paste local history into user content"
    );
    let with_role = SessionManager::apply_account_default_role(
      None,
      "你可以自动化操作电脑吗",
      Some("资深编辑"),
    );
    assert_eq!(
      with_role.as_deref(),
      Some("[角色设定]\n资深编辑\n\n你可以自动化操作电脑吗")
    );
  }

  #[test]
  fn external_context_keeps_completed_history_without_failed_turn_or_duplicate_question() {
    let latest = "你可以自动化操作电脑吗";
    let msgs = vec![
      prompt_msg("u1", "user", GroupReplyStatus::Done, "旧问题"),
      prompt_msg("a1", "assistant", GroupReplyStatus::Done, "旧回答"),
      prompt_msg("u2", "user", GroupReplyStatus::Done, "失败的问题"),
      prompt_msg("a2", "assistant", GroupReplyStatus::Error, "boom"),
      prompt_msg("u3", "user", GroupReplyStatus::Done, latest),
    ];
    let prompt = SessionManager::build_direct_context_prompt(&ProviderId::api(), &msgs, latest)
      .expect("external API/CLI keeps conversation history");
    assert!(prompt.contains("用户: 旧问题"));
    assert!(prompt.contains("助手: 旧回答"));
    assert!(prompt.contains("用户最新问题：你可以自动化操作电脑吗"));
    assert!(!prompt.contains("失败的问题"), "failed turns are not embedded as context");
    assert_eq!(
      prompt.matches(latest).count(),
      1,
      "current question must not be duplicated in history"
    );
    assert_eq!(
      SessionManager::build_direct_context_prompt(
        &ProviderId::api(),
        &[
          prompt_msg("u1", "user", GroupReplyStatus::Done, "失败的问题"),
          prompt_msg("a1", "assistant", GroupReplyStatus::Error, "boom"),
        ],
        "新问题",
      ),
      None,
      "no completed history means no history wrapper"
    );
  }

  #[test]
  fn cookie_state_distinguishes_read_error_missing_and_present() {
    assert_eq!(
      DirectCookieState::from_result(Err("读取账号 Cookie 失败".to_string())),
      DirectCookieState::ReadError("读取账号 Cookie 失败".to_string())
    );
    assert_eq!(
      DirectCookieState::from_result(Ok("   ".into())),
      DirectCookieState::Missing
    );
    assert_eq!(
      DirectCookieState::from_result(Ok("sid=abc; other=1".into())),
      DirectCookieState::Present("sid=abc; other=1".to_string())
    );
  }

  #[test]
  fn cookie_hints_are_generic_and_provider_specific() {
    let read_failure = SessionManager::direct_cookie_read_failure_hint();
    assert!(read_failure.contains("读取本机登录 Cookie 失败"));
    assert!(!read_failure.contains("sid="), "hint never includes cookie values");
    assert!(SessionManager::direct_missing_cookie_hint(&ProviderId::dot()).contains("OpenAI 授权"));
    assert!(SessionManager::direct_missing_cookie_hint(&ProviderId::cue()).contains("Cue"));
    assert!(SessionManager::direct_missing_cookie_hint(&ProviderId::xiaodou()).contains("小豆"));
    assert!(SessionManager::direct_missing_cookie_hint(&ProviderId::muse()).contains("未读取到登录 Cookie"));
  }

  #[test]
  fn mode_disable_internal_switch_respects_newer_switch_sequence() {
    assert!(SessionManager::should_internal_switch_after_mode_change(false, true, 4, 4));
    assert!(!SessionManager::should_internal_switch_after_mode_change(false, true, 4, 5));
    assert!(!SessionManager::should_internal_switch_after_mode_change(true, true, 4, 4));
    assert!(!SessionManager::should_internal_switch_after_mode_change(false, false, 4, 4));
  }
}
