pub mod get {
    use crate::{
        meitou::{self, InstalledMod},
        routes::context::Context,
        workshop::{self, WorkshopItem},
    };
    use serde::Serialize;
    use shared::{
        ApiError, GetState,
        models::{server::GetServer, user::GetPermissionManager},
        response::{ApiResponse, ApiResponseResult},
    };
    use utoipa::ToSchema;

    #[derive(ToSchema, Serialize)]
    struct ModView {
        #[serde(flatten)]
        installed: InstalledMod,
        /// The item's current Workshop details, when Steam answered.
        workshop: Option<WorkshopItem>,
    }

    #[derive(ToSchema, Serialize)]
    struct Mods {
        /// The server's load order; `null` until the first start copies the install's.
        enabled: Option<Vec<String>>,
        /// The mods the last start found in the Kenshi install.
        installed: Vec<ModView>,
        /// Whether a start has written the inventory yet.
        inventory_found: bool,
        workshop_error: Option<String>,
    }

    /// The load order and the mods available in the Kenshi install, with their Workshop details.
    #[utoipa::path(get, path = "/mods", responses(
        (status = OK, body = inline(Mods)),
        (status = UNAUTHORIZED, body = ApiError),
        (status = NOT_FOUND, body = ApiError),
    ), params(("server" = uuid::Uuid, description = "The server ID")))]
    pub async fn route(
        state: GetState,
        permissions: GetPermissionManager,
        server: GetServer,
    ) -> ApiResponseResult {
        permissions.has_server_permission("meitou.read")?;
        let ctx = Context::load_detected(&state, &server).await?;
        let (cfg, inventory) = tokio::try_join!(
            ctx.wings.read(meitou::MODS_CFG, meitou::MAX_TEXT_FILE),
            ctx.wings.read(meitou::INVENTORY, 4 * meitou::MAX_TEXT_FILE),
        )?;
        let enabled = cfg.map(|bytes| meitou::parse_mods_cfg(&String::from_utf8_lossy(&bytes)));
        let inventory_found = inventory.is_some();
        let installed = inventory
            .map(|bytes| meitou::parse_inventory(&String::from_utf8_lossy(&bytes)))
            .unwrap_or_default();

        let mut ids: Vec<String> = installed
            .iter()
            .filter_map(|m| m.workshop_id.clone())
            .collect();
        ids.sort();
        ids.dedup();
        let (details, workshop_error) = if ids.is_empty() {
            (Default::default(), None)
        } else {
            match workshop::items(&ids).await {
                Ok(details) => (details, None),
                Err(err) => (Default::default(), Some(err)),
            }
        };

        let installed = installed
            .into_iter()
            .map(|installed| ModView {
                workshop: installed
                    .workshop_id
                    .as_ref()
                    .and_then(|id| details.get(id).cloned()),
                installed,
            })
            .collect();

        ApiResponse::new_serialized(Mods {
            enabled,
            installed,
            inventory_found,
            workshop_error,
        })
        .ok()
    }
}

pub mod put {
    use crate::{
        meitou,
        routes::context::{Context, MutationResult, unprocessable},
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
        /// The enabled mods in load order (`Name.mod` entries).
        enabled: Vec<String>,
    }

    /// Replaces the server's load order; players need the same mods to join after the restart.
    #[utoipa::path(put, path = "/mods", responses(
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
        permissions.has_server_permission("meitou.mods")?;
        if data.enabled.len() > meitou::MAX_MODS {
            return Err(unprocessable(format!("at most {} mods", meitou::MAX_MODS)));
        }
        let mut entries: Vec<String> = Vec::with_capacity(data.enabled.len());
        for entry in &data.enabled {
            let entry = entry.trim();
            meitou::validate_mod_entry(entry).map_err(unprocessable)?;
            if entries.iter().any(|known| known == entry) {
                return Err(unprocessable(format!("{entry} is listed twice")));
            }
            entries.push(entry.to_string());
        }

        let ctx = Context::load_detected(&state, &server).await?;
        ctx.require_stable()?;
        ctx.wings
            .write(
                &activity_logger,
                meitou::MODS_CFG,
                user.uuid,
                meitou::render_mods_cfg(&entries).into_bytes(),
            )
            .await?;
        activity_logger
            .log(
                "server:meitou.mods",
                serde_json::json!({ "enabled": entries.len() }),
            )
            .await;
        ApiResponse::new_serialized(MutationResult {
            restart_required: ctx.running(),
        })
        .ok()
    }
}
