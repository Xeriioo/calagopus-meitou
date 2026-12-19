//! The mods' settings kept in the server's `meitou.user.json`.
use crate::modsettings::ModSettings;
use serde::Serialize;
use utoipa::ToSchema;

#[derive(ToSchema, Serialize)]
pub struct ModSettingsView {
    mods: Vec<ModSettings>,
    /// Whether `meitou.user.json` exists yet (the server writes it once a setting changes).
    config_found: bool,
    /// Whether the inventory lists code and Lua mods (eggs from this release on).
    inventory_detailed: bool,
    /// The server writes the file when it closes: values are changed while it is stopped.
    editable: bool,
}

pub mod get {
    use super::ModSettingsView;
    use crate::{
        meitou, modsettings,
        routes::context::{Context, unprocessable},
    };
    use shared::{
        ApiError, GetState,
        models::{server::GetServer, user::GetPermissionManager},
        response::{ApiResponse, ApiResponseResult},
    };

    /// The code and Lua mods that can have settings, with the values the server keeps for them.
    #[utoipa::path(get, path = "/mods/settings", responses(
        (status = OK, body = inline(ModSettingsView)),
        (status = UNAUTHORIZED, body = ApiError),
        (status = NOT_FOUND, body = ApiError),
        (status = UNPROCESSABLE_ENTITY, body = ApiError),
    ), params(("server" = uuid::Uuid, description = "The server ID")))]
    pub async fn route(
        state: GetState,
        permissions: GetPermissionManager,
        server: GetServer,
    ) -> ApiResponseResult {
        permissions.has_server_permission("meitou.read")?;
        let ctx = Context::load_detected(&state, &server).await?;
        let (config, inventory, cfg) = tokio::try_join!(
            ctx.wings
                .read(meitou::USER_CONFIG, meitou::MAX_TEXT_FILE * 4),
            ctx.wings.read(meitou::INVENTORY, 4 * meitou::MAX_TEXT_FILE),
            ctx.wings.read(meitou::MODS_CFG, meitou::MAX_TEXT_FILE),
        )?;
        let config_found = config.is_some();
        let config = modsettings::parse_config(config.as_deref()).map_err(unprocessable)?;
        let inventory_text = inventory
            .map(|bytes| String::from_utf8_lossy(&bytes).into_owned())
            .unwrap_or_default();
        let inventory_detailed = inventory_text
            .lines()
            .any(|line| line.split('\t').count() >= 7);
        let installed = meitou::parse_inventory(&inventory_text);
        let enabled = cfg
            .map(|bytes| meitou::parse_mods_cfg(&String::from_utf8_lossy(&bytes)))
            .unwrap_or_default();
        ApiResponse::new_serialized(ModSettingsView {
            mods: modsettings::collect(&config, &installed, &enabled),
            config_found,
            inventory_detailed,
            editable: matches!(ctx.state, wings_api::ServerState::Offline),
        })
        .ok()
    }
}

pub mod put {
    use crate::{
        meitou, modsettings,
        routes::context::{Context, conflict, unprocessable},
    };
    use serde::Deserialize;
    use serde_json::Value;
    use shared::{
        ApiError, GetState,
        models::{
            server::{GetServer, GetServerActivityLogger},
            user::{GetPermissionManager, GetUser},
        },
        response::{ApiResponse, ApiResponseResult},
    };
    use std::collections::BTreeMap;
    use utoipa::ToSchema;

    #[derive(ToSchema, Deserialize)]
    pub struct Payload {
        /// A code mod id or `lua:<mod name>`.
        id: String,
        /// Every value kept for the mod; a key left out goes back to the mod's default.
        values: BTreeMap<String, String>,
    }

    /// Replaces the values kept for one mod; the server must be stopped.
    #[utoipa::path(put, path = "/mods/settings", responses(
        (status = OK, body = inline(Payload)),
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
        permissions.has_server_permission("meitou.mods")?;
        let ctx = Context::load_detected(&state, &server).await?;
        if !matches!(ctx.state, wings_api::ServerState::Offline) {
            return Err(conflict(
                "stop the server first: it writes its mod settings back when it closes",
            ));
        }
        let mut config = modsettings::parse_config(
            ctx.wings
                .read(meitou::USER_CONFIG, meitou::MAX_TEXT_FILE * 4)
                .await?
                .as_deref(),
        )
        .map_err(unprocessable)?;
        modsettings::apply(&mut config, &data.id, &data.values).map_err(unprocessable)?;
        let mut text = serde_json::to_string_pretty(&Value::Object(config))
            .map_err(|err| unprocessable(err.to_string()))?;
        text.push('\n');
        ctx.wings
            .write(
                &activity_logger,
                meitou::USER_CONFIG,
                user.uuid,
                text.into_bytes(),
            )
            .await?;
        activity_logger
            .log(
                "server:meitou.mods.settings",
                serde_json::json!({ "mod": data.id, "keys": data.values.keys().collect::<Vec<_>>() }),
            )
            .await;
        ApiResponse::new_serialized(serde_json::json!({ "id": data.id, "values": data.values }))
            .ok()
    }
}
