use std::{sync::Arc, thread, time::Duration};

use chrono::{DateTime, Utc};

use crate::{
    models::event::extract_service_name,
    storage::Storage,
    window::get_active_window,
};

struct TrackedEvent {
    session_id: String,
    event_id: String,
    process_id: u32,
    process_name: String,
    window_title: String,
    last_observed_at: DateTime<Utc>,
}

/// Poll the active window while a session is running and persist window changes.
pub fn run(storage: Arc<Storage>) {
    let mut tracked: Option<TrackedEvent> = None;
    let mut previous_poll_at: Option<DateTime<Utc>> = None;
    let mut display_interruptions = crate::display_power::snapshot().interruptions;

    loop {
        let now = Utc::now();
        let now_iso = now.to_rfc3339();
        let display = crate::display_power::snapshot();
        close_at_display_break(&storage, &mut tracked, previous_poll_at, display, display_interruptions);
        display_interruptions = display.interruptions;

        // A long gap between polls usually means the computer was asleep or suspended.
        // End the previous event at its last observed time so sleep is not counted as work.
        if let Some(previous_poll) = previous_poll_at {
            if (now - previous_poll).num_milliseconds() > 1500 {
                finalize_tracked_event(&storage, tracked.take(), &previous_poll.to_rfc3339());
            }
        }

        let session = match storage.get_active_session() {
            Ok(session) => session,
            Err(error) => {
                eprintln!("Failed to read active session: {error}");
                None
            }
        };
        // Do not inspect another app's title unless a recording session exists.
        // then() is lazy: idle and failed session reads never call the Windows API.
        let window = (session.is_some() && display.observable).then(get_active_window).flatten().filter(|window| {
            !window.process_name.to_lowercase().contains("offtracker")
        });

        let same_activity = match (&tracked, &session, &window) {
            (Some(previous), Some(session), Some(window)) => {
                previous.session_id == session.id
                    && previous.process_id == window.process_id
                    && previous.process_name == window.process_name
                    && previous.window_title == window.title
            }
            _ => false,
        };

        if !same_activity {
            finalize_tracked_event(&storage, tracked.take(), &now_iso);

            if let (Some(session), Some(window)) = (session, window) {
                let service =
                    extract_service_name(&window.process_name, &window.title).map(str::to_string);
                match storage.create_event_from_window(
                    &session.id,
                    &window,
                    Some(&now_iso),
                    service,
                ) {
                    Ok(event) => {
                        tracked = Some(TrackedEvent {
                            session_id: session.id,
                            event_id: event.id,
                            process_id: window.process_id,
                            process_name: window.process_name,
                            window_title: window.title,
                            last_observed_at: now,
                        });
                        if let Some(event)=&tracked {
                            let _=storage.observe_event(&event.event_id,&now_iso);
                        }
                    }
                    Err(error) => eprintln!("Failed to record active window: {error}"),
                }
            }
        }

        if let Some(event)=tracked.as_mut() {
            if (now-event.last_observed_at).num_milliseconds()>=1000 {
                if let Err(error)=storage.observe_event(&event.event_id,&now_iso) {
                    eprintln!("Failed to persist observation: {error}");
                } else {event.last_observed_at=now;}
            }
        }

        previous_poll_at = Some(now);
        thread::sleep(Duration::from_millis(500));
    }
}

fn close_at_display_break(
    storage: &Storage, tracked: &mut Option<TrackedEvent>, previous_poll: Option<DateTime<Utc>>,
    display: crate::display_power::Snapshot, previous_interruptions: u64,
) {
    // Modern Standby can keep polling alive. Screen-off is conservatively
    // unobserved time, including background work; it is not a sleep classifier.
    if !display.observable || display.interruptions != previous_interruptions {
        if let Some(previous_poll) = previous_poll {
            finalize_tracked_event(storage, tracked.take(), &previous_poll.to_rfc3339());
        }
    }
}

fn finalize_tracked_event(storage: &Storage, tracked: Option<TrackedEvent>, end_time: &str) {
    if let Some(event) = tracked {
        if let Err(error) = storage.finalize_event(&event.event_id, end_time) {
            eprintln!("Failed to finalize tracked event: {error}");
        }
    }
}

#[cfg(test)]
mod power_tests {
    use super::*;
    use std::sync::Mutex;
    fn fixture() -> (Storage, Option<TrackedEvent>, DateTime<Utc>) {
        let s=Storage{conn:Mutex::new(rusqlite::Connection::open_in_memory().unwrap()),db_path:Default::default()};
        s.run_migrations().unwrap();
        s.conn.lock().unwrap().execute_batch("INSERT INTO sessions(id,purpose,start_time,status) VALUES('power','synthetic','2026-01-01T00:00:00Z','active');
          INSERT INTO events(id,session_id,start_time,source,application,duration_seconds,created_at) VALUES('before','power','2026-01-01T00:00:00Z','native','test.exe',0,'2026-01-01T00:00:00Z');").unwrap();
        let at=DateTime::parse_from_rfc3339("2026-01-01T00:00:10Z").unwrap().with_timezone(&Utc);
        let event=TrackedEvent{session_id:"power".into(),event_id:"before".into(),process_id:1,process_name:"test.exe".into(),window_title:String::new(),last_observed_at:at};
        (s,Some(event),at)
    }
    #[test]
    fn screen_off_closes_at_previous_observation_and_repeated_off_does_not_extend() {
        let (s,mut tracked,at)=fixture();
        let off=crate::display_power::Snapshot{observable:false,interruptions:1};
        close_at_display_break(&s,&mut tracked,Some(at),off,0);
        assert!(tracked.is_none());
        close_at_display_break(&s,&mut tracked,Some(at+chrono::Duration::hours(3)),off,1);
        assert_eq!(s.get_events_for_session("power").unwrap()[0].duration_seconds,10);
    }
    #[test]
    fn off_on_between_polls_closes_old_event_but_normal_on_keeps_it() {
        let (s,mut tracked,at)=fixture();
        close_at_display_break(&s,&mut tracked,Some(at),crate::display_power::Snapshot{observable:true,interruptions:0},0);
        assert!(tracked.is_some());
        close_at_display_break(&s,&mut tracked,Some(at),crate::display_power::Snapshot{observable:true,interruptions:1},0);
        assert!(tracked.is_none());
        assert_eq!(s.get_events_for_session("power").unwrap()[0].duration_seconds,10);
    }
}
