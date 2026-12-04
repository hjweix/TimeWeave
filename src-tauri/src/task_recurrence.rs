//! Fixed recurrence creates instances; cancelled occurrences are durable exceptions.
use crate::{error::AppError, task_core};
use chrono::{Datelike, Duration, NaiveDate, NaiveTime};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RepeatRule {
    pub id: String,
    pub task_id: String,
    pub cadence: String,
    pub interval: i64,
    pub weekdays: i64,
    pub start_date: String,
    pub end_date: Option<String>,
    pub start_time: String,
    pub duration_minutes: i64,
    pub max_occurrences: Option<i64>,
    pub enabled: bool,
}

fn parse_date(value: &str) -> Result<NaiveDate, AppError> {
    NaiveDate::parse_from_str(value, "%Y-%m-%d").map_err(|_| AppError::InvalidTime(value.into()))
}
pub(crate) fn validate(rule: &RepeatRule) -> Result<(), AppError> {
    let start = parse_date(&rule.start_date)?;
    if let Some(end) = &rule.end_date {
        if parse_date(end)? < start {
            return Err(AppError::validation("重复结束日期早于开始日期。"));
        }
    }
    let time = NaiveTime::parse_from_str(&rule.start_time, "%H:%M")
        .map_err(|_| AppError::InvalidTime(rule.start_time.clone()))?;
    if !["daily", "weekly", "monthly", "yearly"].contains(&rule.cadence.as_str())
        || rule.interval < 1
        || rule.duration_minutes < 1
        || rule.duration_minutes > 1440
        || !(0..=127).contains(&rule.weekdays)
        || (rule.cadence == "weekly" && rule.weekdays == 0)
        || rule.max_occurrences.is_some_and(|n| n < 1)
    {
        return Err(AppError::validation("重复规则参数无效。"));
    }
    let end = start
        .and_time(time)
        .checked_add_signed(Duration::minutes(rule.duration_minutes))
        .ok_or_else(|| AppError::validation("重复时长超出范围。"))?;
    if end.date() != start {
        return Err(AppError::validation("重复时间需在同一天内。"));
    }
    Ok(())
}

pub fn occurs_on(rule: &RepeatRule, day: NaiveDate) -> Result<bool, AppError> {
    let anchor = parse_date(&rule.start_date)?;
    if day < anchor
        || rule
            .end_date
            .as_ref()
            .map(|s| parse_date(s))
            .transpose()?
            .is_some_and(|end| day > end)
    {
        return Ok(false);
    }
    let days = (day - anchor).num_days();
    Ok(match rule.cadence.as_str() {
        "daily" => days % rule.interval == 0,
        "weekly" => {
            days / 7 % rule.interval == 0
                && rule.weekdays & (1 << day.weekday().num_days_from_monday()) != 0
        }
        "monthly" => {
            day.day() == anchor.day()
                && ((day.year() - anchor.year()) as i64 * 12 + day.month() as i64
                    - anchor.month() as i64)
                    % rule.interval
                    == 0
        }
        "yearly" => {
            day.month() == anchor.month()
                && day.day() == anchor.day()
                && (day.year() - anchor.year()) as i64 % rule.interval == 0
        }
        _ => return Err(AppError::validation("未知重复频率。")),
    })
}

pub fn get_rule(conn: &Connection, id: &str) -> Result<RepeatRule, AppError> {
    Ok(conn.query_row("SELECT id,task_id,cadence,interval,weekdays,start_date,end_date,start_time,duration_minutes,max_occurrences,enabled FROM repeat_rules WHERE id=?1",[id],|r|Ok(RepeatRule {
        id:r.get(0)?,task_id:r.get(1)?,cadence:r.get(2)?,interval:r.get(3)?,weekdays:r.get(4)?,start_date:r.get(5)?,end_date:r.get(6)?,start_time:r.get(7)?,duration_minutes:r.get(8)?,max_occurrences:r.get(9)?,enabled:r.get(10)?,
    }))?)
}

/// A new rule converts only a pristine ordinary instance. Existing history must
/// be handled by an explicit series-edit operation, never discarded implicitly.
pub fn create_rule(conn: &Connection, rule: &RepeatRule) -> Result<(), AppError> {
    validate(rule)?;
    let tx = crate::unit_of_work::begin(conn)?;
    let history:i64=tx.query_row("SELECT count(*) FROM task_instances i WHERE i.task_id=?1 AND (i.rule_id IS NOT NULL OR i.state!='pending')",[&rule.task_id],|r|r.get(0))?;
    if history != 0 {
        return Err(AppError::validation(
            "任务已有执行记录，不能直接替换为重复规则。",
        ));
    }
    tx.execute("INSERT INTO repeat_rules(id,task_id,cadence,interval,weekdays,start_date,end_date,start_time,duration_minutes,max_occurrences,enabled) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11)",params![rule.id,rule.task_id,rule.cadence,rule.interval,rule.weekdays,rule.start_date,rule.end_date,rule.start_time,rule.duration_minutes,rule.max_occurrences,rule.enabled])?;
    tx.execute("UPDATE repeat_rules SET kind=COALESCE((SELECT f.kind FROM time_fragments f JOIN task_instances i ON i.id=f.instance_id WHERE i.task_id=?2 ORDER BY f.start_at LIMIT 1),'focus') WHERE id=?1",params![rule.id,rule.task_id])?;
    let initial:Option<(String,String)>=tx.query_row("SELECT i.id,substr(f.start_at,1,10) FROM task_instances i JOIN time_fragments f ON f.instance_id=i.id WHERE i.task_id=?1 AND i.rule_id IS NULL ORDER BY f.start_at LIMIT 1",[&rule.task_id],|r|Ok((r.get(0)?,r.get(1)?))).optional()?;
    if let Some((instance, day)) = initial {
        if !occurs_on(rule, parse_date(&day)?)? {
            return Err(AppError::validation("首个时间不符合重复规则。"));
        }
        tx.execute(
            "UPDATE task_instances SET rule_id=?2,occurrence_date=?3,planned_day=NULL WHERE id=?1",
            params![instance, rule.id, day],
        )?;
    }
    tx.execute(
        "DELETE FROM task_instances WHERE task_id=?1 AND rule_id IS NULL",
        [&rule.task_id],
    )?;
    tx.commit()?;
    Ok(())
}

pub fn generate(conn: &Connection, rule_id: &str, through: &str) -> Result<usize, AppError> {
    let start = get_rule(conn, rule_id)?.start_date;
    generate_from(conn, rule_id, &start, through)
}
pub fn generate_from(
    conn: &Connection,
    rule_id: &str,
    from: &str,
    through: &str,
) -> Result<usize, AppError> {
    let rule = get_rule(conn, rule_id)?;
    if !rule.enabled {
        return Ok(0);
    }
    validate(&rule)?;
    let start = parse_date(&rule.start_date)?;
    let through = parse_date(through)?;
    if (through - start).num_days() > 366 * 100 {
        return Err(AppError::validation("重复生成范围超过 100 年。"));
    }
    let time = NaiveTime::parse_from_str(&rule.start_time, "%H:%M")
        .map_err(|_| AppError::InvalidTime(rule.start_time.clone()))?;
    let kind: String = conn.query_row(
        "SELECT kind FROM repeat_rules WHERE id=?1",
        [rule_id],
        |r| r.get(0),
    )?;
    let tx = crate::unit_of_work::begin(conn)?;
    let mut day = start;
    let mut ordinal = 0;
    let mut created = 0;
    while day <= through {
        if occurs_on(&rule, day)? {
            ordinal += 1;
            if rule.max_occurrences.is_some_and(|n| ordinal > n) {
                break;
            }
            if day < parse_date(from)? {
                day = day
                    .succ_opt()
                    .ok_or_else(|| AppError::validation("日期超出范围。"))?;
                continue;
            }
            let id = Uuid::new_v4().to_string();
            let date = day.format("%Y-%m-%d").to_string();
            let inserted=tx.execute("INSERT INTO task_instances(id,task_id,rule_id,occurrence_date) VALUES (?1,?2,?3,?4) ON CONFLICT(rule_id,occurrence_date) WHERE rule_id IS NOT NULL DO NOTHING",params![id,rule.task_id,rule.id,date])?;
            if inserted > 0 {
                let start = day.and_time(time);
                let end = start + Duration::minutes(rule.duration_minutes);
                tx.execute("INSERT INTO time_fragments(id,instance_id,start_at,end_at,kind) VALUES (?1,?2,?3,?4,?5)",params![Uuid::new_v4().to_string(),id,start.format("%Y-%m-%dT%H:%M:%S").to_string(),end.format("%Y-%m-%dT%H:%M:%S").to_string(),kind])?;
                created += 1;
            }
        }
        day = day
            .succ_opt()
            .ok_or_else(|| AppError::validation("日期超出范围。"))?;
    }
    tx.commit()?;
    Ok(created)
}

/// Keep the occurrence tombstone, so refresh cannot resurrect it.
pub fn cancel_occurrence(conn: &Connection, id: &str) -> Result<(), AppError> {
    let tx = crate::unit_of_work::begin(conn)?;
    let i = task_core::get_instance(&tx, id)?;
    if i.rule_id.is_none() {
        return Err(AppError::validation("此任务不是重复任务。"));
    }
    tx.execute("UPDATE task_instances SET state='cancelled',completed_at=NULL,planned_day=NULL WHERE id=?1",[id])?;
    tx.execute("DELETE FROM time_fragments WHERE instance_id=?1", [id])?;
    tx.commit()?;
    Ok(())
}

/// Stop generation and cancel pending future instances; completed history survives.
pub fn end_series(conn: &Connection, rule_id: &str, from: &str) -> Result<(), AppError> {
    let from_date = parse_date(from)?;
    let end = from_date
        .pred_opt()
        .ok_or_else(|| AppError::validation("日期超出范围。"))?
        .format("%Y-%m-%d")
        .to_string();
    let tx = crate::unit_of_work::begin(conn)?;
    get_rule(&tx, rule_id)?;
    tx.execute(
        "UPDATE repeat_rules SET enabled=0,end_date=?2 WHERE id=?1",
        params![rule_id, end],
    )?;
    tx.execute("DELETE FROM time_fragments WHERE instance_id IN (SELECT id FROM task_instances WHERE rule_id=?1 AND occurrence_date>=?2 AND state='pending')",params![rule_id,from])?;
    tx.execute("UPDATE task_instances SET state='cancelled',completed_at=NULL,planned_day=NULL WHERE rule_id=?1 AND occurrence_date>=?2 AND state='pending'",params![rule_id,from])?;
    tx.commit()?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn setup(cadence: &str, start: &str) -> (Connection, RepeatRule) {
        let mut c = Connection::open_in_memory().unwrap();
        task_core::initialize(&mut c).unwrap();
        let (task, _) =
            task_core::create_task(&mut c, "重复", 0, &[], "2026-11-19T09:00:00").unwrap();
        let r = RepeatRule {
            id: Uuid::new_v4().to_string(),
            task_id: task.id,
            cadence: cadence.into(),
            interval: 1,
            weekdays: 127,
            start_date: start.into(),
            end_date: None,
            start_time: "09:00".into(),
            duration_minutes: 60,
            max_occurrences: None,
            enabled: true,
        };
        create_rule(&mut c, &r).unwrap();
        (c, r)
    }
    #[test]
    fn refresh_preserves_completion_cancellation_and_manual_moves() {
        let (mut c, r) = setup("daily", "2026-11-19");
        assert_eq!(generate(&mut c, &r.id, "2026-11-21").unwrap(), 3);
        let today = task_core::today_instance(&c, &r.task_id, "2026-11-19")
            .unwrap()
            .unwrap();
        task_core::complete_instance(&mut c, &today, true, "2026-11-19T10:00:00").unwrap();
        let next = task_core::today_instance(&c, &r.task_id, "2026-11-20")
            .unwrap()
            .unwrap();
        cancel_occurrence(&mut c, &next).unwrap();
        let last = task_core::today_instance(&c, &r.task_id, "2026-11-21")
            .unwrap()
            .unwrap();
        c.execute("UPDATE time_fragments SET start_at='2026-11-21T11:00:00',end_at='2026-11-21T12:00:00' WHERE instance_id=?1",[&last]).unwrap();
        assert_eq!(generate(&mut c, &r.id, "2026-11-21").unwrap(), 0);
        assert_eq!(
            task_core::get_instance(&c, &today).unwrap().state,
            "completed"
        );
        assert_eq!(
            task_core::get_instance(&c, &next).unwrap().state,
            "cancelled"
        );
        assert_eq!(
            task_core::fragments(&c, &last).unwrap()[0].start_at,
            "2026-11-21T11:00:00"
        );
    }
    #[test]
    fn missing_month_days_and_leap_years_are_skipped() {
        let (mut c, r) = setup("monthly", "2026-01-31");
        assert_eq!(generate(&mut c, &r.id, "2026-04-30").unwrap(), 2);
        let (mut c, r) = setup("yearly", "2024-02-29");
        assert_eq!(generate(&mut c, &r.id, "2028-03-01").unwrap(), 2);
    }
    #[test]
    fn ending_series_keeps_completed_history() {
        let (mut c, r) = setup("daily", "2026-11-19");
        generate(&mut c, &r.id, "2026-11-21").unwrap();
        let i = task_core::today_instance(&c, &r.task_id, "2026-11-20")
            .unwrap()
            .unwrap();
        task_core::complete_instance(&mut c, &i, true, "2026-11-20T10:00:00").unwrap();
        end_series(&mut c, &r.id, "2026-11-20").unwrap();
        assert_eq!(task_core::get_instance(&c, &i).unwrap().state, "completed");
        assert_eq!(generate(&mut c, &r.id, "2026-12-01").unwrap(), 0);
        assert!(task_core::today_instance(&c, &r.task_id, "2026-11-21")
            .unwrap()
            .is_none());
    }
}
