# Gorilla Games Discord bot: reports & bugs tracker

Every post in **#bug-reports** and **#player-reports** becomes a numbered ticket.
The bot records who posted it and when, and staff mark it with a reaction:

| React | Means |
|---|---|
| 🆕 | Open (the bot adds this automatically) |
| 👀 | In progress |
| ✅ | Done |
| ❌ | Won't fix / invalid |

Only people with the **Staff** role (or Manage Messages) can change status; anyone
else's status reaction is removed. **#report-log** (staff only) keeps one live card per
ticket with status, poster, post time, who closed it and how long it took. Every day the
bot posts a summary in **#staff-chat**, listing anything left untouched for over 48 hours.

Slash commands: `/tickets` (list what's not done, filter by bugs/reports/status),
`/ticket <number>`, `/done <number> [note]`, `/working`, `/wontfix`, `/reopen`, `/stats`,
and `/setup` (admins only: builds the whole server layout below).

## Setup (what Oliver does, about 5 minutes)
The bot is already installed on your PC. Discord only lets the account owner make a
server and a bot, so these clicks have to be yours:

1. **Make the server.** In Discord, click **+** at the bottom of the server list →
   **Create My Own** → **For me and my friends** → name it → **Create**.
2. **Make the bot.** Open <https://discord.com/developers/applications> → **New Application** →
   name it → **Create**. Click **Bot** on the left:
   - turn on **Message Content Intent** and click **Save Changes**,
   - click **Reset Token** → **Yes** → **Copy**.
3. **Double-click "Gorilla Games Bot"** on your desktop and paste the token.
4. A Discord page opens. Pick your new server → **Authorize**.

That's it. The bot builds all the channels itself the moment it joins, gives you the
Staff role, and starts with your PC from then on.

What it builds:
- **📢 INFO**: #welcome, #rules, #announcements, #updates (read-only for players)
- **🦍 COMMUNITY**: #general, #clips-and-media, #looking-for-group, #suggestions
- **🛠️ SUPPORT**: #bug-reports and #player-reports as forums, with Open / In progress / Done / Won't fix tags the bot keeps in sync
- **🔒 STAFF** (hidden from players): #staff-chat, #report-log
- **🔊 VOICE**: Lobby, Squad 1, Squad 2

To make someone a mod: right-click them → Roles → **Staff**. On a server that already
has channels, type `/setup` to add whatever is missing.

## Settings (config.json)
- `auto_setup`: build the channels automatically when the bot joins an empty server.
- `watched_channels`: channel name → `bug` or `report`. Rename channels here if yours differ.
- `digest_hour_utc`: hour the daily summary posts, in UTC (17 = noon US Eastern in winter).
- `stale_hours`: how old an untouched ticket must be to show up as overdue.

Tickets are stored in `tickets.db` next to the bot. If the bot was offline, it catches
up on posts it missed when it starts (last 200 per channel).

## Running it
After the first run it runs in the background and starts with your PC.
- Logs: `journalctl --user -u gorilla-discord-bot -f`
- Restart: `systemctl --user restart gorilla-discord-bot`
- New token: delete `config.json`, then double-click the desktop icon again.
