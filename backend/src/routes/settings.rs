pub mod get {
    use crate::{
        meitou,
        routes::context::{Context, unprocessable},
    };
    use serde::Serialize;
    use serde_json::{Map, Value};
    use shared::{
        ApiError, GetState,
        models::{server::GetServer, user::GetPermissionManager},
        response::{ApiResponse, ApiResponseResult},
    };
    use utoipa::ToSchema;

    #[derive(ToSchema, Serialize)]
    struct Settings {
        /// The file's keys; empty when the file does not exist (every option at its default).
        #[schema(value_type = Object)]
        settings: Map<String, Value>,
        exists: bool,
    }

    /// The world settings file (`meitou.server.json`).
    #[utoipa::path(get, path = "/settings", responses(
        (status = OK, body = inline(Settings)),
        (status = UNAUTHORIZED, body = ApiError),
        (status = UNPROCESSABLE_ENTITY, body = ApiError),
    ), params(("server" = uuid::Uuid, description = "The server ID")))]
    pub async fn route(
        state: GetState,
        permissions: GetPermissionManager,
        server: GetServer,
    ) -> ApiResponseResult {
        permissions.has_server_permission("meitou.read")?;
        let ctx = Context::load_detected(&state, &server).await?;
        let file = ctx
            .wings
            .read(meitou::SETTINGS_FILE, meitou::MAX_TEXT_FILE)
            .await?;
        let exists = file.is_some();
        let settings = match file {
            Some(bytes) => {
                meitou::parse_settings(&String::from_utf8_lossy(&bytes)).map_err(unprocessable)?
            }
            None => Map::new(),
        };
        ApiResponse::new_serialized(Settings { settings, exists }).ok()
    }
}

pub mod put {
    use crate::{
        meitou,
        routes::context::{Context, MutationResult, unprocessable},
    };
    use serde::Deserialize;
    use serde_json::{Map, Value};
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
        /// Keys to set; `null` removes a key so the server's default applies.
        #[schema(value_type = Object)]
        changes: Map<String, Value>,
    }

    /// Changes world settings; the server reads them at its next start.
    #[utoipa::path(put, path = "/settings", responses(
        (status = OK, body = inline(MutationResult)),
        (status = UNAUTHORIZED, body = ApiError),
        (status = CONFLICT, body = ApiError),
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
        permissions.has_server_permission("meitou.settings")?;
        let ctx = Context::load_detected(&state, &server).await?;
        ctx.require_stable()?;
        let mut file = match ctx
            .wings
            .read(meitou::SETTINGS_FILE, meitou::MAX_TEXT_FILE)
            .await?
        {
            Some(bytes) => {
                meitou::parse_settings(&String::from_utf8_lossy(&bytes)).map_err(unprocessable)?
            }
            None => Map::new(),
        };
        meitou::apply_settings(&mut file, &data.changes).map_err(unprocessable)?;
        let mut text = serde_json::to_string_pretty(&Value::Object(file))
            .map_err(|err| unprocessable(err.to_string()))?;
        text.push('\n');
        ctx.wings
            .write(
                &activity_logger,
                meitou::SETTINGS_FILE,
                user.uuid,
                text.into_bytes(),
            )
            .await?;
        activity_logger
            .log(
                "server:meitou.settings",
                serde_json::json!({ "keys": data.changes.keys().collect::<Vec<_>>() }),
            )
            .await;
        ApiResponse::new_serialized(MutationResult {
            restart_required: ctx.running(),
        })
        .ok()
    }
}
