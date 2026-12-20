/// Parses a `--json` console answer; the server answers plain text for errors.
fn json_answer(text: String) -> Result<serde_json::Value, shared::response::ApiResponse> {
    serde_json::from_str(&text)
        .map_err(|_| crate::admin::AdminError(text.chars().take(300).collect()).response())
}

pub mod get {
    use crate::{admin::Admin, routes::context::Context};
    use serde::Serialize;
    use serde_json::Value;
    use shared::{
        ApiError, GetState,
        models::{server::GetServer, user::GetPermissionManager},
        response::{ApiResponse, ApiResponseResult},
    };
    use utoipa::ToSchema;

    #[derive(ToSchema, Serialize)]
    struct Players {
        /// `players --json`: seat, identity, name, faction, ping, host, connected, muted.
        #[schema(value_type = Vec<Object>)]
        players: Value,
        /// `bans --json`: identity, name, reason, by, at, until.
        #[schema(value_type = Vec<Object>)]
        bans: Value,
        /// `warnings --json` (Meitou 0.39+): id, identity, name, reason, by, at, seen.
        /// `null` when the server has no `warnings` command.
        #[schema(value_type = Option<Vec<Object>>)]
        warnings: Option<Value>,
    }

    /// The server's seats, active bans and warnings.
    #[utoipa::path(get, path = "/players", responses(
        (status = OK, body = inline(Players)),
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
        let players = admin
            .command("players --json")
            .await
            .map_err(|err| err.response())?;
        let bans = admin
            .command("bans --json")
            .await
            .map_err(|err| err.response())?;
        // Older servers answer "unknown command" in plain text.
        let warnings = admin
            .command("warnings --json")
            .await
            .map_err(|err| err.response())?;
        ApiResponse::new_serialized(Players {
            players: super::json_answer(players)?,
            bans: super::json_answer(bans)?,
            warnings: serde_json::from_str::<Value>(&warnings)
                .ok()
                .filter(Value::is_array),
        })
        .ok()
    }
}
