//! Workshop mod updates of one server: what waits, the history, the automatic restart settings,
//! a manual "update now" and adding a mod by its Workshop link.
use crate::updates::{AutoUpdate, HistoryEntry, LastCheck, Pending};
use serde::Serialize;
use utoipa::ToSchema;

#[derive(ToSchema, Serialize)]
pub struct Updates {
    pending: Vec<Pending>,
    queued: Vec<String>,
    history: Vec<HistoryEntry>,
    auto_update: AutoUpdate,
    last_check: Option<LastCheck>,
    /// Whether the server's start script records installed Workshop times (egg with SteamCMD).
    tracking: bool,
}

pub mod get {
    use super::Updates;
    use crate::{routes::context::Context, updates};
    use shared::{
        ApiError, GetState,
        models::{server::GetServer, user::GetPermissionManager},
        response::{ApiResponse, ApiResponseResult},
    };

    /// Workshop mods newer on Steam than the server's copies, queued additions and the history.
    #[utoipa::path(get, path = "/mods/updates", responses(
        (status = OK, body = inline(Updates)),
        (status = UNAUTHORIZED, body = ApiError),
        (status = NOT_FOUND, body = ApiError),
        (status = BAD_GATEWAY, body = ApiError),
    ), params(("server" = uuid::Uuid, description = "The server ID")))]
    pub async fn route(
        state: GetState,
        permissions: GetPermissionManager,
        server: GetServer,
    ) -> ApiResponseResult {
        permissions.has_server_permission("meitou.read")?;
        let ctx = Context::load_detected(&state, &server).await?;
        let overview = updates::overview(&ctx.wings).await?;
        ApiResponse::new_serialized(Updates {
            pending: overview.pending,
            queued: overview.queued,
            history: overview.history,
            auto_update: overview.settings,
            last_check: updates::last_check(server.uuid),
            tracking: overview.tracking,
        })
        .ok()
    }
}

pub mod settings {
    use crate::{
        meitou,
        routes::context::{Context, unprocessable},
        updates::{AutoUpdate, MAX_INTERVAL, MIN_INTERVAL},
    };
    use shared::{
        ApiError, GetState,
        models::{
            server::{GetServer, GetServerActivityLogger},
            user::{GetPermissionManager, GetUser},
        },
        response::{ApiResponse, ApiResponseResult},
    };

    /// Turns automatic updates on or off and sets how often they are checked.
    #[utoipa::path(put, path = "/mods/auto-update", responses(
        (status = OK, body = AutoUpdate),
        (status = UNAUTHORIZED, body = ApiError),
        (status = UNPROCESSABLE_ENTITY, body = ApiError),
    ), params(("server" = uuid::Uuid, description = "The server ID")), request_body = AutoUpdate)]
    pub async fn route(
        state: GetState,
        permissions: GetPermissionManager,
        user: GetUser,
        server: GetServer,
        activity_logger: GetServerActivityLogger,
        shared::Payload(data): shared::Payload<AutoUpdate>,
    ) -> ApiResponseResult {
        permissions.has_server_permission("meitou.mods")?;
        if !(MIN_INTERVAL..=MAX_INTERVAL).contains(&data.interval_minutes) {
            return Err(unprocessable(format!(
                "the interval must be between {MIN_INTERVAL} and {MAX_INTERVAL} minutes"
            )));
        }
        let ctx = Context::load_detected(&state, &server).await?;
        let body = serde_json::to_vec_pretty(&data).unwrap_or_default();
        ctx.wings
            .write(&activity_logger, meitou::AUTO_UPDATE, user.uuid, body)
            .await?;
        activity_logger
            .log(
                "server:meitou.mods.auto-update-settings",
                serde_json::to_value(&data).unwrap_or_default(),
            )
            .await;
        ApiResponse::new_serialized(data).ok()
    }
}

pub mod now {
    use crate::{routes::context::Context, updates};
    use serde::Serialize;
    use shared::{
        ApiError, GetState,
        models::{
            server::{GetServer, GetServerActivityLogger},
            user::GetPermissionManager,
        },
        response::{ApiResponse, ApiResponseResult},
    };
    use utoipa::ToSchema;

    #[derive(ToSchema, Serialize)]
    struct Reply {
        /// The server was restarted; otherwise the updates apply at its next start.
        restarted: bool,
    }

    /// Applies waiting Workshop updates: restarts a running server (its stop saves the world).
    #[utoipa::path(post, path = "/mods/update", responses(
        (status = OK, body = inline(Reply)),
        (status = UNAUTHORIZED, body = ApiError),
        (status = CONFLICT, body = ApiError),
    ), params(("server" = uuid::Uuid, description = "The server ID")))]
    pub async fn route(
        state: GetState,
        permissions: GetPermissionManager,
        server: GetServer,
        activity_logger: GetServerActivityLogger,
    ) -> ApiResponseResult {
        permissions.has_server_permission("meitou.mods")?;
        permissions.has_server_permission("control.restart")?;
        let ctx = Context::load_detected(&state, &server).await?;
        ctx.require_stable()?;
        let restarted = ctx.running();
        if restarted {
            updates::restart(&ctx.wings).await?;
        }
        activity_logger
            .log(
                "server:meitou.mods.update",
                serde_json::json!({ "restarted": restarted }),
            )
            .await;
        ApiResponse::new_serialized(Reply { restarted }).ok()
    }
}

pub mod add {
    use crate::{
        meitou,
        routes::context::{Context, unprocessable},
        updates, workshop,
        workshop::WorkshopItem,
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

    const MAX_QUEUE: usize = 200;

    #[derive(ToSchema, Deserialize)]
    pub struct Payload {
        /// A Workshop id or `steamcommunity.com/sharedfiles/filedetails/?id=` link.
        item: String,
    }

    /// Queues a Workshop mod: downloaded and appended to the load order at the next start.
    #[utoipa::path(post, path = "/mods/workshop", responses(
        (status = OK, body = WorkshopItem),
        (status = UNAUTHORIZED, body = ApiError),
        (status = UNPROCESSABLE_ENTITY, body = ApiError),
        (status = BAD_GATEWAY, body = ApiError),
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
        let id = updates::workshop_id(&data.item)
            .ok_or_else(|| unprocessable("give a Workshop link or item id"))?;
        let item = workshop::items(std::slice::from_ref(&id))
            .await
            .map_err(|err| {
                ApiResponse::error(err).with_status(axum::http::StatusCode::BAD_GATEWAY)
            })?
            .remove(&id)
            .ok_or_else(|| unprocessable("this is not a public Kenshi Workshop item"))?;

        let ctx = Context::load_detected(&state, &server).await?;
        let current = ctx
            .wings
            .read(meitou::WORKSHOP_QUEUE, 64 * 1024)
            .await?
            .map(|bytes| String::from_utf8_lossy(&bytes).into_owned())
            .unwrap_or_default();
        let mut queue = updates::parse_queue(&current);
        if !queue.contains(&id) {
            if queue.len() >= MAX_QUEUE {
                return Err(unprocessable("too many mods are already queued"));
            }
            queue.push(id.clone());
            let mut body = queue.join("\n");
            body.push('\n');
            ctx.wings
                .write(
                    &activity_logger,
                    meitou::WORKSHOP_QUEUE,
                    user.uuid,
                    body.into_bytes(),
                )
                .await?;
        }
        activity_logger
            .log(
                "server:meitou.mods.add",
                serde_json::json!({ "id": id, "title": item.title }),
            )
            .await;
        ApiResponse::new_serialized(item).ok()
    }
}
