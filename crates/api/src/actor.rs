//! SIMULATED demo actor. There is no authentication in the local demo:
//! the UI sends `X-Demo-Actor: supervisor:<name>` or `agent:<name>` and the
//! server applies object-level rules with it. This exists only to show the
//! intended permission model; it is NOT security (biblia §01/§06).

use axum::extract::FromRequestParts;
use axum::http::request::Parts;

use crate::error::ApiError;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Actor {
    Supervisor(String),
    Agent(String),
}

impl Actor {
    pub fn name(&self) -> &str {
        match self {
            Actor::Supervisor(n) | Actor::Agent(n) => n,
        }
    }
    pub fn id(&self) -> String {
        match self {
            Actor::Supervisor(n) => format!("demo-supervisor:{n}"),
            Actor::Agent(n) => format!("demo-agent:{n}"),
        }
    }
    pub fn require_supervisor(&self) -> Result<(), ApiError> {
        match self {
            Actor::Supervisor(_) => Ok(()),
            Actor::Agent(_) => Err(ApiError::forbidden()),
        }
    }
}

impl<S: Send + Sync> FromRequestParts<S> for Actor {
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, _: &S) -> Result<Self, Self::Rejection> {
        let raw = parts
            .headers
            .get("x-demo-actor")
            .and_then(|v| v.to_str().ok())
            .unwrap_or("supervisor:Supervisor demo");
        let (kind, name) = raw.split_once(':').unwrap_or((raw, ""));
        let name = name.trim();
        let name = if name.is_empty() { "Sin nombre" } else { name };
        if name.chars().count() > 80 {
            return Err(ApiError::bad_request("Nombre de actor demasiado largo"));
        }
        match kind {
            "supervisor" => Ok(Actor::Supervisor(name.to_string())),
            "agent" => Ok(Actor::Agent(name.to_string())),
            _ => Err(ApiError::bad_request("Actor demo no válido")),
        }
    }
}
