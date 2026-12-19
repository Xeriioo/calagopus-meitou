use shared::State;
use utoipa_axum::{router::OpenApiRouter, routes};

mod actions;
mod console;
pub mod context;
mod live;
mod mods;
mod modsettings;
mod overview;
mod players;
mod saves;
mod settings;
mod share;
mod updates;

pub fn router(state: &State) -> OpenApiRouter<State> {
    OpenApiRouter::new()
        .routes(routes!(overview::get::route))
        .routes(routes!(live::get::route))
        .routes(routes!(live::map::route))
        .routes(routes!(players::get::route))
        .routes(routes!(saves::get::route))
        .routes(routes!(saves::schedule::route))
        .routes(routes!(saves::actions::route))
        .routes(routes!(modsettings::get::route, modsettings::put::route))
        .routes(routes!(actions::post::route))
        .routes(routes!(console::post::route))
        .routes(routes!(mods::get::route, mods::put::route))
        .routes(routes!(settings::get::route, settings::put::route))
        .routes(routes!(updates::get::route))
        .routes(routes!(updates::settings::route))
        .routes(routes!(updates::now::route))
        .routes(routes!(updates::add::route))
        .routes(routes!(share::get::route, share::put::route))
        .with_state(state.clone())
}

/// Public pages, mounted at the panel root: the shared mod list of a server.
pub fn public_router(state: &State) -> OpenApiRouter<State> {
    OpenApiRouter::new()
        .routes(routes!(share::public::page))
        .routes(routes!(share::public::mods_cfg))
        .with_state(state.clone())
}
