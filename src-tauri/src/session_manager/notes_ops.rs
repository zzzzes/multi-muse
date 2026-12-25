use super::*;

impl SessionManager {
  pub async fn upsert_note(
    &self,
    app: &AppHandle,
    raw_id: Option<&str>,
    raw_title: &str,
    raw_content: &str,
    raw_tags: Vec<String>,
    pinned: bool,
    raw_source_label: Option<&str>,
  ) -> Result<ManagerSnapshot, String> {
    let trimmed_title: String = raw_title.trim().chars().take(120).collect();
    let content: String = raw_content.trim_end().chars().take(50_000).collect();
    if trimmed_title.is_empty() && content.trim().is_empty() {
      return Err("笔记标题和正文不能同时为空".to_string());
    }
    let title = if trimmed_title.is_empty() {
      content
        .lines()
        .map(str::trim)
        .find(|l| !l.is_empty())
        .map(|l| l.trim_start_matches(['#', '-', '*', ' ']).chars().take(36).collect::<String>())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "未命名笔记".to_string())
    } else {
      trimmed_title
    };

    let mut tags: Vec<String> = Vec::new();
    for raw_tag in raw_tags {
      let clean: String = raw_tag.trim().chars().take(24).collect();
      if !clean.is_empty() && !tags.iter().any(|t| t.eq_ignore_ascii_case(&clean)) {
        tags.push(clean);
        if tags.len() >= 10 {
          break;
        }
      }
    }
    let source_label = raw_source_label
      .map(str::trim)
      .filter(|s| !s.is_empty())
      .map(|s| s.chars().take(80).collect::<String>());
    let clean_id = raw_id.map(str::trim).filter(|s| !s.is_empty());
    let now = now_ms();

    let snap = {
      let mut locked = self.inner.lock().await;
      if let Some(id_val) = clean_id {
        if let Some(existing) = locked.store.notes.iter_mut().find(|n| n.id == id_val) {
          existing.title = title.clone();
          existing.content = content;
          existing.tags = tags;
          existing.pinned = pinned;
          if source_label.is_some() {
            existing.source_label = source_label;
          }
          existing.updated_at_ms = now;
        } else {
          locked.store.notes.push(NoteRecord {
            id: id_val.to_string(),
            title: title.clone(),
            content,
            tags,
            pinned,
            source_label,
            created_at_ms: now,
            updated_at_ms: now,
          });
        }
      } else {
        locked.store.notes.push(NoteRecord {
          id: Uuid::new_v4().hyphenated().to_string(),
          title: title.clone(),
          content,
          tags,
          pinned,
          source_label,
          created_at_ms: now,
          updated_at_ms: now,
        });
      }
      locked.store.notes.sort_by(|a, b| {
        b.pinned
          .cmp(&a.pinned)
          .then_with(|| b.updated_at_ms.cmp(&a.updated_at_ms))
      });
      if locked.store.notes.len() > 500 {
        locked.store.notes.truncate(500);
      }
      self.mark_store_dirty();
      let saved_note = locked
        .store
        .notes
        .iter()
        .find(|n| n.title == title && n.updated_at_ms == now)
        .cloned();
      if let Some(note) = saved_note {
        let note_id = note.id.clone();
        Self::spawn_self_hosted_event_push(
          app,
          &locked.store.settings.webdav,
          &self.self_hosted_rt,
          "note_upsert",
          note_id,
          crate::self_hosted_sync::SyncEventPayload::NoteUpsert { note },
        );
      }
      let save_rev = self.bump_store_disk_revision();
      (save_rev, Self::snapshot_from_locked(&locked))
    };
    let (save_rev, snap) = snap;
    self.persist_store_serialized(save_rev).await?;
    self.emit_snapshot(app, &snap);
    Ok(snap)
  }

  pub async fn delete_note(
    &self,
    app: &AppHandle,
    note_id: &str,
  ) -> Result<ManagerSnapshot, String> {
    let clean_id = note_id.trim();
    let snap = {
      let mut locked = self.inner.lock().await;
      let before = locked.store.notes.len();
      locked.store.notes.retain(|n| n.id != clean_id);
      let save_rev = if locked.store.notes.len() != before {
        self.mark_store_dirty();
        Self::spawn_self_hosted_event_push(
          app,
          &locked.store.settings.webdav,
          &self.self_hosted_rt,
          "note_delete",
          clean_id.to_string(),
          crate::self_hosted_sync::SyncEventPayload::NoteDelete {
            note_id: clean_id.to_string(),
            deleted_at_ms: now_ms(),
          },
        );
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

  pub async fn export_note_markdown(
    &self,
    app: &AppHandle,
    note_id: &str,
  ) -> Result<ExportChatMarkdownResponse, String> {
    let note = {
      let locked = self.inner.lock().await;
      locked
        .store
        .notes
        .iter()
        .find(|n| n.id == note_id.trim())
        .cloned()
        .ok_or_else(|| "未找到对应的笔记".to_string())?
    };
    let mut md = format!("# {}\n\n", note.title);
    if !note.tags.is_empty() {
      md.push_str(&format!("Tags: {}\n\n", note.tags.join(", ")));
    }
    if let Some(ref src) = note.source_label {
      md.push_str(&format!("Source: {src}\n\n"));
    }
    md.push_str(&note.content);
    let raw_name = if note.title.trim().is_empty() {
      "note.md".to_string()
    } else {
      format!("{}.md", note.title.trim())
    };
    self.export_chat_markdown(app, &raw_name, &md).await
  }

  pub(super) fn sort_notes_vec(notes: &mut Vec<NoteRecord>) {
    notes.sort_by(|a, b| {
      b.pinned
        .cmp(&a.pinned)
        .then_with(|| b.updated_at_ms.cmp(&a.updated_at_ms))
    });
    if notes.len() > 500 {
      notes.truncate(500);
    }
  }

  pub async fn set_ai_note_access(
    &self,
    app: &AppHandle,
    enabled: bool,
  ) -> Result<ManagerSnapshot, String> {
    let snap = {
      let mut locked = self.inner.lock().await;
      let save_rev = if locked.store.settings.ai_note_access_enabled != enabled {
        locked.store.settings.ai_note_access_enabled = enabled;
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

  pub(super) fn find_message_mut_locked<'a>(
    store: &'a mut AccountsStoreFile,
    scope: &str,
    target_id: &str,
    msg_id: &str,
  ) -> Option<&'a mut GroupChatMessage> {
    match scope.trim() {
      "group" => store
        .group_chats
        .iter_mut()
        .find(|g| g.id == target_id.trim())
        .and_then(|g| g.messages.iter_mut().find(|m| m.id == msg_id)),
      "direct" => {
        let (raw_pid, raw_uuid) = target_id.trim().split_once(':')?;
        let pid = ProviderId::parse(raw_pid)?;
        let uuid = normalize_uuid(raw_uuid)?;
        let chat = store.cue_direct_chats.iter_mut().find(|c| {
          c.provider_id.as_ref().unwrap_or(&ProviderId::cue()) == &pid && c.account_uuid == uuid
        })?;
        if let Some(pos) = chat.messages.iter().position(|m| m.id == msg_id) {
          return Some(&mut chat.messages[pos]);
        }
        for topic in &mut chat.archived_topics {
          if let Some(pos) = topic.messages.iter().position(|m| m.id == msg_id) {
            return Some(&mut topic.messages[pos]);
          }
        }
        None
      }
      _ => None,
    }
  }

  pub(crate) fn apply_parsed_note_actions_locked(
    store: &mut AccountsStoreFile,
    parsed: Vec<note_agent::ParsedNoteAction>,
    source_label: &str,
    allow_read_followup: bool,
  ) -> (Vec<AiNoteActionRecord>, Vec<(String, String, String)>, bool) {
    let _ = source_label;
    let mut records = Vec::new();
    let mut read_payloads = Vec::new();
    let store_mutated = false;

    // 同批回复里可能先 Create（现在需审批），再 Append/Read 引用这篇尚未落盘的新笔记。
    // 这里按 noteId 或标题匹配同批仍在 PendingApproval 的 Create，把依赖动作也挂为待确认，
    // 等用户批准 Create 后再由 resolve 流程继续确认后续动作。
    let find_pending_create = |records: &[AiNoteActionRecord],
                               note_id: Option<&str>,
                               title: Option<&str>|
     -> Option<(String, String)> {
      let clean_id = note_id.map(str::trim).filter(|s| !s.is_empty());
      let clean_title = title
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.to_lowercase());
      records.iter().find_map(|r| {
        if r.kind != AiNoteActionKind::Create || r.status != AiNoteActionStatus::PendingApproval {
          return None;
        }
        let Some(ref cid) = r.note_id else {
          return None;
        };
        let id_matched = clean_id.is_some_and(|cid_match| r.note_id.as_deref() == Some(cid_match));
        let title_matched = clean_title
          .as_ref()
          .is_some_and(|t| r.title.trim().to_lowercase() == *t);
        let matched = id_matched || title_matched;
        if matched {
          Some((cid.clone(), r.title.clone()))
        } else {
          None
        }
      })
    };

    for act in parsed {
      let action_id = Uuid::new_v4().hyphenated().to_string();
      match act.kind {
        AiNoteActionKind::Create => {
          let raw_content = act
            .content
            .unwrap_or_default()
            .trim_end()
            .chars()
            .take(50_000)
            .collect::<String>();
          let raw_title = act
            .title
            .unwrap_or_default()
            .trim()
            .chars()
            .take(120)
            .collect::<String>();
          if raw_title.is_empty() && raw_content.trim().is_empty() {
            records.push(AiNoteActionRecord {
              id: action_id,
              kind: AiNoteActionKind::Create,
              status: AiNoteActionStatus::Error,
              note_id: None,
              title: "新建笔记".to_string(),
              content: String::new(),
              tags: Vec::new(),
              pinned: act.pinned,
              previous_note: None,
              summary: None,
              error: Some("笔记标题与正文同时为空".to_string()),
            });
            continue;
          }
          let title = if raw_title.is_empty() {
            raw_content
              .lines()
              .map(str::trim)
              .find(|l| !l.is_empty())
              .map(|l| l.trim_start_matches(['#', '-', '*', ' ']).chars().take(36).collect::<String>())
              .filter(|s| !s.is_empty())
              .unwrap_or_else(|| "AI 新建笔记".to_string())
          } else {
            raw_title
          };
          let tags = act.tags.unwrap_or_default();
          let pinned = act.pinned.unwrap_or(false);
          let new_id = Uuid::new_v4().hyphenated().to_string();
          records.push(AiNoteActionRecord {
            id: action_id,
            kind: AiNoteActionKind::Create,
            status: AiNoteActionStatus::PendingApproval,
            note_id: Some(new_id),
            title,
            content: raw_content,
            tags,
            pinned: Some(pinned),
            previous_note: None,
            summary: Some("请求新建笔记（需确认）".to_string()),
            error: None,
          });
        }
        AiNoteActionKind::Append => {
          let append_body = act
            .content
            .unwrap_or_default()
            .trim()
            .chars()
            .take(50_000)
            .collect::<String>();
          let target_id = note_agent::resolve_target_note(
            &store.notes,
            act.note_id.as_deref(),
            act.title.as_deref(),
          )
          .map(|n| n.id.clone());
          let Some(tid) = target_id else {
            if let Some((pending_id, pending_title)) =
              find_pending_create(&records, act.note_id.as_deref(), act.title.as_deref())
            {
              if append_body.is_empty() {
                records.push(AiNoteActionRecord {
                  id: action_id,
                  kind: AiNoteActionKind::Append,
                  status: AiNoteActionStatus::Error,
                  note_id: Some(pending_id),
                  title: pending_title,
                  content: String::new(),
                  tags: Vec::new(),
                  pinned: None,
                  previous_note: None,
                  summary: None,
                  error: Some("追加内容不能为空".to_string()),
                });
              } else {
                records.push(AiNoteActionRecord {
                  id: action_id,
                  kind: AiNoteActionKind::Append,
                  status: AiNoteActionStatus::PendingApproval,
                  note_id: Some(pending_id),
                  title: pending_title,
                  content: append_body,
                  tags: Vec::new(),
                  pinned: None,
                  previous_note: None,
                  summary: Some("等待同批新建笔记确认后追加（需确认）".to_string()),
                  error: None,
                });
              }
              continue;
            }
            records.push(AiNoteActionRecord {
              id: action_id,
              kind: AiNoteActionKind::Append,
              status: AiNoteActionStatus::Error,
              note_id: act.note_id,
              title: act.title.unwrap_or_else(|| "未知笔记".to_string()),
              content: append_body,
              tags: Vec::new(),
              pinned: None,
              previous_note: None,
              summary: None,
              error: Some("未找到可追加的目标笔记".to_string()),
            });
            continue;
          };
          if append_body.is_empty() {
            records.push(AiNoteActionRecord {
              id: action_id,
              kind: AiNoteActionKind::Append,
              status: AiNoteActionStatus::Error,
              note_id: Some(tid),
              title: act.title.unwrap_or_default(),
              content: String::new(),
              tags: Vec::new(),
              pinned: None,
              previous_note: None,
              summary: None,
              error: Some("追加内容不能为空".to_string()),
            });
            continue;
          }
          let note_title = store
            .notes
            .iter()
            .find(|n| n.id == tid)
            .map(|n| n.title.clone())
            .unwrap_or_else(|| act.title.unwrap_or_default());
          records.push(AiNoteActionRecord {
            id: action_id,
            kind: AiNoteActionKind::Append,
            status: AiNoteActionStatus::PendingApproval,
            note_id: Some(tid),
            title: note_title,
            content: append_body,
            tags: Vec::new(),
            pinned: None,
            previous_note: None,
            summary: Some("请求追加笔记内容（需确认）".to_string()),
            error: None,
          });
        }
        AiNoteActionKind::Replace => {
          let new_content = act
            .content
            .unwrap_or_default()
            .trim_end()
            .chars()
            .take(50_000)
            .collect::<String>();
          let target = note_agent::resolve_target_note(
            &store.notes,
            act.note_id.as_deref(),
            act.title.as_deref(),
          )
          .cloned();
          let Some(existing) = target else {
            records.push(AiNoteActionRecord {
              id: action_id,
              kind: AiNoteActionKind::Replace,
              status: AiNoteActionStatus::Error,
              note_id: act.note_id,
              title: act.title.unwrap_or_else(|| "未知笔记".to_string()),
              content: new_content,
              tags: act.tags.unwrap_or_default(),
              pinned: act.pinned,
              previous_note: None,
              summary: None,
              error: Some("未找到可改写的目标笔记".to_string()),
            });
            continue;
          };
          let new_title = act
            .title
            .map(|s| s.trim().chars().take(120).collect::<String>())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| existing.title.clone());
          let preview: String = new_content
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ")
            .chars()
            .take(70)
            .collect();
          records.push(AiNoteActionRecord {
            id: action_id,
            kind: AiNoteActionKind::Replace,
            status: AiNoteActionStatus::PendingApproval,
            note_id: Some(existing.id),
            title: new_title,
            content: new_content,
            tags: act.tags.unwrap_or_default(),
            pinned: act.pinned,
            previous_note: None,
            summary: Some(if preview.is_empty() {
              "请求改写整篇笔记内容（需确认）".to_string()
            } else {
              format!("请求改写：{preview}")
            }),
            error: None,
          });
        }
        AiNoteActionKind::Delete => {
          let target = note_agent::resolve_target_note(
            &store.notes,
            act.note_id.as_deref(),
            act.title.as_deref(),
          )
          .cloned();
          let Some(existing) = target else {
            records.push(AiNoteActionRecord {
              id: action_id,
              kind: AiNoteActionKind::Delete,
              status: AiNoteActionStatus::Error,
              note_id: act.note_id,
              title: act.title.unwrap_or_else(|| "未知笔记".to_string()),
              content: String::new(),
              tags: Vec::new(),
              pinned: None,
              previous_note: None,
              summary: None,
              error: Some("未找到待删除的目标笔记".to_string()),
            });
            continue;
          };
          records.push(AiNoteActionRecord {
            id: action_id,
            kind: AiNoteActionKind::Delete,
            status: AiNoteActionStatus::PendingApproval,
            note_id: Some(existing.id),
            title: existing.title,
            content: String::new(),
            tags: Vec::new(),
            pinned: None,
            previous_note: None,
            summary: Some("请求删除整篇笔记（需确认）".to_string()),
            error: None,
          });
        }
        AiNoteActionKind::Read => {
          let target = note_agent::resolve_target_note(
            &store.notes,
            act.note_id.as_deref(),
            act.title.as_deref(),
          )
          .cloned();
          let Some(existing) = target else {
            if let Some((pending_id, pending_title)) =
              find_pending_create(&records, act.note_id.as_deref(), act.title.as_deref())
            {
              records.push(AiNoteActionRecord {
                id: action_id,
                kind: AiNoteActionKind::Read,
                status: AiNoteActionStatus::PendingApproval,
                note_id: Some(pending_id),
                title: pending_title,
                content: String::new(),
                tags: Vec::new(),
                pinned: None,
                previous_note: None,
                summary: Some("等待同批新建笔记确认后读取".to_string()),
                error: None,
              });
              continue;
            }
            records.push(AiNoteActionRecord {
              id: action_id,
              kind: AiNoteActionKind::Read,
              status: AiNoteActionStatus::Error,
              note_id: act.note_id,
              title: act.title.unwrap_or_else(|| "未知笔记".to_string()),
              content: String::new(),
              tags: Vec::new(),
              pinned: None,
              previous_note: None,
              summary: None,
              error: Some("未找到可读取的目标笔记".to_string()),
            });
            continue;
          };
          if allow_read_followup
            && read_payloads.len() < 2
            && !read_payloads.iter().any(|(id, _, _)| id == &existing.id)
          {
            read_payloads.push((
              existing.id.clone(),
              existing.title.clone(),
              existing.content.chars().take(4000).collect(),
            ));
          }
          records.push(AiNoteActionRecord {
            id: action_id,
            kind: AiNoteActionKind::Read,
            status: AiNoteActionStatus::Executed,
            note_id: Some(existing.id),
            title: existing.title,
            content: String::new(),
            tags: Vec::new(),
            pinned: None,
            previous_note: None,
            summary: Some(if allow_read_followup {
              "已读取全文并自动回传给 AI 继续作答".to_string()
            } else {
              "已读取全文".to_string()
            }),
            error: None,
          });
        }
      }
    }

    (records, read_payloads, store_mutated)
  }

  pub(super) async fn process_ai_note_actions_for_direct(
    &self,
    app: &AppHandle,
    key: &AccountKey,
    msg_id: &str,
    raw_reply: &str,
    orig_user_msg: &str,
    allow_read_followup: bool,
  ) -> Option<String> {
    let parsed = note_agent::parse_note_actions(raw_reply);
    if parsed.is_empty() {
      return None;
    }

    let target_id = format!("{}:{}", key.provider_id.as_str(), key.uuid);
    let (snap_opt, followup_opt) = {
      let mut locked = self.inner.lock().await;
      if !locked.store.settings.ai_note_access_enabled {
        return None;
      }
      let source_label = locked
        .store
        .accounts
        .iter()
        .find(|a| a.provider_id == key.provider_id && a.uuid == key.uuid)
        .map(|a| format!("AI 单聊 · {}", a.alias))
        .unwrap_or_else(|| "AI 单聊".to_string());
      let (records, read_payloads, store_mutated) =
        Self::apply_parsed_note_actions_locked(&mut locked.store, parsed, &source_label, allow_read_followup);
      if records.is_empty() {
        return None;
      }
      if let Some(msg) = Self::find_message_mut_locked(&mut locked.store, "direct", &target_id, msg_id) {
        msg.note_actions = records;
      }
      self.schedule_debounced_store_save();
      if store_mutated {
        self.mark_store_dirty();
      }
      let followup = if read_payloads.is_empty() {
        None
      } else {
        Some(note_agent::build_read_followup_prompt(orig_user_msg, &read_payloads))
      };
      (Some(Self::snapshot_from_locked(&locked)), followup)
    };

    if let Some(snap) = snap_opt {
      self.emit_snapshot(app, &snap);
    }
    followup_opt
  }

  pub(super) async fn process_ai_note_actions_for_group(
    &self,
    app: &AppHandle,
    group_id: &str,
    msg_id: &str,
    raw_reply: &str,
    orig_user_msg: &str,
    allow_read_followup: bool,
  ) -> Option<String> {
    let parsed = note_agent::parse_note_actions(raw_reply);
    if parsed.is_empty() {
      return None;
    }

    let (snap_opt, followup_opt) = {
      let mut locked = self.inner.lock().await;
      if !locked.store.settings.ai_note_access_enabled {
        return None;
      }
      let source_label = locked
        .store
        .group_chats
        .iter()
        .find(|g| g.id == group_id)
        .map(|g| format!("群聊 · {}", g.name))
        .unwrap_or_else(|| "AI 群聊".to_string());
      let (records, read_payloads, store_mutated) =
        Self::apply_parsed_note_actions_locked(&mut locked.store, parsed, &source_label, allow_read_followup);
      if records.is_empty() {
        return None;
      }
      if let Some(msg) = Self::find_message_mut_locked(&mut locked.store, "group", group_id, msg_id) {
        msg.note_actions = records;
      }
      self.schedule_debounced_store_save();
      if store_mutated {
        self.mark_store_dirty();
      }
      let followup = if read_payloads.is_empty() {
        None
      } else {
        Some(note_agent::build_read_followup_prompt(orig_user_msg, &read_payloads))
      };
      (Some(Self::snapshot_from_locked(&locked)), followup)
    };

    if let Some(snap) = snap_opt {
      self.emit_snapshot(app, &snap);
    }
    followup_opt
  }

  #[allow(clippy::too_many_arguments)]
  pub(super) async fn handle_direct_reply_note_actions(
    self: &Arc<Self>,
    app: &AppHandle,
    key: &AccountKey,
    proxy_url: &Option<Url>,
    timezone: &Option<String>,
    external_agent: &Option<ExternalAgentRecord>,
    orig_content: &str,
    assistant_msg_id: &str,
    raw_reply: &str,
    allow_read_followup: bool,
  ) {
    let Some(followup_prompt) = self
      .process_ai_note_actions_for_direct(
        app,
        key,
        assistant_msg_id,
        raw_reply,
        orig_content,
        allow_read_followup,
      )
      .await
    else {
      return;
    };

    let prep = {
      let mut locked = self.inner.lock().await;
      let alias = locked
        .store
        .accounts
        .iter()
        .find(|a| a.provider_id == key.provider_id && a.uuid == key.uuid)
        .map(|a| a.alias.clone())
        .or_else(|| external_agent.as_ref().map(|e| e.name.clone()))
        .unwrap_or_else(|| "助手".to_string());
      let Some(chat) = locked.store.cue_direct_chats.iter_mut().find(|c| {
        c.provider_id.as_ref().unwrap_or(&ProviderId::cue()) == &key.provider_id
          && c.account_uuid == key.uuid
      }) else {
        return;
      };
      let followup_id = Uuid::new_v4().hyphenated().to_string();
      let new_msg = GroupChatMessage {
        id: followup_id.clone(),
        role: "assistant".to_string(),
        sender: Some(key.clone()),
        sender_name: alias,
        content: String::new(),
        created_at_ms: now_ms(),
        status: GroupReplyStatus::Sending,
        targets: Vec::new(),
        error: None,
        stage_label: Some("已读取笔记，继续回复…".to_string()),
        hop_depth: 0,
        auto_routed_channel: None,
        media: Vec::new(),
        pending_approval: None,
        remote_id: None,
        note_actions: Vec::new(),
      };
      let (bound_thread_url, last_remote_event_id) = if chat.messages.iter().any(|m| m.id == assistant_msg_id) {
        chat.messages.push(new_msg);
        (chat.thread_url.clone(), chat.last_remote_event_id.clone())
      } else if let Some(topic) = chat
        .archived_topics
        .iter_mut()
        .find(|t| t.messages.iter().any(|m| m.id == assistant_msg_id))
      {
        topic.messages.push(new_msg);
        (topic.thread_url.clone(), topic.last_remote_event_id.clone())
      } else {
        chat.messages.push(new_msg);
        (chat.thread_url.clone(), chat.last_remote_event_id.clone())
      };
      let save_rev = self.bump_store_disk_revision();
      (followup_id, bound_thread_url, last_remote_event_id, Self::snapshot_from_locked(&locked), save_rev)
    };

    if self.persist_store_serialized(prep.4).await.is_err() {
      return;
    }
    self.emit_snapshot(app, &prep.3);
    self.dispatch_direct_turn(
      app,
      key.clone(),
      proxy_url.clone(),
      timezone.clone(),
      external_agent.clone(),
      orig_content.to_string(),
      Vec::new(),
      prep.1,
      prep.2,
      Some(followup_prompt),
      None,
      prep.0,
      false,
    );
  }

  pub(super) async fn append_group_note_followup_message(
    &self,
    app: &AppHandle,
    group_id: &str,
    member_key: &AccountKey,
    hop_depth: u8,
  ) -> Option<String> {
    let (fid, snap, save_rev) = {
      let mut locked = self.inner.lock().await;
      let g_idx = locked.store.group_chats.iter().position(|g| g.id == group_id)?;
      let alias = Self::resolve_member_alias_locked(&locked, member_key)
        .unwrap_or_else(|| member_key.uuid.chars().take(6).collect());
      let fid = Uuid::new_v4().hyphenated().to_string();
      locked.store.group_chats[g_idx].messages.push(GroupChatMessage {
        id: fid.clone(),
        role: "assistant".to_string(),
        sender: Some(member_key.clone()),
        sender_name: alias,
        content: String::new(),
        created_at_ms: now_ms(),
        status: GroupReplyStatus::Queued,
        targets: Vec::new(),
        error: None,
        stage_label: Some("已读取笔记，继续回复…".to_string()),
        hop_depth,
        auto_routed_channel: None,
        media: Vec::new(),
        pending_approval: None,
        remote_id: None,
        note_actions: Vec::new(),
      });
      let save_rev = self.bump_store_disk_revision();
      (fid, Self::snapshot_from_locked(&locked), save_rev)
    };
    self.persist_store_serialized(save_rev).await.ok()?;
    self.emit_snapshot(app, &snap);
    Some(fid)
  }

  pub(crate) fn resolve_single_note_action_with_read_locked(
    store: &mut AccountsStoreFile,
    action: &mut AiNoteActionRecord,
    approve: bool,
  ) -> Result<(bool, Option<(String, String, String)>), String> {
    if action.status != AiNoteActionStatus::PendingApproval {
      return Err("该笔记操作已处理，无需重复确认".to_string());
    }
    let mut store_mutated = false;
    let mut read_payload: Option<(String, String, String)> = None;
    if !approve {
      action.status = AiNoteActionStatus::Rejected;
      action.summary = Some("已忽略此操作".to_string());
      return Ok((false, None));
    }

    match action.kind {
      AiNoteActionKind::Create => {
        let new_id = action
          .note_id
          .clone()
          .filter(|id| !id.trim().is_empty())
          .unwrap_or_else(|| Uuid::new_v4().hyphenated().to_string());
        if store.notes.iter().any(|n| n.id == new_id) {
          action.status = AiNoteActionStatus::Error;
          action.error = Some("同名笔记操作已存在，无法重复新建".to_string());
        } else {
          let now = now_ms();
          store.notes.push(NoteRecord {
            id: new_id.clone(),
            title: action.title.trim().chars().take(120).collect(),
            content: action.content.chars().take(50_000).collect(),
            tags: action.tags.iter().take(10).cloned().collect(),
            pinned: action.pinned.unwrap_or(false),
            source_label: None,
            created_at_ms: now,
            updated_at_ms: now,
          });
          Self::sort_notes_vec(&mut store.notes);
          action.note_id = Some(new_id);
          action.status = AiNoteActionStatus::Executed;
          action.summary = Some("已确认新建笔记".to_string());
          store_mutated = true;
        }
      }
      AiNoteActionKind::Append => {
        let found_idx = action
          .note_id
          .as_deref()
          .and_then(|id| store.notes.iter().position(|n| n.id == id));
        if let Some(idx) = found_idx {
          let existing = store.notes[idx].clone();
          action.previous_note = Some(existing.clone());
          let append_body = action.content.chars().take(50_000).collect::<String>();
          let merged = if existing.content.trim().is_empty() {
            append_body.clone()
          } else {
            format!("{}\n\n{}", existing.content.trim_end(), append_body)
              .chars()
              .take(50_000)
              .collect()
          };
          let target = &mut store.notes[idx];
          target.content = merged;
          target.updated_at_ms = now_ms();
          action.content = append_body;
          action.title = existing.title;
          Self::sort_notes_vec(&mut store.notes);
          action.status = AiNoteActionStatus::Executed;
          action.summary = Some("已确认追加笔记".to_string());
          store_mutated = true;
        } else {
          action.status = AiNoteActionStatus::Error;
          action.error = Some("目标笔记已不存在，无法追加".to_string());
        }
      }
      AiNoteActionKind::Replace => {
        let found_idx = action
          .note_id
          .as_deref()
          .and_then(|id| store.notes.iter().position(|n| n.id == id));
        if let Some(idx) = found_idx {
          let existing = store.notes[idx].clone();
          action.previous_note = Some(existing);
          let target_mut = &mut store.notes[idx];
          if !action.title.trim().is_empty() {
            target_mut.title = action.title.trim().chars().take(120).collect();
          }
          target_mut.content = action.content.chars().take(50_000).collect();
          if !action.tags.is_empty() {
            target_mut.tags = action.tags.clone();
          }
          if let Some(p) = action.pinned {
            target_mut.pinned = p;
          }
          target_mut.updated_at_ms = now_ms();
          Self::sort_notes_vec(&mut store.notes);
          action.status = AiNoteActionStatus::Executed;
          action.summary = Some("已确认改写笔记".to_string());
          store_mutated = true;
        } else {
          action.status = AiNoteActionStatus::Error;
          action.error = Some("原笔记已不存在，无法改写".to_string());
        }
      }
      AiNoteActionKind::Delete => {
        let found_idx = action
          .note_id
          .as_deref()
          .and_then(|id| store.notes.iter().position(|n| n.id == id));
        if let Some(idx) = found_idx {
          let removed = store.notes.remove(idx);
          action.previous_note = Some(removed);
          action.status = AiNoteActionStatus::Executed;
          action.summary = Some("已确认删除笔记".to_string());
          store_mutated = true;
        } else {
          action.status = AiNoteActionStatus::Error;
          action.error = Some("目标笔记已不存在".to_string());
        }
      }
      AiNoteActionKind::Read => {
        let found = action
          .note_id
          .as_deref()
          .and_then(|id| store.notes.iter().find(|n| n.id == id))
          .cloned();
        if let Some(note) = found {
          let content: String = note.content.chars().take(4000).collect();
          action.title = note.title.clone();
          action.status = AiNoteActionStatus::Executed;
          action.summary = Some("已确认读取目标笔记，准备回传内容".to_string());
          action.error = None;
          read_payload = Some((note.id, note.title, content));
        } else {
          action.status = AiNoteActionStatus::Error;
          action.error = Some("目标笔记尚未确认新建或已不存在，无法读取".to_string());
        }
      }
    }
    Ok((store_mutated, read_payload))
  }

  pub(crate) fn resolve_single_note_action_locked(
    store: &mut AccountsStoreFile,
    action: &mut AiNoteActionRecord,
    approve: bool,
  ) -> Result<bool, String> {
    Self::resolve_single_note_action_with_read_locked(store, action, approve)
      .map(|(mutated, _)| mutated)
  }

  pub(crate) fn undo_single_note_action_locked(
    store: &mut AccountsStoreFile,
    action: &mut AiNoteActionRecord,
  ) -> Result<(), String> {
    if action.status != AiNoteActionStatus::Executed {
      return Err("当前状态不可撤销".to_string());
    }
    if action.kind == AiNoteActionKind::Read {
      return Err("读取操作不支持撤销".to_string());
    }
    match action.kind {
      AiNoteActionKind::Create => {
        if let Some(ref nid) = action.note_id {
          store.notes.retain(|n| &n.id != nid);
        }
        action.summary = Some("已撤销新建（笔记已移除）".to_string());
      }
      AiNoteActionKind::Append | AiNoteActionKind::Replace => {
        let prev = action
          .previous_note
          .clone()
          .ok_or_else(|| "缺少修改前快照，无法撤销".to_string())?;
        if let Some(slot) = store.notes.iter_mut().find(|n| n.id == prev.id) {
          *slot = prev;
        } else {
          store.notes.push(prev);
        }
        Self::sort_notes_vec(&mut store.notes);
        action.summary = Some("已恢复修改前内容".to_string());
      }
      AiNoteActionKind::Delete => {
        let prev = action
          .previous_note
          .clone()
          .ok_or_else(|| "缺少删除前快照，无法恢复".to_string())?;
        if !store.notes.iter().any(|n| n.id == prev.id) {
          store.notes.push(prev);
          Self::sort_notes_vec(&mut store.notes);
        }
        action.summary = Some("已恢复被删除笔记".to_string());
      }
      AiNoteActionKind::Read => unreachable!(),
    }
    action.status = AiNoteActionStatus::Undone;
    Ok(())
  }

  pub(crate) fn resolve_ai_note_action_locked_with_read(
    store: &mut AccountsStoreFile,
    scope: &str,
    target_id: &str,
    msg_id: &str,
    action_id: &str,
    approve: bool,
  ) -> Result<(bool, Option<(String, String, String)>), String> {
    let (mut next_action, sibling_actions) = {
      let msg = Self::find_message_mut_locked(store, scope, target_id, msg_id)
        .ok_or_else(|| "未找到对应的消息记录".to_string())?;
      let next_action = msg
        .note_actions
        .iter()
        .find(|a| a.id == action_id)
        .cloned()
        .ok_or_else(|| "未找到对应的笔记操作记录".to_string())?;
      (next_action, msg.note_actions.clone())
    };

    if next_action.status == AiNoteActionStatus::PendingApproval
      && approve
      && matches!(next_action.kind, AiNoteActionKind::Append | AiNoteActionKind::Read)
    {
      let target_missing = next_action
        .note_id
        .as_deref()
        .is_none_or(|id| !store.notes.iter().any(|n| n.id == id));
      if target_missing {
        let depends_on_pending_create = next_action.note_id.as_deref().is_some_and(|nid| {
          sibling_actions.iter().any(|a| {
            a.kind == AiNoteActionKind::Create
              && a.status == AiNoteActionStatus::PendingApproval
              && a.note_id.as_deref() == Some(nid)
          })
        });
        if depends_on_pending_create {
          return Err("依赖的同批新建笔记尚未确认，请先确认新建操作".to_string());
        }
      }
    }

    let (store_mutated, read_payload) =
      Self::resolve_single_note_action_with_read_locked(store, &mut next_action, approve)?;
    let created_note_exists = next_action
      .note_id
      .as_deref()
      .is_some_and(|id| store.notes.iter().any(|n| n.id == id));
    if let Some(msg) = Self::find_message_mut_locked(store, scope, target_id, msg_id) {
      if let Some(slot) = msg.note_actions.iter_mut().find(|a| a.id == action_id) {
        *slot = next_action.clone();
      }
      if next_action.kind == AiNoteActionKind::Create {
        if let Some(ref created_id) = next_action.note_id {
          if next_action.status == AiNoteActionStatus::Executed {
            for a in msg.note_actions.iter_mut() {
              if a.status != AiNoteActionStatus::PendingApproval
                || a.note_id.as_deref() != Some(created_id.as_str())
              {
                continue;
              }
              match a.kind {
                AiNoteActionKind::Append => {
                  a.summary = Some("同批新建笔记已确认，可确认追加内容（需确认）".to_string());
                }
                AiNoteActionKind::Read => {
                  a.summary = Some("同批新建笔记已确认，可确认读取".to_string());
                }
                AiNoteActionKind::Replace => {
                  a.summary = Some("同批新建笔记已确认，可确认改写（需确认）".to_string());
                }
                AiNoteActionKind::Delete => {
                  a.summary = Some("同批新建笔记已确认，可确认删除（需确认）".to_string());
                }
                AiNoteActionKind::Create => {}
              }
            }
          } else if next_action.status == AiNoteActionStatus::Rejected {
            for a in msg.note_actions.iter_mut() {
              if a.status != AiNoteActionStatus::PendingApproval
                || a.note_id.as_deref() != Some(created_id.as_str())
              {
                continue;
              }
              if !created_note_exists {
                a.status = AiNoteActionStatus::Error;
                a.error = Some("关联的同批新建笔记已被拒绝，操作已取消".to_string());
                a.summary = Some("关联新建笔记未获批准".to_string());
              }
            }
          }
        }
      }
    }
    Ok((store_mutated, read_payload))
  }

  pub(crate) fn resolve_ai_note_action_locked(
    store: &mut AccountsStoreFile,
    scope: &str,
    target_id: &str,
    msg_id: &str,
    action_id: &str,
    approve: bool,
  ) -> Result<bool, String> {
    Self::resolve_ai_note_action_locked_with_read(
      store,
      scope,
      target_id,
      msg_id,
      action_id,
      approve,
    )
    .map(|(mutated, _)| mutated)
  }

  pub(crate) fn undo_ai_note_action_locked(
    store: &mut AccountsStoreFile,
    scope: &str,
    target_id: &str,
    msg_id: &str,
    action_id: &str,
  ) -> Result<(), String> {
    let mut next_action = {
      let msg = Self::find_message_mut_locked(store, scope, target_id, msg_id)
        .ok_or_else(|| "未找到对应的消息记录".to_string())?;
      msg
        .note_actions
        .iter()
        .find(|a| a.id == action_id)
        .cloned()
        .ok_or_else(|| "未找到对应的笔记操作记录".to_string())?
    };
    Self::undo_single_note_action_locked(store, &mut next_action)?;
    if let Some(msg) = Self::find_message_mut_locked(store, scope, target_id, msg_id) {
      if let Some(slot) = msg.note_actions.iter_mut().find(|a| a.id == action_id) {
        *slot = next_action;
      }
    }
    Ok(())
  }

  pub(crate) fn note_read_followup_summary(dispatched: bool) -> &'static str {
    if dispatched {
      "已读取全文并自动回传给 AI 继续作答"
    } else {
      "笔记已就绪，请重新发起读取"
    }
  }

  async fn dispatch_note_read_followup(
    self: &Arc<Self>,
    app: &AppHandle,
    scope: &str,
    target_id: &str,
    msg_id: &str,
    read_payload: &(String, String, String),
  ) -> bool {
    match scope.trim() {
      "direct" => {
        let Some((raw_pid, raw_uuid)) = target_id.trim().split_once(':') else {
          return false;
        };
        let Some(provider_id) = ProviderId::parse(raw_pid) else {
          return false;
        };
        let Some(uuid) = normalize_uuid(raw_uuid) else {
          return false;
        };
        let key = AccountKey {
          provider_id: provider_id.clone(),
          uuid: uuid.clone(),
        };
        let (
          orig_content,
          followup_prompt,
          proxy_url,
          timezone,
          external_agent,
          prep_snap,
          prep_rev,
          bound_thread_url,
          last_remote_event_id,
          followup_id,
        ) = {
          let mut locked = self.inner.lock().await;
          let account = locked
            .store
            .accounts
            .iter()
            .find(|a| a.provider_id == key.provider_id && a.uuid == key.uuid)
            .cloned();
          let external_agent = if key.provider_id.is_external() {
            locked
              .store
              .external_agents
              .iter()
              .find(|e| e.account_key() == key)
              .cloned()
          } else {
            None
          };
          if key.provider_id.is_external() && external_agent.is_none() {
            return false;
          }
          let proxy_url = account
            .as_ref()
            .and_then(|acc| Self::resolve_account_effective_proxy(&locked.store, acc).ok().flatten());
          let timezone = account.as_ref().and_then(|acc| acc.timezone.clone());
          let alias = account
            .as_ref()
            .map(|a| a.alias.clone())
            .or_else(|| external_agent.as_ref().map(|e| e.name.clone()))
            .unwrap_or_else(|| "助手".to_string());
          let followup_id = Uuid::new_v4().hyphenated().to_string();
          let new_msg = GroupChatMessage {
            id: followup_id.clone(),
            role: "assistant".to_string(),
            sender: Some(key.clone()),
            sender_name: alias,
            content: String::new(),
            created_at_ms: now_ms(),
            status: GroupReplyStatus::Sending,
            targets: Vec::new(),
            error: None,
            stage_label: Some("已读取笔记，继续回复…".to_string()),
            hop_depth: 0,
            auto_routed_channel: None,
            media: Vec::new(),
            pending_approval: None,
            remote_id: None,
            note_actions: Vec::new(),
          };
          let Some(chat) = locked.store.cue_direct_chats.iter_mut().find(|c| {
            c.provider_id.as_ref().unwrap_or(&ProviderId::cue()) == &key.provider_id
              && c.account_uuid == key.uuid
          }) else {
            return false;
          };
          let extract_orig = |msgs: &[GroupChatMessage], idx: usize| -> String {
            msgs[..idx]
              .iter()
              .rev()
              .find(|m| {
                m.role == "user" && (!m.content.trim().is_empty() || !m.media.is_empty())
              })
              .map(|m| {
                if m.content.trim().is_empty() {
                  "请查看并处理我上传的附件。".to_string()
                } else {
                  m.content.clone()
                }
              })
              .unwrap_or_else(|| "见上文对话".to_string())
          };
          let (orig, bound_thread_url, last_remote_event_id) =
            if let Some(pos) = chat.messages.iter().position(|m| m.id == msg_id) {
              let orig = extract_orig(&chat.messages, pos);
              chat.messages.push(new_msg);
              (
                orig,
                chat.thread_url.clone(),
                chat.last_remote_event_id.clone(),
              )
            } else if let Some(topic_idx) = chat
              .archived_topics
              .iter()
              .position(|t| t.messages.iter().any(|m| m.id == msg_id))
            {
              let topic = &mut chat.archived_topics[topic_idx];
              let pos = topic
                .messages
                .iter()
                .position(|m| m.id == msg_id)
                .unwrap_or(0);
              let orig = extract_orig(&topic.messages, pos);
              topic.messages.push(new_msg);
              (
                orig,
                topic.thread_url.clone(),
                topic.last_remote_event_id.clone(),
              )
            } else {
              return false;
            };
          let followup_prompt =
            note_agent::build_read_followup_prompt(&orig, std::slice::from_ref(read_payload));
          self.mark_store_dirty();
          let rev = self.bump_store_disk_revision();
          (
            orig,
            followup_prompt,
            proxy_url,
            timezone,
            external_agent,
            Self::snapshot_from_locked(&locked),
            rev,
            bound_thread_url,
            last_remote_event_id,
            followup_id,
          )
        };
        if self.persist_store_serialized(prep_rev).await.is_err() {
          return false;
        }
        self.emit_snapshot(app, &prep_snap);
        self.dispatch_direct_turn(
          app,
          key,
          proxy_url,
          timezone,
          external_agent,
          orig_content,
          Vec::new(),
          bound_thread_url,
          last_remote_event_id,
          Some(followup_prompt),
          None,
          followup_id,
          false,
        );
        true
      }
      "group" => {
        let group_id = target_id.trim().to_string();
        let (member_key, user_msg_id, raw_content, hop_depth) = {
          let locked = self.inner.lock().await;
          let Some(group) = locked
            .store
            .group_chats
            .iter()
            .find(|g| g.id == group_id)
          else {
            return false;
          };
          let Some(pos) = group.messages.iter().position(|m| m.id == msg_id) else {
            return false;
          };
          let target_msg = &group.messages[pos];
          let Some(member_key) = target_msg.sender.clone() else {
            return false;
          };
          let hop_depth = target_msg.hop_depth;
          let Some((uid, content)) = group.messages[..pos]
            .iter()
            .rev()
            .find_map(|m| {
              if m.role == "user" && (!m.content.trim().is_empty() || !m.media.is_empty()) {
                let content = if m.content.trim().is_empty() {
                  "请查看并处理我上传的附件。".to_string()
                } else {
                  m.content.clone()
                };
                Some((m.id.clone(), content))
              } else {
                None
              }
            })
          else {
            return false;
          };
          (member_key, uid, content, hop_depth)
        };
        let followup_prompt =
          note_agent::build_read_followup_prompt(&raw_content, std::slice::from_ref(read_payload));
        let Some(followup_msg_id) = self
          .append_group_note_followup_message(app, &group_id, &member_key, hop_depth)
          .await
        else {
          return false;
        };
        let mgr = Arc::clone(self);
        let app_h = app.clone();
        tauri::async_runtime::spawn(async move {
          let _ = Box::pin(mgr.run_group_member_turn_inner(
            &app_h,
            &group_id,
            &member_key,
            &followup_msg_id,
            &user_msg_id,
            &raw_content,
            Some(followup_prompt.as_str()),
            None,
            None,
            hop_depth,
            false,
          ))
          .await;
        });
        true
      }
      _ => false,
    }
  }

  pub async fn resolve_ai_note_action(
    self: &Arc<Self>,
    app: &AppHandle,
    scope: &str,
    target_id: &str,
    msg_id: &str,
    action_id: &str,
    approve: bool,
  ) -> Result<ManagerSnapshot, String> {
    let (store_mutated, read_payload, save_rev, snap) = {
      let mut locked = self.inner.lock().await;
      let (store_mutated, read_payload) = Self::resolve_ai_note_action_locked_with_read(
        &mut locked.store,
        scope,
        target_id,
        msg_id,
        action_id,
        approve,
      )?;
      if store_mutated {
        self.mark_store_dirty();
      }
      let save_rev = self.bump_store_disk_revision();
      (
        store_mutated,
        read_payload,
        save_rev,
        Self::snapshot_from_locked(&locked),
      )
    };
    let _ = store_mutated;
    self.persist_store_serialized(save_rev).await?;
    self.emit_snapshot(app, &snap);

    if let Some(read) = read_payload {
      let dispatched = self
        .dispatch_note_read_followup(app, scope, target_id, msg_id, &read)
        .await;
      let summary = Self::note_read_followup_summary(dispatched);
      let (save_rev, snap) = {
        let mut locked = self.inner.lock().await;
        if let Some(msg) =
          Self::find_message_mut_locked(&mut locked.store, scope, target_id, msg_id)
        {
          if let Some(slot) = msg.note_actions.iter_mut().find(|a| a.id == action_id) {
            if slot.kind == AiNoteActionKind::Read {
              slot.summary = Some(summary.to_string());
              slot.error = None;
            }
          }
        }
        self.mark_store_dirty();
        let rev = self.bump_store_disk_revision();
        (rev, Self::snapshot_from_locked(&locked))
      };
      self.persist_store_serialized(save_rev).await?;
      self.emit_snapshot(app, &snap);
      return Ok(snap);
    }
    Ok(snap)
  }

  pub async fn undo_ai_note_action(
    &self,
    app: &AppHandle,
    scope: &str,
    target_id: &str,
    msg_id: &str,
    action_id: &str,
  ) -> Result<ManagerSnapshot, String> {
    let snap = {
      let mut locked = self.inner.lock().await;
      Self::undo_ai_note_action_locked(&mut locked.store, scope, target_id, msg_id, action_id)?;
      self.mark_store_dirty();
      let save_rev = self.bump_store_disk_revision();
      (save_rev, Self::snapshot_from_locked(&locked))
    };
    let (save_rev, snap) = snap;
    self.persist_store_serialized(save_rev).await?;
    self.emit_snapshot(app, &snap);
    Ok(snap)
  }

}
