#!/usr/bin/env bash
# Starts the Gorilla Games Discord bot. First run asks for the bot token and opens the invite page.
cd "$(dirname "$0")"
[ -d .venv ] || python3 -m venv .venv
.venv/bin/pip install -q -r requirements.txt

if [ ! -f config.json ] || grep -q PASTE_YOUR_BOT_TOKEN config.json; then
  MSG="Paste your bot token (Discord Developer Portal → your app → Bot → Reset Token → Copy):"
  if command -v zenity >/dev/null && [ -n "$DISPLAY$WAYLAND_DISPLAY" ]; then
    TOKEN=$(zenity --entry --hide-text --title="Gorilla Games Bot" --text="$MSG" --width=500) || exit 1
  else
    read -rsp "$MSG " TOKEN; echo
  fi
  TOKEN=$(echo "$TOKEN" | tr -d '[:space:]"')
  [ -n "$TOKEN" ] || { echo "No token given."; exit 1; }
  .venv/bin/python - "$TOKEN" <<'PY'
import json, sys
c = json.load(open("config.example.json")); c["token"] = sys.argv[1]
json.dump(c, open("config.json", "w"), indent=2)
PY
  chmod 600 config.json
  # The first part of a bot token is the bot's ID, which is all the invite link needs.
  APP_ID=$(echo "$TOKEN" | cut -d. -f1 | .venv/bin/python -c "import base64,sys;s=sys.stdin.read().strip();print(base64.b64decode(s+'='*(-len(s)%4)).decode())" 2>/dev/null)
  if [ -n "$APP_ID" ]; then
    URL="https://discord.com/oauth2/authorize?client_id=$APP_ID&permissions=8&scope=bot+applications.commands"
    echo "Invite link: $URL"
    xdg-open "$URL" >/dev/null 2>&1 &
  fi
  # From now on, start with the computer
  if command -v systemctl >/dev/null; then
    mkdir -p ~/.config/systemd/user
    cat > ~/.config/systemd/user/gorilla-discord-bot.service <<UNIT
[Unit]
Description=Gorilla Games Discord bot
After=network-online.target

[Service]
WorkingDirectory=$PWD
ExecStart=$PWD/.venv/bin/python $PWD/bot.py
Restart=on-failure
RestartSec=15

[Install]
WantedBy=default.target
UNIT
    systemctl --user daemon-reload
    systemctl --user enable --now gorilla-discord-bot.service
    loginctl enable-linger "$USER" 2>/dev/null || true
    echo "Bot is running in the background and will start with your PC."
    echo "Logs: journalctl --user -u gorilla-discord-bot -f"
    exit 0
  fi
fi
exec .venv/bin/python bot.py
