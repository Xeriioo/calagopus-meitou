//! What every route needs: the Wings connection, the power state, whether the server is a Meitou
//! server and its installed version.
use crate::{meitou, wings::Wings};
use axum::http::StatusCode;
use serde::Serialize;
use shared::{State, models::server::Server, response::ApiResponse};
use utoipa::ToSchema;
use wings_api::ServerState;

pub fn conflict(message: impl AsRef<str>) -> ApiResponse {
    ApiResponse::error(message).with_status(StatusCode::CONFLICT)
}

pub fn not_found(message: impl AsRef<str>) -> ApiResponse {
    ApiResponse::error(message).with_status(StatusCode::NOT_FOUND)
}

pub fn unprocessable(message: impl AsRef<str>) -> ApiResponse {
    ApiResponse::error(message).with_status(StatusCode::UNPROCESSABLE_ENTITY)
}

/// Whether a change applies at once or after the next restart.
#[derive(ToSchema, Serialize)]
pub struct MutationResult {
    pub restart_required: bool,
}

pub struct Context<'a> {
    pub wings: Wings<'a>,
    pub state: ServerState,
    /// The installed release tag (`v0.35.0`); `None` before the first install.
    pub version: Option<String>,
    pub detected: bool,
}

impl<'a> Context<'a> {
    pub async fn load(state: &State, server: &'a Server) -> Result<Self, ApiResponse> {
        let wings = Wings::connect(state, server).await?;
        let (power_state, version) =
            tokio::try_join!(wings.power_state(), wings.read(meitou::VERSION_FILE, 256))?;
        let version = version
            .map(|bytes| String::from_utf8_lossy(&bytes).trim().to_string())
            .filter(|version| !version.is_empty());
        let detected = version.is_some() || server.egg.name.to_lowercase().contains("meitou");
        Ok(Self {
            wings,
            state: power_state,
            version,
            detected,
        })
    }

    /// Like [`Context::load`], but refuses servers that are not Meitou servers.
    pub async fn load_detected(state: &State, server: &'a Server) -> Result<Self, ApiResponse> {
        let ctx = Self::load(state, server).await?;
        if !ctx.detected {
            return Err(not_found("this server is not a Meitou server"));
        }
        Ok(ctx)
    }

    pub fn running(&self) -> bool {
        matches!(self.state, ServerState::Running)
    }

    pub fn require_running(&self) -> Result<(), ApiResponse> {
        if self.running() {
            Ok(())
        } else {
            Err(conflict("the server must be running for this"))
        }
    }

    /// Refuses file changes while the server is starting or stopping.
    pub fn require_stable(&self) -> Result<(), ApiResponse> {
        match self.state {
            ServerState::Starting | ServerState::Stopping => Err(conflict(
                "the server is starting or stopping, try again in a moment",
            )),
            _ => Ok(()),
        }
    }
}
