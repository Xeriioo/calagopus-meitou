pub mod get {
    use crate::{admin::Admin, releases, routes::context::Context};
    use serde::Serialize;
    use serde_json::Value;
    use shared::{
        ApiError, GetState,
        models::{server::GetServer, user::GetPermissionManager},
        response::{ApiResponse, ApiResponseResult},
    };
    use utoipa::ToSchema;

    #[derive(ToSchema, Serialize)]
    struct Overview {
        detected: bool,
        #[schema(value_type = String)]
        state: wings_api::ServerState,
        /// The installed release tag; `null` before the first install.
        version: Option<String>,
        /// The newest stable release, when GitHub could be reached.
        latest: Option<releases::Release>,
        /// Releases newer than the installed one, newest first.
        newer: Vec<releases::Release>,
        releases_error: Option<String>,
        /// `status --json` of the running server: version, players, day, clock, pause.
        #[schema(value_type = Option<Object>)]
        status: Option<Value>,
        /// Why the running server's admin API could not be reached.
        admin_error: Option<String>,
    }

    /// The server's state, installed version, available updates and live status.
    #[utoipa::path(get, path = "/", responses(
        (status = OK, body = inline(Overview)),
        (status = UNAUTHORIZED, body = ApiError),
    ), params(("server" = uuid::Uuid, description = "The server ID")))]
    pub async fn route(
        state: GetState,
        permissions: GetPermissionManager,
        server: GetServer,
    ) -> ApiResponseResult {
        permissions.has_server_permission("meitou.read")?;
        let ctx = Context::load(&state, &server).await?;

        let (releases, releases_error) = match releases::stable(&state).await {
            Ok(releases) => (releases, None),
            Err(err) => {
                tracing::warn!("meitou releases could not be read: {err:#}");
                (
                    Vec::new(),
                    Some(format!("GitHub could not be reached: {err}")),
                )
            }
        };
        let newer = releases::newer_than(&releases, ctx.version.as_deref())
            .into_iter()
            .cloned()
            .collect();

        let (status, admin_error) = if ctx.detected && ctx.running() {
            match live_status(&ctx).await {
                Ok(status) => (Some(status), None),
                Err(err) => (None, Some(err)),
            }
        } else {
            (None, None)
        };

        ApiResponse::new_serialized(Overview {
            detected: ctx.detected,
            state: ctx.state,
            version: ctx.version,
            latest: releases.first().cloned(),
            newer,
            releases_error,
            status,
            admin_error,
        })
        .ok()
    }

    async fn live_status(ctx: &Context<'_>) -> Result<Value, String> {
        let admin = Admin::connect(&ctx.wings).await.map_err(|err| err.0)?;
        let text = admin.command("status --json").await.map_err(|err| err.0)?;
        serde_json::from_str(&text).map_err(|_| text.chars().take(200).collect())
    }
}
