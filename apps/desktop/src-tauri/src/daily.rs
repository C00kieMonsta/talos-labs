//! The daily history (docs/design/DESIGN-DAILY.md sections 2 and 5): one row per local day in
//! `<app data>/daily.json`, holding a score, a grade, counts and the day's highest watch rating.
//! Numbers, two closed enums and a date; no rule id, signal id, text or digest. The watch cycle
//! and three main-window commands feed it through the four reducers, which mirror
//! `packages/core/src/daily/history.ts`; `packages/core/fixtures/daily-cases.json` pins both.
//! Rust stamps every row's date from its own clock so one clock keys the file.

use std::path::{Path, PathBuf};
use std::sync::{Mutex, PoisonError};

use chrono::{DateTime, Local, NaiveDate, TimeZone};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::report_store;
use crate::watch::{Grade, Rating};

pub const FILE_NAME: &str = "daily.json";
/// Rows kept; the oldest is dropped past this.
pub const MAX_DAYS: usize = 90;
/// The largest count a command may carry per call.
pub const MAX_COUNT: u32 = 64;
const VERSION: u8 = 1;

/// Every write holds this: load, reduce, save is one step.
static WRITE: Mutex<()> = Mutex::new(());

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DailyFile {
    pub version: u8,
    /// Ascending by date, at most `MAX_DAYS`.
    pub days: Vec<DayRow>,
}

impl Default for DailyFile {
    fn default() -> Self {
        DailyFile {
            version: VERSION,
            days: Vec::new(),
        }
    }
}

/// The twelve fields of DESIGN-DAILY section 2.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DayRow {
    pub date: String,
    pub score: Option<u8>,
    pub grade: Option<Grade>,
    pub checkups: u32,
    pub fixed: u32,
    pub fixed_by_app: u32,
    pub appeared: u32,
    pub unreadable: u32,
    pub cycles: u32,
    pub changes: u32,
    pub worst: Rating,
    pub unavailable_max: u32,
}

impl DayRow {
    pub fn empty(date: &str) -> Self {
        DayRow {
            date: date.to_owned(),
            score: None,
            grade: None,
            checkups: 0,
            fixed: 0,
            fixed_by_app: 0,
            appeared: 0,
            unreadable: 0,
            cycles: 0,
            changes: 0,
            worst: Rating::Calm,
            unavailable_max: 0,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct LandingInput {
    pub score: Option<u8>,
    pub grade: Option<Grade>,
    pub fixed: u32,
    pub appeared: u32,
    pub unreadable: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ScoreInput {
    pub score: Option<u8>,
    pub grade: Option<Grade>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct FixInput {
    pub count: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CycleInput {
    pub rating: Rating,
    /// The sweep recorded a change on the Mac; a host condition alone never sets it.
    pub changed: bool,
    pub unavailable: u32,
}

/// `YYYY-MM-DD` of `now` in its own zone; the Rust twin of core's `localDayKey`.
pub fn day_key<Tz: TimeZone>(now: &DateTime<Tz>) -> String
where
    Tz::Offset: std::fmt::Display,
{
    now.format("%Y-%m-%d").to_string()
}

pub fn local_day_key(now: DateTime<Local>) -> String {
    day_key(&now)
}

fn file_path(dir: &Path) -> PathBuf {
    dir.join(FILE_NAME)
}

/// Reads the file; a missing or unparsable file is the empty history.
pub fn load(dir: &Path) -> DailyFile {
    std::fs::read(file_path(dir))
        .ok()
        .and_then(|bytes| serde_json::from_slice::<Value>(&bytes).ok())
        .map(|value| parse_value(&value))
        .unwrap_or_default()
}

/// Field by field: a bad row is dropped, duplicates keep the last, rows sorted and capped.
/// A wrong version or a non-object gives the empty history.
pub fn parse_value(value: &Value) -> DailyFile {
    let Some(object) = value.as_object() else {
        return DailyFile::default();
    };
    if object.get("version").and_then(Value::as_u64) != Some(u64::from(VERSION)) {
        return DailyFile::default();
    }
    let Some(rows) = object.get("days").and_then(Value::as_array) else {
        return DailyFile::default();
    };
    let mut by_date = std::collections::BTreeMap::new();
    for row in rows.iter().filter_map(row_of) {
        by_date.insert(row.date.clone(), row);
    }
    let mut file = DailyFile {
        version: VERSION,
        days: by_date.into_values().collect(),
    };
    cap(&mut file);
    file
}

fn row_of(value: &Value) -> Option<DayRow> {
    let object = value.as_object()?;
    let date = object.get("date")?.as_str()?;
    if !is_day_key(date) {
        return None;
    }
    let score = match object.get("score")? {
        Value::Null => None,
        other => {
            let number = other.as_u64()?;
            if number > 100 {
                return None;
            }
            Some(u8::try_from(number).ok()?)
        }
    };
    let grade = match object.get("grade")? {
        Value::Null => None,
        other => Some(Grade::parse(other.as_str()?)?),
    };
    let count = |key: &str| -> Option<u32> { u32::try_from(object.get(key)?.as_u64()?).ok() };
    Some(DayRow {
        date: date.to_owned(),
        score,
        grade,
        checkups: count("checkups")?,
        fixed: count("fixed")?,
        fixed_by_app: count("fixedByApp")?,
        appeared: count("appeared")?,
        unreadable: count("unreadable")?,
        cycles: count("cycles")?,
        changes: count("changes")?,
        worst: Rating::parse(object.get("worst")?.as_str()?)?,
        unavailable_max: count("unavailableMax")?,
    })
}

/// `^\d{4}-\d{2}-\d{2}$` and a real calendar date.
fn is_day_key(text: &str) -> bool {
    let shaped = text.len() == 10
        && text.bytes().enumerate().all(|(i, b)| {
            if i == 4 || i == 7 {
                b == b'-'
            } else {
                b.is_ascii_digit()
            }
        });
    shaped && NaiveDate::parse_from_str(text, "%Y-%m-%d").is_ok()
}

pub fn save(dir: &Path, file: &DailyFile) -> std::io::Result<()> {
    let bytes = serde_json::to_vec(file).map_err(std::io::Error::other)?;
    report_store::write_private(&file_path(dir), &bytes)
}

/// Removes the file under the write lock, so a record in flight cannot save over a Reset; a file
/// that is already gone is fine.
pub fn clear(dir: &Path) -> std::io::Result<()> {
    let _held = WRITE.lock().unwrap_or_else(PoisonError::into_inner);
    match std::fs::remove_file(file_path(dir)) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        other => other,
    }
}

fn cap(file: &mut DailyFile) {
    let extra = file.days.len().saturating_sub(MAX_DAYS);
    if extra > 0 {
        file.days.drain(..extra);
    }
}

/// Edits the row for `date`, creating it in order, then drops the oldest past the cap.
fn upsert(file: &mut DailyFile, date: &str, edit: impl FnOnce(&mut DayRow)) {
    let at = match file
        .days
        .binary_search_by(|row| row.date.as_str().cmp(date))
    {
        Ok(at) => at,
        Err(at) => {
            file.days.insert(at, DayRow::empty(date));
            at
        }
    };
    if let Some(row) = file.days.get_mut(at) {
        edit(row);
    }
    cap(file);
}

pub fn reduce_landing(file: &mut DailyFile, date: &str, input: &LandingInput) {
    upsert(file, date, |row| {
        row.checkups = row.checkups.saturating_add(1);
        row.fixed = row.fixed.saturating_add(input.fixed);
        row.appeared = row.appeared.saturating_add(input.appeared);
        row.unreadable = input.unreadable;
        row.score = input.score;
        row.grade = input.grade;
    });
}

pub fn reduce_score(file: &mut DailyFile, date: &str, input: &ScoreInput) {
    upsert(file, date, |row| {
        row.score = input.score;
        row.grade = input.grade;
    });
}

pub fn reduce_fix(file: &mut DailyFile, date: &str, input: &FixInput) {
    upsert(file, date, |row| {
        row.fixed_by_app = row.fixed_by_app.saturating_add(input.count);
    });
}

pub fn reduce_cycle(file: &mut DailyFile, date: &str, input: &CycleInput) {
    upsert(file, date, |row| {
        row.cycles = row.cycles.saturating_add(1);
        if input.changed {
            row.changes = row.changes.saturating_add(1);
        }
        if input.rating.rank() > row.worst.rank() {
            row.worst = input.rating;
        }
        row.unavailable_max = row.unavailable_max.max(input.unavailable);
    });
}

/// Lock, load, reduce for today, save.
fn record(dir: &Path, reduce: impl FnOnce(&mut DailyFile, &str)) -> Result<(), String> {
    let _held = WRITE.lock().unwrap_or_else(PoisonError::into_inner);
    let date = local_day_key(Local::now());
    let mut file = load(dir);
    reduce(&mut file, &date);
    save(dir, &file).map_err(|e| e.to_string())
}

pub fn record_landing(dir: &Path, input: LandingInput) -> Result<(), String> {
    record(dir, |file, date| reduce_landing(file, date, &input))
}

pub fn record_score(dir: &Path, input: ScoreInput) -> Result<(), String> {
    record(dir, |file, date| reduce_score(file, date, &input))
}

pub fn record_fix(dir: &Path, input: FixInput) -> Result<(), String> {
    record(dir, |file, date| reduce_fix(file, date, &input))
}

/// Records one kept cycle and answers today's change count after it.
pub fn record_cycle(dir: &Path, input: CycleInput) -> Result<u32, String> {
    let mut today = 0;
    record(dir, |file, date| {
        reduce_cycle(file, date, &input);
        today = changes_on(file, date);
    })?;
    Ok(today)
}

/// The day's real changes: its cycles that recorded a change on the Mac. The menu bar window's
/// count and the daily line both read this one number.
pub fn changes_on(file: &DailyFile, date: &str) -> u32 {
    file.days
        .iter()
        .find(|row| row.date == date)
        .map_or(0, |row| row.changes)
}

/// `changes_on` for today's row of the file under `dir`.
pub fn changes_today(dir: &Path) -> u32 {
    changes_on(&load(dir), &local_day_key(Local::now()))
}

const INVALID: &str = "invalid_input";

/// A score and a grade come together or not at all; the score is 0 to 100.
fn score_pair(
    score: Option<u32>,
    grade: Option<&str>,
) -> Result<(Option<u8>, Option<Grade>), String> {
    match (score, grade) {
        (None, None) => Ok((None, None)),
        (Some(score), Some(grade)) => {
            let score = u8::try_from(score).ok().filter(|s| *s <= 100);
            match (score, Grade::parse(grade)) {
                (Some(score), Some(grade)) => Ok((Some(score), Some(grade))),
                _ => Err(INVALID.to_owned()),
            }
        }
        _ => Err(INVALID.to_owned()),
    }
}

fn count(value: u32) -> Result<u32, String> {
    if value > MAX_COUNT {
        Err(INVALID.to_owned())
    } else {
        Ok(value)
    }
}

pub fn landing_input(
    score: Option<u32>,
    grade: Option<&str>,
    fixed: u32,
    appeared: u32,
    unreadable: u32,
) -> Result<LandingInput, String> {
    let (score, grade) = score_pair(score, grade)?;
    Ok(LandingInput {
        score,
        grade,
        fixed: count(fixed)?,
        appeared: count(appeared)?,
        unreadable: count(unreadable)?,
    })
}

pub fn score_input(score: Option<u32>, grade: Option<&str>) -> Result<ScoreInput, String> {
    let (score, grade) = score_pair(score, grade)?;
    Ok(ScoreInput { score, grade })
}

pub fn fix_input(count_value: u32) -> Result<FixInput, String> {
    Ok(FixInput {
        count: count(count_value)?,
    })
}

#[cfg(test)]
mod tests {
    #![allow(
        clippy::unwrap_used,
        clippy::expect_used,
        clippy::panic,
        clippy::indexing_slicing
    )]

    use super::*;
    use chrono::FixedOffset;

    fn fixture() -> Option<Value> {
        let path: PathBuf = [
            env!("CARGO_MANIFEST_DIR"),
            "..",
            "..",
            "..",
            "packages",
            "core",
            "fixtures",
            "daily-cases.json",
        ]
        .iter()
        .collect();
        let text = std::fs::read_to_string(&path).ok()?;
        serde_json::from_str(&text).ok()
    }

    macro_rules! fixture_or_skip {
        () => {
            match fixture() {
                Some(f) => f,
                None => {
                    eprintln!("skipped: packages/core/fixtures/daily-cases.json is absent");
                    return;
                }
            }
        };
    }

    struct Scratch(PathBuf);

    impl Scratch {
        fn new(name: &str) -> Self {
            let dir = std::env::temp_dir().join(format!(
                "talos-daily-{}-{name}-{}",
                std::process::id(),
                std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .unwrap()
                    .as_nanos()
            ));
            std::fs::create_dir_all(&dir).unwrap();
            Scratch(dir)
        }
    }

    impl Drop for Scratch {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn history(value: &Value) -> DailyFile {
        serde_json::from_value(value.clone()).unwrap()
    }

    fn score_of(step: &Value) -> Option<u8> {
        step["score"].as_u64().map(|s| u8::try_from(s).unwrap())
    }

    fn grade_of(step: &Value) -> Option<Grade> {
        step["grade"].as_str().map(|g| Grade::parse(g).unwrap())
    }

    fn count_of(step: &Value, key: &str) -> u32 {
        u32::try_from(step[key].as_u64().unwrap()).unwrap()
    }

    fn apply(file: &mut DailyFile, step: &Value) {
        let date = step["date"].as_str().unwrap();
        match step["kind"].as_str().unwrap() {
            "landing" => reduce_landing(
                file,
                date,
                &LandingInput {
                    score: score_of(step),
                    grade: grade_of(step),
                    fixed: count_of(step, "fixed"),
                    appeared: count_of(step, "appeared"),
                    unreadable: count_of(step, "unreadable"),
                },
            ),
            "score" => reduce_score(
                file,
                date,
                &ScoreInput {
                    score: score_of(step),
                    grade: grade_of(step),
                },
            ),
            "fix" => reduce_fix(
                file,
                date,
                &FixInput {
                    count: count_of(step, "count"),
                },
            ),
            "cycle" => reduce_cycle(
                file,
                date,
                &CycleInput {
                    rating: Rating::parse(step["rating"].as_str().unwrap()).unwrap(),
                    changed: step["changed"].as_bool().unwrap(),
                    unavailable: count_of(step, "unavailable"),
                },
            ),
            other => panic!("unknown step kind {other}"),
        }
    }

    fn row(date: &str) -> Value {
        serde_json::json!({
            "date": date, "score": 72, "grade": "fair", "checkups": 1, "fixed": 0,
            "fixedByApp": 0, "appeared": 0, "unreadable": 0, "cycles": 24, "changes": 0,
            "worst": "calm", "unavailableMax": 0
        })
    }

    #[test]
    fn limits_match_the_core_fixture() {
        let fixture = fixture_or_skip!();
        assert_eq!(fixture["limits"]["maxDays"].as_u64(), Some(MAX_DAYS as u64));
        assert_eq!(
            fixture["limits"]["maxCount"].as_u64(),
            Some(u64::from(MAX_COUNT))
        );
    }

    #[test]
    fn fog_unavailable_is_the_probe_count() {
        let fixture = fixture_or_skip!();
        assert_eq!(
            fixture["fogUnavailable"].as_u64(),
            Some(crate::watch::ProbeId::ALL.len() as u64)
        );
    }

    #[test]
    fn local_date_matches_core_fixture() {
        let fixture = fixture_or_skip!();
        let cases = fixture["dayKeys"].as_array().unwrap();
        assert!(!cases.is_empty());
        for case in cases {
            let name = case["name"].as_str().unwrap();
            let instant = DateTime::parse_from_rfc3339(case["instant"].as_str().unwrap()).unwrap();
            let minutes = i32::try_from(case["offsetMinutes"].as_i64().unwrap()).unwrap();
            let offset = FixedOffset::east_opt(minutes * 60).unwrap();
            let local: DateTime<FixedOffset> = instant.with_timezone(&offset);
            assert_eq!(day_key(&local), case["key"].as_str().unwrap(), "{name}");
        }
    }

    #[test]
    fn reducers_replay_the_core_fixture() {
        let fixture = fixture_or_skip!();
        let cases = fixture["reducers"].as_array().unwrap();
        assert!(!cases.is_empty());
        for case in cases {
            let name = case["name"].as_str().unwrap();
            let mut file = history(&case["start"]);
            for step in case["steps"].as_array().unwrap() {
                apply(&mut file, step);
            }
            assert_eq!(file, history(&case["expected"]), "{name}");
        }
    }

    #[test]
    fn parse_matches_the_core_fixture() {
        let fixture = fixture_or_skip!();
        let cases = fixture["parse"].as_array().unwrap();
        assert!(!cases.is_empty());
        for case in cases {
            let name = case["name"].as_str().unwrap();
            assert_eq!(
                parse_value(&case["raw"]),
                history(&case["expected"]),
                "{name}"
            );
        }
    }

    #[test]
    fn the_file_round_trips_with_owner_only_mode() {
        let scratch = Scratch::new("roundtrip");
        let mut file = DailyFile::default();
        reduce_cycle(
            &mut file,
            "2026-10-17",
            &CycleInput {
                rating: Rating::KeepAnEye,
                changed: true,
                unavailable: 2,
            },
        );
        reduce_landing(
            &mut file,
            "2026-10-17",
            &LandingInput {
                score: Some(72),
                grade: Some(Grade::Fair),
                fixed: 1,
                appeared: 0,
                unreadable: 3,
            },
        );
        save(&scratch.0, &file).unwrap();
        assert_eq!(load(&scratch.0), file);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(scratch.0.join(FILE_NAME))
                .unwrap()
                .permissions()
                .mode();
            assert_eq!(mode & 0o777, 0o600);
        }
        let text = std::fs::read_to_string(scratch.0.join(FILE_NAME)).unwrap();
        assert!(text.contains("\"fixedByApp\":0"), "camelCase on the wire");
        assert!(text.contains("\"unavailableMax\":2"));
        assert!(text.contains("\"worst\":\"keep_an_eye\""));
    }

    #[test]
    fn a_missing_or_broken_file_is_the_empty_history() {
        let scratch = Scratch::new("broken");
        assert_eq!(load(&scratch.0), DailyFile::default());
        std::fs::write(scratch.0.join(FILE_NAME), b"{not json").unwrap();
        assert_eq!(load(&scratch.0), DailyFile::default());
        std::fs::write(scratch.0.join(FILE_NAME), b"{\"version\":2,\"days\":[]}").unwrap();
        assert_eq!(load(&scratch.0), DailyFile::default());
    }

    #[test]
    fn a_bad_row_is_dropped_and_rows_are_sorted_and_capped() {
        let mut days: Vec<Value> = (0..95)
            .rev()
            .map(|i| {
                let date =
                    NaiveDate::from_ymd_opt(2026, 10, 17).unwrap() - chrono::Duration::days(i);
                row(&date.format("%Y-%m-%d").to_string())
            })
            .collect();
        days.push(row("2026-02-30"));
        days.push(row("17-10-2026"));
        let mut over = row("2026-10-16");
        over["score"] = Value::from(101);
        days.push(over);
        let mut grade = row("2026-10-15");
        grade["grade"] = Value::from("great");
        days.push(grade);
        let mut worst = row("2026-10-14");
        worst["worst"] = Value::from("panic");
        days.push(worst);
        let mut text = row("2026-10-13");
        text["cycles"] = Value::from("24");
        days.push(text);
        let mut missing = row("2026-10-12");
        missing.as_object_mut().unwrap().remove("changes");
        days.push(missing);
        let mut duplicate = row("2026-10-17");
        duplicate["score"] = Value::from(80);
        days.reverse();
        days.push(duplicate);
        let parsed = parse_value(&serde_json::json!({ "version": 1, "days": days }));
        assert_eq!(parsed.days.len(), MAX_DAYS);
        assert!(parsed.days.windows(2).all(|w| w[0].date < w[1].date));
        assert_eq!(parsed.days.last().unwrap().date, "2026-10-17");
        assert_eq!(
            parsed.days.last().unwrap().score,
            Some(80),
            "the last duplicate wins"
        );
        assert_eq!(
            parsed.days.first().unwrap().date,
            "2026-07-20",
            "the oldest were dropped"
        );
        assert!(parsed.days.iter().all(|r| is_day_key(&r.date)));
    }

    #[test]
    fn validation_refuses_what_the_contract_names() {
        assert_eq!(
            landing_input(Some(101), Some("fair"), 0, 0, 0).unwrap_err(),
            "invalid_input"
        );
        assert_eq!(
            landing_input(Some(72), Some("fair"), 65, 0, 0).unwrap_err(),
            "invalid_input"
        );
        assert_eq!(
            landing_input(Some(72), Some("fair"), 0, 65, 0).unwrap_err(),
            "invalid_input"
        );
        assert_eq!(
            landing_input(Some(72), Some("fair"), 0, 0, 65).unwrap_err(),
            "invalid_input"
        );
        assert_eq!(
            landing_input(Some(72), Some("great"), 0, 0, 0).unwrap_err(),
            "invalid_input"
        );
        assert_eq!(
            landing_input(Some(72), None, 0, 0, 0).unwrap_err(),
            "invalid_input"
        );
        assert_eq!(
            landing_input(None, Some("fair"), 0, 0, 0).unwrap_err(),
            "invalid_input"
        );
        assert_eq!(
            landing_input(Some(100), Some("good"), 64, 64, 64).unwrap(),
            LandingInput {
                score: Some(100),
                grade: Some(Grade::Good),
                fixed: 64,
                appeared: 64,
                unreadable: 64
            }
        );
        assert_eq!(
            landing_input(None, None, 0, 0, 0).unwrap(),
            LandingInput {
                score: None,
                grade: None,
                fixed: 0,
                appeared: 0,
                unreadable: 0
            }
        );
        assert_eq!(
            score_input(Some(101), Some("good")).unwrap_err(),
            "invalid_input"
        );
        assert_eq!(
            score_input(Some(0), Some("at_risk")).unwrap().score,
            Some(0)
        );
        assert_eq!(fix_input(65).unwrap_err(), "invalid_input");
        assert_eq!(fix_input(64).unwrap().count, 64);
    }

    #[test]
    fn record_landing_stamps_the_local_date() {
        let scratch = Scratch::new("landing");
        record_landing(
            &scratch.0,
            LandingInput {
                score: Some(72),
                grade: Some(Grade::Fair),
                fixed: 2,
                appeared: 1,
                unreadable: 0,
            },
        )
        .unwrap();
        record_score(
            &scratch.0,
            ScoreInput {
                score: Some(75),
                grade: Some(Grade::Fair),
            },
        )
        .unwrap();
        record_fix(&scratch.0, FixInput { count: 1 }).unwrap();
        record_cycle(
            &scratch.0,
            CycleInput {
                rating: Rating::Calm,
                changed: false,
                unavailable: 0,
            },
        )
        .unwrap();
        let file = load(&scratch.0);
        assert_eq!(file.days.len(), 1);
        let today = &file.days[0];
        assert_eq!(today.date, local_day_key(Local::now()));
        assert_eq!(today.checkups, 1);
        assert_eq!(today.fixed, 2);
        assert_eq!(today.appeared, 1);
        assert_eq!(
            today.score,
            Some(75),
            "the later score replaces the landing's"
        );
        assert_eq!(today.fixed_by_app, 1);
        assert_eq!(today.cycles, 1);
    }

    #[test]
    fn record_cycle_answers_the_one_count_the_window_and_the_daily_line_read() {
        let scratch = Scratch::new("count");
        assert_eq!(changes_today(&scratch.0), 0, "no file reads zero");
        let cycle = |changed: bool| CycleInput {
            rating: Rating::Calm,
            changed,
            unavailable: 0,
        };
        assert_eq!(record_cycle(&scratch.0, cycle(true)).unwrap(), 1);
        assert_eq!(record_cycle(&scratch.0, cycle(false)).unwrap(), 1);
        assert_eq!(record_cycle(&scratch.0, cycle(true)).unwrap(), 2);
        let file = load(&scratch.0);
        let today = local_day_key(Local::now());
        assert_eq!(changes_on(&file, &today), 2);
        assert_eq!(file.days[0].changes, 2, "the row the daily line reads");
        assert_eq!(changes_today(&scratch.0), 2, "the count a launch publishes");
        assert_eq!(
            changes_on(&file, "2000-01-01"),
            0,
            "another day has its own row"
        );
    }

    #[test]
    fn clear_removes_the_file_and_a_second_clear_is_ok() {
        let scratch = Scratch::new("clear");
        save(&scratch.0, &DailyFile::default()).unwrap();
        assert!(scratch.0.join(FILE_NAME).exists());
        clear(&scratch.0).unwrap();
        assert!(!scratch.0.join(FILE_NAME).exists());
        clear(&scratch.0).unwrap();
        assert_eq!(load(&scratch.0), DailyFile::default());
    }

    #[test]
    fn a_cycle_keeps_act_now_after_a_calm_one() {
        let mut file = DailyFile::default();
        let date = "2026-10-17";
        reduce_cycle(
            &mut file,
            date,
            &CycleInput {
                rating: Rating::ActNow,
                changed: true,
                unavailable: 3,
            },
        );
        reduce_cycle(
            &mut file,
            date,
            &CycleInput {
                rating: Rating::Calm,
                changed: false,
                unavailable: 1,
            },
        );
        reduce_cycle(
            &mut file,
            date,
            &CycleInput {
                rating: Rating::KeepAnEye,
                changed: true,
                unavailable: 0,
            },
        );
        let today = &file.days[0];
        assert_eq!(today.worst, Rating::ActNow);
        assert_eq!(today.cycles, 3);
        assert_eq!(today.changes, 2);
        assert_eq!(today.unavailable_max, 3);
        assert_eq!(today.checkups, 0);
        assert_eq!(today.score, None);
    }

    #[test]
    fn a_score_replaces_the_score_and_adds_no_checkup() {
        let mut file = DailyFile::default();
        let date = "2026-10-17";
        reduce_landing(
            &mut file,
            date,
            &LandingInput {
                score: Some(68),
                grade: Some(Grade::Fair),
                fixed: 1,
                appeared: 0,
                unreadable: 2,
            },
        );
        reduce_score(
            &mut file,
            date,
            &ScoreInput {
                score: Some(72),
                grade: Some(Grade::Fair),
            },
        );
        reduce_landing(
            &mut file,
            date,
            &LandingInput {
                score: Some(70),
                grade: Some(Grade::Fair),
                fixed: 2,
                appeared: 1,
                unreadable: 0,
            },
        );
        let today = &file.days[0];
        assert_eq!(today.checkups, 2);
        assert_eq!(today.fixed, 3);
        assert_eq!(today.appeared, 1);
        assert_eq!(today.unreadable, 0, "the last landing's unreadable count");
        assert_eq!(today.score, Some(70));
    }

    #[test]
    fn the_91st_day_drops_the_oldest_and_an_earlier_date_is_upserted_in_place() {
        let mut file = DailyFile::default();
        let start = NaiveDate::from_ymd_opt(2026, 7, 1).unwrap();
        for i in 0..90 {
            let date = (start + chrono::Duration::days(i))
                .format("%Y-%m-%d")
                .to_string();
            reduce_cycle(
                &mut file,
                &date,
                &CycleInput {
                    rating: Rating::Calm,
                    changed: false,
                    unavailable: 0,
                },
            );
        }
        assert_eq!(file.days.len(), 90);
        assert_eq!(file.days[0].date, "2026-07-01");
        reduce_fix(&mut file, "2026-08-15", &FixInput { count: 1 });
        assert_eq!(file.days.len(), 90, "an earlier date is edited in place");
        assert_eq!(
            file.days
                .iter()
                .find(|r| r.date == "2026-08-15")
                .unwrap()
                .fixed_by_app,
            1
        );
        reduce_cycle(
            &mut file,
            "2026-09-29",
            &CycleInput {
                rating: Rating::Calm,
                changed: false,
                unavailable: 0,
            },
        );
        assert_eq!(file.days.len(), 90);
        assert_eq!(file.days[0].date, "2026-07-02", "the oldest was dropped");
        assert_eq!(file.days[89].date, "2026-09-29");
        assert!(file.days.windows(2).all(|w| w[0].date < w[1].date));
    }

    #[test]
    fn day_keys_follow_the_zone_of_the_instant() {
        let instant = DateTime::parse_from_rfc3339("2026-10-24T23:30:00Z").unwrap();
        let london = FixedOffset::east_opt(3600).unwrap();
        let auckland = FixedOffset::east_opt(13 * 3600).unwrap();
        assert_eq!(day_key(&instant.with_timezone(&london)), "2026-10-25");
        assert_eq!(day_key(&instant), "2026-10-24");
        assert_eq!(day_key(&instant.with_timezone(&auckland)), "2026-10-25");
        assert_eq!(local_day_key(Local::now()).len(), 10);
    }
}
