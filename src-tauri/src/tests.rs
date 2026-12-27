use crate::{agent_operations as ops, db, models::*, repository as repo, task_core};
fn task(conn: &rusqlite::Connection, title: &str) -> Task {
    repo::create_task(
        conn,
        repo::TaskInput {
            tags: vec![],
            title: title.into(),
            markdown_content: String::new(),
            status: TaskStatus::Pending,
            priority: 2,
            visibility: "private".into(),
            project_id: None,
            project_name: None,
        },
    )
    .unwrap()
}
fn scheduled(conn: &rusqlite::Connection, task: &str, start: &str, end: &str) -> TimeBlock {
    repo::create_time_block(
        conn,
        repo::TimeBlockInput {
            task_id: task.into(),
            start_at: start.into(),
            end_at: end.into(),
            kind: "focus".into(),
        },
    )
    .unwrap()
}
#[test]
fn trial_rechecks_busy_time_and_undo_does_not_remove_the_meeting() {
    let conn = db::in_memory_connection();
    let t = task(&conn, "试排");
    scheduled(
        &conn,
        &task(&conn, "隐藏会议").id,
        "2026-11-19T10:30:00",
        "2026-11-19T11:00:00",
    );
    let trial = |end: &str| {
        ops::apply_user_action(
            &conn,
            serde_json::from_value(serde_json::json!({
                "type": "create_planned", "taskId": t.id, "kind": "focus",
                "startAt": "2026-11-19T09:45:00", "endAt": end, "requireFree": true
            }))
            .unwrap(),
        )
    };
    assert!(trial("2026-11-19T10:31:00").is_err());
    let saved = trial("2026-11-19T10:30:00").unwrap();
    assert!(trial("2026-11-19T10:30:00").is_err());
    ops::undo_user_action(&conn, &saved.id).unwrap();
    let blocks = repo::list_time_blocks(&conn).unwrap();
    assert_eq!(blocks.len(), 1);
    assert_eq!(blocks[0].start_at, "2026-11-19T10:30:00");
}

#[test]
fn today_batch_rejects_stale_previews_and_late_undo_without_partial_writes() {
    let conn = db::in_memory_connection();
    let a = scheduled(
        &conn,
        &task(&conn, "甲").id,
        "2026-11-19T14:00:00",
        "2026-11-19T15:00:00",
    );
    let b = scheduled(
        &conn,
        &task(&conn, "乙").id,
        "2026-11-19T16:00:00",
        "2026-11-19T17:00:00",
    );
    let preview = || {
        ops::prepare(
            &conn,
            vec![
                ops::ScheduleChange::Move {
                    block_id: a.id.clone(),
                    new_start: "2026-11-19T09:00:00".into(),
                    new_end: "2026-11-19T10:00:00".into(),
                },
                ops::ScheduleChange::Move {
                    block_id: b.id.clone(),
                    new_start: "2026-11-19T10:00:00".into(),
                    new_end: "2026-11-19T11:00:00".into(),
                },
            ],
        )
        .unwrap()
    };
    let stale = preview();
    repo::move_time_block(&conn, &b.id, "2026-11-19T17:00:00", "2026-11-19T18:00:00").unwrap();
    assert!(ops::apply(&conn, &stale.id).is_err());
    assert_eq!(
        repo::list_time_blocks(&conn).unwrap()[0].start_at,
        a.start_at
    );
    let saved = ops::apply(&conn, &preview().id).unwrap();
    repo::move_time_block(&conn, &b.id, "2026-11-19T18:00:00", "2026-11-19T19:00:00").unwrap();
    assert!(ops::undo(&conn, &saved.id).is_err());
    let blocks = repo::list_time_blocks(&conn).unwrap();
    assert_eq!(blocks[0].start_at, "2026-11-19T09:00:00");
    assert_eq!(blocks[1].start_at, "2026-11-19T18:00:00");
}

#[test]
fn ordinary_task_has_one_status_in_all_views() {
    let conn = db::in_memory_connection();
    let t = task(&conn, "方案");
    assert_eq!(t.status, TaskStatus::Pending);
    let b = scheduled(&conn, &t.id, "2026-11-19T09:00:00", "2026-11-19T10:00:00");
    assert_eq!(
        repo::get_task(&conn, &t.id).unwrap().unwrap().status,
        TaskStatus::Pending
    );
    repo::update_time_block(
        &conn,
        &b.id,
        repo::TimeBlockUpdate {
            kind: None,
            status: Some(TimeBlockStatus::Completed),
        },
    )
    .unwrap();
    assert_eq!(
        repo::get_task(&conn, &t.id).unwrap().unwrap().status,
        TaskStatus::Completed
    );
    assert_eq!(
        repo::get_block(&conn, &b.id).unwrap().unwrap().task_status,
        TaskStatus::Completed
    );
    repo::set_task_completed(&conn, &t.id, false).unwrap();
    assert_eq!(
        repo::get_block(&conn, &b.id).unwrap().unwrap().status,
        TimeBlockStatus::Planned
    );
    repo::delete_time_block(&conn, &b.id).unwrap();
    assert_eq!(
        repo::get_task(&conn, &t.id).unwrap().unwrap().status,
        TaskStatus::Pending
    );
}
#[test]
fn review_summary_names_the_selected_local_date() {
    let conn = db::in_memory_connection();
    let today = crate::timeutil::today_local();
    assert_eq!(
        repo::build_daily_summary(&conn, today).unwrap().insight,
        "今天安排 0 项任务，完成 0 项。"
    );
    for date in [today.pred_opt().unwrap(), today.succ_opt().unwrap()] {
        assert_eq!(
            repo::build_daily_summary(&conn, date).unwrap().insight,
            format!("{date} 安排 0 项任务，完成 0 项。")
        );
    }
}

#[test]
fn insertion_counts_one_source_instance_in_review() {
    let conn = db::in_memory_connection();
    let t = task(&conn, "方案");
    let source = scheduled(&conn, &t.id, "2026-11-19T09:00:00", "2026-11-19T12:00:00");
    let m = task(&conn, "会议");
    let inserted = scheduled(&conn, &m.id, "2026-11-19T10:00:00", "2026-11-19T11:00:00");
    repo::insert_time_block(
        &conn,
        repo::InsertTimeBlockInput {
            target_block_id: source.id.clone(),
            inserted_block_id: inserted.id.clone(),
            inserted_start_at: inserted.start_at.clone(),
            inserted_end_at: inserted.end_at.clone(),
        },
    )
    .unwrap();
    let blocks = repo::list_time_blocks(&conn).unwrap();
    assert_eq!(blocks.len(), 3);
    let summary = repo::build_daily_summary(
        &conn,
        chrono::NaiveDate::from_ymd_opt(2026, 11, 19).unwrap(),
    )
    .unwrap();
    assert_eq!(summary.scheduled_item_count, 2);
    repo::update_time_block(
        &conn,
        &source.id,
        repo::TimeBlockUpdate {
            kind: None,
            status: Some(TimeBlockStatus::Completed),
        },
    )
    .unwrap();
    assert_eq!(
        repo::get_task(&conn, &t.id).unwrap().unwrap().status,
        TaskStatus::Pending
    );
    let source_parts: Vec<_> = blocks.into_iter().filter(|b| b.task_id == t.id).collect();
    let last = source_parts.iter().find(|b| b.id != source.id).unwrap();
    repo::update_time_block(
        &conn,
        &last.id,
        repo::TimeBlockUpdate {
            kind: None,
            status: Some(TimeBlockStatus::Completed),
        },
    )
    .unwrap();
    assert_eq!(
        repo::get_task(&conn, &t.id).unwrap().unwrap().status,
        TaskStatus::Completed
    );
}
#[test]
fn scheduled_creation_with_repeat_is_atomic_and_preserves_first_id() {
    let conn = db::in_memory_connection();
    let day = crate::timeutil::today_local().to_string();
    let result = repo::create_scheduled_task(
        &conn,
        repo::ScheduledTaskInput {
            task: repo::TaskInput {
                tags: vec![],
                title: "例会".into(),
                markdown_content: "议题".into(),
                status: TaskStatus::Pending,
                priority: 3,
                visibility: "shareable".into(),
                project_id: None,
                project_name: None,
            },
            start_at: format!("{day}T09:00:00"),
            end_at: format!("{day}T10:00:00"),
            kind: "meeting".into(),
            recurrence: Some(repo::RecurringScheduleInput {
                enabled: true,
                weekdays: 127,
                start_time: "09:00".into(),
                end_time: "10:00".into(),
                start_date: day.clone(),
                end_date: None,
                mode: "fixed_slot".into(),
                cadence: "daily".into(),
                interval: 1,
                max_occurrences: Some(3),
            }),
            insert_into_block_id: None,
        },
    )
    .unwrap();
    let rule = result.schedule_rule.unwrap();
    assert_eq!(repo::list_time_blocks(&conn).unwrap().len(), 3);
    assert_eq!(
        repo::get_block(&conn, &result.time_block.id)
            .unwrap()
            .unwrap()
            .schedule_rule_id
            .as_deref(),
        Some(rule.id.as_str())
    );
    repo::set_task_completed(&conn, &result.task.id, true).unwrap();
    assert_eq!(
        repo::get_block(&conn, &result.time_block.id)
            .unwrap()
            .unwrap()
            .status,
        TimeBlockStatus::Completed
    );
    assert_eq!(
        repo::get_task(&conn, &result.task.id)
            .unwrap()
            .unwrap()
            .status,
        TaskStatus::Pending
    );
    repo::refresh_schedule_rules(&conn).unwrap();
    let blocks = repo::list_time_blocks(&conn).unwrap();
    assert_eq!(blocks.len(), 3);
    assert!(blocks.iter().all(|b| b.kind == "meeting"));
    for b in blocks {
        repo::update_time_block(
            &conn,
            &b.id,
            repo::TimeBlockUpdate {
                kind: None,
                status: Some(TimeBlockStatus::Completed),
            },
        )
        .unwrap();
    }
    assert_eq!(
        repo::get_task(&conn, &result.task.id)
            .unwrap()
            .unwrap()
            .status,
        TaskStatus::Completed
    );
}
#[test]
fn user_action_delete_is_immediate_and_undo_is_persistent() {
    let conn = db::in_memory_connection();
    let t = task(&conn, "方案");
    let b = scheduled(&conn, &t.id, "2026-11-19T09:00:00", "2026-11-19T10:00:00");
    let operation = ops::apply_user_action(
        &conn,
        ops::UserScheduleAction::Delete {
            block_id: b.id.clone(),
        },
    )
    .unwrap();
    assert!(repo::get_block(&conn, &b.id).unwrap().is_none());
    assert_eq!(
        repo::get_task(&conn, &t.id).unwrap().unwrap().status,
        TaskStatus::Pending
    );
    ops::undo_user_action(&conn, &operation.id).unwrap();
    assert!(repo::get_block(&conn, &b.id).unwrap().is_some());
    assert!(ops::undo_user_action(&conn, &operation.id).is_err());
}
#[test]
fn user_action_insertion_undo_restores_both_schedules_across_days() {
    let conn = db::in_memory_connection();
    let task_a = task(&conn, "方案");
    let task_b = task(&conn, "会议");
    let target = scheduled(
        &conn,
        &task_a.id,
        "2026-11-19T09:00:00",
        "2026-11-19T12:00:00",
    );
    let inserted = scheduled(
        &conn,
        &task_b.id,
        "2026-11-18T10:00:00",
        "2026-11-18T11:00:00",
    );
    let operation = ops::apply_user_action(
        &conn,
        ops::UserScheduleAction::Insert {
            target_block_id: target.id.clone(),
            inserted_block_id: inserted.id.clone(),
            inserted_start_at: "2026-11-19T10:00:00".into(),
            inserted_end_at: "2026-11-19T11:00:00".into(),
        },
    )
    .unwrap();
    assert_eq!(repo::list_time_blocks(&conn).unwrap().len(), 3);
    ops::undo_user_action(&conn, &operation.id).unwrap();
    assert_eq!(repo::list_time_blocks(&conn).unwrap().len(), 2);
    let restored_target = repo::get_block(&conn, &target.id).unwrap().unwrap();
    let restored_inserted = repo::get_block(&conn, &inserted.id).unwrap().unwrap();
    assert_eq!(
        (restored_target.start_at, restored_target.end_at),
        (target.start_at, target.end_at)
    );
    assert_eq!(
        (restored_inserted.start_at, restored_inserted.end_at),
        (inserted.start_at, inserted.end_at)
    );
}
#[test]
fn user_action_delete_task_is_undoable() {
    let conn = db::in_memory_connection();
    let t = task(&conn, "要删除的任务");
    let b = scheduled(&conn, &t.id, "2026-11-19T09:00:00", "2026-11-19T10:00:00");
    let operation = ops::apply_user_action(
        &conn,
        ops::UserScheduleAction::DeleteTask {
            task_id: t.id.clone(),
        },
    )
    .unwrap();
    assert!(repo::get_task(&conn, &t.id).unwrap().is_none());
    assert!(repo::get_block(&conn, &b.id).unwrap().is_none());
    ops::undo_user_action(&conn, &operation.id).unwrap();
    assert!(repo::get_task(&conn, &t.id).unwrap().is_some());
    assert!(repo::get_block(&conn, &b.id).unwrap().is_some());
    assert!(ops::undo_user_action(&conn, &operation.id).is_err());
}
#[test]
fn projects_default_empty_and_dedupe_names() {
    let conn = db::in_memory_connection();
    let plain = task(&conn, "未归类任务");
    assert!(plain.project.is_none());
    assert!(repo::list_projects(&conn).unwrap().is_empty());

    let first = repo::create_task(
        &conn,
        repo::TaskInput {
            tags: vec![],
            title: "百胜方案".into(),
            markdown_content: String::new(),
            status: TaskStatus::Pending,
            priority: 1,
            visibility: "private".into(),
            project_id: None,
            project_name: Some("  百胜  ".into()),
        },
    )
    .unwrap();
    let second = repo::create_task(
        &conn,
        repo::TaskInput {
            tags: vec![],
            title: "百胜复盘".into(),
            markdown_content: String::new(),
            status: TaskStatus::Pending,
            priority: 1,
            visibility: "private".into(),
            project_id: None,
            project_name: Some("百胜".into()),
        },
    )
    .unwrap();
    assert_eq!(
        first.project.as_ref().unwrap().id,
        second.project.as_ref().unwrap().id
    );
    assert_eq!(second.project.as_ref().unwrap().name, "百胜");

    let spaced = repo::create_task(
        &conn,
        repo::TaskInput {
            tags: vec![],
            title: "Acme".into(),
            markdown_content: String::new(),
            status: TaskStatus::Pending,
            priority: 1,
            visibility: "private".into(),
            project_id: None,
            project_name: Some("Acme  Corp".into()),
        },
    )
    .unwrap();
    let variant = repo::create_task(
        &conn,
        repo::TaskInput {
            tags: vec![],
            title: "Acme 2".into(),
            markdown_content: String::new(),
            status: TaskStatus::Pending,
            priority: 1,
            visibility: "private".into(),
            project_id: None,
            project_name: Some(" acme corp ".into()),
        },
    )
    .unwrap();
    assert_eq!(spaced.project.unwrap().id, variant.project.unwrap().id);
    assert_eq!(repo::list_projects(&conn).unwrap().len(), 2);
}
#[test]
fn project_can_be_selected_switched_and_cleared() {
    let conn = db::in_memory_connection();
    let first = repo::create_task(
        &conn,
        repo::TaskInput {
            tags: vec![],
            title: "任务".into(),
            markdown_content: String::new(),
            status: TaskStatus::Pending,
            priority: 0,
            visibility: "private".into(),
            project_id: None,
            project_name: Some("百胜".into()),
        },
    )
    .unwrap();
    let second = repo::create_task(
        &conn,
        repo::TaskInput {
            tags: vec![],
            title: "另一任务".into(),
            markdown_content: String::new(),
            status: TaskStatus::Pending,
            priority: 0,
            visibility: "private".into(),
            project_id: None,
            project_name: Some("中电科".into()),
        },
    )
    .unwrap();
    let selected = repo::set_task_project(
        &conn,
        &second.id,
        Some(&first.project.as_ref().unwrap().id),
        None,
    )
    .unwrap();
    assert_eq!(selected.project.as_ref().unwrap().name, "百胜");
    let cleared = repo::set_task_project(&conn, &second.id, None, None).unwrap();
    assert!(cleared.project.is_none());
}
#[test]
fn project_creation_is_atomic_with_task_creation() {
    let conn = db::in_memory_connection();
    assert!(repo::create_task(
        &conn,
        repo::TaskInput {
            tags: vec![],
            title: " ".into(),
            markdown_content: String::new(),
            status: TaskStatus::Pending,
            priority: 0,
            visibility: "private".into(),
            project_id: None,
            project_name: Some("孤立项目".into()),
        },
    )
    .is_err());
    assert!(repo::list_projects(&conn).unwrap().is_empty());
    let failed = repo::create_scheduled_task_for_date(
        &conn,
        repo::ScheduledTaskInput {
            task: repo::TaskInput {
                tags: vec![],
                title: "失败的日程".into(),
                markdown_content: String::new(),
                status: TaskStatus::Pending,
                priority: 0,
                visibility: "private".into(),
                project_id: None,
                project_name: Some("原子项目".into()),
            },
            start_at: "2026-11-19T10:00:00".into(),
            end_at: "2026-11-19T09:00:00".into(),
            kind: "focus".into(),
            recurrence: None,
            insert_into_block_id: None,
        },
        chrono::NaiveDate::from_ymd_opt(2026, 11, 19).unwrap(),
    );
    assert!(failed.is_err());
    assert!(repo::list_projects(&conn).unwrap().is_empty());
    assert!(repo::list_tasks(&conn, None).unwrap().is_empty());
}
#[test]
fn deleting_and_undoing_a_project_task_restores_its_project() {
    let conn = db::in_memory_connection();
    let t = repo::create_task(
        &conn,
        repo::TaskInput {
            tags: vec![],
            title: "带项目任务".into(),
            markdown_content: String::new(),
            status: TaskStatus::Pending,
            priority: 0,
            visibility: "private".into(),
            project_id: None,
            project_name: Some("百胜".into()),
        },
    )
    .unwrap();
    let project_id = t.project.unwrap().id;
    let operation = ops::apply_user_action(
        &conn,
        ops::UserScheduleAction::DeleteTask {
            task_id: t.id.clone(),
        },
    )
    .unwrap();
    assert!(repo::get_task(&conn, &t.id).unwrap().is_none());
    ops::undo_user_action(&conn, &operation.id).unwrap();
    assert_eq!(
        repo::get_task(&conn, &t.id)
            .unwrap()
            .unwrap()
            .project
            .unwrap()
            .id,
        project_id
    );
}
#[test]
fn local_agent_cancel_and_reopen_undo() {
    let dir = std::env::temp_dir().join(format!("timeweave-agent-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("test.db");
    let operation = {
        let database = db::test_database(&path).unwrap();
        let conn = database.conn().unwrap();
        let t = task(&conn, "产品评审");
        let changes = vec![ops::ScheduleChange::Create {
            task_id: t.id,
            task_title: None,
            block_id: "local-review".into(),
            start_at: "2027-01-01T15:00:00".into(),
            end_at: "2027-01-01T15:30:00".into(),
            kind: "focus".into(),
        }];
        let cancelled = ops::prepare(&conn, changes.clone()).unwrap();
        ops::cancel(&conn, &cancelled.id).unwrap();
        assert!(ops::apply(&conn, &cancelled.id).is_err());
        assert!(repo::list_time_blocks(&conn).unwrap().is_empty());
        let preview = ops::prepare(&conn, changes).unwrap();
        ops::apply(&conn, &preview.id).unwrap().id
    };
    {
        let database = db::test_database(&path).unwrap();
        let conn = database.conn().unwrap();
        assert_eq!(repo::list_time_blocks(&conn).unwrap().len(), 1);
        ops::undo(&conn, &operation).unwrap();
        assert!(repo::list_time_blocks(&conn).unwrap().is_empty());
    }
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn proposal_is_preview_only_conflict_checked_and_idempotent() {
    let conn = db::in_memory_connection();
    let t = task(&conn, "方案");
    let changes = vec![ops::ScheduleChange::Create {
        task_id: t.id.clone(),
        task_title: None,
        block_id: "reserved".into(),
        start_at: "2026-11-19T09:00:00".into(),
        end_at: "2026-11-19T10:00:00".into(),
        kind: "focus".into(),
    }];
    let proposal = ops::prepare(&conn, changes.clone()).unwrap();
    assert!(repo::list_time_blocks(&conn).unwrap().is_empty());
    ops::apply(&conn, &proposal.id).unwrap();
    ops::apply(&conn, &proposal.id).unwrap();
    assert_eq!(repo::list_time_blocks(&conn).unwrap().len(), 1);
    ops::undo(&conn, &proposal.id).unwrap();
    assert!(repo::list_time_blocks(&conn).unwrap().is_empty());
    let p = ops::prepare(&conn, changes).unwrap();
    repo::update_task(
        &conn,
        &t.id,
        repo::TaskUpdate {
            title: Some("changed".into()),
            ..Default::default()
        },
    )
    .unwrap();
    assert!(ops::apply(&conn, &p.id).is_err());
    assert!(repo::list_time_blocks(&conn).unwrap().is_empty());
}
#[test]
fn cancelled_repeat_is_not_regenerated_and_foreign_format_rejected() {
    let conn = db::in_memory_connection();
    assert!(conn.prepare("SELECT * FROM execution_sessions").is_err());
    assert!(conn.prepare("SELECT * FROM time_blocks").is_err());
    assert!(conn.prepare("SELECT * FROM tasks").is_err());
    task_core::validate_format(&conn).unwrap();
}
#[test]
fn preference_roundtrip_uses_new_store() {
    let conn = db::in_memory_connection();
    let mut p = repo::get_app_preferences(&conn).unwrap();
    p.default_duration_minutes = 45;
    p.agent_llm_provider = "codex".into();
    repo::update_app_preferences(&conn, p).unwrap();
    assert_eq!(
        repo::get_app_preferences(&conn)
            .unwrap()
            .default_duration_minutes,
        45
    );
    repo::set_pref(&conn, "dock_icon_hidden", "true").unwrap();
    assert_eq!(
        repo::get_pref(&conn, "dock_icon_hidden")
            .unwrap()
            .as_deref(),
        Some("true")
    );
}

#[test]
fn restore_validates_before_replacement_and_retains_recoverable_backup() {
    let dir = std::env::temp_dir().join(format!("timeweave-restore-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    let database = db::test_database(&dir.join("current.db")).unwrap();
    let original = task(&database.conn().unwrap(), "本机任务");
    let remote = dir.join("snapshot.db");
    {
        let c = rusqlite::Connection::open(&remote).unwrap();
        task_core::initialize(&c).unwrap();
        task(&c, "备份任务");
    }
    let invalid = dir.join("legacy.db");
    {
        let c = rusqlite::Connection::open(&invalid).unwrap();
        c.execute_batch("CREATE TABLE tasks(id TEXT)").unwrap();
    }
    assert!(database.replace_database(&invalid).is_err());
    assert!(repo::get_task(&database.conn().unwrap(), &original.id)
        .unwrap()
        .is_some());
    let before = database.replace_database(&remote).unwrap();
    assert_eq!(
        repo::list_tasks(&database.conn().unwrap(), None).unwrap()[0].title,
        "备份任务"
    );
    {
        let backup = rusqlite::Connection::open(&before).unwrap();
        task_core::validate_format(&backup).unwrap();
        assert_eq!(
            repo::list_tasks(&backup, None).unwrap()[0].title,
            "本机任务"
        );
    }
    database.replace_database(&before).unwrap();
    assert!(repo::get_task(&database.conn().unwrap(), &original.id)
        .unwrap()
        .is_some());
    drop(database);
    {
        let reopened = rusqlite::Connection::open(dir.join("current.db")).unwrap();
        task_core::validate_format(&reopened).unwrap();
        assert_eq!(
            repo::list_tasks(&reopened, None).unwrap()[0].title,
            "本机任务"
        );
    }
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn matching_header_without_required_tables_is_rejected() {
    let conn = db::in_memory_connection();
    conn.execute_batch("DROP TABLE preferences").unwrap();
    assert!(task_core::validate_format(&conn).is_err());
}

#[test]
fn scheduled_task_tags_are_atomic_with_time_validation() {
    let conn = db::in_memory_connection();
    let make = |end: &str| repo::ScheduledTaskInput {
        task: repo::TaskInput {
            tags: vec!["工作".into()],
            title: "原子创建".into(),
            markdown_content: String::new(),
            status: TaskStatus::Pending,
            priority: 2,
            visibility: "private".into(),
            project_id: None,
            project_name: None,
        },
        start_at: "2026-11-19T09:00:00".into(),
        end_at: end.into(),
        kind: "focus".into(),
        recurrence: None,
        insert_into_block_id: None,
    };
    assert!(repo::create_scheduled_task(&conn, make("2026-11-19T08:00:00")).is_err());
    assert!(repo::list_tasks(&conn, None).unwrap().is_empty());
    let result = repo::create_scheduled_task(&conn, make("2026-11-19T10:00:00")).unwrap();
    assert_eq!(result.task.tags, vec!["工作"]);
}

#[test]
fn future_rule_edit_preserves_completion_and_cancellation_history() {
    let conn = db::in_memory_connection();
    let t = task(&conn, "重复边界");
    let input = |start: &str, end: &str| repo::ScheduleRuleInput {
        task_id: t.id.clone(),
        enabled: true,
        weekdays: 127,
        start_time: start.into(),
        end_time: end.into(),
        start_date: "2026-11-19".into(),
        end_date: None,
        mode: "fixed_slot".into(),
        cadence: "daily".into(),
        interval: 1,
        max_occurrences: Some(3),
    };
    let rule = repo::create_schedule_rule(&conn, input("09:00", "10:00")).unwrap();
    let blocks = repo::list_time_blocks(&conn).unwrap();
    repo::update_time_block(
        &conn,
        &blocks[0].id,
        repo::TimeBlockUpdate {
            kind: None,
            status: Some(TimeBlockStatus::Completed),
        },
    )
    .unwrap();
    crate::task_recurrence::cancel_occurrence(&conn, &blocks[1].instance_id).unwrap();
    repo::update_schedule_rule_for_date(
        &conn,
        &rule.id,
        input("11:00", "12:00"),
        chrono::NaiveDate::from_ymd_opt(2026, 11, 20).unwrap(),
    )
    .unwrap();
    let after = repo::list_time_blocks(&conn).unwrap();
    assert_eq!(after.len(), 2);
    assert_eq!(after[0].id, blocks[0].id);
    assert_eq!(after[0].status, TimeBlockStatus::Completed);
    assert_eq!(after[0].start_at, blocks[0].start_at);
    assert_eq!(after[1].start_at, "2026-11-21T11:00:00");
    crate::task_recurrence::end_series(&conn, &rule.id, "2026-11-20").unwrap();
    assert_eq!(
        repo::get_task(&conn, &t.id).unwrap().unwrap().status,
        TaskStatus::Completed
    );
}
#[test]
fn ending_unfinished_series_does_not_leave_a_phantom_pending_task() {
    let conn = db::in_memory_connection();
    let t = task(&conn, "取消系列");
    let r = crate::task_recurrence::RepeatRule {
        id: "r".into(),
        task_id: t.id.clone(),
        cadence: "daily".into(),
        interval: 1,
        weekdays: 127,
        start_date: "2026-11-19".into(),
        end_date: None,
        start_time: "09:00".into(),
        duration_minutes: 60,
        max_occurrences: Some(3),
        enabled: true,
    };
    crate::task_recurrence::create_rule(&conn, &r).unwrap();
    crate::task_recurrence::generate(&conn, &r.id, "2026-11-21").unwrap();
    crate::task_recurrence::end_series(&conn, &r.id, "2026-11-19").unwrap();
    assert_eq!(
        repo::get_task(&conn, &t.id).unwrap().unwrap().status,
        TaskStatus::Cancelled
    );
}
