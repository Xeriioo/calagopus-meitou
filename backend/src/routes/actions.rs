pub mod post {
    use crate::{
        admin::Admin,
        meitou,
        routes::context::{Context, not_found, unprocessable},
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
        /// kick, ban, unban, mute, unmute, unstuck, say, save or load.
        action: String,
        /// The player's identity (or a name without spaces).
        target: Option<String>,
        /// Ban length in minutes, 0 for permanent.
        minutes: Option<u32>,
        /// Ban reason, or the announce text for `say`.
        text: Option<String>,
        /// Save name for `save` / `load`; the quicksave when empty.
        name: Option<String>,
        /// `unstuck`: move every living character instead of the selected one.
        all: Option<bool>,
    }

    #[derive(ToSchema, Serialize)]
    struct Reply {
        /// The server's answer.
        reply: String,
    }

    /// Runs one typed admin action through the server's console dispatcher.
    #[utoipa::path(post, path = "/actions", responses(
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
        server: GetServer,
        activity_logger: GetServerActivityLogger,
        shared::Payload(data): shared::Payload<Payload>,
    ) -> ApiResponseResult {
        let permission = match data.action.as_str() {
            "kick" | "ban" | "unban" | "mute" | "unmute" | "unstuck" => "meitou.players",
            "say" => "meitou.chat",
            "save" | "load" => "meitou.world",
            _ => return Err(not_found("unknown action")),
        };
        permissions.has_server_permission(permission)?;
        let line = command_line(&data).map_err(unprocessable)?;

        let ctx = Context::load_detected(&state, &server).await?;
        ctx.require_running()?;
        let admin = Admin::connect(&ctx.wings)
            .await
            .map_err(|err| err.response())?;
        let reply = admin.command(&line).await.map_err(|err| err.response())?;
        activity_logger
            .log(
                format!("server:meitou.{}", data.action),
                serde_json::json!({ "command": line }),
            )
            .await;
        ApiResponse::new_serialized(Reply { reply }).ok()
    }

    fn command_line(data: &Payload) -> Result<String, String> {
        let target = || -> Result<&str, String> {
            let target = data.target.as_deref().unwrap_or_default().trim();
            meitou::validate_target(target)?;
            Ok(target)
        };
        Ok(match data.action.as_str() {
            "kick" | "unban" | "mute" | "unmute" => format!("{} {}", data.action, target()?),
            "ban" => {
                let reason = meitou::clean_text(data.text.as_deref().unwrap_or_default(), 200)?;
                let minutes = data.minutes.unwrap_or(0).min(10 * 365 * 24 * 60);
                format!("ban {} {minutes} {reason}", target()?)
                    .trim_end()
                    .to_string()
            }
            "unstuck" => {
                let mut line = format!("unstuck {}", target()?);
                if data.all == Some(true) {
                    line.push_str(" --all");
                }
                line
            }
            "say" => {
                let text = meitou::clean_text(data.text.as_deref().unwrap_or_default(), 300)?;
                if text.is_empty() {
                    return Err("the message is empty".into());
                }
                format!("say {text}")
            }
            action => match data
                .name
                .as_deref()
                .map(str::trim)
                .filter(|name| !name.is_empty())
            {
                Some(name) => format!("{action} {}", meitou::save_argument(name)?),
                None => action.to_string(),
            },
        })
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        fn payload(action: &str) -> Payload {
            Payload {
                action: action.into(),
                target: Some("76561198000000001".into()),
                minutes: Some(60),
                text: Some("griefing".into()),
                name: None,
                all: None,
            }
        }

        #[test]
        fn builds_console_lines() {
            assert_eq!(
                command_line(&payload("ban")).unwrap(),
                "ban 76561198000000001 60 griefing"
            );
            assert_eq!(
                command_line(&payload("kick")).unwrap(),
                "kick 76561198000000001"
            );
            assert_eq!(command_line(&payload("say")).unwrap(), "say griefing");
            assert_eq!(command_line(&payload("save")).unwrap(), "save");
            let mut load = payload("load");
            load.name = Some("before raid".into());
            assert_eq!(command_line(&load).unwrap(), "load \"before raid\"");
            let mut bad = payload("kick");
            bad.target = Some("a b".into());
            assert!(command_line(&bad).is_err());
        }
    }
}
