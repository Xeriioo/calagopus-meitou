//! The saves page: the save folders and their archives, what the next start runs, the automatic
//! backups, and the actions on them.
use crate::saves::{BackupInfo, LastRun, SaveInfo, Schedule};
use serde::Serialize;
use utoipa::ToSchema;

#[derive(ToSchema, Serialize)]
pub struct SavesView {
    /// Save folders, newest first (the one `--continue` loads comes first).
    saves: Vec<SaveInfo>,
    /// Archives in `data/.meitou/backups`, newest first.
    backups: Vec<BackupInfo>,
    /// A save name, `@new`, or `null` (the newest save, or a new world when there is none).
    next_start: Option<String>,
    /// Whether the server's start script reads `next_start` (reinstall to get it).
    start_supported: bool,
    schedule: Schedule,
    last_run: Option<LastRun>,
}

pub mod get {
    use super::SavesView;
    use crate::{
        meitou,
        routes::context::Context,
        saves::{self, Schedule},
    };
    use shared::{
        ApiError, GetState,
        models::{server::GetServer, user::GetPermissionManager},
        response::{ApiResponse, ApiResponseResult},
    };

    /// The saves, their archives and the backup settings; works with the server stopped.
    #[utoipa::path(get, path = "/saves", responses(
        (status = OK, body = inline(SavesView)),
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
        let (saves, backups, start, schedule, start_supported) = tokio::join!(
            saves::scan(&ctx.wings, true),
            saves::backups(&ctx.wings),
            ctx.wings.read(meitou::START_SAVE, 4096),
            ctx.wings.read(meitou::BACKUP_SCHEDULE, 4096),
            saves::start_supported(&ctx.wings),
        );
        ApiResponse::new_serialized(SavesView {
            saves: saves?,
            backups: backups?,
            next_start: saves::parse_start(start?.as_deref()),
            start_supported,
            schedule: Schedule::parse(schedule?.as_deref()),
            last_run: saves::last_run(server.uuid),
        })
        .ok()
    }
}

pub mod schedule {
    use crate::{
        meitou,
        routes::context::{Context, unprocessable},
        saves::Schedule,
    };
    use shared::{
        ApiError, GetState,
        models::{
            server::{GetServer, GetServerActivityLogger},
            user::{GetPermissionManager, GetUser},
        },
        response::{ApiResponse, ApiResponseResult},
    };

    /// Turns the automatic backups on or off, with their interval and how many are kept.
    #[utoipa::path(put, path = "/saves/schedule", responses(
        (status = OK, body = Schedule),
        (status = UNAUTHORIZED, body = ApiError),
        (status = UNPROCESSABLE_ENTITY, body = ApiError),
    ), params(("server" = uuid::Uuid, description = "The server ID")), request_body = Schedule)]
    pub async fn route(
        state: GetState,
        permissions: GetPermissionManager,
        user: GetUser,
        server: GetServer,
        activity_logger: GetServerActivityLogger,
        shared::Payload(data): shared::Payload<Schedule>,
    ) -> ApiResponseResult {
        permissions.has_server_permission("meitou.backups")?;
        data.validate().map_err(unprocessable)?;
        let ctx = Context::load_detected(&state, &server).await?;
        let body = serde_json::to_vec_pretty(&data).unwrap_or_default();
        ctx.wings
            .write(&activity_logger, meitou::BACKUP_SCHEDULE, user.uuid, body)
            .await?;
        activity_logger
            .log(
                "server:meitou.saves.schedule",
                serde_json::to_value(&data).unwrap_or_default(),
            )
            .await;
        ApiResponse::new_serialized(data).ok()
    }
}

pub mod actions {
    use crate::{
        admin::Admin,
        meitou,
        routes::context::{Context, conflict, not_found, unprocessable},
        saves,
    };
    use serde::{Deserialize, Serialize};
    use shared::{
        ApiError, GetState,
        models::{
            server::{GetServer, GetServerActivityLogger},
            user::{GetPermissionManager, GetUser},
        },
        response::{ApiResponse, ApiResponseResult},
    };
    use utoipa::ToSchema;

    #[derive(ToSchema, Deserialize, Default)]
    #[serde(default)]
    pub struct Payload {
        /// save, load, import, backup, restore, duplicate, rename, delete, delete-backup or start.
        action: String,
        /// The save (`name` or `group/name`); for `start`, `@new` or empty to clear.
        name: Option<String>,
        /// New folder name for duplicate, rename and restore.
        target: Option<String>,
        /// The archive for restore and delete-backup.
        file: Option<String>,
        /// load and import: save the world and archive it first. delete: archive the save first.
        backup_first: bool,
        /// restore: replace a save of that name (it is archived first).
        overwrite: bool,
        /// import: move every player character to its faction's spawn.
        reset_positions: bool,
        /// import: what the fresh world does not take from the save.
        no_buildings: bool,
        no_research: bool,
        no_dead_npcs: bool,
        no_relations: bool,
    }

    #[derive(ToSchema, Serialize)]
    struct Reply {
        /// What happened, in words.
        reply: String,
        /// The archive written, when one was.
        backup: Option<String>,
    }

    fn required<'p>(value: &'p Option<String>, what: &str) -> Result<&'p str, ApiResponse> {
        value
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .ok_or_else(|| unprocessable(format!("{what} is missing")))
    }

    fn save_path(value: &Option<String>) -> Result<&str, ApiResponse> {
        let name = required(value, "the save")?;
        saves::validate_save_path(name).map_err(unprocessable)?;
        Ok(name)
    }

    fn new_name(value: &Option<String>) -> Result<&str, ApiResponse> {
        let name = required(value, "the new name")?;
        meitou::validate_save_name(name).map_err(unprocessable)?;
        Ok(name)
    }

    /// Whether a save folder (or anything) already has this path.
    async fn exists(wings: &crate::wings::Wings<'_>, path: &str) -> Result<bool, ApiResponse> {
        let (parent, leaf) = saves::split_save_path(path);
        Ok(wings
            .list(&parent)
            .await?
            .is_some_and(|entries| entries.iter().any(|entry| entry.name == leaf)))
    }

    async fn require_save(wings: &crate::wings::Wings<'_>, path: &str) -> Result<(), ApiResponse> {
        let folder = format!("{}/{path}", meitou::SAVE_DIR);
        if wings.list(&folder).await?.is_some_and(|entries| {
            entries
                .iter()
                .any(|entry| entry.file && entry.name == meitou::SAVE_MARKER)
        }) {
            Ok(())
        } else {
            Err(not_found("no such Meitou save"))
        }
    }

    fn load_argument(name: &str) -> Result<String, String> {
        saves::validate_save_path(name)?;
        Ok(if name.contains(char::is_whitespace) {
            format!("\"{name}\"")
        } else {
            name.to_string()
        })
    }

    /// Saves and archives the running world before a load replaces it.
    async fn safety_backup(ctx: &Context<'_>, source: &str) -> Result<String, ApiResponse> {
        let slot = saves::safety_slot(source);
        saves::save_now(&ctx.wings, slot)
            .await
            .map_err(|err| conflict(format!("the world could not be saved first: {err}")))?;
        saves::create_backup(&ctx.wings, slot, "before-load").await
    }

    fn import_line(data: &Payload, name: Option<&str>) -> Result<String, String> {
        let mut line = String::from("import");
        if let Some(name) = name {
            line.push(' ');
            line.push_str(&load_argument(name)?);
        }
        for (on, flag) in [
            (data.reset_positions, "--reset-positions"),
            (data.no_buildings, "--no-buildings"),
            (data.no_research, "--no-research"),
            (data.no_dead_npcs, "--no-dead-npcs"),
            (data.no_relations, "--no-relations"),
        ] {
            if on {
                line.push(' ');
                line.push_str(flag);
            }
        }
        Ok(line)
    }

    /// Runs one action on the saves.
    #[utoipa::path(post, path = "/saves/actions", responses(
        (status = OK, body = inline(Reply)),
        (status = UNAUTHORIZED, body = ApiError),
        (status = NOT_FOUND, body = ApiError),
        (status = CONFLICT, body = ApiError),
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
        let permission = match data.action.as_str() {
            "save" | "load" | "import" | "start" => "meitou.world",
            "backup" | "restore" | "duplicate" | "rename" | "delete" | "delete-backup" => {
                "meitou.backups"
            }
            _ => return Err(not_found("unknown action")),
        };
        permissions.has_server_permission(permission)?;
        let ctx = Context::load_detected(&state, &server).await?;
        let wings = &ctx.wings;
        let mut backup = None;

        let reply = match data.action.as_str() {
            "save" => {
                ctx.require_running()?;
                let line = match data
                    .name
                    .as_deref()
                    .map(str::trim)
                    .filter(|n| !n.is_empty())
                {
                    Some(name) => format!(
                        "save {}",
                        meitou::save_argument(name).map_err(unprocessable)?
                    ),
                    None => "save".to_string(),
                };
                command(&ctx, &line).await?
            }
            "load" | "import" => {
                ctx.require_running()?;
                let name = save_path(&data.name)?;
                require_save(wings, name).await?;
                let line = if data.action == "load" {
                    format!("load {}", load_argument(name).map_err(unprocessable)?)
                } else {
                    import_line(&data, Some(name)).map_err(unprocessable)?
                };
                if data.backup_first {
                    backup = Some(safety_backup(&ctx, name).await?);
                }
                command(&ctx, &line).await?
            }
            "start" => {
                ctx.require_stable()?;
                if !saves::start_supported(wings).await {
                    return Err(conflict(
                        "the server's start script does not read the next start choice: reinstall the server with the current egg",
                    ));
                }
                let choice = data.name.as_deref().map(str::trim).unwrap_or_default();
                if choice.is_empty() {
                    wings.delete("data/.meitou", &["start-save"]).await?;
                    "the next start continues the newest save".to_string()
                } else {
                    if choice != saves::NEW_WORLD {
                        saves::validate_save_path(choice).map_err(unprocessable)?;
                        require_save(wings, choice).await?;
                    }
                    wings
                        .write(
                            &activity_logger,
                            meitou::START_SAVE,
                            user.uuid,
                            format!("{choice}\n").into_bytes(),
                        )
                        .await?;
                    if choice == saves::NEW_WORLD {
                        "the next start creates a new world".to_string()
                    } else {
                        format!("the next start loads {choice}")
                    }
                }
            }
            "backup" => {
                ctx.require_stable()?;
                let source = match data
                    .name
                    .as_deref()
                    .map(str::trim)
                    .filter(|n| !n.is_empty())
                {
                    Some(name) => {
                        saves::validate_save_path(name).map_err(unprocessable)?;
                        name.to_string()
                    }
                    // no save named: the world as it is now
                    None => {
                        ctx.require_running()?;
                        saves::save_now(wings, saves::PANEL_SLOT)
                            .await
                            .map_err(conflict)?;
                        saves::PANEL_SLOT.to_string()
                    }
                };
                require_save(wings, &source).await?;
                let file = saves::create_backup(wings, &source, "manual").await?;
                backup = Some(file.clone());
                format!("{source} archived as {file}")
            }
            "restore" => {
                ctx.require_stable()?;
                let file = required(&data.file, "the archive")?;
                saves::validate_backup_file(file).map_err(unprocessable)?;
                let target = match &data.target {
                    Some(target) if !target.trim().is_empty() => {
                        new_name(&data.target)?.to_string()
                    }
                    _ => {
                        let (_, save) = saves::parse_backup_name(file);
                        let name = save.ok_or_else(|| unprocessable("name the restored save"))?;
                        meitou::validate_save_name(&name).map_err(unprocessable)?;
                        name
                    }
                };
                let replace = exists(wings, &target).await?;
                if replace {
                    require_save(wings, &target).await?;
                    if !data.overwrite {
                        return Err(conflict(format!(
                            "a save named {target} exists: choose another name or replace it"
                        )));
                    }
                    if ctx.running() {
                        return Err(conflict(
                            "stop the server to replace a save, or restore it under a new name",
                        ));
                    }
                    backup = Some(saves::create_backup(wings, &target, "before-restore").await?);
                }
                saves::restore(wings, file, &target, replace).await?;
                format!("{file} restored as {target}")
            }
            "duplicate" | "rename" => {
                ctx.require_stable()?;
                let name = save_path(&data.name)?;
                let target = new_name(&data.target)?;
                let (parent, leaf) = saves::split_save_path(name);
                let target_path = match name.rsplit_once('/') {
                    Some((group, _)) => format!("{group}/{target}"),
                    None => target.to_string(),
                };
                require_save(wings, name).await?;
                if exists(wings, &target_path).await? {
                    return Err(conflict(format!("a save named {target} exists")));
                }
                if data.action == "duplicate" {
                    wings.copy(&format!("{parent}/{leaf}"), target).await?;
                    format!("{name} copied to {target_path}")
                } else {
                    wings.rename(&parent, leaf, target).await?;
                    format!("{name} renamed to {target_path}")
                }
            }
            "delete" => {
                ctx.require_stable()?;
                let name = save_path(&data.name)?;
                require_save(wings, name).await?;
                if data.backup_first {
                    backup = Some(saves::create_backup(wings, name, "before-delete").await?);
                }
                let (parent, leaf) = saves::split_save_path(name);
                wings.delete(&parent, &[leaf]).await?;
                format!("{name} deleted")
            }
            _ => {
                let file = required(&data.file, "the archive")?;
                saves::validate_backup_file(file).map_err(unprocessable)?;
                wings.delete(meitou::BACKUP_DIR, &[file]).await?;
                format!("{file} deleted")
            }
        };

        activity_logger
            .log(
                format!("server:meitou.saves.{}", data.action),
                serde_json::json!({
                    "save": data.name,
                    "target": data.target,
                    "file": data.file,
                    "backup": backup,
                }),
            )
            .await;
        ApiResponse::new_serialized(Reply { reply, backup }).ok()
    }

    /// Runs a console command; the dispatcher answers refusals in text starting with `error`.
    async fn command(ctx: &Context<'_>, line: &str) -> Result<String, ApiResponse> {
        let admin = Admin::connect(&ctx.wings)
            .await
            .map_err(|err| err.response())?;
        let reply = admin.command(line).await.map_err(|err| err.response())?;
        if reply.starts_with("error") || reply.starts_with("usage") {
            return Err(conflict(reply));
        }
        Ok(reply)
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn grouped_load_argument() {
            assert_eq!(load_argument("Run 1/Day 2").unwrap(), "\"Run 1/Day 2\"");
            assert!(load_argument("../Day 2").is_err());
            assert!(load_argument("one/two/three").is_err());
        }

        #[test]
        fn import_flags() {
            let data = Payload {
                action: "import".into(),
                reset_positions: true,
                no_relations: true,
                ..Default::default()
            };
            assert_eq!(
                import_line(&data, Some("old world")).unwrap(),
                "import \"old world\" --reset-positions --no-relations"
            );
            assert_eq!(import_line(&Payload::default(), None).unwrap(), "import");
        }
    }
}
