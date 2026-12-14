//! Weighted scoring (biblia §05 «Scoring»).
//!
//! score = 100 × Σ(weight × factor) / Σ(applicable weight)
//! pass = 1, partial = 0.5, fail = 0, na excluded, unanswered ≠ na and never 0.
//! Factors are stored as integer milli-units to keep values exact.

use crate::template::Template;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum Answer {
    Pass,
    Partial,
    Fail,
    Na,
    #[default]
    Unanswered,
}

impl Answer {
    /// Factor in milli-units; `None` when excluded or unanswered.
    pub fn factor_milli(self) -> Option<u64> {
        match self {
            Answer::Pass => Some(1000),
            Answer::Partial => Some(500),
            Answer::Fail => Some(0),
            Answer::Na | Answer::Unanswered => None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct CriterionResult {
    pub answer: Answer,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub na_reason: Option<String>,
    /// Annotation IDs used as evidence.
    #[serde(default)]
    pub evidence: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScoreResult {
    /// Exact numerator: Σ weight × factor_milli.
    pub numerator_milli: u64,
    /// Exact denominator: Σ applicable weight × 1000.
    pub denominator_milli: u64,
    /// For display only; `None` = N/D (no applicable weight).
    pub score: Option<f64>,
    pub answered: usize,
    pub total: usize,
    pub rule: String,
}

pub fn compute_score(
    template: &Template,
    results: &BTreeMap<String, CriterionResult>,
) -> ScoreResult {
    let mut num = 0u64;
    let mut den = 0u64;
    let mut answered = 0usize;
    for c in &template.criteria {
        let answer = results.get(&c.id).map(|r| r.answer).unwrap_or_default();
        if answer != Answer::Unanswered {
            answered += 1;
        }
        if let Some(f) = answer.factor_milli() {
            num += c.weight as u64 * f;
            den += c.weight as u64 * 1000;
        }
    }
    ScoreResult {
        numerator_milli: num,
        denominator_milli: den,
        score: (den > 0).then(|| 100.0 * num as f64 / den as f64),
        answered,
        total: template.criteria.len(),
        rule: template.scoring_rule.clone(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::template::demo_template;

    fn res(pairs: &[(&str, Answer)]) -> BTreeMap<String, CriterionResult> {
        pairs
            .iter()
            .map(|(k, a)| {
                (
                    (*k).to_string(),
                    CriterionResult {
                        answer: *a,
                        ..Default::default()
                    },
                )
            })
            .collect()
    }

    #[test]
    fn weighted_score_with_na_excluded() {
        // weights: opening 2, verification 2, communication 3, resolution 3, closing 1
        let t = demo_template();
        let r = res(&[
            ("opening", Answer::Pass),          // 2 × 1
            ("verification", Answer::Na),       // excluded
            ("communication", Answer::Partial), // 3 × 0.5
            ("resolution", Answer::Fail),       // 3 × 0
            ("closing", Answer::Pass),          // 1 × 1
        ]);
        let s = compute_score(&t, &r);
        assert_eq!(s.numerator_milli, 4500);
        assert_eq!(s.denominator_milli, 9000);
        assert_eq!(s.score, Some(50.0));
        assert_eq!(s.answered, 5);
    }

    #[test]
    fn unanswered_is_not_zero_and_all_na_is_nd() {
        let t = demo_template();
        let s = compute_score(&t, &res(&[("opening", Answer::Pass)]));
        assert_eq!(s.score, Some(100.0));
        assert_eq!(s.answered, 1);
        let all_na: Vec<_> = t
            .criteria
            .iter()
            .map(|c| (c.id.as_str(), Answer::Na))
            .collect();
        assert_eq!(compute_score(&t, &res(&all_na)).score, None);
    }
}
