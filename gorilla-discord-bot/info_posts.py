"""Starter posts the bot puts in the server: rules, welcome, report/bug templates.
Edit the text here and run /setup again; it only posts in channels where it hasn't posted yet."""

RULES = [
    ("Be kind", "No bullying, harassment, hate speech, slurs or threats. Banter is fine, being cruel isn't."),
    ("Keep it clean", "No NSFW, sexual or shock content, in chat, names, pictures or voice. Lots of players are young."),
    ("No cheating", "No hacks, mod menus, exploits or selling accounts. Found an exploit? Report it in #bug-reports, don't spread it."),
    ("No spam or ads", "No spam, mass pings, server invites or self-promo. Share your clips in #clips-and-media."),
    ("Stay safe", "Never share personal info (real name, address, school, phone, passwords), yours or anyone else's."),
    ("Use the right channel", "Bugs go in #bug-reports, player reports in #player-reports, ideas in #suggestions."),
    ("No ban dodging", "Banned in game or here? Don't come back on another account. Appeal instead (see below)."),
    ("Follow Discord's rules", "Discord's Terms of Service and Community Guidelines apply here. You must be 13 or older."),
    ("Listen to staff", "Staff have the final say. If you disagree, message a staff member calmly instead of arguing in chat."),
]
PUNISHMENTS = "Warning → mute → kick → ban. Serious stuff (hate, NSFW, doxxing, cheating) can skip straight to a ban."
APPEALS = "Think a ban or mute was unfair? Message a member with the **Staff** role and explain what happened."

WELCOME = (
    "# 🦍 Welcome to Gorilla Games!\n"
    "The official server for **Gorilla Games**, the VR game show for apes. Survive red light green light, "
    "cookie cutting and hide and seek, and be the last ape standing.\n\n"
    "**Start here**\n"
    "📜 Read {rules}\n"
    "📢 News and new versions: {announcements} and {updates}\n"
    "💬 Chat: {general}  ·  🎮 Find people to play with: {lfg}\n"
    "🐛 Found a bug? {bugs}  ·  🚨 Someone breaking the rules? {reports}\n"
    "💡 Got an idea? {suggestions}\n\n"
    "Have fun and see you in the games!"
)

BUG_TEMPLATE = (
    "**Copy this into a new post and fill it in. One bug per post.**\n"
    "Give the post a short title, like *Can't climb the bunk ladder*.\n"
    "```\n"
    "What happened:\n"
    "What should have happened:\n"
    "How to make it happen again (steps):\n"
    "1.\n2.\n3.\n"
    "How often: every time / sometimes / once\n"
    "Device: Quest 2 / Quest 3 / Quest Pro / Phone / PC VR\n"
    "Game version:\n"
    "Game mode or room: (lobby, red light green light, cookie cutting, hide and seek...)\n"
    "```\n"
    "📎 **Add a clip or screenshot if you can.** It's the fastest way to get it fixed.\n\n"
    "**What happens next:** the bot gives your post a number. Staff mark it 👀 when they're "
    "looking at it, ✅ when it's fixed, or ❌ if it isn't a bug. Please don't bump or ping staff."
)

REPORT_TEMPLATE = (
    "**Copy this into a new post and fill it in. One player per post.**\n"
    "Title the post with the player's in-game name, like *MONKE3272*.\n"
    "```\n"
    "Player's in-game name:\n"
    "What they did:\n"
    "When: (date and roughly what time, plus your time zone)\n"
    "Room code / game mode:\n"
    "Anyone else who saw it:\n"
    "```\n"
    "📎 **Proof is required:** a clip or screenshot. Reports without proof usually can't be acted on.\n\n"
    "⚠️ Don't argue with the player here, and don't post fake reports (that can get *you* muted). "
    "Staff will mark your report 👀 when they're on it and ✅ when it's dealt with. "
    "For anything private or serious, message a Staff member instead."
)

SUGGESTIONS = (
    "**💡 Suggestions**\n"
    "Post one idea per message: a new game, map, cosmetic, setting or anything else. "
    "React 👍 or 👎 to vote on other people's ideas. Popular ones get looked at first.\n"
    "Please check nobody posted it already."
)

LFG = (
    "**🎮 Looking for group**\n"
    "Post your room code, what you want to play and your region, like:\n"
    "`Room BANA · hide and seek · AU · need 3 more`"
)

STAFF_GUIDE = (
    "**🛠️ Staff quick guide**\n"
    "• React on a post in #bug-reports or #player-reports: 👀 working on it · ✅ done · ❌ won't fix / not valid.\n"
    "• Or use `/working`, `/done`, `/wontfix`, `/reopen` with the ticket number. Add a note and the poster sees it.\n"
    "• `/tickets` lists everything that isn't done (oldest first). `/ticket 12` shows one. `/stats` shows totals.\n"
    "• #report-log has a live card for every ticket. A summary is posted here every day.\n"
    "• For player reports: check the proof, act in game from the admin panel, then mark it ✅ with a short note."
)
