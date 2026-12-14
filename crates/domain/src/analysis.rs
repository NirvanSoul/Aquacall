//! Speaker / role analysis contract (biblia §02 «Contrato de dominio propuesto»).
//!
//! Physical channel, speaker cluster and business role are three different
//! things and are never conflated: a `Speaker` may come from a physical
//! channel (stereo) or from a diarization cluster (mono), and its role is a
//! *proposal* until a person confirms it.

use crate::{TimeRange, intersect_ranges, total_len, union_ranges};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Role {
    Agent,
    Customer,
    Other,
    Unknown,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AudioMode {
    Mono,
    DualChannelCandidate,
    DualMonoOrMixed,
    Ambiguous,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Confidence {
    High,
    Medium,
    Low,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum EvidenceKind {
    SourceProfile,
    Greeting,
    Manual,
    Context,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Evidence {
    pub kind: EvidenceKind,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub range: Option<TimeRange>,
    pub reason: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Speaker {
    pub id: String,
    /// Human label shown in the UI («Canal izquierdo», «Hablante S0»…).
    pub label: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub physical_channel: Option<u8>,
    pub proposed_role: Role,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub confirmed_role: Option<Role>,
    pub confidence: Confidence,
    pub evidence: Vec<Evidence>,
}

impl Speaker {
    /// Role to display: confirmed if any, otherwise `Unknown`.
    /// A proposal is never shown as if it were certain.
    pub fn effective_role(&self) -> Role {
        self.confirmed_role.unwrap_or(Role::Unknown)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TurnSource {
    Vad,
    Diarization,
    Manual,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Turn {
    pub start_ms: u64,
    pub end_ms: u64,
    pub speaker_id: String,
    pub source: TurnSource,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub role_override: Option<Role>,
}

impl Turn {
    pub fn range(&self) -> TimeRange {
        TimeRange::new(self.start_ms, self.end_ms)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AnalysisStatus {
    Pending,
    Processing,
    NeedsReview,
    Confirmed,
    Failed,
    /// Automatic analysis is not available (e.g. diarization worker missing):
    /// playback and manual labelling still work.
    AnalysisUnavailable,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Analysis {
    pub schema_version: u32,
    pub id: String,
    pub recording_id: String,
    pub recording_fingerprint: String,
    pub duration_ms: u64,
    pub original_sample_rate_hz: u32,
    pub channel_count: u16,
    pub mode: AudioMode,
    pub status: AnalysisStatus,
    pub speakers: Vec<Speaker>,
    pub turns: Vec<Turn>,
    pub model_versions: std::collections::BTreeMap<String, String>,
    pub config_version: String,
    /// Revision of the role assignment, incremented by every confirmation/edit.
    pub roles_revision: u32,
    /// Plain-language notes shown to the reviewer (limitations, warnings).
    pub notes: Vec<String>,
}

impl Analysis {
    fn role_of_turn(&self, t: &Turn) -> Role {
        if let Some(r) = t.role_override {
            return r;
        }
        self.speakers
            .iter()
            .find(|s| s.id == t.speaker_id)
            .map(Speaker::effective_role)
            .unwrap_or(Role::Unknown)
    }

    /// Union of turn ranges attributed to a role (confirmed roles only).
    pub fn ranges_for_role(&self, role: Role) -> Vec<TimeRange> {
        union_ranges(
            self.turns
                .iter()
                .filter(|t| self.role_of_turn(t) == role)
                .map(Turn::range)
                .collect(),
        )
    }

    /// True when every speaker that has turns has a confirmed role.
    pub fn roles_resolved(&self) -> bool {
        self.speakers
            .iter()
            .filter(|s| self.turns.iter().any(|t| t.speaker_id == s.id))
            .all(|s| s.confirmed_role.is_some())
    }

    /// Objective talk-time metrics (biblia §02 «Métricas (no juicios)»).
    pub fn talk_metrics(&self) -> TalkMetrics {
        let agent = self.ranges_for_role(Role::Agent);
        let customer = self.ranges_for_role(Role::Customer);
        let overlap = intersect_ranges(&agent, &customer);
        let any_known = union_ranges(agent.iter().chain(customer.iter()).copied().collect());
        let a = total_len(&agent);
        let c = total_len(&customer);
        let o = total_len(&overlap);
        let speech = total_len(&any_known);
        let wait = customer_wait(&agent, &customer);
        TalkMetrics {
            duration_ms: self.duration_ms,
            agent_ms: a,
            customer_ms: c,
            overlap_ms: o,
            no_attributed_speech_ms: self.duration_ms.saturating_sub(speech),
            customer_wait_ms: total_len(&wait),
            customer_wait_count: wait.len() as u32,
            basis: if self.roles_resolved() {
                "confirmed"
            } else {
                "provisional"
            }
            .into(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TalkMetrics {
    pub duration_ms: u64,
    /// |A|: union of agent turns.
    pub agent_ms: u64,
    /// |C|: union of customer turns.
    pub customer_ms: u64,
    /// |A ∩ C|.
    pub overlap_ms: u64,
    /// duration − |A ∪ C| (not necessarily acoustic silence).
    pub no_attributed_speech_ms: u64,
    /// Customer waiting time: see [`customer_wait`]. Absent in older snapshots.
    #[serde(default)]
    pub customer_wait_ms: u64,
    /// Number of waiting stretches.
    #[serde(default)]
    pub customer_wait_count: u32,
    pub basis: String,
}

/// Grace period: the first seconds of each silence are normal pauses, not waiting.
pub const WAIT_GRACE_MS: u64 = 3_000;

/// Customer waiting stretches. Silence means NOBODY speaks (neither agent nor
/// customer: the agent is obviously quiet while the customer talks). Within
/// the call — from the end of the agent's first speech to the start of their
/// last one — every silence longer than `WAIT_GRACE_MS` counts as waiting
/// from its 3rd second until someone speaks again. Before the agent's first
/// word (ringing) and after their last one (hang-up) nothing counts.
/// `agent` and `customer` must be merged and sorted.
pub fn customer_wait(agent: &[TimeRange], customer: &[TimeRange]) -> Vec<TimeRange> {
    let (Some(first), Some(last)) = (agent.first(), agent.last()) else {
        return Vec::new();
    };
    let (from, to) = (first.end_ms, last.start_ms);
    let speech = union_ranges(agent.iter().chain(customer.iter()).copied().collect());
    let mut out = Vec::new();
    let mut cursor = from;
    let mut push = |s: u64, e: u64| {
        if e > s + WAIT_GRACE_MS {
            out.push(TimeRange {
                start_ms: s + WAIT_GRACE_MS,
                end_ms: e,
            });
        }
    };
    for r in &speech {
        if r.end_ms <= cursor {
            continue;
        }
        if r.start_ms >= to {
            break;
        }
        if r.start_ms > cursor {
            push(cursor, r.start_ms);
        }
        cursor = cursor.max(r.end_ms);
    }
    if to > cursor {
        push(cursor, to);
    }
    out
}

/// Validate a role-edit payload coming from the UI before it replaces the
/// stored speakers/turns.
pub fn validate_turns(
    turns: &[Turn],
    speakers: &[Speaker],
    duration_ms: u64,
) -> Result<(), String> {
    for (i, t) in turns.iter().enumerate() {
        if t.start_ms >= t.end_ms {
            return Err(format!("Turno {i}: el inicio debe ser anterior al fin"));
        }
        if t.end_ms > duration_ms {
            return Err(format!("Turno {i}: supera la duración de la grabación"));
        }
        if !speakers.iter().any(|s| s.id == t.speaker_id) {
            return Err(format!("Turno {i}: hablante desconocido"));
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tr(s: u64, e: u64) -> TimeRange {
        TimeRange {
            start_ms: s,
            end_ms: e,
        }
    }

    #[test]
    fn customer_wait_only_counts_silence_of_both_beyond_three_seconds() {
        let agent = [
            tr(0, 5_000),
            tr(20_000, 21_000),
            tr(30_000, 31_000),
            tr(34_000, 35_000),
        ];
        // The customer talks 6–15 s: the agent is quiet but that is not waiting.
        let customer = [tr(6_000, 15_000)];
        let w = customer_wait(&agent, &customer);
        // 5–6 s: 1 s silence (no). 15–20 s: 5 s silence → 2 s. 21–30 s: 9 s → 6 s.
        // 31–34 s: exactly 3 s → nothing.
        assert_eq!(w, vec![tr(18_000, 20_000), tr(24_000, 30_000)]);
        assert_eq!(w.iter().map(|r| r.end_ms - r.start_ms).sum::<u64>(), 8_000);
    }

    #[test]
    fn customer_wait_ignores_customer_speech_and_call_edges() {
        // Customer fills the whole agent gap: no waiting at all.
        let agent = [tr(0, 2_000), tr(20_000, 21_000)];
        assert!(customer_wait(&agent, &[tr(2_500, 19_500)]).is_empty());
        // Before the agent's first word and after their last: never waiting.
        assert!(customer_wait(&[], &[tr(0, 9_000)]).is_empty());
        assert!(customer_wait(&[tr(20_000, 21_000)], &[]).is_empty());
    }

    fn spk(id: &str, role: Option<Role>) -> Speaker {
        Speaker {
            id: id.into(),
            label: id.into(),
            physical_channel: None,
            proposed_role: Role::Unknown,
            confirmed_role: role,
            confidence: Confidence::Low,
            evidence: vec![],
        }
    }
    fn turn(s: u64, e: u64, id: &str) -> Turn {
        Turn {
            start_ms: s,
            end_ms: e,
            speaker_id: id.into(),
            source: TurnSource::Manual,
            role_override: None,
        }
    }

    fn analysis(speakers: Vec<Speaker>, turns: Vec<Turn>) -> Analysis {
        Analysis {
            schema_version: 1,
            id: "a".into(),
            recording_id: "r".into(),
            recording_fingerprint: "f".into(),
            duration_ms: 10_000,
            original_sample_rate_hz: 8000,
            channel_count: 1,
            mode: AudioMode::Mono,
            status: AnalysisStatus::NeedsReview,
            speakers,
            turns,
            model_versions: Default::default(),
            config_version: "test".into(),
            roles_revision: 0,
            notes: vec![],
        }
    }

    #[test]
    fn metrics_partition_with_overlap() {
        let a = analysis(
            vec![
                spk("S0", Some(Role::Agent)),
                spk("S1", Some(Role::Customer)),
            ],
            vec![
                turn(0, 4000, "S0"),
                turn(3000, 6000, "S1"),
                turn(8000, 9000, "S0"),
            ],
        );
        let m = a.talk_metrics();
        assert_eq!(m.agent_ms, 5000);
        assert_eq!(m.customer_ms, 3000);
        assert_eq!(m.overlap_ms, 1000);
        assert_eq!(m.no_attributed_speech_ms, 10_000 - 7000);
        assert_eq!(m.basis, "confirmed");
    }

    #[test]
    fn unconfirmed_roles_are_not_counted_as_agent() {
        let mut s = spk("S0", None);
        s.proposed_role = Role::Agent;
        let a = analysis(vec![s], vec![turn(0, 4000, "S0")]);
        assert!(!a.roles_resolved());
        assert_eq!(a.talk_metrics().agent_ms, 0);
    }

    #[test]
    fn turn_validation() {
        let sp = vec![spk("S0", None)];
        assert!(validate_turns(&[turn(0, 10, "S0")], &sp, 100).is_ok());
        assert!(validate_turns(&[turn(10, 10, "S0")], &sp, 100).is_err());
        assert!(validate_turns(&[turn(0, 101, "S0")], &sp, 100).is_err());
        assert!(validate_turns(&[turn(0, 10, "X")], &sp, 100).is_err());
    }
}
