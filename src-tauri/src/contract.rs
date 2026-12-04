//! The exact same scenario expectations are consumed by Vitest's TaskDomain driver.
use crate::{agent_operations as ops, db, models::*, repository as repo};
use rusqlite::Connection;
use serde_json::{json, Value};
fn make(c: &Connection, title: &str) -> Task {
    repo::create_task(
        c,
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
fn time(c: &Connection, task: &str, day: &str, start: &str, end: &str) -> TimeBlock {
    repo::create_time_block(
        c,
        repo::TimeBlockInput {
            task_id: task.into(),
            start_at: format!("{day}T{start}:00"),
            end_at: format!("{day}T{end}:00"),
            kind: "focus".into(),
        },
    )
    .unwrap()
}
fn status(c: &Connection, id: &str) -> String {
    repo::get_task(c, id)
        .unwrap()
        .unwrap()
        .status
        .as_str()
        .into()
}
fn complete(c: &Connection, id: &str) {
    repo::update_time_block(
        c,
        id,
        repo::TimeBlockUpdate {
            kind: None,
            status: Some(TimeBlockStatus::Completed),
        },
    )
    .unwrap();
}
fn scenario(kind: &str, day: &str) -> Value {
    let c = db::in_memory_connection();
    match kind {
        "ordinary" => {
            let t = make(&c, "方案");
            let initial = status(&c, &t.id);
            let b = time(&c, &t.id, day, "09:00", "12:00");
            let scheduled = status(&c, &t.id);
            complete(&c, &b.id);
            let completed = status(&c, &t.id);
            repo::set_task_completed(&c, &t.id, false).unwrap();
            let restored = status(&c, &t.id);
            repo::delete_time_block(&c, &b.id).unwrap();
            json!({"initial":initial,"scheduled":scheduled,"completed":completed,"restored":restored,"removed":status(&c,&t.id),"taskCount":repo::list_tasks(&c,None).unwrap().len()})
        }
        "split" => {
            let t = make(&c, "方案");
            let source = time(&c, &t.id, day, "09:00", "12:00");
            let m = make(&c, "会议");
            let inserted = time(&c, &m.id, day, "10:00", "11:00");
            repo::insert_time_block(
                &c,
                repo::InsertTimeBlockInput {
                    target_block_id: source.id.clone(),
                    inserted_block_id: inserted.id.clone(),
                    inserted_start_at: inserted.start_at,
                    inserted_end_at: inserted.end_at,
                },
            )
            .unwrap();
            let blocks = repo::list_time_blocks(&c).unwrap();
            complete(&c, &source.id);
            let first = status(&c, &t.id);
            let last = blocks
                .iter()
                .find(|b| b.task_id == t.id && b.id != source.id)
                .unwrap();
            complete(&c, &last.id);
            json!({"fragments":blocks.len(),"tasks":repo::build_daily_summary(&c,crate::timeutil::parse_date(day).unwrap()).unwrap().scheduled_item_count,"afterFirst":first,"afterAll":status(&c,&t.id),"completedInstances":repo::completed_tasks(&c).unwrap().len()})
        }
        "repeat" => {
            let t = make(&c, "重复");
            repo::create_schedule_rule(
                &c,
                repo::ScheduleRuleInput {
                    task_id: t.id.clone(),
                    enabled: true,
                    weekdays: 127,
                    start_time: "09:00".into(),
                    end_time: "10:00".into(),
                    start_date: day.into(),
                    end_date: None,
                    mode: "fixed_slot".into(),
                    cadence: "daily".into(),
                    interval: 1,
                    max_occurrences: Some(3),
                },
            )
            .unwrap();
            let blocks = repo::list_time_blocks(&c).unwrap();
            let generated = blocks.len();
            complete(&c, &blocks[0].id);
            ops::apply_user_action(
                &c,
                ops::UserScheduleAction::DeleteOccurrence {
                    instance_id: blocks[1].instance_id.clone(),
                    scope: "this".into(),
                },
            )
            .unwrap();
            repo::refresh_schedule_rules(&c).unwrap();
            let count: i64 = c
                .query_row("SELECT count(*) FROM task_instances", [], |r| r.get(0))
                .unwrap();
            json!({"generated":generated,"afterRefresh":count,"history":repo::completed_tasks(&c).unwrap().len(),"remaining":repo::list_time_blocks(&c).unwrap().iter().filter(|b|b.status==TimeBlockStatus::Planned).count(),"firstCompleted":repo::get_block(&c,&blocks[0].id).unwrap().unwrap().status==TimeBlockStatus::Completed})
        }
        "undo" => {
            let t = make(&c, "方案");
            let b = time(&c, &t.id, day, "09:00", "12:00");
            let op = ops::apply_user_action(
                &c,
                ops::UserScheduleAction::Delete {
                    block_id: b.id.clone(),
                },
            )
            .unwrap();
            let deleted = repo::list_time_blocks(&c).unwrap().len();
            ops::undo_user_action(&c, &op.id).unwrap();
            let restored = repo::list_time_blocks(&c).unwrap().len();
            let twice = ops::undo_user_action(&c, &op.id).is_err();
            let p = ops::prepare(
                &c,
                vec![ops::ScheduleChange::Move {
                    block_id: b.id,
                    new_start: format!("{day}T13:00:00"),
                    new_end: format!("{day}T14:00:00"),
                }],
            )
            .unwrap();
            repo::update_task(
                &c,
                &t.id,
                repo::TaskUpdate {
                    title: Some("Changed".into()),
                    ..Default::default()
                },
            )
            .unwrap();
            json!({"afterDelete":deleted,"afterUndo":restored,"twiceRejected":twice,"conflictRejected":ops::apply(&c,&p.id).is_err()})
        }
        "validation" => {
            let input = |title: &str, priority: i64| repo::TaskInput {
                tags: vec![],
                title: title.into(),
                markdown_content: String::new(),
                status: TaskStatus::Pending,
                priority,
                visibility: "private".into(),
                project_id: None,
                project_name: None,
            };
            let empty = repo::create_task(&c, input(" ", 0)).is_err();
            let priority = repo::create_task(&c, input("Bad", 4)).is_err();
            let t = make(&c, "方案");
            let invalid = repo::create_time_block(
                &c,
                repo::TimeBlockInput {
                    task_id: t.id,
                    start_at: format!("{day}T12:00:00"),
                    end_at: format!("{day}T09:00:00"),
                    kind: "focus".into(),
                },
            )
            .is_err();
            json!({"emptyRejected":empty,"priorityRejected":priority,"rangeRejected":invalid,"tasks":repo::list_tasks(&c,None).unwrap().len(),"fragments":repo::list_time_blocks(&c).unwrap().len()})
        }
        _ => panic!("unknown contract case {kind}"),
    }
}
#[test]
fn shared_browser_rust_contract() {
    let cases: Value =
        serde_json::from_str(include_str!("../../src/lib/contractCases.json")).unwrap();
    for case in cases["cases"].as_array().unwrap() {
        let kind = case["kind"].as_str().unwrap();
        assert_eq!(
            scenario(kind, cases["day"].as_str().unwrap()),
            case["expected"],
            "contract scenario {kind}"
        );
    }
}
