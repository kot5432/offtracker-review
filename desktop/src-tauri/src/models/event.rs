use chrono::{DateTime, Utc};
use rusqlite::params;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::storage::{Storage, StorageError, StorageResult};
use crate::window::WindowInfo;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Event {
    pub id: String,
    pub session_id: String,
    pub start_time: String,
    pub end_time: Option<String>,
    pub source: String,
    pub application: String,
    pub application_display: Option<String>,
    pub service: Option<String>,
    pub window_title: Option<String>,
    pub process_id: Option<i64>,
    pub duration_seconds: i64,
    pub created_at: String,
}

pub fn process_to_display(process_name: &str) -> Option<String> {
    let p = process_name.to_lowercase();
    let display = match p.as_str() {
        "code.exe" | "code-insiders.exe" | "codium.exe" => "VS Code",
        "devenv.exe" => "Visual Studio",
        "idea64.exe" | "idea.exe" => "IntelliJ IDEA",
        "pycharm64.exe" | "pycharm.exe" => "PyCharm",
        "goland64.exe" | "goland.exe" => "GoLand",
        "chrome.exe" => "Google Chrome",
        "msedge.exe" => "Microsoft Edge",
        "firefox.exe" => "Firefox",
        "discord.exe" => "Discord",
        "chatgpt.exe" => "ChatGPT",
        "chatgpt classic.exe" => "ChatGPT Classic",
        "slack.exe" => "Slack",
        "spotify.exe" => "Spotify",
        "notion.exe" => "Notion",
        "figma.exe" => "Figma",
        "excel.exe" => "Excel",
        "winword.exe" => "Word",
        "powerpnt.exe" => "PowerPoint",
        "onenote.exe" => "OneNote",
        "obs64.exe" | "obs32.exe" => "OBS Studio",
        "teams.exe" | "ms-teams.exe" => "Microsoft Teams",
        "zoom.exe" => "Zoom",
        "explorer.exe" => "Explorer",
        "notepad.exe" => "Notepad",
        "terminal.exe" | "windowsterminal.exe" | "wt.exe" => "Terminal",
        "cmd.exe" => "Command Prompt",
        "powershell.exe" | "pwsh.exe" => "PowerShell",
        "rustrover.exe" => "RustRover",
        "sublime_text.exe" => "Sublime Text",
        _ => return None,
    };
    Some(display.to_string())
}

/// Return only an allowlisted service brand found in a browser window title.
/// The source title is deliberately never persisted because it can contain page content.
pub fn extract_service_name(process_name: &str, title: &str) -> Option<&'static str> {
    let process = process_name.to_ascii_lowercase();
    if !["chrome.exe", "msedge.exe", "firefox.exe"].contains(&process.as_str()) {
        return None;
    }
    let title = title.to_lowercase();
    let services: &[(&[&str], &str)] = &[
        (&["youtube"], "YouTube"),
        (&["google", "google search", "google 検索"], "Google"),
        (&["stack overflow"], "Stack Overflow"),
        (&["github"], "GitHub"),
        (&["reddit"], "Reddit"),
        (&["wikipedia"], "Wikipedia"),
        (&["twitch"], "Twitch"),
        (&["netflix"], "Netflix"),
        (&["discord"], "Discord"),
        (&["chatgpt"], "ChatGPT"),
        (&["linkedin"], "LinkedIn"),
        (&["instagram"], "Instagram"),
        (&["facebook"], "Facebook"),
        (&["tiktok"], "TikTok"),
        (&["x.com"], "X"),
    ];
    services.iter().find_map(|(brands, service)| {
        brands
            .iter()
            .any(|brand| title_has_brand_segment(&title, brand))
            .then_some(*service)
    })
}

fn title_has_brand_segment(title: &str, brand: &str) -> bool {
    let segmented_title = title
        .replace(" - ", "|")
        .replace(" – ", "|")
        .replace(" — ", "|")
        .replace(" · ", "|");
    segmented_title
        .split('|')
        .any(|segment| segment.trim() == brand)
}

impl Storage {
    pub fn create_event_from_window(
        &self,
        session_id: &str,
        window: &WindowInfo,
        start_time_iso: Option<&str>,
        detected_service: Option<String>,
    ) -> StorageResult<Event> {
        let id = Uuid::new_v4().to_string();
        let start_time = start_time_iso
            .map(|s| s.to_string())
            .unwrap_or_else(|| Utc::now().to_rfc3339());
        let now_iso = Utc::now().to_rfc3339();
        let application = if window.process_name.is_empty() {
            "Unknown".into()
        } else {
            window.process_name.clone()
        };
        let display = process_to_display(&application);
        let service = detected_service;
        let event = Event {
            id: id.clone(),
            session_id: session_id.to_string(),
            start_time: start_time.clone(),
            end_time: None,
            source: "native".into(),
            application,
            application_display: display,
            service,
            window_title: None,
            process_id: Some(window.process_id as i64),
            duration_seconds: 0,
            created_at: now_iso,
        };
        self.exec_tx(|conn| {
            let active: bool = conn.query_row("SELECT EXISTS(SELECT 1 FROM sessions WHERE id=?1 AND status='active')",params![session_id],|r|r.get(0))?;
            if !active { return Err(rusqlite::Error::InvalidQuery); }
            conn.execute(
                "INSERT INTO events
                 (id, session_id, start_time, end_time, source, application, application_display,
                  service, window_title, process_id, duration_seconds, created_at)
                 VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12)",
                params![
                    event.id,
                    event.session_id,
                    event.start_time,
                    event.end_time,
                    event.source,
                    event.application,
                    event.application_display,
                    event.service,
                    event.window_title,
                    event.process_id,
                    event.duration_seconds,
                    event.created_at,
                ],
            )?;
            Ok(())
        })?;
        Ok(event)
    }

    pub fn finalize_event(&self, event_id: &str, end_time_iso: &str) -> StorageResult<i64> {
        let parsed_end = DateTime::parse_from_rfc3339(end_time_iso)
            .map_err(|_| StorageError::Message("invalid end_time iso".into()))?
            .with_timezone(&Utc);
        let (session_id, start_time_str, existing_end_time, existing_duration) = {
            let conn = self.conn.lock().map_err(|_| StorageError::Message("mutex poison".into()))?;
            let (sid, st, end, duration): (String, String, Option<String>, i64) = conn.query_row(
                "SELECT session_id, start_time, end_time, duration_seconds FROM events WHERE id=?1",
                params![event_id],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
            )?;
            (sid, st, end, duration)
        };
        if existing_end_time.is_some() {
            return Ok(existing_duration);
        }
        let start_parsed = DateTime::parse_from_rfc3339(&start_time_str)
            .map_err(|_| StorageError::Message("invalid start_time iso".into()))?
            .with_timezone(&Utc);
        let duration = (parsed_end - start_parsed).num_seconds().max(0);
        self.exec_tx(|conn| {
            conn.execute(
                "UPDATE events SET end_time=?2, duration_seconds=?3 WHERE id=?1",
                params![event_id, end_time_iso, duration],
            )?;
            Ok(())
        })?;
        // Finalizeしたイベントが短い(180秒未満)場合は、マージを試みる
        self.try_merge_short_event(event_id, &session_id, duration)?;
        Ok(duration)
    }

    fn try_merge_short_event(
        &self,
        event_id: &str,
        session_id: &str,
        duration_secs: i64,
    ) -> StorageResult<()> {
        if duration_secs >= 180 {
            return Ok(());
        }
        let conn = self.conn.lock().map_err(|_| StorageError::Message("mutex poison".into()))?;
        // 直前の同じapplicationのイベントを取得
        let current: (
            String,
            Option<String>,
            String,
            String,
            Option<String>,
            Option<String>,
            Option<String>,
        ) = conn.query_row(
            "SELECT application, application_display, start_time, id, end_time, window_title, service
             FROM events WHERE id=?1",
            params![event_id],
            |row| {
                Ok((
                    row.get(0)?,
                    row.get(1)?,
                    row.get(2)?,
                    row.get(3)?,
                    row.get(4)?,
                    row.get(5)?,
                    row.get(6)?,
                ))
            },
        )?;
        // Without retaining page or document titles, only merge browser events when
        // the allowlisted service name provides a privacy-safe grouping key.
        if current.6.is_none() {
            return Ok(());
        }
        let mut stmt = conn.prepare(
            "SELECT events.id, events.start_time, events.end_time, events.duration_seconds, events.window_title, events.service
             FROM events
             WHERE events.session_id=?1 AND events.id != ?4 AND events.application=?2 AND events.start_time <= ?3
                   AND events.window_title IS ?5 AND events.service IS ?6 AND events.end_time IS NOT NULL
                   AND NOT EXISTS (
                     SELECT 1 FROM events AS intervening
                     WHERE intervening.session_id=?1
                       AND intervening.id != ?4
                       AND intervening.start_time > events.start_time
                       AND intervening.start_time < ?3
                   )
             ORDER BY events.start_time DESC
             LIMIT 1",
        )?;
        let prev = stmt.query_row(
            params![session_id, current.0, current.2, event_id, current.5, current.6],
            |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, Option<String>>(2)?,
                    row.get::<_, i64>(3)?,
                    row.get::<_, Option<String>>(4)?,
                    row.get::<_, Option<String>>(5)?,
                ))
            },
        ).ok();
        drop(stmt);
        if let Some((prev_id, _prev_start, prev_end, prev_dur, _prev_title, _prev_svc)) = prev {
            if prev_end.as_deref().is_none() {
                return Ok(());
            }
            // Merge only across a small polling gap with no intervening event; do not count the gap as active usage.
            let prev_end_dt = DateTime::parse_from_rfc3339(prev_end.as_deref().unwrap())
                .map(|d| d.with_timezone(&Utc).naive_utc())
                .ok();
            let curr_start_dt = DateTime::parse_from_rfc3339(&current.2)
                .map(|d| d.with_timezone(&Utc).naive_utc())
                .ok();
            if let (Some(pe), Some(cs)) = (prev_end_dt, curr_start_dt) {
                let gap = (cs - pe).num_seconds();
                if (0..=5).contains(&gap) {
                    // current を prev にマージ（prevを延長してcurrentを削除）
                    let merged_duration = prev_dur + duration_secs;
                    let merged_end = current.4.clone();
                    drop(conn);
                    self.exec_tx(|conn| {
                        conn.execute(
                            "UPDATE events SET end_time=?2, duration_seconds=?3 WHERE id=?1",
                            params![prev_id, merged_end, merged_duration],
                        )?;
                        conn.execute("DELETE FROM events WHERE id=?1", params![event_id])?;
                        Ok(())
                    })?;
                }
            }
        }
        Ok(())
    }

    pub fn finalize_all_open_events_for_session(&self, session_id: &str) -> StorageResult<()> {
        let ids: Vec<String> = {
            let conn = self.conn.lock().map_err(|_| StorageError::Message("mutex poison".into()))?;
            let mut stmt = conn.prepare(
                "SELECT id, start_time FROM events WHERE session_id=?1 AND end_time IS NULL ORDER BY start_time, id",
            )?;
            let rows = stmt.query_map(params![session_id], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
            })?;
            let mut out = Vec::new();
            for r in rows {
                let (id, _start) = r?;
                out.push(id);
            }
            out
        };
        let end = Utc::now().to_rfc3339();
        for id in ids {
            self.finalize_event(&id, &end)?;
        }
        Ok(())
    }

    /// Persist only an observed instant, never infer activity across a process restart.
    pub fn observe_event(&self, event_id: &str, at: &str) -> StorageResult<()> {
        self.exec_tx(|conn| {
            conn.execute("UPDATE events SET last_observed_at=?2 WHERE id=?1 AND end_time IS NULL", params![event_id,at])?;
            Ok(())
        })
    }

    /// Called once under the desktop instance lock, before starting the tracker.
    pub fn recover_interrupted_events(&self) -> StorageResult<usize> {
        self.exec_tx(|conn| {
            let rows: Vec<(String,String,Option<String>)> = {
                let mut stmt=conn.prepare("SELECT id,start_time,last_observed_at FROM events WHERE end_time IS NULL")?;
                let rows=stmt.query_map([],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?)))?;
                rows.collect::<Result<_,_>>()?
            };
            let now=Utc::now();
            for (id,start,observed) in &rows {
                let start=DateTime::parse_from_rfc3339(start).map_err(|e|rusqlite::Error::FromSqlConversionFailure(0,rusqlite::types::Type::Text,Box::new(e)))?.with_timezone(&Utc);
                let end=observed.as_deref().and_then(|t|DateTime::parse_from_rfc3339(t).ok()).map(|t|t.with_timezone(&Utc))
                    .filter(|t|*t>=start && *t<=now).unwrap_or(start);
                conn.execute("UPDATE events SET end_time=?2,duration_seconds=?3 WHERE id=?1 AND end_time IS NULL",params![id,end.to_rfc3339(),(end-start).num_seconds().max(0)])?;
            }
            Ok(rows.len())
        })
    }

    pub fn get_events_for_session(&self, session_id: &str) -> StorageResult<Vec<Event>> {
        let conn = self.conn.lock().map_err(|_| StorageError::Message("mutex poison".into()))?;
        let mut stmt = conn.prepare(
            "SELECT id, session_id, start_time, end_time, source, application,
                    application_display, service, window_title, process_id,
                    duration_seconds, created_at
             FROM events WHERE session_id=?1 ORDER BY start_time ASC",
        )?;
        let rows = stmt.query_map(params![session_id], |row| {
            Ok(Event {
                id: row.get(0)?,
                session_id: row.get(1)?,
                start_time: row.get(2)?,
                end_time: row.get(3)?,
                source: row.get(4)?,
                application: row.get(5)?,
                application_display: row.get(6)?,
                service: row.get(7)?,
                window_title: row.get(8)?,
                process_id: row.get(9)?,
                duration_seconds: row.get(10)?,
                created_at: row.get(11)?,
            })
        })?;
        let mut out = Vec::new();
        for r in rows {
            out.push(r?);
        }
        Ok(out)
    }
}

#[cfg(test)]
mod interruption_tests {
    use super::*;
    use std::sync::Mutex;
    #[test]
    fn three_hour_record_survives_reopen_without_counting_six_hour_interruption() {
        let root=std::env::current_dir().unwrap().join("target/reliability-tests").join(uuid::Uuid::new_v4().to_string());
        std::fs::create_dir_all(&root).unwrap();
        let db=root.join("long-record.db");
        {
            let s=Storage::new(&db).unwrap();
            s.run_migrations().unwrap();
            s.conn.lock().unwrap().execute_batch("INSERT INTO sessions(id,purpose,start_time,status) VALUES('long','synthetic long record','2026-01-01T00:00:00Z','active');
              INSERT INTO events(id,session_id,start_time,source,application,duration_seconds,created_at) VALUES('long-event','long','2026-01-01T00:00:00Z','native','test.exe',0,'2026-01-01T00:00:00Z');").unwrap();
            s.observe_event("long-event","2026-01-01T03:00:00Z").unwrap();
        }
        let s=Storage::new(&db).unwrap();
        s.run_migrations().unwrap();
        assert_eq!(s.recover_interrupted_events().unwrap(),1);
        let events=s.get_events_for_session("long").unwrap();
        assert_eq!(events[0].duration_seconds,10800);
        assert_eq!(events[0].end_time.as_deref(),Some("2026-01-01T03:00:00+00:00"));
        assert_eq!(s.finalize_event("long-event","2026-01-01T09:00:00Z").unwrap(),10800);
        assert_eq!(s.recover_interrupted_events().unwrap(),0);
        assert!(s.get_active_session().unwrap().is_some());
        assert!(s.integrity_check().unwrap());
    }

    #[test]
    fn resumed_same_service_does_not_merge_across_a_long_unobserved_gap() {
        let s=Storage{conn:Mutex::new(rusqlite::Connection::open_in_memory().unwrap()),db_path:Default::default()};
        s.run_migrations().unwrap();
        s.conn.lock().unwrap().execute_batch("INSERT INTO sessions(id,purpose,start_time,status) VALUES('gap','synthetic gap','2026-01-01T00:00:00Z','active');
          INSERT INTO events(id,session_id,start_time,end_time,source,application,service,duration_seconds,created_at) VALUES
          ('before','gap','2026-01-01T00:00:00Z','2026-01-01T03:00:00Z','native','msedge.exe','YouTube',10800,'2026-01-01T00:00:00Z'),
          ('after','gap','2026-01-01T09:00:00Z',NULL,'native','msedge.exe','YouTube',0,'2026-01-01T09:00:00Z');").unwrap();
        assert_eq!(s.finalize_event("after","2026-01-01T09:01:00Z").unwrap(),60);
        let events=s.get_events_for_session("gap").unwrap();
        assert_eq!(events.len(),2);
        assert_eq!(events.iter().map(|e|e.duration_seconds).sum::<i64>(),10860);
        assert_eq!(events[0].end_time.as_deref(),Some("2026-01-01T03:00:00Z"));
        assert_eq!(events[1].start_time,"2026-01-01T09:00:00Z");
        assert!(s.integrity_check().unwrap());
    }

    #[test]
    fn normal_stop_finalizes_last_event_and_retry_does_not_extend_it() {
        let s=Storage{conn:Mutex::new(rusqlite::Connection::open_in_memory().unwrap()),db_path:Default::default()};
        s.run_migrations().unwrap();
        let start=(Utc::now()-chrono::Duration::seconds(10)).to_rfc3339();
        s.conn.lock().unwrap().execute("INSERT INTO sessions(id,purpose,start_time,status) VALUES('test','test',?1,'active')",params![start]).unwrap();
        s.conn.lock().unwrap().execute("INSERT INTO events(id,session_id,start_time,source,application,duration_seconds,created_at) VALUES('last','test',?1,'native','test.exe',0,?1)",params![start]).unwrap();
        s.finalize_all_open_events_for_session("test").unwrap();
        let completed=s.complete_session("test").unwrap();
        let before=s.get_events_for_session("test").unwrap();
        assert_eq!(before.len(),1);
        assert!(before[0].end_time.is_some());
        assert!(before[0].duration_seconds>=10);
        s.finalize_all_open_events_for_session("test").unwrap();
        let retried=s.complete_session("test").unwrap();
        let after=s.get_events_for_session("test").unwrap();
        assert_eq!(after[0].end_time,before[0].end_time);
        assert_eq!(after[0].duration_seconds,before[0].duration_seconds);
        assert_eq!(retried.end_time,completed.end_time);
        assert_eq!(retried.status,"completed");
        assert!(s.get_active_session().unwrap().is_none());
    }

    #[test]
    fn stop_reports_finalization_failure_without_completing_session() {
        let s=Storage{conn:Mutex::new(rusqlite::Connection::open_in_memory().unwrap()),db_path:Default::default()};
        s.run_migrations().unwrap();
        s.conn.lock().unwrap().execute_batch("INSERT INTO sessions(id,purpose,start_time,status) VALUES('test','test','2026-01-01T00:00:00Z','active');
          INSERT INTO events(id,session_id,start_time,source,application,duration_seconds,created_at) VALUES('last','test','2026-01-01T00:00:00Z','native','test.exe',0,'2026-01-01T00:00:00Z');
          CREATE TRIGGER fail_event_stop BEFORE UPDATE OF end_time ON events BEGIN SELECT RAISE(ABORT,'simulated write failure'); END;").unwrap();
        assert!(s.finalize_all_open_events_for_session("test").is_err());
        assert!(s.get_events_for_session("test").unwrap()[0].end_time.is_none());
        assert!(s.get_active_session().unwrap().is_some());
        s.conn.lock().unwrap().execute_batch("DROP TRIGGER fail_event_stop;").unwrap();
        s.finalize_all_open_events_for_session("test").unwrap();
        assert_eq!(s.complete_session("test").unwrap().status,"completed");
        assert!(s.get_events_for_session("test").unwrap()[0].end_time.is_some());
    }

    #[test]
    fn partial_stop_failure_can_retry_without_extending_already_closed_event() {
        let s=Storage{conn:Mutex::new(rusqlite::Connection::open_in_memory().unwrap()),db_path:Default::default()};
        s.run_migrations().unwrap();
        s.conn.lock().unwrap().execute_batch("INSERT INTO sessions(id,purpose,start_time,status) VALUES('test','test','2026-01-01T00:00:00Z','active');
          INSERT INTO events(id,session_id,start_time,source,application,duration_seconds,created_at) VALUES
          ('first','test','2026-01-01T00:00:00Z','native','test.exe',0,'2026-01-01T00:00:00Z'),
          ('last','test','2026-01-01T00:01:00Z','native','other.exe',0,'2026-01-01T00:01:00Z');
          CREATE TRIGGER fail_second_stop BEFORE UPDATE OF end_time ON events WHEN OLD.id='last' BEGIN SELECT RAISE(ABORT,'simulated second write failure'); END;").unwrap();
        assert!(s.finalize_all_open_events_for_session("test").is_err());
        let before=s.get_events_for_session("test").unwrap();
        assert!(before[0].end_time.is_some());
        assert!(before[1].end_time.is_none());
        assert!(s.get_active_session().unwrap().is_some());
        s.conn.lock().unwrap().execute_batch("DROP TRIGGER fail_second_stop;").unwrap();
        s.finalize_all_open_events_for_session("test").unwrap();
        let after=s.get_events_for_session("test").unwrap();
        assert_eq!(after[0].end_time,before[0].end_time);
        assert_eq!(after[0].duration_seconds,before[0].duration_seconds);
        assert!(after.iter().all(|e|e.end_time.is_some()));
        assert_eq!(s.complete_session("test").unwrap().status,"completed");
        assert!(s.integrity_check().unwrap());
    }
    #[test]
    fn recovery_uses_observation_not_restart_time_and_preserves_session() {
        let s=Storage{conn:Mutex::new(rusqlite::Connection::open_in_memory().unwrap()),db_path:Default::default()};
        s.run_migrations().unwrap();
        s.conn.lock().unwrap().execute_batch("INSERT INTO sessions(id,purpose,start_time,status) VALUES('test','test','2026-01-01T00:00:00Z','active');
          INSERT INTO events(id,session_id,start_time,source,application,duration_seconds,created_at) VALUES
          ('observed','test','2026-01-01T00:00:00Z','native','test.exe',0,'2026-01-01T00:00:00Z'),
          ('legacy','test','2026-01-01T00:00:00Z','native','test.exe',0,'2026-01-01T00:00:00Z');").unwrap();
        s.observe_event("observed","2026-01-01T00:00:10Z").unwrap();
        assert_eq!(s.recover_interrupted_events().unwrap(),2);
        let events=s.get_events_for_session("test").unwrap();
        assert_eq!(events.iter().find(|e|e.id=="observed").unwrap().duration_seconds,10);
        assert_eq!(events.iter().find(|e|e.id=="legacy").unwrap().duration_seconds,0);
        assert_eq!(s.get_active_session().unwrap().unwrap().id,"test");
        assert_eq!(s.recover_interrupted_events().unwrap(),0);
        s.observe_event("observed","2026-01-01T01:00:00Z").unwrap();
        assert_eq!(s.finalize_event("observed","2026-01-01T01:00:00Z").unwrap(),10);
        s.finalize_all_open_events_for_session("test").unwrap();
        assert_eq!(s.get_events_for_session("test").unwrap().iter().map(|e|e.duration_seconds).sum::<i64>(),10);
        assert!(s.integrity_check().unwrap());
    }
}
