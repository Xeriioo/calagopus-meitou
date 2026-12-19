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
use wings_api::{
    ArchiveFormat, DirectoryEntry,
    client::{ApiHttpError, AsyncRequestReader, WingsClient},
};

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

    /// The entries of a directory; `None` when it does not exist.
    pub async fn list(&self, directory: &str) -> Result<Option<Vec<DirectoryEntry>>, ApiResponse> {
        match self
            .client
            .get_servers_server_files_list_directory(
                self.server.uuid,
                &wings_api::servers_server_files_list_directory::get::Query {
                    directory: Some(directory.into()),
                    ..Default::default()
                },
            )
            .await
        {
            Ok(entries) => Ok(Some(entries)),
            Err(ApiHttpError::Http(StatusCode::NOT_FOUND, _)) => Ok(None),
            Err(err) => Err(err.into()),
        }
    }

    /// [`Wings::list`] taking its path by value, for futures run side by side.
    pub async fn list_owned(
        &self,
        directory: String,
    ) -> Result<Option<Vec<DirectoryEntry>>, ApiResponse> {
        self.list(&directory).await
    }

    /// [`Wings::directory_size`] taking its path by value, for futures run side by side.
    pub async fn directory_size_owned(&self, directory: String) -> Result<u64, ApiResponse> {
        self.directory_size(&directory).await
    }

    /// The total size of a directory's content, in bytes (0 when it does not exist).
    pub async fn directory_size(&self, directory: &str) -> Result<u64, ApiResponse> {
        match self
            .client
            .get_servers_server_files_directory_sizes(
                self.server.uuid,
                &wings_api::servers_server_files_directory_sizes::get::Query {
                    directory: Some(directory.into()),
                    depth: Some(0),
                    ignored: self.ignored(),
                    ..Default::default()
                },
            )
            .await
        {
            Ok(sizes) => Ok(sizes.size),
            Err(ApiHttpError::Http(StatusCode::NOT_FOUND, _)) => Ok(0),
            Err(err) => Err(err.into()),
        }
    }

    /// Packs `root/files` into the archive `root/name`, waiting for it to be written.
    pub async fn compress(
        &self,
        root: &str,
        files: &[&str],
        name: &str,
        format: ArchiveFormat,
    ) -> Result<(), ApiResponse> {
        self.client
            .post_servers_server_files_compress(
                self.server.uuid,
                &wings_api::servers_server_files_compress::post::RequestBody {
                    format,
                    name: Some(name.into()),
                    root: root.into(),
                    files: files.iter().map(|file| (*file).into()).collect(),
                    foreground: true,
                },
            )
            .await?;
        Ok(())
    }

    /// Unpacks the archive `root/file` into `root`, waiting for it to be done.
    pub async fn decompress(&self, root: &str, file: &str) -> Result<(), ApiResponse> {
        self.client
            .post_servers_server_files_decompress(
                self.server.uuid,
                &wings_api::servers_server_files_decompress::post::RequestBody {
                    root: root.into(),
                    file: file.into(),
                    foreground: true,
                },
            )
            .await?;
        Ok(())
    }

    /// Copies a file or a directory next to itself under `name`; 409 when `name` exists.
    pub async fn copy(&self, path: &str, name: &str) -> Result<(), ApiResponse> {
        match self
            .client
            .post_servers_server_files_copy(
                self.server.uuid,
                &wings_api::servers_server_files_copy::post::RequestBody {
                    path: path.into(),
                    name: Some(name.into()),
                    overwrite: false,
                    foreground: true,
                },
            )
            .await
        {
            Ok(_) => Ok(()),
            Err(ApiHttpError::Http(status @ StatusCode::CONFLICT, err)) => {
                Err(wings_status(status, err))
            }
            Err(err) => Err(err.into()),
        }
    }

    /// Moves `root/from` to `root/to`, creating the missing directories of `to`.
    pub async fn rename(&self, root: &str, from: &str, to: &str) -> Result<(), ApiResponse> {
        let renamed = self
            .client
            .put_servers_server_files_rename_with(
                self.server.uuid,
                &wings_api::servers_server_files_rename::put::RequestBody {
                    root: root.into(),
                    files: vec![
                        wings_api::servers_server_files_rename::put::RequestBodyFiles {
                            from: from.into(),
                            to: to.into(),
                        },
                    ],
                },
                &wings_api::servers_server_files_rename::put::Extra {
                    create_directories: true,
                    ..Default::default()
                },
            )
            .await?
            .renamed;
        if renamed == 0 {
            return Err(
                ApiResponse::error(format!("{root}/{from} could not be moved"))
                    .with_status(StatusCode::CONFLICT),
            );
        }
        Ok(())
    }

    /// Deletes files or directories under `root`; the missing ones are skipped.
    pub async fn delete(&self, root: &str, files: &[&str]) -> Result<(), ApiResponse> {
        match self
            .client
            .post_servers_server_files_delete(
                self.server.uuid,
                &wings_api::servers_server_files_delete::post::RequestBody {
                    root: root.into(),
                    files: files.iter().map(|file| (*file).into()).collect(),
                },
            )
            .await
        {
            Ok(_) | Err(ApiHttpError::Http(StatusCode::NOT_FOUND, _)) => Ok(()),
            Err(err) => Err(err.into()),
        }
    }
}
