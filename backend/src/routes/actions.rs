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
        /// kick, warn, ban, unban, mute, unmute, unstuck, say, save, speed, time or weather.
        action: String,
        /// The player's identity (or a name without spaces).
        target: Option<String>,
        /// Ban length in minutes, 0 for permanent.
        minutes: Option<u32>,
        /// Ban or warning reason, or the announce text for `say`.
        text: Option<String>,
        /// Save name for `save` (the quicksave when empty); `speed`: pause, auto or 0.25-10;
        /// `time`: hh:mm or +hours; `weather`: none, dust, acid or off.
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
            "kick" | "warn" | "ban" | "unban" | "mute" | "unmute" | "unstuck" => "meitou.players",
            "say" => "meitou.chat",
            "save" | "speed" | "time" | "weather" => "meitou.world",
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
            "warn" => {
                let reason = meitou::clean_text(data.text.as_deref().unwrap_or_default(), 200)?;
                if reason.is_empty() {
                    return Err("a warning needs a reason".into());
                }
                format!("warn {} {reason}", target()?)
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
            "speed" => {
                let value = data.name.as_deref().unwrap_or_default().trim();
                let ok = matches!(value, "pause" | "auto")
                    || value
                        .parse::<f32>()
                        .is_ok_and(|speed| (0.25..=10.0).contains(&speed));
                if !ok {
                    return Err("the speed is pause, auto or a number from 0.25 to 10".into());
                }
                format!("speed {value}")
            }
            "time" => {
                let value = data.name.as_deref().unwrap_or_default().trim();
                if !valid_time(value) {
                    return Err("the time is hh:mm, or +hours to move it forward".into());
                }
                format!("time {value}")
            }
            "weather" => {
                let value = data.name.as_deref().unwrap_or_default().trim();
                if !matches!(value, "none" | "dust" | "acid" | "off") {
                    return Err("the weather is none, dust, acid or off".into());
                }
                format!("weather-sim {value}")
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

    /// `hh:mm` (a clock time ahead) or `+hours` (1 to 9999).
    fn valid_time(value: &str) -> bool {
        if let Some(hours) = value.strip_prefix('+') {
            return hours
                .parse::<f32>()
                .is_ok_and(|hours| hours > 0.0 && hours < 10_000.0);
        }
        match value.split_once(':') {
            Some((h, m)) => {
                h.len() <= 2
                    && m.len() == 2
                    && h.parse::<u8>().is_ok_and(|h| h < 24)
                    && m.parse::<u8>().is_ok_and(|m| m < 60)
            }
            None => false,
        }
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
            assert_eq!(
                command_line(&payload("warn")).unwrap(),
                "warn 76561198000000001 griefing"
            );
            let mut warn = payload("warn");
            warn.text = Some("  ".into());
            assert!(command_line(&warn).is_err());
            assert_eq!(command_line(&payload("say")).unwrap(), "say griefing");
            assert_eq!(command_line(&payload("save")).unwrap(), "save");
            let mut save = payload("save");
            save.name = Some("before raid".into());
            assert_eq!(command_line(&save).unwrap(), "save \"before raid\"");
            let mut speed = payload("speed");
            speed.name = Some("pause".into());
            assert_eq!(command_line(&speed).unwrap(), "speed pause");
            speed.name = Some("11".into());
            assert!(command_line(&speed).is_err());
            let mut time = payload("time");
            time.name = Some("+6".into());
            assert_eq!(command_line(&time).unwrap(), "time +6");
            time.name = Some("25:00".into());
            assert!(command_line(&time).is_err());
            let mut weather = payload("weather");
            weather.name = Some("acid".into());
            assert_eq!(command_line(&weather).unwrap(), "weather-sim acid");
            let mut bad = payload("kick");
            bad.target = Some("a b".into());
            assert!(command_line(&bad).is_err());
        }
    }
}
