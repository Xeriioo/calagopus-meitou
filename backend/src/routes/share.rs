//! The public mod list link of a server: its settings (panel users) and the page itself (anyone
//! holding the link).
use serde::Serialize;
use utoipa::ToSchema;

#[derive(ToSchema, Serialize)]
pub struct ShareView {
    enabled: bool,
    /// Path of the public page on this panel, when enabled.
    path: Option<String>,
    /// Address shown on the page; empty uses the primary allocation.
    address: String,
    /// The primary allocation, as the page shows it when no address is set.
    default_address: Option<String>,
}

fn default_address(server: &shared::models::server::Server) -> Option<String> {
    let allocation = &server.allocation.as_ref()?.allocation;
    let host = allocation
        .ip_alias
        .as_ref()
        .map(ToString::to_string)
        .unwrap_or_else(|| allocation.ip.ip().to_string());
    Some(format!("{host}:{}", allocation.port))
}

fn view(server: &shared::models::server::Server, share: &crate::share::Share) -> ShareView {
    ShareView {
        enabled: share.enabled(),
        path: share
            .enabled()
            .then(|| format!("/api/meitou/share/{}/{}", server.uuid, share.token)),
        address: share.address.clone(),
        default_address: default_address(server),
    }
}

pub mod get {
    use super::{ShareView, view};
    use crate::{meitou, routes::context::Context, share::Share};
    use shared::{
        ApiError, GetState,
        models::{server::GetServer, user::GetPermissionManager},
        response::{ApiResponse, ApiResponseResult},
    };

    /// Whether the public mod list is on, and its link.
    #[utoipa::path(get, path = "/share", responses(
        (status = OK, body = inline(ShareView)),
        (status = UNAUTHORIZED, body = ApiError),
    ), params(("server" = uuid::Uuid, description = "The server ID")))]
    pub async fn route(
        state: GetState,
        permissions: GetPermissionManager,
        server: GetServer,
    ) -> ApiResponseResult {
        permissions.has_server_permission("meitou.read")?;
        let ctx = Context::load_detected(&state, &server).await?;
        let share = Share::parse(ctx.wings.read(meitou::SHARE, 4096).await?.as_deref());
        ApiResponse::new_serialized(view(&server, &share)).ok()
    }
}

pub mod put {
    use super::{ShareView, view};
    use crate::{
        meitou,
        routes::context::{Context, unprocessable},
        share::{self, Share},
    };
    use serde::Deserialize;
    use shared::{
        ApiError, GetState,
        models::{
            server::{GetServer, GetServerActivityLogger},
            user::{GetPermissionManager, GetUser},
        },
        response::{ApiResponse, ApiResponseResult},
    };
    use utoipa::ToSchema;

    #[derive(ToSchema, Deserialize)]
    pub struct Payload {
        enabled: bool,
        /// Replace the link with a new one (the old one stops working).
        #[serde(default)]
        regenerate: bool,
        #[serde(default)]
        address: String,
    }

    /// Turns the public mod list on or off, renews its link or sets the address it shows.
    #[utoipa::path(put, path = "/share", responses(
        (status = OK, body = inline(ShareView)),
        (status = UNAUTHORIZED, body = ApiError),
        (status = UNPROCESSABLE_ENTITY, body = ApiError),
    ), params(("server" = uuid::Uuid, description = "The server ID")), request_body = inline(Payload))]
    pub async fn route(
        state: GetState,
        permissions: GetPermissionManager,
        user: GetUser,
        server: GetServer,
        activity_logger: GetServerActivityLogger,
        shared::Payload(data): shared::Payload<Payload>,
    ) -> ApiResponseResult {
        permissions.has_server_permission("meitou.mods")?;
        let address = data.address.trim().to_string();
        if !address.is_empty() {
            share::validate_address(&address).map_err(unprocessable)?;
        }
        let ctx = Context::load_detected(&state, &server).await?;
        let current = Share::parse(ctx.wings.read(meitou::SHARE, 4096).await?.as_deref());
        let token = match (data.enabled, current.enabled() && !data.regenerate) {
            (false, _) => String::new(),
            (true, true) => current.token,
            (true, false) => share::new_token(),
        };
        let next = Share { token, address };
        ctx.wings
            .write(
                &activity_logger,
                meitou::SHARE,
                user.uuid,
                serde_json::to_vec(&next).unwrap_or_default(),
            )
            .await?;
        activity_logger
            .log(
                "server:meitou.share",
                serde_json::json!({ "enabled": next.enabled(), "renewed": data.regenerate }),
            )
            .await;
        ApiResponse::new_serialized(view(&server, &next)).ok()
    }
}

/// `GET /api/meitou/share/{server}/{token}[/mods.cfg]`, no login: the link is the credential.
pub mod public {
    use crate::{meitou, share, wings::Wings, workshop};
    use axum::{
        extract::Path,
        http::{StatusCode, header},
        response::{IntoResponse, Response},
    };
    use shared::{
        GetState,
        models::{ByUuid, server::Server},
    };

    const CSP: &str = "default-src 'none'; img-src https:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

    fn not_found() -> Response {
        (
            StatusCode::NOT_FOUND,
            "This link does not exist or was turned off.",
        )
            .into_response()
    }

    async fn load(
        state: &shared::State,
        server: uuid::Uuid,
        token: &str,
    ) -> Option<(
        Server,
        Vec<String>,
        Vec<meitou::InstalledMod>,
        share::Share,
        Option<String>,
    )> {
        let server = Server::by_uuid(&state.database, server).await.ok()?;
        let wings = Wings::connect(state, &server).await.ok()?;
        let link = share::Share::parse(wings.read(meitou::SHARE, 4096).await.ok()?.as_deref());
        if !link.accepts(token) {
            return None;
        }
        let (cfg, inventory, version) = tokio::try_join!(
            wings.read(meitou::MODS_CFG, meitou::MAX_TEXT_FILE),
            wings.read(meitou::INVENTORY, 4 * meitou::MAX_TEXT_FILE),
            wings.read(meitou::VERSION_FILE, 256),
        )
        .ok()?;
        let text = |bytes: Option<Vec<u8>>| {
            bytes
                .map(|bytes| String::from_utf8_lossy(&bytes).into_owned())
                .unwrap_or_default()
        };
        let enabled = meitou::parse_mods_cfg(&text(cfg));
        let installed = meitou::parse_inventory(&text(inventory));
        let version = Some(text(version).trim().to_string()).filter(|v| !v.is_empty());
        drop(wings);
        Some((server, enabled, installed, link, version))
    }

    #[utoipa::path(get, path = "/api/meitou/share/{server}/{token}", responses(
        (status = OK, description = "The mod list page", content_type = "text/html"),
        (status = NOT_FOUND, description = "Unknown or revoked link"),
    ), params(
        ("server" = uuid::Uuid, description = "The server ID"),
        ("token" = String, description = "The link's secret"),
    ))]
    pub async fn page(
        state: GetState,
        Path((server, token)): Path<(uuid::Uuid, String)>,
    ) -> Response {
        let Some((server, enabled, installed, link, version)) = load(&state, server, &token).await
        else {
            return not_found();
        };
        let mut ids: Vec<String> = installed
            .iter()
            .filter(|m| enabled.contains(&m.entry))
            .filter_map(|m| m.workshop_id.clone())
            .collect();
        ids.sort();
        ids.dedup();
        let details = if ids.is_empty() {
            Default::default()
        } else {
            workshop::items(&ids).await.unwrap_or_default()
        };
        let address = if link.address.is_empty() {
            super::default_address(&server)
        } else {
            Some(link.address.clone())
        };
        let cfg_href = format!("/api/meitou/share/{}/{}/mods.cfg", server.uuid, token);
        let html = share::render(&share::Page {
            server_name: &server.name,
            address: address.as_deref(),
            version: version.as_deref(),
            enabled: &enabled,
            installed: &installed,
            details: &details,
            cfg_href: &cfg_href,
        });
        (
            [
                (header::CONTENT_TYPE, "text/html; charset=utf-8"),
                (header::CONTENT_SECURITY_POLICY, CSP),
                (header::CACHE_CONTROL, "no-store"),
                (header::REFERRER_POLICY, "no-referrer"),
                (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
            ],
            html,
        )
            .into_response()
    }

    #[utoipa::path(get, path = "/api/meitou/share/{server}/{token}/mods.cfg", responses(
        (status = OK, description = "The server's load order", content_type = "text/plain"),
        (status = NOT_FOUND, description = "Unknown or revoked link"),
    ), params(
        ("server" = uuid::Uuid, description = "The server ID"),
        ("token" = String, description = "The link's secret"),
    ))]
    pub async fn mods_cfg(
        state: GetState,
        Path((server, token)): Path<(uuid::Uuid, String)>,
    ) -> Response {
        let Some((_, enabled, _, _, _)) = load(&state, server, &token).await else {
            return not_found();
        };
        (
            [
                (header::CONTENT_TYPE, "text/plain; charset=utf-8"),
                (
                    header::CONTENT_DISPOSITION,
                    "attachment; filename=\"mods.cfg\"",
                ),
                (header::CACHE_CONTROL, "no-store"),
            ],
            meitou::render_mods_cfg(&enabled),
        )
            .into_response()
    }
}
