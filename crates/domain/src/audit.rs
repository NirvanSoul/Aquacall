//! Audits, annotations, versions and publish validation (biblia §05).

use crate::analysis::{Analysis, Role, Speaker, TalkMetrics};
use crate::scoring::{Answer, CriterionResult, ScoreResult, compute_score};
use crate::template::Template;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

pub const MAX_COMMENT_CHARS: usize = 2000;
pub const MAX_RECOMMENDATION_CHARS: usize = 1000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AnnotationKind {
    Range,
    Point,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AnnotationType {
    Positive,
    Error,
    Improvement,
    Neutral,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Annotation {
    pub annotation_id: String,
    pub kind: AnnotationKind,
    pub start_ms: u64,
    pub end_ms: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub role: Option<Role>,
    #[serde(rename = "type")]
    pub kind_of: AnnotationType,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub criterion_id: Option<String>,
    pub comment: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub recommendation: Option<String>,
    pub created_by: String,
    pub created_at: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub updated_at: Option<String>,
}

pub fn validate_annotation(
    a: &Annotation,
    duration_ms: u64,
    template: &Template,
) -> Result<(), String> {
    let id = &a.annotation_id;
    if a.start_ms > a.end_ms || a.end_ms > duration_ms {
        return Err(format!(
            "{id}: intervalo fuera de la grabación (0 ≤ inicio ≤ fin ≤ duración)"
        ));
    }
    match a.kind {
        AnnotationKind::Range if a.end_ms <= a.start_ms => {
            return Err(format!("{id}: un intervalo necesita fin > inicio"));
        }
        AnnotationKind::Point if a.end_ms != a.start_ms => {
            return Err(format!("{id}: un punto debe tener inicio = fin"));
        }
        _ => {}
    }
    if a.comment.trim().is_empty() {
        return Err(format!("{id}: el comentario es obligatorio"));
    }
    if a.comment.chars().count() > MAX_COMMENT_CHARS {
        return Err(format!(
            "{id}: comentario de más de {MAX_COMMENT_CHARS} caracteres"
        ));
    }
    if a.recommendation
        .as_ref()
        .is_some_and(|r| r.chars().count() > MAX_RECOMMENDATION_CHARS)
    {
        return Err(format!(
            "{id}: recomendación de más de {MAX_RECOMMENDATION_CHARS} caracteres"
        ));
    }
    if let Some(cid) = &a.criterion_id
        && !template.criteria.iter().any(|c| &c.id == cid)
    {
        return Err(format!(
            "{id}: criterio «{cid}» no pertenece a la plantilla"
        ));
    }
    Ok(())
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct AuditDraft {
    #[serde(default)]
    pub annotations: Vec<Annotation>,
    #[serde(default)]
    pub results: BTreeMap<String, CriterionResult>,
    #[serde(default)]
    pub summary: String,
    /// Explicit exception when roles cannot be resolved (e.g. IVR only).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub role_exception: Option<String>,
    /// Reason for a revision after a published version.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub revision_reason: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AuditStatus {
    Draft,
    Published,
    RevisionDraft,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordingRef {
    pub recording_id: String,
    /// Neutral label chosen by the supervisor (never the file name).
    pub label: String,
    pub duration_ms: u64,
    pub fingerprint: String,
    pub channel_count: u16,
    pub original_sample_rate_hz: u32,
    /// When the call was recorded (RFC 3339), if known.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub recorded_at: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AnalysisRef {
    pub analysis_id: String,
    pub roles_revision: u32,
    pub mode: crate::AudioMode,
    pub status: crate::AnalysisStatus,
    pub config_version: String,
    pub model_versions: BTreeMap<String, String>,
}

/// Frozen, published content of an audit version: the single source for
/// PDF and JSON exports. Never modified after publication.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuditSnapshot {
    pub schema_version: u32,
    pub audit_id: String,
    pub version: u32,
    pub published_at: String,
    pub published_by: String,
    pub is_demo: bool,
    pub agent_name: String,
    pub supervisor_name: String,
    pub recording_ref: RecordingRef,
    pub analysis_ref: AnalysisRef,
    pub role_assignments: Vec<Speaker>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub role_exception: Option<String>,
    pub talk_metrics: TalkMetrics,
    pub template_snapshot: Template,
    pub criteria_results: BTreeMap<String, CriterionResult>,
    pub score: ScoreResult,
    pub annotations: Vec<Annotation>,
    pub summary: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub revision_reason: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub supersedes: Option<u32>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PublishIssue {
    pub code: String,
    pub message: String,
}

fn issue(code: &str, message: impl Into<String>) -> PublishIssue {
    PublishIssue {
        code: code.into(),
        message: message.into(),
    }
}

/// Everything that blocks publication. Empty = publishable.
pub fn validate_publish(
    template: &Template,
    draft: &AuditDraft,
    analysis: &Analysis,
    is_revision: bool,
) -> Vec<PublishIssue> {
    let mut out = Vec::new();

    if !analysis.roles_resolved()
        && draft
            .role_exception
            .as_deref()
            .is_none_or(|s| s.trim().is_empty())
    {
        out.push(issue(
            "roles_unresolved",
            "Hay hablantes sin rol confirmado. Confirma los roles o documenta una excepción.",
        ));
    }
    if is_revision
        && draft
            .revision_reason
            .as_deref()
            .is_none_or(|s| s.trim().is_empty())
    {
        out.push(issue(
            "revision_reason_missing",
            "Una revisión necesita un motivo.",
        ));
    }

    for a in &draft.annotations {
        if let Err(e) = validate_annotation(a, analysis.duration_ms, template) {
            out.push(issue("annotation_invalid", e));
        }
    }

    for c in &template.criteria {
        let r = draft.results.get(&c.id).cloned().unwrap_or_default();
        let label = format!("«{}» ({})", c.text, c.section);
        if c.mandatory && r.answer == Answer::Unanswered {
            out.push(issue(
                "criterion_unanswered",
                format!("{label}: sin responder"),
            ));
            continue;
        }
        if r.answer == Answer::Partial && !c.allow_partial {
            out.push(issue(
                "partial_not_allowed",
                format!("{label}: no admite «Parcial»"),
            ));
        }
        if r.answer == Answer::Na
            && c.na_requires_reason
            && r.na_reason.as_deref().is_none_or(|s| s.trim().is_empty())
        {
            out.push(issue(
                "na_reason_missing",
                format!("{label}: N/A requiere motivo"),
            ));
        }
        if c.requires_evidence
            && matches!(r.answer, Answer::Pass | Answer::Partial | Answer::Fail)
            && r.evidence.is_empty()
        {
            out.push(issue(
                "evidence_missing",
                format!("{label}: requiere al menos una evidencia"),
            ));
        }
        for ev in &r.evidence {
            if !draft.annotations.iter().any(|a| &a.annotation_id == ev) {
                out.push(issue(
                    "evidence_unknown",
                    format!("{label}: la evidencia {ev} no existe"),
                ));
            }
        }
    }
    out
}

#[allow(clippy::too_many_arguments)]
pub fn build_snapshot(
    audit_id: &str,
    version: u32,
    published_at: &str,
    published_by: &str,
    agent_name: &str,
    supervisor_name: &str,
    recording_ref: RecordingRef,
    analysis: &Analysis,
    template: &Template,
    draft: &AuditDraft,
    supersedes: Option<u32>,
) -> AuditSnapshot {
    let mut annotations = draft.annotations.clone();
    annotations.sort_by(|a, b| {
        (a.start_ms, a.end_ms, &a.annotation_id).cmp(&(b.start_ms, b.end_ms, &b.annotation_id))
    });
    AuditSnapshot {
        schema_version: 1,
        audit_id: audit_id.into(),
        version,
        published_at: published_at.into(),
        published_by: published_by.into(),
        // This build is a local demo: every report carries the DEMO mark,
        // whatever form was used.
        is_demo: true,
        agent_name: agent_name.into(),
        supervisor_name: supervisor_name.into(),
        recording_ref,
        analysis_ref: AnalysisRef {
            analysis_id: analysis.id.clone(),
            roles_revision: analysis.roles_revision,
            mode: analysis.mode,
            status: analysis.status,
            config_version: analysis.config_version.clone(),
            model_versions: analysis.model_versions.clone(),
        },
        role_assignments: analysis.speakers.clone(),
        role_exception: draft.role_exception.clone(),
        talk_metrics: analysis.talk_metrics(),
        template_snapshot: template.clone(),
        criteria_results: draft.results.clone(),
        score: compute_score(template, &draft.results),
        annotations,
        summary: draft.summary.clone(),
        revision_reason: draft
            .revision_reason
            .clone()
            .filter(|_| supersedes.is_some()),
        supersedes,
    }
}

/// Moves an unpublished draft onto the supervisor's current quality form.
/// Answers to criteria that still exist are kept; answers to criteria that are
/// gone are dropped, and observations stop pointing at them. Returns whether
/// anything changed.
pub fn adopt_form(template: &mut Template, draft: &mut AuditDraft, current: &Template) -> bool {
    if template == current {
        return false;
    }
    *template = current.clone();
    let known = |id: &str| current.criteria.iter().any(|c| c.id == id);
    draft.results.retain(|id, _| known(id));
    for a in &mut draft.annotations {
        if a.criterion_id.as_deref().is_some_and(|id| !known(id)) {
            a.criterion_id = None;
        }
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::analysis::*;
    use crate::template::demo_template;

    fn ann(id: &str, s: u64, e: u64) -> Annotation {
        Annotation {
            annotation_id: id.into(),
            kind: if s == e {
                AnnotationKind::Point
            } else {
                AnnotationKind::Range
            },
            start_ms: s,
            end_ms: e,
            role: Some(Role::Agent),
            kind_of: AnnotationType::Error,
            criterion_id: Some("communication".into()),
            comment: "Revisar la expresión utilizada.".into(),
            recommendation: None,
            created_by: "demo".into(),
            created_at: "2026-12-12T10:00:00Z".into(),
            updated_at: None,
        }
    }

    fn analysis(confirmed: bool) -> Analysis {
        Analysis {
            schema_version: 1,
            id: "an".into(),
            recording_id: "r".into(),
            recording_fingerprint: "f".into(),
            duration_ms: 324_000,
            original_sample_rate_hz: 8000,
            channel_count: 2,
            mode: AudioMode::DualChannelCandidate,
            status: AnalysisStatus::NeedsReview,
            speakers: vec![Speaker {
                id: "ch0".into(),
                label: "Canal izquierdo".into(),
                physical_channel: Some(0),
                proposed_role: Role::Agent,
                confirmed_role: confirmed.then_some(Role::Agent),
                confidence: Confidence::Medium,
                evidence: vec![],
            }],
            turns: vec![Turn {
                start_ms: 0,
                end_ms: 1000,
                speaker_id: "ch0".into(),
                source: TurnSource::Vad,
                role_override: None,
            }],
            model_versions: Default::default(),
            config_version: "t".into(),
            roles_revision: 1,
            notes: vec![],
        }
    }

    #[test]
    fn annotation_89000_94000_is_valid_and_exact() {
        let t = demo_template();
        let a = ann("ANN-003", 89_000, 94_000);
        assert!(validate_annotation(&a, 324_000, &t).is_ok());
        let json = serde_json::to_value(&a).unwrap();
        assert_eq!(json["startMs"], 89_000);
        assert_eq!(json["endMs"], 94_000);
        assert_eq!(json["type"], "error");
    }

    #[test]
    fn annotation_invalid_cases() {
        let t = demo_template();
        assert!(validate_annotation(&ann("a", 10, 5), 100, &t).is_err());
        assert!(validate_annotation(&ann("a", 0, 101), 100, &t).is_err());
        let mut p = ann("a", 5, 5);
        p.kind = AnnotationKind::Range;
        assert!(validate_annotation(&p, 100, &t).is_err());
        let mut foreign = ann("a", 0, 5);
        foreign.criterion_id = Some("payroll".into());
        assert!(validate_annotation(&foreign, 100, &t).is_err());
        let mut long = ann("a", 0, 5);
        long.comment = "x".repeat(MAX_COMMENT_CHARS + 1);
        assert!(validate_annotation(&long, 100, &t).is_err());
    }

    #[test]
    fn publish_blocked_until_complete() {
        let t = demo_template();
        let mut d = AuditDraft::default();
        let issues = validate_publish(&t, &d, &analysis(false), false);
        assert!(issues.iter().any(|i| i.code == "roles_unresolved"));
        assert!(issues.iter().any(|i| i.code == "criterion_unanswered"));

        d.annotations.push(ann("ANN-001", 89_000, 94_000));
        for c in &t.criteria {
            let mut r = CriterionResult {
                answer: Answer::Pass,
                ..Default::default()
            };
            if c.requires_evidence {
                r.evidence.push("ANN-001".into());
            }
            d.results.insert(c.id.clone(), r);
        }
        d.results.get_mut("verification").unwrap().answer = Answer::Na;
        let issues = validate_publish(&t, &d, &analysis(true), false);
        assert_eq!(
            issues.iter().map(|i| i.code.as_str()).collect::<Vec<_>>(),
            vec!["na_reason_missing"]
        );

        d.results.get_mut("verification").unwrap().na_reason =
            Some("No aplica en esta llamada".into());
        assert!(validate_publish(&t, &d, &analysis(true), false).is_empty());
        // A revision also needs a reason.
        assert!(
            validate_publish(&t, &d, &analysis(true), true)
                .iter()
                .any(|i| i.code == "revision_reason_missing")
        );
    }

    #[test]
    fn role_exception_allows_unresolved_roles() {
        let t = demo_template();
        let d = AuditDraft {
            role_exception: Some("Solo IVR, sin conversación".into()),
            ..Default::default()
        };
        assert!(
            !validate_publish(&t, &d, &analysis(false), false)
                .iter()
                .any(|i| i.code == "roles_unresolved")
        );
    }

    #[test]
    fn draft_adopts_the_current_form_keeping_answers_that_still_apply() {
        let old = demo_template();
        let mut current = demo_template();
        current.id = "FRM-0001".into();
        current.version = 3;
        current.criteria.retain(|c| c.id != "communication");
        let mut template = old.clone();
        let mut draft = AuditDraft::default();
        for c in &old.criteria {
            draft.results.insert(
                c.id.clone(),
                CriterionResult {
                    answer: Answer::Pass,
                    ..Default::default()
                },
            );
        }
        assert!(adopt_form(&mut template, &mut draft, &current));
        assert_eq!(template, current);
        assert!(!draft.results.contains_key("communication"));
        assert_eq!(draft.results.len(), current.criteria.len());
        // Already on the current form: nothing to do.
        assert!(!adopt_form(&mut template, &mut draft, &current));
    }
}
