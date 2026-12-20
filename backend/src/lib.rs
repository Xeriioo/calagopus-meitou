use indexmap::IndexMap;
use shared::{
    State,
    extensions::{
        Extension, ExtensionPermissionsBuilder, ExtensionRouteBuilder,
        background_tasks::BackgroundTaskBuilder,
    },
    permissions::PermissionGroup,
};

mod admin;
mod meitou;
mod modsettings;
mod releases;
mod routes;
mod saves;
mod share;
mod updates;
mod wings;
mod workshop;

/// Server permission group checked by every route of the extension.
pub const PERMISSION_GROUP: &str = "meitou";

#[derive(Default)]
pub struct ExtensionStruct;

#[async_trait::async_trait]
impl Extension for ExtensionStruct {
    async fn initialize_router(
        &mut self,
        state: State,
        builder: ExtensionRouteBuilder,
    ) -> ExtensionRouteBuilder {
        builder
            .add_client_server_api_router(|router| router.nest("/meitou", routes::router(&state)))
            .add_global_router(|router| router.merge(routes::public_router(&state)))
    }

    async fn initialize_background_tasks(
        &mut self,
        _state: State,
        builder: BackgroundTaskBuilder,
    ) -> BackgroundTaskBuilder {
        // restarts empty Meitou servers whose Workshop mods have updates (see updates.rs)
        builder
            .add_task("meitou_mod_updates", async |state| {
                tokio::time::sleep(updates::TICK).await;
                updates::run(&state).await
            })
            .await;
        // archives the saves of servers with automatic backups on (see saves.rs)
        builder
            .add_task("meitou_save_backups", async |state| {
                tokio::time::sleep(saves::TICK).await;
                saves::run(&state).await
            })
            .await;
        builder
    }

    async fn initialize_permissions(
        &mut self,
        _state: State,
        builder: ExtensionPermissionsBuilder,
    ) -> ExtensionPermissionsBuilder {
        builder.add_server_permission_group(
            PERMISSION_GROUP,
            PermissionGroup {
                description: "Run the Meitou (Kenshi multiplayer) server: live view, players, chat, console, mods and world settings.",
                permissions: IndexMap::from([
                    ("read", "Allows viewing the server's live state, players, bans, warnings, chat, map, load, history, saves, mods and world settings."),
                    ("players", "Allows kicking, warning, banning, unbanning, muting, unmuting and unsticking players."),
                    ("chat", "Allows announcing messages to every player."),
                    ("world", "Allows saving the world, loading or importing a save, choosing the save the next start runs, and holding the game speed, moving the clock and setting the weather."),
                    ("backups", "Allows archiving, restoring, copying, renaming and deleting saves and their archives, and the automatic backups."),
                    ("console", "Allows running any server command (RCON), cheats and world edits included."),
                    ("mods", "Allows changing the server's mod load order and mod settings, adding Workshop mods, applying mod updates (with control.restart), the automatic updates and the public mod list link."),
                    ("settings", "Allows changing the world settings (meitou.server.json)."),
                ]),
            },
        )
    }
}
