//! Quality forms created by supervisors. Each save bumps the form version;
//! audits keep their own copy, so existing audits never change.

use crate::actor::Actor;
use crate::db::to_json;
use crate::error::{ApiError, ApiResult};
use crate::{AppState, now};
use axum::Json;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use domain::{CriterionInput, Template, build_criteria, starter_template};
use rusqlite::{Connection, OptionalExtension, params};
use serde::Deserialize;

/// There is no built-in form: supervisors create their own before auditing.
/// Databases from earlier builds got a seeded starter form; drop it if nobody
/// ever edited it (audits keep their own copy, so none of them change).
pub fn drop_untouched_starter(c: &mut Connection) -> rusqlite::Result<()> {
    let starter = starter_template();
    let doc: Option<String> = c
        .query_row(
            "SELECT doc FROM templates WHERE id = ?1",
            params![starter.id],
            |r| r.get(0),
        )
        .optional()?;
    if let Some(doc) = doc
        && serde_json::from_str::<Template>(&doc).ok().as_ref() == Some(&starter)
    {
        c.execute("DELETE FROM templates WHERE id = ?1", params![starter.id])?;
    }
    Ok(())
}

fn save(c: &Connection, t: &Template) -> rusqlite::Result<()> {
    c.execute(
        "INSERT INTO templates(id, doc, updated_at) VALUES (?1, ?2, ?3)
         ON CONFLICT(id) DO UPDATE SET doc = excluded.doc, updated_at = excluded.updated_at",
        params![t.id, to_json(t), now()],
    )?;
    Ok(())
}

pub fn load(state: &AppState, id: &str) -> ApiResult<Template> {
    state
        .db
        .get_doc::<Template>("templates", id)?
        .ok_or_else(ApiError::not_found)
}

/// Most recently edited form: the default when none is chosen. Auditing is
/// refused until a supervisor has created one.
pub fn default_template(state: &AppState) -> ApiResult<Template> {
    state
        .db
        .list_docs::<Template>("SELECT doc FROM templates ORDER BY updated_at DESC LIMIT 1")?
        .into_iter()
        .next()
        .ok_or_else(ApiError::form_required)
}

pub async fn list(State(state): State<AppState>, actor: Actor) -> ApiResult<Json<Vec<Template>>> {
    actor.require_supervisor()?;
    Ok(Json(state.db.list_docs(
        "SELECT doc FROM templates ORDER BY updated_at DESC",
    )?))
}

pub async fn get(
    State(state): State<AppState>,
    actor: Actor,
    Path(id): Path<String>,
) -> ApiResult<Json<Template>> {
    actor.require_supervisor()?;
    Ok(Json(load(&state, &id)?))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FormBody {
    name: String,
    criteria: Vec<CriterionInput>,
    /// Required when editing: the version being replaced (409 if stale).
    base_version: Option<u32>,
}

pub async fn create(
    State(state): State<AppState>,
    actor: Actor,
    Json(body): Json<FormBody>,
) -> ApiResult<(StatusCode, Json<Template>)> {
    actor.require_supervisor()?;
    // New forms never inherit ids from elsewhere.
    let input: Vec<CriterionInput> = body
        .criteria
        .into_iter()
        .map(|c| CriterionInput {
            id: String::new(),
            ..c
        })
        .collect();
    let criteria = build_criteria(&body.name, &input, &[]).map_err(ApiError::bad_request)?;
    let n = state.db.next_counter("form")?;
    let t = Template {
        id: format!("FRM-{n:04}"),
        version: 1,
        name: body.name.trim().to_string(),
        is_demo: false,
        scoring_rule: "weighted-v1".into(),
        criteria,
        retired_ids: Vec::new(),
    };
    state.db.with(|c| save(c, &t))?;
    Ok((StatusCode::CREATED, Json(t)))
}

pub async fn update(
    State(state): State<AppState>,
    actor: Actor,
    Path(id): Path<String>,
    Json(body): Json<FormBody>,
) -> ApiResult<Json<Template>> {
    actor.require_supervisor()?;
    let current = load(&state, &id)?;
    if body.base_version != Some(current.version) {
        return Err(ApiError::conflict(
            "El formulario ha cambiado mientras lo editabas. Recarga y vuelve a intentarlo.",
        ));
    }
    let mut reserved: Vec<String> = current.criteria.iter().map(|c| c.id.clone()).collect();
    reserved.extend(current.retired_ids.iter().cloned());
    let criteria =
        build_criteria(&body.name, &body.criteria, &reserved).map_err(ApiError::bad_request)?;
    let retired_ids = reserved
        .into_iter()
        .filter(|id| !criteria.iter().any(|c| &c.id == id))
        .collect();
    let t = Template {
        version: current.version + 1,
        name: body.name.trim().to_string(),
        criteria,
        retired_ids,
        ..current
    };
    state.db.with(|c| save(c, &t))?;
    Ok(Json(t))
}
