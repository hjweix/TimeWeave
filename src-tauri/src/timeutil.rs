use crate::error::AppError;
use chrono::{Datelike, Duration, NaiveDate, NaiveDateTime};

/// Local wall-clock datetime stored as `YYYY-MM-DDTHH:MM:SS` without a zone.
pub fn parse_local(value: &str) -> Result<NaiveDateTime, AppError> {
    NaiveDateTime::parse_from_str(value, "%Y-%m-%dT%H:%M:%S")
        .map_err(|e| AppError::InvalidTime(format!("{value}: {e}")))
}

pub fn format_local(value: NaiveDateTime) -> String {
    value.format("%Y-%m-%dT%H:%M:%S").to_string()
}

#[allow(dead_code)]
pub fn date_of(value: &str) -> Result<NaiveDate, AppError> {
    let dt = parse_local(value)?;
    Ok(dt.date())
}

#[allow(dead_code)]
pub fn today_local() -> NaiveDate {
    chrono::Local::now().date_naive()
}

pub fn validate_block_times(
    start: &str,
    end: &str,
) -> Result<(NaiveDateTime, NaiveDateTime), AppError> {
    let s = parse_local(start)?;
    let e = parse_local(end)?;
    if e <= s {
        return Err(AppError::validation("end must be after start"));
    }
    if s.date() != e.date() {
        return Err(AppError::validation(
            "a time block cannot span multiple days in the MVP",
        ));
    }
    Ok((s, e))
}

pub fn duration_minutes(start: &str, end: &str) -> Result<i64, AppError> {
    let (s, e) = validate_block_times(start, end)?;
    Ok((e - s).num_minutes())
}

pub fn day_start(date: NaiveDate) -> NaiveDateTime {
    date.and_hms_opt(0, 0, 0).expect("midnight is valid")
}

pub fn day_end(date: NaiveDate) -> NaiveDateTime {
    date.and_hms_opt(23, 59, 59).expect("23:59:59 is valid")
}

pub fn parse_date(value: &str) -> Result<NaiveDate, AppError> {
    NaiveDate::parse_from_str(value, "%Y-%m-%d")
        .map_err(|e| AppError::InvalidTime(format!("{value}: {e}")))
}

pub fn human_duration(minutes: i64) -> String {
    let h = minutes / 60;
    let m = minutes % 60;
    if h == 0 {
        format!("{m}m")
    } else if m == 0 {
        format!("{h}h")
    } else {
        format!("{h}h {m}m")
    }
}

#[allow(dead_code)]
pub fn add_days(date: NaiveDate, days: i64) -> NaiveDate {
    date + Duration::days(days)
}

#[allow(dead_code)]
pub fn weekday_index(date: NaiveDate) -> u32 {
    date.weekday().num_days_from_monday()
}
