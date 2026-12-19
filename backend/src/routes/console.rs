pub mod post {
    use crate::{
        admin::Admin,
        routes::context::{Context, unprocessable},
    };
    use serde::{Deserialize, Serialize};
    use shared::{
        ApiError, GetState,
        models::{
            server::{GetServer, GetServerActivityLogger},
            user::GetPermissionManager,
        },
        response::{ApiResponse, ApiResponseResult},
    };
    use utoipa::ToSchema;

    #[derive(ToSchema, Deserialize)]
    pub struct Payload {
        /// One console command, as typed in RCON (`help` lists them).
        command: String,
    }

    #[derive(ToSchema, Serialize)]
    struct Reply {
        reply: String,
    }

    /// Runs any console command, cheats and world edits included, and returns its answer.
    #[utoipa::path(post, path = "/console", responses(
        (status = OK, body = inline(Reply)),
        (status = UNAUTHORIZED, body = ApiError),
        (status = CONFLICT, body = ApiError),
        (status = UNPROCESSABLE_ENTITY, body = ApiError),
        (status = BAD_GATEWAY, body = ApiError),
    ), params(("server" = uuid::Uuid, description = "The server ID")), request_body = inline(Payload))]
    pub async fn route(
        state: GetState,
        permissions: GetPermissionManager,
        server: GetServer,
        activity_logger: GetServerActivityLogger,
        shared::Payload(data): shared::Payload<Payload>,
    ) -> ApiResponseResult {
        permissions.has_server_permission("meitou.console")?;
        let command = data.command.trim();
        if command.is_empty() || command.len() > 1000 || command.chars().any(char::is_control) {
            return Err(unprocessable(
                "the command must be one line of at most 1000 characters",
            ));
        }

        let ctx = Context::load_detected(&state, &server).await?;
        ctx.require_running()?;
        let admin = Admin::connect(&ctx.wings)
            .await
            .map_err(|err| err.response())?;
        let reply = admin.command(command).await.map_err(|err| err.response())?;
        activity_logger
            .log(
                "server:meitou.console",
                serde_json::json!({ "command": command }),
            )
            .await;
        ApiResponse::new_serialized(Reply { reply }).ok()
    }
}
