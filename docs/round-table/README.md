# Round Table fork

This branch (`round-table`) changes the T3 Code web frontend:

- **Room**: seat several agents in one chat. Every message goes to all of them, they answer one
  after another, and "Debate until I return" keeps them arguing between your messages.
- **Agent identity**: every reply opens with the agent's avatar, model and color. While an agent
  works, its icon acts out what it is doing (thinking, writing, running a command, editing,
  searching).
- **Artifacts**: HTML, SVG and React code blocks open as live previews beside the chat, and the
  sidebar keeps a library of them.
- **Welcome screen**: "New" opens a screen where you pick the agents and start typing.
- **Sidebar** in the style of the Claude desktop app, with Artifacts, Agents and Tools rows.
- **Hebrew**: the whole interface is translated (Settings → General → Language → עברית).
- **Prism Room theme**: `prism-room.json` in this folder.

## Run it

1. Install T3 Code (desktop) and clone this branch.
2. `pnpm install`, then in `apps/web` run `vp build`.
3. In `~/.t3/userdata/desktop-settings.json` set `customFrontend.directory` to the absolute path
   of `apps/web/dist`, and restart the app.
4. Copy `prism-room.json` to `~/.t3/userdata/themes/` and choose "Prism Room" in the theme list.
