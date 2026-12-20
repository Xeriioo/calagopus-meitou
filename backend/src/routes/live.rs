//! Read-only views of the running server, passed through from its admin API.

/// Builds `path?key=value...` from the allowed query parameters that are set.
fn with_query(
    path: &str,
    params: &std::collections::HashMap<String, String>,
    allowed: &[&str],
) -> String {
    let mut out = path.to_string();
    let mut first = true;
    for key in allowed {
        if let Some(value) = params
            .get(*key)
            .filter(|value| !value.is_empty() && value.len() <= 200)
        {
            out.push(if first { '?' } else { '&' });
            first = false;
            out.push_str(key);
            out.push('=');
            out.push_str(&urlencoding::encode(value));
        }
    }
    out
}

pub mod get {
    use crate::{
        admin::Admin,
        routes::context::{Context, not_found},
    };
    use axum::extract::{Path, Query};
    use shared::{
        ApiError, GetState,
        models::{server::GetServer, user::GetPermissionManager},
        response::{ApiResponse, ApiResponseResult},
    };
    use std::collections::HashMap;

    /// A live view: `live` (tick, network and process figures), `load` (samples since `since`),
    /// `chat` (last 100 lines), `locations` (players on the map), `property` (player towns and
    /// owned houses), `towns`, `characters` (by `player`) or `history` (character actions, `q`, `kind`, `character`, `before`).
    #[utoipa::path(get, path = "/live/{view}", responses(
        (status = OK, body = Object),
        (status = UNAUTHORIZED, body = ApiError),
        (status = NOT_FOUND, body = ApiError),
        (status = CONFLICT, body = ApiError),
        (status = BAD_GATEWAY, body = ApiError),
    ), params(
        ("server" = uuid::Uuid, description = "The server ID"),
        ("view" = String, Path, description = "live, load, chat, locations, property, towns, characters or history"),
    ))]
    pub async fn route(
        state: GetState,
        permissions: GetPermissionManager,
        server: GetServer,
        Path((_server, view)): Path<(String, String)>,
        Query(params): Query<HashMap<String, String>>,
    ) -> ApiResponseResult {
        permissions.has_server_permission("meitou.read")?;
        let path = match view.as_str() {
            "towns" | "characters" => String::new(),
            "live" | "chat" | "locations" | "property" => format!("/api/{view}"),
            "load" => super::with_query("/api/load", &params, &["since"]),
            "history" => super::with_query(
                "/api/history",
                &params,
                &["q", "kind", "character", "before"],
            ),
            _ => return Err(not_found("unknown view")),
        };
        let ctx = Context::load_detected(&state, &server).await?;
        ctx.require_running()?;
        let admin = Admin::connect(&ctx.wings)
            .await
            .map_err(|err| err.response())?;
        if matches!(view.as_str(), "towns" | "characters") {
            let line = if view == "characters" {
                let player = params.get("player").map_or("", String::as_str);
                crate::meitou::validate_target(player)
                    .map_err(crate::routes::context::unprocessable)?;
                format!("characters {player}")
            } else {
                "towns".to_string()
            };
            let reply = admin.command(&line).await.map_err(|err| err.response())?;
            if reply.starts_with("error:") || reply.starts_with("usage:") {
                return Err(crate::routes::context::conflict(reply));
            }
            return ApiResponse::new_serialized(serde_json::json!({ "reply": reply })).ok();
        }
        let response = admin.get(&path).await.map_err(|err| err.response())?;
        Ok(ApiResponse::new(axum::body::Body::from(response.body))
            .with_header("Content-Type", "application/json")
            .with_header("Cache-Control", "no-store"))
    }
}

pub mod map {
    use crate::{admin::Admin, routes::context::Context};
    use shared::{
        ApiError, GetState,
        models::{server::GetServer, user::GetPermissionManager},
        response::{ApiResponse, ApiResponseResult},
    };

    /// The world map image the server draws from the installed `GUI_Map.dds`.
    #[utoipa::path(get, path = "/map.png", responses(
        (status = OK, content_type = "image/png", body = Vec<u8>),
        (status = UNAUTHORIZED, body = ApiError),
        (status = CONFLICT, body = ApiError),
        (status = BAD_GATEWAY, body = ApiError),
    ), params(("server" = uuid::Uuid, description = "The server ID")))]
    pub async fn route(
        state: GetState,
        permissions: GetPermissionManager,
        server: GetServer,
    ) -> ApiResponseResult {
        permissions.has_server_permission("meitou.read")?;
        let ctx = Context::load_detected(&state, &server).await?;
        ctx.require_running()?;
        let admin = Admin::connect(&ctx.wings)
            .await
            .map_err(|err| err.response())?;
        let response = admin
            .get("/api/map.png")
            .await
            .map_err(|err| err.response())?;
        if !response.content_type.starts_with("image/png") {
            return Err(crate::admin::AdminError(
                "Meitou did not answer with the map image".into(),
            )
            .response());
        }
        Ok(ApiResponse::new(axum::body::Body::from(response.body))
            .with_header("Content-Type", "image/png")
            .with_header("Cache-Control", "private, max-age=3600"))
    }
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;

    #[test]
    fn query_keeps_allowed_parameters_only() {
        let params = HashMap::from([
            ("q".to_string(), "Beep & co".to_string()),
            ("evil".to_string(), "1".to_string()),
            ("kind".to_string(), String::new()),
        ]);
        assert_eq!(
            super::with_query("/api/history", &params, &["q", "kind", "character"]),
            "/api/history?q=Beep%20%26%20co"
        );
        assert_eq!(
            super::with_query("/api/load", &HashMap::new(), &["since"]),
            "/api/load"
        );
    }
}
