//! R10: watchdog sidecar API di PC master. Sidecar mati (crash / dibunuh antivirus /
//! kehabisan memori) → dijalankan ulang otomatis; hidup tetapi tidak menjawab /health
//! terlalu lama (macet) → dimatikan & dijalankan ulang. Ada batas restart per jendela
//! waktu agar tidak berputar terus bila penyebabnya permanen (mis. port dipakai aplikasi lain).

use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

/// Interval pemeriksaan.
pub(crate) const TICK: Duration = Duration::from_secs(10);
/// Gagal /health berturut-turut (proses masih hidup) sebelum dianggap macet: 6 × 10 dtk.
/// Cukup longgar untuk backup VACUUM INTO / quick_check database besar.
pub(crate) const HUNG_FAILURES: u32 = 6;
pub(crate) const MAX_RESTARTS: usize = 5;
pub(crate) const RESTART_WINDOW: Duration = Duration::from_secs(10 * 60);

/// Dijeda saat restore/peran berubah agar watchdog tidak menjalankan sidecar di tengah proses.
static PAUSED: AtomicBool = AtomicBool::new(false);

pub(crate) fn set_paused(paused: bool) {
    PAUSED.store(paused, Ordering::SeqCst);
}

pub(crate) fn is_paused() -> bool {
    PAUSED.load(Ordering::SeqCst)
}

/// Tombol "Jalankan ulang layanan" → hitungan restart dimulai dari nol lagi.
static RESET_REQUESTED: AtomicBool = AtomicBool::new(false);

pub(crate) fn request_reset() {
    RESET_REQUESTED.store(true, Ordering::SeqCst);
}

pub(crate) fn take_reset_request() -> bool {
    RESET_REQUESTED.swap(false, Ordering::SeqCst)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Action {
    Nothing,
    /// Proses tidak ada / sudah keluar → jalankan.
    Respawn,
    /// Proses hidup tetapi macet → matikan lalu jalankan.
    RestartHung,
    /// Terlalu sering restart → berhenti mencoba (log sekali; tombol "Cek & Perbaiki" tetap bisa).
    GiveUp,
}

#[derive(Debug, Default)]
pub(crate) struct State {
    failures: u32,
    restarts: VecDeque<Instant>,
    gave_up: bool,
}

impl State {
    /// Konstruktor `const` agar bisa dipakai di `static` (supervisor tunnel #83).
    pub(crate) const fn new() -> Self {
        Self { failures: 0, restarts: VecDeque::new(), gave_up: false }
    }

    /// Reset manual (tombol "Jalankan ulang layanan" di Cek & Perbaiki Sistem).
    pub(crate) fn reset(&mut self) {
        self.failures = 0;
        self.restarts.clear();
        self.gave_up = false;
    }

    fn budget_ok(&mut self, now: Instant) -> bool {
        while let Some(first) = self.restarts.front() {
            if now.duration_since(*first) > RESTART_WINDOW {
                self.restarts.pop_front();
            } else {
                break;
            }
        }
        self.restarts.len() < MAX_RESTARTS
    }

    /// `should_run` = peran master & watchdog tidak dijeda.
    /// `child_alive`: None = tidak ada proses milik app; Some(false) = proses sudah keluar.
    pub(crate) fn decide(&mut self, should_run: bool, child_alive: Option<bool>, healthy: bool, now: Instant) -> Action {
        if !should_run {
            self.failures = 0;
            return Action::Nothing;
        }
        if healthy {
            self.failures = 0;
            self.gave_up = false;
            return Action::Nothing;
        }
        let wanted = match child_alive {
            Some(true) => {
                self.failures += 1;
                if self.failures < HUNG_FAILURES {
                    return Action::Nothing;
                }
                Action::RestartHung
            }
            _ => Action::Respawn,
        };
        if self.gave_up {
            return Action::Nothing;
        }
        if !self.budget_ok(now) {
            self.gave_up = true;
            return Action::GiveUp;
        }
        self.failures = 0;
        self.restarts.push_back(now);
        wanted
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn healthy_sidecar_is_left_alone() {
        let mut s = State::default();
        let now = Instant::now();
        assert_eq!(s.decide(true, Some(true), true, now), Action::Nothing);
    }

    #[test]
    fn exited_sidecar_is_respawned_immediately() {
        let mut s = State::default();
        assert_eq!(s.decide(true, Some(false), false, Instant::now()), Action::Respawn);
        assert_eq!(s.decide(true, None, false, Instant::now()), Action::Respawn);
    }

    #[test]
    fn slave_or_paused_never_spawns() {
        let mut s = State::default();
        assert_eq!(s.decide(false, None, false, Instant::now()), Action::Nothing);
        set_paused(true);
        assert!(is_paused());
        assert_eq!(s.decide(!is_paused(), None, false, Instant::now()), Action::Nothing);
        set_paused(false);
    }

    #[test]
    fn hung_sidecar_restarts_only_after_threshold() {
        let mut s = State::default();
        let now = Instant::now();
        for _ in 0..(HUNG_FAILURES - 1) {
            assert_eq!(s.decide(true, Some(true), false, now), Action::Nothing);
        }
        assert_eq!(s.decide(true, Some(true), false, now), Action::RestartHung);
        // Satu jawaban sehat mereset hitungan.
        assert_eq!(s.decide(true, Some(true), true, now), Action::Nothing);
        assert_eq!(s.decide(true, Some(true), false, now), Action::Nothing);
    }

    #[test]
    fn restart_loop_gives_up_then_recovers_after_window() {
        let mut s = State::default();
        let t0 = Instant::now();
        for _ in 0..MAX_RESTARTS {
            assert_eq!(s.decide(true, Some(false), false, t0), Action::Respawn);
        }
        assert_eq!(s.decide(true, Some(false), false, t0), Action::GiveUp);
        assert_eq!(s.decide(true, Some(false), false, t0), Action::Nothing);
        s.reset();
        assert_eq!(s.decide(true, Some(false), false, t0 + RESTART_WINDOW + Duration::from_secs(1)), Action::Respawn);
    }
}
