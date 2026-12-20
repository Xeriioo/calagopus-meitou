# calagopus-meitou

[Calagopus](https://calagopus.com) panel extension for [Meitou](https://github.com/VlcekM/MeitouClient)
(Kenshi multiplayer) servers. It adds a **Meitou** page to servers made from the
[egg-meitou-kenshi](https://github.com/Xeriioo/egg-meitou-kenshi) egg.

Requires Calagopus 1.2.11 or newer. Tested with Meitou 0.39.

## Features

- **Players**: status, squad, kick, mute, unstuck, warn, ban and unban. Warnings show whether the
  player has confirmed them (Meitou 0.39+).
- **Chat**: searchable history by channel and server announcements.
- **Map**: towns, players, outposts and houses; follow a player, place markers, jump to coordinates,
  measure distances.
- **History and load**: character events, server load and tick time charts.
- **Saves**: save, load, import into a new world, choose what the next start runs, archive, restore,
  download, upload, rename, delete. Scheduled backups with retention.
- **World**: game speed, clock and weather.
- **Mods**: load order per server, Workshop titles and update status, mod settings for code and Lua
  mods, a shareable mod list.
- **Settings**: form for `data/meitou.server.json`, including the 0.39 options (boss attackers and
  pursuit range, NPC relations, non-Latin names, limits up to 2048).
- **Updates**: compares the installed version with GitHub releases and installs a newer one
  (saves are kept).
- **Console**: RCON with the server's command list.

## Install

1. Download `bzh_clem_meitou.c7s.zip` from the
   [releases](https://github.com/Xeriioo/calagopus-meitou/releases) and install it in the panel
   (Admin → Extensions).
2. Add an **Egg Configuration** on the Meitou egg so the page only shows on Meitou servers.
3. Give users the `meitou.*` permissions they need. Every action is written to the server activity log.

The backend talks to the Meitou web admin through a Wings tunnel, so no admin port is exposed.
The egg writes the port and a per-start password to `data/.meitou/admin.secret`.

## Development

```sh
node --experimental-strip-types --test dev/world.test.mjs   # frontend logic, Node 22.6+
bash dev/check-ci.sh                                        # full check inside a panel checkout
python3 dev/package.py                                      # builds dist/*.c7s.zip
```

## License

MIT. `backend/src/wings.rs` is adapted from
[Caloptreyx/Player-Manager](https://github.com/Caloptreyx/Player-Manager) (MIT, Copyright (c) 2026 Caloptreyx).
