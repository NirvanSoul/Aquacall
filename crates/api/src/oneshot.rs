//! Execute one API request against a private working copy of the demo DB.
//! No listening port. The caller persists the database after this process exits.

use axum::Router;
use axum::body::{Body, to_bytes};
use axum::http::{Request, header};
use std::io::{Read, Write};
use tower::ServiceExt;

pub async fn run(router: Router) -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<_> = std::env::args().skip(2).collect();
    let [method, path, actor, content_type] = args.as_slice() else {
        return Err("expected method, API path, actor and content type".into());
    };
    if !path.starts_with("/api/v1/") {
        return Err("expected an API path".into());
    }
    let mut bytes = Vec::new();
    std::io::stdin().read_to_end(&mut bytes)?;
    let request = Request::builder()
        .method(method.as_str())
        .uri(path)
        .header(header::HOST, "127.0.0.1:8787")
        .header(header::CONTENT_TYPE, content_type)
        .header("x-demo-actor", actor)
        .body(Body::from(bytes))?;
    let response = router.oneshot(request).await?;
    let mut headers = std::collections::BTreeMap::new();
    for (name, value) in response.headers() {
        headers.insert(name.as_str().to_owned(), value.to_str()?.to_owned());
    }
    let meta = serde_json::json!({ "status": response.status().as_u16(), "headers": headers });
    let bytes = to_bytes(response.into_body(), 16 * 1024 * 1024).await?;
    let mut out = std::io::stdout().lock();
    writeln!(out, "{meta}")?;
    out.write_all(&bytes)?;
    Ok(())
}
