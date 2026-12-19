//! Server access through Wings (files, power state, query tunnels) with the same error mapping
//! as the panel's own routes.
//!
//! Adapted from Caloptreyx/Player-Manager (MIT License, Copyright (c) 2026 Caloptreyx).
use axum::http::StatusCode;
use shared::{
    ApiError, State,
    models::server::{Server, ServerActivityLogger},
    response::ApiResponse,
};
use tokio::io::AsyncReadExt;
use wings_api::client::{ApiHttpError, AsyncRequestReader, WingsClient};

fn wings_status(status: StatusCode, err: wings_api::ApiError) -> ApiResponse {
    ApiResponse::new_serialized(ApiError::new_wings_value(err)).with_status(status)
}

pub struct Wings<'a> {
    client: WingsClient,
    server: &'a Server,
}

impl<'a> Wings<'a> {
    pub async fn connect(state: &State, server: &'a Server) -> Result<Self, ApiResponse> {
        let client = server
            .node
            .fetch_cached(&state.database)
            .await?
            .api_client(&state.database)
            .await?
            .ignoring(server.subuser_ignored_files.clone().unwrap_or_default());
        Ok(Self { client, server })
    }

    fn ignored(&self) -> Option<Vec<compact_str::CompactString>> {
        self.server.subuser_ignored_files.clone()
    }

    pub fn client(&self) -> &WingsClient {
        &self.client
    }

    pub fn server_uuid(&self) -> uuid::Uuid {
        self.server.uuid
    }

    /// The file's bytes, at most `max_size` of them (413 beyond); `None` when it does not exist.
    pub async fn read(&self, path: &str, max_size: u64) -> Result<Option<Vec<u8>>, ApiResponse> {
        let reader = match self
            .client
            .get_servers_server_files_contents(
                self.server.uuid,
                &wings_api::servers_server_files_contents::get::Query {
                    file: Some(path.into()),
                    max_size: Some(max_size),
                    ignored: self.ignored(),
                    ..Default::default()
                },
            )
            .await
        {
            Ok(reader) => reader,
            Err(ApiHttpError::Http(StatusCode::NOT_FOUND, _)) => return Ok(None),
            Err(ApiHttpError::Http(StatusCode::PAYLOAD_TOO_LARGE, err)) => {
                return Err(wings_status(StatusCode::PAYLOAD_TOO_LARGE, err));
            }
            Err(err) => return Err(err.into()),
        };

        let mut data = Vec::new();
        reader
            .take(max_size.saturating_add(1))
            .read_to_end(&mut data)
            .await?;
        if data.len() as u64 > max_size {
            return Err(ApiResponse::error(format!("{path} is too large"))
                .with_status(StatusCode::PAYLOAD_TOO_LARGE));
        }
        Ok(Some(data))
    }

    /// Writes the file as `user` and logs it like the panel's file editor does.
    pub async fn write(
        &self,
        activity_logger: &ServerActivityLogger,
        path: &str,
        user: uuid::Uuid,
        data: Vec<u8>,
    ) -> Result<(), ApiResponse> {
        let revision_id = match self
            .client
            .post_servers_server_files_write(
                self.server.uuid,
                AsyncRequestReader::new(std::io::Cursor::new(data)),
                &wings_api::servers_server_files_write::post::Query {
                    file: Some(path.into()),
                    user: Some(user),
                    ignored: self.ignored(),
                    ..Default::default()
                },
            )
            .await
        {
            Ok(response) => response.revision_id,
            Err(ApiHttpError::Http(
                status @ (StatusCode::NOT_FOUND | StatusCode::EXPECTATION_FAILED),
                err,
            )) => return Err(wings_status(status, err)),
            Err(err) => return Err(err.into()),
        };
        activity_logger
            .log(
                "server:file.write",
                serde_json::json!({ "file": path, "revision_id": revision_id }),
            )
            .await;
        Ok(())
    }

    /// The server's power state.
    pub async fn power_state(&self) -> Result<wings_api::ServerState, ApiResponse> {
        Ok(self
            .client
            .get_servers_server(self.server.uuid)
            .await?
            .state)
    }
}
