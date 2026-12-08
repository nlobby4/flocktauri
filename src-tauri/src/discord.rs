// Discord Rich Presence. The page reports what the user is doing through the `discord_status`
// command; one worker thread owns the Discord pipe so a slow or missing Discord never blocks the UI.

use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::time::Duration;

use discord_rich_presence::{activity, DiscordIpc, DiscordIpcClient};
use serde::Deserialize;

const APP_ID: &str = "1578961542743859222";
// How often the status is re-sent, which is also how a closed or restarted Discord is picked up.
const RESEND_EVERY: Duration = Duration::from_secs(30);

#[derive(Deserialize)]
pub struct Status {
    details: String,
    state: Option<String>,
    start: i64, // unix seconds
    url: Option<String>, // public rooms only: the "Join room" button
}

pub struct Discord(Sender<Option<Status>>);

pub fn start() -> Discord {
    let (tx, rx) = mpsc::channel();
    // If the thread can't be spawned the receiver is dropped and sends are ignored.
    let _ = std::thread::Builder::new()
        .name("discord-presence".into())
        .spawn(move || worker(rx));
    Discord(tx)
}

#[tauri::command]
pub fn discord_status(status: Option<Status>, discord: tauri::State<'_, Discord>) {
    let _ = discord.0.send(status);
}

fn worker(rx: Receiver<Option<Status>>) {
    let mut wanted: Option<Status> = None;
    let mut client: Option<DiscordIpcClient> = None;
    loop {
        match rx.recv_timeout(RESEND_EVERY) {
            // Only the newest queued status matters.
            Ok(status) => wanted = rx.try_iter().last().unwrap_or(status),
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => return,
        }
        match &wanted {
            // On any error the client stays dropped, so the next round reconnects.
            Some(status) => client = show(client.take(), status),
            None => {
                if let Some(mut c) = client.take() {
                    if c.clear_activity().is_ok() {
                        let _ = c.recv();
                    }
                }
            }
        }
    }
}

/// Sends the status, connecting first if needed. Returns the client only if it still works.
fn show(client: Option<DiscordIpcClient>, status: &Status) -> Option<DiscordIpcClient> {
    let mut client = match client {
        Some(client) => client,
        None => {
            let mut client = DiscordIpcClient::new(APP_ID);
            client.connect().ok()?;
            client
        }
    };

    let mut presence = activity::Activity::new()
        // Discord takes milliseconds.
        .timestamps(activity::Timestamps::new().start(status.start.saturating_mul(1000)))
        .assets(activity::Assets::new().large_image("fm").large_text("flockmoD"));
    if let Some(details) = clamp(&status.details) {
        presence = presence.details(details);
    }
    if let Some(state) = status.state.as_deref().and_then(clamp) {
        presence = presence.state(state);
    }

    if let Some(url) = status.url.as_deref().filter(|url| is_room_link(url)) {
        presence = presence.buttons(vec![activity::Button::new("Join room", url)]);
    }

    client.set_activity(presence).ok()?;
    client.recv().ok()?;
    Some(client)
}

/// The button may only point at a FlockMod room; Discord allows 512 characters.
fn is_room_link(url: &str) -> bool {
    url.strip_prefix("https://flockmod.com/r/").is_some_and(|room| !room.is_empty()) && url.len() <= 512
}

/// Discord rejects text fields outside 2..=128 characters: long text is cut, short text is left out.
fn clamp(text: &str) -> Option<String> {
    let clamped: String = text.chars().take(128).collect();
    (clamped.chars().count() >= 2).then_some(clamped)
}

#[cfg(test)]
mod tests {
    use super::{clamp, is_room_link};

    #[test]
    fn button_only_links_to_a_flockmod_room() {
        assert!(is_room_link("https://flockmod.com/r/lounge"));
        assert!(!is_room_link("https://flockmod.com/r/"));
        assert!(!is_room_link("https://example.com/r/lounge"));
        assert!(!is_room_link(&format!("https://flockmod.com/r/{}", "a".repeat(512))));
    }

    #[test]
    fn too_short_text_is_left_out() {
        assert_eq!(clamp(""), None);
        assert_eq!(clamp("a"), None);
        assert_eq!(clamp("é"), None); // two bytes, one character
    }

    #[test]
    fn text_within_limits_is_unchanged() {
        assert_eq!(clamp("ab").as_deref(), Some("ab"));
        let longest = "é".repeat(128);
        assert_eq!(clamp(&longest), Some(longest.clone()));
    }

    #[test]
    fn long_text_is_cut_by_characters() {
        assert_eq!(clamp(&"é".repeat(129)), Some("é".repeat(128)));
    }
}
