//! Quality forms (evaluation templates). Supervisors create their own before
//! auditing; the app ships with none. Audits keep
//! a full copy of the form they were created with, so editing a form never
//! changes existing audits or published versions.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Criterion {
    pub id: String,
    pub section: String,
    pub text: String,
    /// Strictly positive weight.
    pub weight: u32,
    pub allow_partial: bool,
    pub mandatory: bool,
    pub requires_evidence: bool,
    pub na_requires_reason: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Template {
    pub id: String,
    pub version: u32,
    pub name: String,
    pub is_demo: bool,
    pub scoring_rule: String,
    pub criteria: Vec<Criterion>,
    /// Ids of criteria removed in earlier versions (never reused).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub retired_ids: Vec<String>,
}

fn c(
    id: &str,
    section: &str,
    text: &str,
    weight: u32,
    allow_partial: bool,
    requires_evidence: bool,
) -> Criterion {
    Criterion {
        id: id.into(),
        section: section.into(),
        text: text.into(),
        weight,
        allow_partial,
        mandatory: true,
        requires_evidence,
        na_requires_reason: true,
    }
}

pub const MAX_CRITERIA: usize = 50;
pub const MAX_WEIGHT: u32 = 10;

/// Example form used by unit tests (apertura, verificación, comunicación,
/// resolución, cierre). Earlier builds seeded it on first run; the API now
/// only uses it to recognise and drop that untouched seed.
pub fn starter_template() -> Template {
    Template {
        id: "FRM-0001".into(),
        version: 1,
        name: "Formulario base".into(),
        is_demo: false,
        scoring_rule: "weighted-v1".into(),
        retired_ids: Vec::new(),
        criteria: vec![
            c(
                "opening",
                "Apertura",
                "Saludo e identificación según protocolo",
                2,
                false,
                false,
            ),
            c(
                "verification",
                "Verificación",
                "Verifica los datos necesarios antes de gestionar",
                2,
                true,
                false,
            ),
            c(
                "communication",
                "Comunicación",
                "Lenguaje claro, cortés y adaptado al cliente",
                3,
                true,
                false,
            ),
            c(
                "resolution",
                "Resolución",
                "Ofrece una solución o alternativa adecuada",
                3,
                true,
                false,
            ),
            c(
                "closing",
                "Cierre",
                "Resume la gestión y despide correctamente",
                1,
                false,
                false,
            ),
        ],
    }
}

/// Kept for tests and older callers.
pub fn demo_template() -> Template {
    starter_template()
}

/// Editable part of a criterion, as sent by the form editor.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CriterionInput {
    /// Existing id when editing; empty for a new criterion.
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub section: String,
    pub text: String,
    pub weight: u32,
    #[serde(default)]
    pub allow_partial: bool,
}

/// Validate and normalise a form. Returns the criteria with stable unique ids
/// (existing ids kept, new ones `c1`, `c2`… never reused within the form).
pub fn build_criteria(
    name: &str,
    input: &[CriterionInput],
    reserved: &[String],
) -> Result<Vec<Criterion>, String> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > 80 {
        return Err("El formulario necesita un nombre (máx. 80 caracteres).".into());
    }
    if input.is_empty() {
        return Err("Añade al menos un criterio.".into());
    }
    if input.len() > MAX_CRITERIA {
        return Err(format!("Máximo {MAX_CRITERIA} criterios."));
    }
    let mut used: std::collections::HashSet<String> = input
        .iter()
        .map(|c| c.id.trim().to_string())
        .filter(|id| !id.is_empty())
        .collect();
    if used.len() != input.iter().filter(|c| !c.id.trim().is_empty()).count() {
        return Err("Hay criterios con el mismo identificador.".into());
    }
    // Ids of criteria removed in earlier versions are never handed out again.
    used.extend(reserved.iter().cloned());
    let mut next = 1;
    let mut out = Vec::with_capacity(input.len());
    for (i, c) in input.iter().enumerate() {
        let text = c.text.trim();
        if text.is_empty() || text.chars().count() > 300 {
            return Err(format!(
                "El criterio {} necesita un texto (máx. 300 caracteres).",
                i + 1
            ));
        }
        if c.section.trim().chars().count() > 60 {
            return Err(format!(
                "La sección del criterio {} es demasiado larga (máx. 60).",
                i + 1
            ));
        }
        if c.weight == 0 || c.weight > MAX_WEIGHT {
            return Err(format!(
                "El peso del criterio {} debe estar entre 1 y {MAX_WEIGHT}.",
                i + 1
            ));
        }
        let id = if c.id.trim().is_empty() {
            loop {
                let candidate = format!("c{next}");
                next += 1;
                if used.insert(candidate.clone()) {
                    break candidate;
                }
            }
        } else {
            let id = c.id.trim();
            if id.chars().count() > 40
                || !id
                    .chars()
                    .all(|ch| ch.is_ascii_alphanumeric() || ch == '-' || ch == '_')
            {
                return Err(format!("Identificador no válido en el criterio {}.", i + 1));
            }
            id.to_string()
        };
        out.push(Criterion {
            id,
            section: c.section.trim().to_string(),
            text: text.to_string(),
            weight: c.weight,
            allow_partial: c.allow_partial,
            mandatory: true,
            requires_evidence: false,
            na_requires_reason: true,
        });
    }
    Ok(out)
}

#[cfg(test)]
mod form_tests {
    use super::*;

    fn ci(id: &str, text: &str, weight: u32) -> CriterionInput {
        CriterionInput {
            id: id.into(),
            section: String::new(),
            text: text.into(),
            weight,
            allow_partial: false,
        }
    }

    fn build_criteria_t(name: &str, input: &[CriterionInput]) -> Result<Vec<Criterion>, String> {
        build_criteria(name, input, &[])
    }

    #[test]
    fn removed_ids_are_not_reused() {
        let out = build_criteria(
            "F",
            &[ci("c2", "B", 1), ci("", "Nuevo", 1)],
            &["c1".into(), "c2".into()],
        )
        .unwrap();
        assert_eq!(out[1].id, "c3");
    }

    #[test]
    fn new_criteria_get_unique_ids_and_existing_ids_are_kept() {
        let out = build_criteria_t(
            "Mi formulario",
            &[
                ci("c1", "Saludo", 2),
                ci("", "Cierre", 1),
                ci("", "Empatía", 3),
            ],
        )
        .unwrap();
        let ids: Vec<_> = out.iter().map(|c| c.id.as_str()).collect();
        assert_eq!(ids, ["c1", "c2", "c3"]);
        assert!(out.iter().all(|c| c.mandatory && !c.requires_evidence));
    }

    #[test]
    fn invalid_forms_are_rejected() {
        assert!(build_criteria_t("", &[ci("", "x", 1)]).is_err());
        assert!(build_criteria_t("F", &[]).is_err());
        assert!(build_criteria_t("F", &[ci("", "", 1)]).is_err());
        assert!(build_criteria_t("F", &[ci("", "x", 0)]).is_err());
        assert!(build_criteria_t("F", &[ci("", "x", 11)]).is_err());
        assert!(build_criteria_t("F", &[ci("a", "x", 1), ci("a", "y", 1)]).is_err());
        assert!(build_criteria_t("F", &[ci("<b>", "x", 1)]).is_err());
    }

    #[test]
    fn starter_form_is_valid() {
        let t = starter_template();
        let input: Vec<_> = t
            .criteria
            .iter()
            .map(|c| CriterionInput {
                id: c.id.clone(),
                section: c.section.clone(),
                text: c.text.clone(),
                weight: c.weight,
                allow_partial: c.allow_partial,
            })
            .collect();
        assert_eq!(build_criteria(&t.name, &input, &[]).unwrap(), t.criteria);
    }
}
