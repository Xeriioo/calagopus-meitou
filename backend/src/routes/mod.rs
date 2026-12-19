use shared::State;
use utoipa_axum::{router::OpenApiRouter, routes};

mod actions;
mod console;
pub mod context;
mod live;
mod mods;
mod overview;
mod players;
mod settings;

pub fn router(state: &State) -> OpenApiRouter<State> {
    OpenApiRouter::new()
        .routes(routes!(overview::get::route))
        .routes(routes!(live::get::route))
        .routes(routes!(live::map::route))
        .routes(routes!(players::get::route))
        .routes(routes!(players::saves::route))
        .routes(routes!(actions::post::route))
        .routes(routes!(console::post::route))
        .routes(routes!(mods::get::route, mods::put::route))
        .routes(routes!(settings::get::route, settings::put::route))
        .with_state(state.clone())
}
