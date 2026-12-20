"""
Gorilla Games report & bug tracker bot.

Watches the bug and player-report channels (text or forum), gives every post a
ticket number, records when it was posted and by whom, and lets staff mark it
in progress / done / won't fix with a reaction or a slash command.
"""
import datetime as dt
import json
import os
import sqlite3
from pathlib import Path

import discord
from discord import app_commands
from discord.ext import tasks

import info_posts as IP

HERE = Path(__file__).resolve().parent
CONFIG = json.loads((HERE / "config.json").read_text())
TOKEN = os.environ.get("DISCORD_TOKEN") or CONFIG.get("token", "")

# channel name -> ticket kind
WATCHED = {name.lower(): kind for name, kind in CONFIG["watched_channels"].items()}
STAFF_ROLE = CONFIG.get("staff_role", "Staff")
LOG_CHANNEL = CONFIG.get("log_channel", "report-log")
DIGEST_CHANNEL = CONFIG.get("digest_channel", "staff-chat")
STALE_HOURS = CONFIG.get("stale_hours", 48)
DIGEST_HOUR_UTC = CONFIG.get("digest_hour_utc", 17)
BACKFILL_LIMIT = CONFIG.get("backfill_limit", 200)

STATUS = {
    "open":        {"emoji": "🆕", "label": "Open",        "color": 0x5865F2},
    "in_progress": {"emoji": "👀", "label": "In progress", "color": 0xFEE75C},
    "done":        {"emoji": "✅", "label": "Done",        "color": 0x57F287},
    "wontfix":     {"emoji": "❌", "label": "Won't fix",   "color": 0xED4245},
}
EMOJI_TO_STATUS = {v["emoji"]: k for k, v in STATUS.items() if k != "open"}
KIND_LABEL = {"bug": "Bug", "report": "Report"}

# ---------------------------------------------------------------- database
db = sqlite3.connect(HERE / "tickets.db")
db.row_factory = sqlite3.Row
db.executescript("""
CREATE TABLE IF NOT EXISTS tickets (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id       INTEGER NOT NULL,
    kind           TEXT    NOT NULL,
    channel_id     INTEGER NOT NULL,
    thread_id      INTEGER,
    message_id     INTEGER NOT NULL UNIQUE,
    author_id      INTEGER NOT NULL,
    author_name    TEXT    NOT NULL,
    title          TEXT    NOT NULL,
    jump_url       TEXT    NOT NULL,
    created_at     INTEGER NOT NULL,
    status         TEXT    NOT NULL DEFAULT 'open',
    status_by      TEXT,
    status_at      INTEGER,
    note           TEXT,
    log_message_id INTEGER
);
CREATE TABLE IF NOT EXISTS history (
    ticket_id INTEGER NOT NULL,
    status    TEXT    NOT NULL,
    by_name   TEXT    NOT NULL,
    at        INTEGER NOT NULL,
    note      TEXT
);
""")
db.commit()


def now() -> int:
    return int(dt.datetime.now(dt.timezone.utc).timestamp())


def ts(unix: int, style: str = "f") -> str:
    """Discord timestamp: shows in each viewer's own time zone."""
    return f"<t:{unix}:{style}>"


def age(seconds: int) -> str:
    d, rem = divmod(seconds, 86400)
    h, rem = divmod(rem, 3600)
    m = rem // 60
    if d:
        return f"{d}d {h}h"
    if h:
        return f"{h}h {m}m"
    return f"{m}m"


def get_ticket(**where) -> sqlite3.Row | None:
    (k, v), = where.items()
    return db.execute(f"SELECT * FROM tickets WHERE {k} = ?", (v,)).fetchone()


# ---------------------------------------------------------------- bot
intents = discord.Intents.default()
intents.message_content = True   # needed to copy the post's text into the log
intents.reactions = True


class TrackerBot(discord.Client):
    def __init__(self):
        super().__init__(intents=intents)
        self.tree = app_commands.CommandTree(self)

    async def setup_hook(self):
        digest.start()


bot = TrackerBot()


def is_staff(member: discord.abc.User | None) -> bool:
    if not isinstance(member, discord.Member):
        return False
    if member.guild_permissions.manage_messages or member.guild_permissions.administrator:
        return True
    return any(r.name == STAFF_ROLE for r in member.roles)


def watched_kind(channel) -> tuple[str | None, discord.abc.GuildChannel | None]:
    """Return (kind, parent channel) if this channel/thread is watched."""
    parent = channel.parent if isinstance(channel, discord.Thread) else channel
    if parent is None:
        return None, None
    return WATCHED.get(parent.name.lower()), parent


def find_channel(guild: discord.Guild, name: str) -> discord.TextChannel | None:
    return discord.utils.get(guild.text_channels, name=name)


# ---------------------------------------------------------------- embeds
def ticket_embed(t: sqlite3.Row) -> discord.Embed:
    s = STATUS[t["status"]]
    e = discord.Embed(
        title=f"{s['emoji']} {KIND_LABEL.get(t['kind'], t['kind'].title())} #{t['id']}: {t['title'][:200]}",
        url=t["jump_url"],
        color=s["color"],
    )
    e.add_field(name="Status", value=s["label"])
    e.add_field(name="Posted by", value=f"<@{t['author_id']}>")
    e.add_field(name="Posted", value=f"{ts(t['created_at'])}\n({ts(t['created_at'], 'R')})")
    if t["status"] != "open" and t["status_at"]:
        took = age(t["status_at"] - t["created_at"])
        e.add_field(name=f"{s['label']} by", value=f"{t['status_by']}\n{ts(t['status_at'])}")
        if t["status"] in ("done", "wontfix"):
            e.add_field(name="Time to close", value=took)
    if t["note"]:
        e.add_field(name="Note", value=t["note"][:1000], inline=False)
    e.set_footer(text=f"Ticket #{t['id']}")
    return e


async def update_log(guild: discord.Guild, t: sqlite3.Row):
    ch = find_channel(guild, LOG_CHANNEL)
    if ch is None:
        return
    emb = ticket_embed(t)
    if t["log_message_id"]:
        try:
            msg = await ch.fetch_message(t["log_message_id"])
            await msg.edit(embed=emb)
            return
        except discord.NotFound:
            pass
    msg = await ch.send(embed=emb)
    db.execute("UPDATE tickets SET log_message_id=? WHERE id=?", (msg.id, t["id"]))
    db.commit()


async def apply_forum_tag(guild: discord.Guild, t: sqlite3.Row):
    """If the post is in a forum with tags named Open/In progress/Done/Won't fix, keep them in sync."""
    if not t["thread_id"]:
        return
    thread = guild.get_thread(t["thread_id"])
    if thread is None:
        try:
            thread = await guild.fetch_channel(t["thread_id"])
        except discord.HTTPException:
            return
    forum = thread.parent
    if not isinstance(forum, discord.ForumChannel):
        return
    labels = {v["label"].lower() for v in STATUS.values()}
    want = STATUS[t["status"]]["label"].lower()
    tag = next((tg for tg in forum.available_tags if tg.name.lower() == want), None)
    if tag is None:
        return
    keep = [tg for tg in thread.applied_tags if tg.name.lower() not in labels]
    try:
        await thread.edit(applied_tags=(keep + [tag])[:5])
    except discord.HTTPException:
        pass


# ---------------------------------------------------------------- tracking
async def track(message: discord.Message, kind: str, quiet: bool = False) -> sqlite3.Row | None:
    if get_ticket(message_id=message.id):
        return None
    thread = message.channel if isinstance(message.channel, discord.Thread) else None
    parent = thread.parent if thread else message.channel
    if thread and isinstance(parent, discord.ForumChannel):
        title = thread.name
    else:
        title = (message.content or "(attachment)").strip().split("\n")[0] or "(no text)"
    cur = db.execute(
        """INSERT INTO tickets (guild_id, kind, channel_id, thread_id, message_id, author_id,
                                author_name, title, jump_url, created_at)
           VALUES (?,?,?,?,?,?,?,?,?,?)""",
        (message.guild.id, kind, parent.id, thread.id if thread else None, message.id,
         message.author.id, str(message.author), title[:300], message.jump_url,
         int(message.created_at.timestamp())),
    )
    db.commit()
    t = get_ticket(id=cur.lastrowid)
    try:
        await message.add_reaction(STATUS["open"]["emoji"])
    except discord.HTTPException:
        pass
    if not quiet and thread and isinstance(parent, discord.ForumChannel):
        await thread.send(
            f"Thanks! This is logged as **{KIND_LABEL[kind]} #{t['id']}**. "
            f"Staff will mark it {STATUS['in_progress']['emoji']} when they look at it and "
            f"{STATUS['done']['emoji']} when it's sorted."
        )
    await apply_forum_tag(message.guild, t)
    await update_log(message.guild, t)
    return t


async def set_status(guild: discord.Guild, t: sqlite3.Row, status: str, by: str, note: str | None = None):
    db.execute(
        "UPDATE tickets SET status=?, status_by=?, status_at=?, note=COALESCE(?, note) WHERE id=?",
        (status, by, now(), note, t["id"]),
    )
    db.execute("INSERT INTO history VALUES (?,?,?,?,?)", (t["id"], status, by, now(), note))
    db.commit()
    t = get_ticket(id=t["id"])
    await apply_forum_tag(guild, t)
    await update_log(guild, t)
    # tell the poster inside their forum thread
    if t["thread_id"] and status != "open":
        thread = guild.get_thread(t["thread_id"])
        if thread:
            text = f"{STATUS[status]['emoji']} Marked **{STATUS[status]['label']}** by {by}."
            if note:
                text += f"\n> {note}"
            try:
                await thread.send(text)
            except discord.HTTPException:
                pass
    return t


@bot.event
async def on_ready():
    print(f"Logged in as {bot.user} in {len(bot.guilds)} server(s)")
    await apply_avatar()
    if not bot.guilds:
        print("Not in any server yet. Invite me with:\n" + invite_url())
    for guild in bot.guilds:
        await sync_commands(guild)
        await backfill(guild)


async def apply_avatar():
    """Set the bot's profile picture and banner from bot-avatar.png / bot-banner.png
    once, and again whenever a file changes."""
    for pic, mark, field in ((HERE / "bot-avatar.png", HERE / ".avatar-applied", "avatar"),
                             (HERE / "bot-banner.png", HERE / ".banner-applied", "banner")):
        if not pic.exists():
            continue
        stamp = str(pic.stat().st_mtime_ns)
        if mark.exists() and mark.read_text() == stamp:
            continue
        try:
            await bot.user.edit(**{field: pic.read_bytes()})
            mark.write_text(stamp)
            print(f"Set {field} from {pic.name}")
        except discord.HTTPException as e:
            print(f"Couldn't set {field} yet: {e}")


def invite_url() -> str:
    return (f"https://discord.com/oauth2/authorize?client_id={bot.user.id}"
            "&permissions=8&scope=bot+applications.commands")


async def sync_commands(guild: discord.Guild):
    """Per-server sync so slash commands show up instantly."""
    bot.tree.copy_global_to(guild=guild)
    await bot.tree.sync(guild=guild)


def is_fresh(guild: discord.Guild) -> bool:
    """A brand-new server only has Discord's default channels."""
    return len(guild.channels) <= 4 and not any(c.name in WATCHED for c in guild.channels)


@bot.event
async def on_guild_join(guild: discord.Guild):
    print(f"Joined {guild.name}")
    await sync_commands(guild)
    if CONFIG.get("auto_setup", True) and is_fresh(guild):
        made = await build_server(guild, clean_defaults=True)
        print("Built server: " + ", ".join(made))
        print("Posted: " + ", ".join(await post_info(guild)))
    await backfill(guild)


def _id(guild, name):
    ch = discord.utils.get(guild.channels, name=name)
    return ch.id if ch else 0


async def backfill(guild: discord.Guild):
    """Catch posts made while the bot was offline."""
    added = 0
    for ch in guild.channels:
        kind = WATCHED.get(ch.name.lower())
        if not kind:
            continue
        try:
            if isinstance(ch, discord.ForumChannel):
                threads = list(ch.threads)
                async for th in ch.archived_threads(limit=BACKFILL_LIMIT):
                    threads.append(th)
                for th in threads:
                    try:
                        starter = await th.fetch_message(th.id)
                    except discord.HTTPException:
                        continue
                    if th.owner_id == bot.user.id:
                        continue
                    if not starter.author.bot and await track(starter, kind, quiet=True):
                        added += 1
            elif isinstance(ch, discord.TextChannel):
                async for m in ch.history(limit=BACKFILL_LIMIT, oldest_first=True):
                    if not m.author.bot and m.type == discord.MessageType.default:
                        if await track(m, kind, quiet=True):
                            added += 1
        except discord.Forbidden:
            print(f"Can't read #{ch.name}: give the bot View Channel + Read Message History")
    if added:
        print(f"Backfilled {added} ticket(s) in {guild.name}")


@bot.event
async def on_message(message: discord.Message):
    if message.author.bot or message.guild is None:
        return
    if message.type not in (discord.MessageType.default, discord.MessageType.reply):
        return
    kind, parent = watched_kind(message.channel)
    if not kind:
        return
    if isinstance(parent, discord.ForumChannel):
        # only the opening post of a forum thread is a ticket; replies are discussion
        if message.id != message.channel.id:
            return
    elif isinstance(message.channel, discord.Thread):
        return  # replies in a thread under a text channel are discussion
    await track(message, kind)


@bot.event
async def on_raw_reaction_add(payload: discord.RawReactionActionEvent):
    if payload.guild_id is None or payload.user_id == bot.user.id:
        return
    emoji = str(payload.emoji)
    if emoji not in EMOJI_TO_STATUS:
        return
    t = get_ticket(message_id=payload.message_id)
    if t is None:
        return
    guild = bot.get_guild(payload.guild_id)
    member = payload.member
    if not is_staff(member):
        # only staff can change status; quietly undo
        try:
            ch = guild.get_channel_or_thread(payload.channel_id)
            msg = await ch.fetch_message(payload.message_id)
            await msg.remove_reaction(payload.emoji, member)
        except (discord.HTTPException, AttributeError):
            pass
        return
    await set_status(guild, t, EMOJI_TO_STATUS[emoji], member.display_name)


# ---------------------------------------------------------------- commands
def staff_only():
    async def pred(inter: discord.Interaction) -> bool:
        if is_staff(inter.user):
            return True
        await inter.response.send_message("Only staff can do that.", ephemeral=True)
        return False
    return app_commands.check(pred)


KIND_CHOICES = [app_commands.Choice(name="Bugs", value="bug"),
                app_commands.Choice(name="Player reports", value="report")]
STATUS_CHOICES = [app_commands.Choice(name=v["label"], value=k) for k, v in STATUS.items()] + \
                 [app_commands.Choice(name="Not done (open + in progress)", value="active")]


@bot.tree.command(description="List tickets")
@app_commands.describe(kind="Bugs or player reports", status="Which status (default: not done)")
@app_commands.choices(kind=KIND_CHOICES, status=STATUS_CHOICES)
async def tickets(inter: discord.Interaction,
                  kind: app_commands.Choice[str] | None = None,
                  status: app_commands.Choice[str] | None = None):
    st = status.value if status else "active"
    q, args = "SELECT * FROM tickets WHERE guild_id=?", [inter.guild_id]
    if st == "active":
        q += " AND status IN ('open','in_progress')"
    else:
        q += " AND status=?"
        args.append(st)
    if kind:
        q += " AND kind=?"
        args.append(kind.value)
    rows = db.execute(q + " ORDER BY created_at ASC LIMIT 25", args).fetchall()
    if not rows:
        await inter.response.send_message("Nothing here 🎉", ephemeral=True)
        return
    lines = []
    for t in rows:
        s = STATUS[t["status"]]
        lines.append(f"{s['emoji']} **#{t['id']}** [{t['title'][:60]}]({t['jump_url']}) "
                     f"· {KIND_LABEL[t['kind']]} · posted {ts(t['created_at'], 'R')}")
    title = (STATUS[st]["label"] if st in STATUS else "Not done") + (f" · {kind.name}" if kind else "")
    emb = discord.Embed(title=title, description="\n".join(lines), color=0x5865F2)
    emb.set_footer(text="Oldest first · up to 25 shown")
    await inter.response.send_message(embed=emb, ephemeral=True)


@bot.tree.command(description="Show one ticket's details")
async def ticket(inter: discord.Interaction, number: int):
    t = get_ticket(id=number)
    if t is None or t["guild_id"] != inter.guild_id:
        await inter.response.send_message(f"No ticket #{number}.", ephemeral=True)
        return
    emb = ticket_embed(t)
    hist = db.execute("SELECT * FROM history WHERE ticket_id=? ORDER BY at", (number,)).fetchall()
    if hist:
        emb.add_field(name="History", inline=False, value="\n".join(
            f"{STATUS[h['status']]['emoji']} {STATUS[h['status']]['label']} by {h['by_name']} {ts(h['at'], 'R')}"
            for h in hist[-10:]))
    await inter.response.send_message(embed=emb, ephemeral=True)


async def _status_cmd(inter, number, status, note):
    t = get_ticket(id=number)
    if t is None or t["guild_id"] != inter.guild_id:
        await inter.response.send_message(f"No ticket #{number}.", ephemeral=True)
        return
    await inter.response.defer(ephemeral=True)
    t = await set_status(inter.guild, t, status, inter.user.display_name, note)
    await inter.followup.send(embed=ticket_embed(t), ephemeral=True)


@bot.tree.command(description="Mark a ticket done")
@staff_only()
async def done(inter: discord.Interaction, number: int, note: str | None = None):
    await _status_cmd(inter, number, "done", note)


@bot.tree.command(description="Mark a ticket in progress")
@staff_only()
async def working(inter: discord.Interaction, number: int, note: str | None = None):
    await _status_cmd(inter, number, "in_progress", note)


@bot.tree.command(description="Close a ticket as won't fix / invalid")
@staff_only()
async def wontfix(inter: discord.Interaction, number: int, note: str | None = None):
    await _status_cmd(inter, number, "wontfix", note)


@bot.tree.command(description="Reopen a ticket")
@staff_only()
async def reopen(inter: discord.Interaction, number: int, note: str | None = None):
    await _status_cmd(inter, number, "open", note)


def stats_embed(guild_id: int) -> discord.Embed:
    emb = discord.Embed(title="📊 Reports & bugs", color=0x5865F2)
    for kind, label in KIND_LABEL.items():
        counts = {k: 0 for k in STATUS}
        for r in db.execute("SELECT status, COUNT(*) c FROM tickets WHERE guild_id=? AND kind=? GROUP BY status",
                            (guild_id, kind)):
            counts[r["status"]] = r["c"]
        avg = db.execute("""SELECT AVG(status_at - created_at) FROM tickets
                            WHERE guild_id=? AND kind=? AND status IN ('done','wontfix')""",
                         (guild_id, kind)).fetchone()[0]
        oldest = db.execute("""SELECT * FROM tickets WHERE guild_id=? AND kind=? AND status IN ('open','in_progress')
                               ORDER BY created_at LIMIT 1""", (guild_id, kind)).fetchone()
        val = " · ".join(f"{STATUS[k]['emoji']} {counts[k]}" for k in STATUS)
        if avg:
            val += f"\nAverage time to close: **{age(int(avg))}**"
        if oldest:
            val += f"\nOldest not done: [#{oldest['id']}]({oldest['jump_url']}) from {ts(oldest['created_at'], 'R')}"
        emb.add_field(name=f"{label}s", value=val, inline=False)
    return emb


@bot.tree.command(description="Counts, average time to close, oldest open ticket")
async def stats(inter: discord.Interaction):
    await inter.response.send_message(embed=stats_embed(inter.guild_id), ephemeral=True)


# ---------------------------------------------------------------- daily digest
@tasks.loop(time=dt.time(hour=DIGEST_HOUR_UTC, tzinfo=dt.timezone.utc))
async def digest():
    cutoff = now() - STALE_HOURS * 3600
    for guild in bot.guilds:
        ch = find_channel(guild, DIGEST_CHANNEL)
        if ch is None:
            continue
        emb = stats_embed(guild.id)
        stale = db.execute("""SELECT * FROM tickets WHERE guild_id=? AND status='open' AND created_at < ?
                              ORDER BY created_at LIMIT 15""", (guild.id, cutoff)).fetchall()
        if stale:
            emb.add_field(name=f"⏰ Untouched for over {STALE_HOURS}h", inline=False, value="\n".join(
                f"[#{t['id']} {t['title'][:50]}]({t['jump_url']}) · {ts(t['created_at'], 'R')}" for t in stale))
        await ch.send(embed=emb)


@digest.before_loop
async def _wait():
    await bot.wait_until_ready()


# ---------------------------------------------------------------- server setup
LAYOUT = [
    ("📢 INFO", False, [("welcome", "text"), ("rules", "text"), ("announcements", "text"), ("updates", "text")]),
    ("🦍 COMMUNITY", False, [("general", "text"), ("clips-and-media", "text"),
                            ("looking-for-group", "text"), ("suggestions", "text")]),
    ("🛠️ SUPPORT", False, [("bug-reports", "forum"), ("player-reports", "forum")]),
    ("🔒 STAFF", True, [("staff-chat", "text"), ("report-log", "text")]),
    ("🔊 VOICE", False, [("Lobby", "voice"), ("Squad 1", "voice"), ("Squad 2", "voice")]),
]
READ_ONLY = {"welcome", "rules", "announcements", "updates"}
GUIDELINES = {
    "bug-reports": "One bug per post. Say what happened, what you expected, your device "
                   "(Quest 2, 3, 3S or Pro) and the game version. Clips help a lot.",
    "player-reports": "Give the player's in-game name, what they did, roughly when, and a clip or "
                      "screenshot if you have one. False reports can get you muted.",
}


async def build_server(g: discord.Guild, clean_defaults: bool = False) -> list[str]:
    made = []
    staff = discord.utils.get(g.roles, name=STAFF_ROLE)
    if staff is None:
        staff = await g.create_role(name=STAFF_ROLE, color=discord.Color.orange(), hoist=True,
                                    permissions=discord.Permissions(manage_messages=True, mute_members=True,
                                                                    moderate_members=True, kick_members=True))
        made.append(f"role @{STAFF_ROLE}")
    owner = g.owner or (await g.fetch_member(g.owner_id) if g.owner_id else None)
    if owner and staff not in owner.roles:
        try:
            await owner.add_roles(staff)
        except discord.HTTPException:
            pass
    if clean_defaults:
        # remove Discord's starter "Text Channels"/"Voice Channels" categories and their channels
        for cat in list(g.categories):
            if cat.name in ("Text Channels", "Voice Channels"):
                for ch in cat.channels:
                    if ch.name not in ("general",):
                        await ch.delete()
                await cat.delete()
    me = g.me
    for cat_name, private, chans in LAYOUT:
        cat = discord.utils.get(g.categories, name=cat_name)
        if cat is None:
            ow = {}
            if private:
                ow = {g.default_role: discord.PermissionOverwrite(view_channel=False),
                      staff: discord.PermissionOverwrite(view_channel=True),
                      me: discord.PermissionOverwrite(view_channel=True, send_messages=True)}
            cat = await g.create_category(cat_name, overwrites=ow)
            made.append(f"category {cat_name}")
        for name, typ in chans:
            existing = discord.utils.get(g.channels, name=name.lower().replace(" ", "-")) or \
                discord.utils.get(g.channels, name=name)
            if existing:
                if existing.category is None and not isinstance(existing, discord.CategoryChannel):
                    await existing.edit(category=cat)   # e.g. move the default #general into place
                continue
            if typ == "voice":
                await g.create_voice_channel(name, category=cat)
            elif typ == "forum":
                tags = [discord.ForumTag(name=v["label"], emoji=v["emoji"]) for v in STATUS.values()]
                try:
                    await g.create_forum(name, category=cat, topic=GUIDELINES.get(name), available_tags=tags)
                except discord.HTTPException:
                    # forums unavailable here: fall back to a normal text channel
                    await g.create_text_channel(name, category=cat, topic=GUIDELINES.get(name))
            else:
                ow = {}
                if name in READ_ONLY:
                    ow = {g.default_role: discord.PermissionOverwrite(send_messages=False),
                          me: discord.PermissionOverwrite(send_messages=True)}
                await g.create_text_channel(name, category=cat, overwrites=ow or discord.utils.MISSING)
            made.append(f"#{name}")
    return made


async def already_posted(ch, marker: str | None = None) -> bool:
    try:
        if isinstance(ch, discord.ForumChannel):
            return any(t.owner_id == bot.user.id for t in ch.threads)
        async for m in ch.history(limit=50):
            if m.author.id == bot.user.id and (marker is None or marker in (m.content or "")):
                return True
    except discord.HTTPException:
        return True
    return False


async def post_info(g: discord.Guild) -> list[str]:
    """Post rules, welcome text and templates in channels where the bot hasn't posted yet."""
    done = []
    ch = lambda n: discord.utils.get(g.channels, name=n)
    mention = lambda n: ch(n).mention if ch(n) else f"#{n}"

    async def send(name, **kw):
        c = ch(name)
        if c is None or await already_posted(c, kw.pop("marker", None)):
            return
        if isinstance(c, discord.ForumChannel):
            title = kw.pop("title")
            th = await c.create_thread(name=title, **kw)
            try:
                await th.thread.edit(pinned=True)
            except discord.HTTPException:
                pass
        else:
            kw.pop("title", None)
            msg = await c.send(**kw)
            try:
                await msg.pin()
            except discord.HTTPException:
                pass
        done.append(f"#{name}")

    rules = discord.Embed(title="📜 Gorilla Games rules", color=0xF5C518,
                          description="Break these and staff can warn, mute, kick or ban you.")
    for i, (head, body) in enumerate(IP.RULES, 1):
        rules.add_field(name=f"{i}. {head}", value=body, inline=False)
    rules.add_field(name="⚖️ Punishments", value=IP.PUNISHMENTS, inline=False)
    rules.add_field(name="📨 Appeals", value=IP.APPEALS, inline=False)
    await send("rules", embed=rules)
    await send("welcome", content=IP.WELCOME.format(
        rules=mention("rules"), announcements=mention("announcements"), updates=mention("updates"),
        general=mention("general"), lfg=mention("looking-for-group"), bugs=mention("bug-reports"),
        reports=mention("player-reports"), suggestions=mention("suggestions")))
    await send("bug-reports", title="📌 How to report a bug (template)", content=IP.BUG_TEMPLATE)
    await send("player-reports", title="📌 How to report a player (template)", content=IP.REPORT_TEMPLATE)
    await send("suggestions", content=IP.SUGGESTIONS)
    await send("looking-for-group", content=IP.LFG)
    await send("staff-chat", content=IP.STAFF_GUIDE, marker="Staff quick guide")
    return done


@bot.tree.command(description="Create the Gorilla Games channels, roles and forum tags (skips anything that exists)")
@app_commands.default_permissions(administrator=True)
async def setup(inter: discord.Interaction):
    await inter.response.defer(ephemeral=True)
    made = await build_server(inter.guild)
    made += await post_info(inter.guild)
    await inter.followup.send(
        "Created: " + ", ".join(made) if made else "Everything already exists, nothing to do.",
        ephemeral=True)


@bot.tree.error
async def on_app_error(inter: discord.Interaction, error: app_commands.AppCommandError):
    if isinstance(error, app_commands.CheckFailure):
        return
    msg = f"Something went wrong: {error}"
    if isinstance(getattr(error, "original", None), discord.Forbidden):
        msg = "I'm missing a permission for that. Check the bot role is near the top of Server Settings → Roles."
    if inter.response.is_done():
        await inter.followup.send(msg, ephemeral=True)
    else:
        await inter.response.send_message(msg, ephemeral=True)
    raise error


if __name__ == "__main__":
    if not TOKEN or TOKEN.startswith("PASTE"):
        raise SystemExit("Put your bot token in config.json (or set DISCORD_TOKEN).")
    try:
        bot.run(TOKEN)
    except discord.PrivilegedIntentsRequired:
        raise SystemExit("Turn on 'Message Content Intent': discord.com/developers/applications → "
                         "your app → Bot → Privileged Gateway Intents. Then start me again.")
    except discord.LoginFailure:
        raise SystemExit("That bot token didn't work. Delete config.json and run me again to paste a new one.")
