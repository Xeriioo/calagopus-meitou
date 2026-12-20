# Meitou for Calagopus

Calagopus panel extension (`bzh.clem.meitou`, panel >= 1.2.11) for servers made from the
[Meitou](https://github.com/VlcekM/MeitouClient) (Kenshi multiplayer) egg `calagopus/egg-meitou-kenshi`.

It adds a **Meitou** page to the server:

- character status, map links, kick, mute, unstuck (selection or whole squad), ban and unban.
  Operators with console access can confirm heal, wake and resuscitate actions by character ID.
  A removed body cannot be targeted;
- searchable chat by channel, announcements and the server console (RCON);
- searchable map of towns, players, outposts and houses. Follow a player, double-click to mark a
  position, enter X/Z coordinates, measure straight-line distances in world units or open a
  character event at its recorded coordinates. Towns and squads use read-only
  reports. Map positions for players can be their camera when no character is selected;
- event history by character and event type, load charts from 15 minutes to 24 hours, tick time
  percentiles and counts over budget;
- version check against the GitHub releases, release notes, and install of a newer version
  (sets the `VERSION` variable, then reinstalls; `data/` is kept);
- per-server mod load order (`data/mods.cfg`, passed with `MEITOU_MODS_CFG`), Workshop titles and
  update dates, search by name or Workshop ID, direct reordering by position, missing or outdated
  mod filters and a shareable mod list;
- world settings form for `data/meitou.server.json`;
- saves, running or not: list with size and kind, save as, load, import into a fresh world (with the
  carry-over options), the save or new world the next start runs (`data/.meitou/start-save`), archive,
  download, duplicate, rename, delete; archives in `data/.meitou/backups` (made here or uploaded),
  restored under any name (allow disk space for an archive copy and extraction); automatic backups with an interval and a retention count, saving the world
  first while players are in it, and a safety archive before a load, an import or a delete;
- world clock: held game speed (pause, 1x to 5x, auto), moving the clock forward, forced weather;
- settings of code and KenshiLua mods, kept by the server in `data/meitou.user.json` (`modSettings`);
- console with the server's command list (from `help`) and optional local history.

The next-start choice and the code/Lua mod list need the egg's current `start.sh` (reinstall).

### Starting over in co-op

After a squad wipe, load an earlier save from **Saves** to keep playing in that world.
For a fresh campaign, choose **Saves → Start over → Archive and restart** while the server is running.
This needs `meitou.world`, `meitou.backups` and `control.restart`. The panel archives the current
world before it queues a new one and requests a restart. Everyone must reconnect. If the restart
is interrupted, check **Next start** before restarting manually. Explicit `--load`, `--continue`
or `--new-game` in the egg's `EXTRA_ARGS` take priority over the panel's choice.

The backend talks to the Meitou admin API through a Wings TCP tunnel to the container, so the
admin port is never published. The egg writes the admin port and a per-start random password to
`data/.meitou/admin.secret`. Every action goes through the `meitou.*` permissions and the server
activity log; archiving, restoring, renaming and deleting saves need `meitou.backups`, and downloads
and uploads the panel's own `files.read-content` and `files.create`.

Showing the page only on Meitou servers is done with an **Egg Configuration** on the Meitou egg
(admin > Egg Configurations), as the Calagopus docs recommend.

## Build

Run `node --experimental-strip-types --test dev/world.test.mjs` with Node 22.6+ to check the map, roster and release defaults without a running server.

CI (`.gitlab-ci.yml`) stages the extension in a panel `release-1.2.11` checkout, runs
`cargo fmt`, `clippy`, the tests, typecheck, biome and the frontend build (`dev/check-ci.sh`),
then packages `dist/*.c7s.zip` (`dev/package.py`).

## License

MIT. `backend/src/wings.rs` is adapted from the RimWorld Together extension (MIT, Caloptreyx).
