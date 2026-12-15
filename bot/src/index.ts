import "dotenv/config";
import http from "node:http";
import {
  Client,
  GatewayIntentBits,
  Partials,
  Events,
  ChannelType,
  PermissionFlagsBits,
  EmbedBuilder,
} from "discord.js";
import {
  fetchConfig,
  pushHeartbeat,
  pushLog,
  saveTicket,
  syncGuilds,
  confirmTemplate,
  type GuildConfig,
} from "./api.js";
import { registerCommands } from "./commands.js";

const token = process.env.DISCORD_TOKEN;
const clientId = process.env.DISCORD_CLIENT_ID ?? "";
const port = Number(process.env.PORT ?? 3000);

if (!token) {
  console.error("[boot] Thiếu DISCORD_TOKEN trong biến môi trường");
  process.exit(1);
}

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildModeration,
  ],
  partials: [Partials.Channel, Partials.GuildMember],
});

const configs = new Map<string, GuildConfig>();
const recent = new Map<string, number[]>();
const startedAt = Date.now();

async function loadConfig(guildId: string) {
  try {
    const cfg = await fetchConfig(guildId);
    configs.set(guildId, cfg);
    if (cfg.pending_template) await applyTemplate(cfg);
  } catch (error) {
    console.warn("[config]", guildId, String(error));
  }
}

async function applyTemplate(cfg: GuildConfig) {
  const guild = client.guilds.cache.get(cfg.guild_id);
  const template = cfg.pending_template;
  if (!guild || !template) return;

  for (const role of template.roles ?? []) {
    if (guild.roles.cache.some((existing) => existing.name === role.name)) continue;
    await guild.roles.create({
      name: role.name,
      color: role.color ? (role.color as `#${string}`) : undefined,
      hoist: !!role.hoist,
      reason: "MakeServerByLDOne template",
    });
  }

  for (const category of template.categories ?? []) {
    let parent = guild.channels.cache.find(
      (channel) => channel.type === ChannelType.GuildCategory && channel.name === category.name,
    );
    if (!parent) {
      parent = await guild.channels.create({ name: category.name, type: ChannelType.GuildCategory });
    }
    for (const channel of category.channels ?? []) {
      const exists = guild.channels.cache.some(
        (item) => item.name === channel.name && item.parentId === parent.id,
      );
      if (exists) continue;
      await guild.channels.create({
        name: channel.name,
        type: channel.type === "voice" ? ChannelType.GuildVoice : ChannelType.GuildText,
        parent: parent.id,
      });
    }
  }

  await confirmTemplate(cfg.guild_id, template.id);
  await pushLog("info", "template.applied", "Đã áp dụng template " + template.name, cfg.guild_id);
  await loadConfig(cfg.guild_id);
}

client.on(Events.GuildMemberAdd, async (member) => {
  if (!configs.has(member.guild.id)) await loadConfig(member.guild.id);
  const cfg = configs.get(member.guild.id);
  if (!cfg) return;

  if (cfg.config.autorole.enabled && cfg.config.autorole.role_id) {
    await member.roles.add(cfg.config.autorole.role_id).catch(() => null);
  }

  if (cfg.config.welcome.enabled && cfg.config.welcome.channel_id) {
    const channel = member.guild.channels.cache.get(cfg.config.welcome.channel_id);
    if (channel && channel.isTextBased()) {
      const text = (cfg.config.welcome.message || "Chào mừng {user} đến với {server}!")
        .replace("{user}", "<@" + member.id + ">")
        .replace("{server}", member.guild.name);
      await channel.send(text).catch(() => null);
    }
  }
});

client.on(Events.MessageCreate, async (message) => {
  if (!message.guild || message.author.bot) return;
  const cfg = configs.get(message.guild.id);
  if (!cfg || !cfg.config.antispam.enabled) return;

  const rules = cfg.config.antispam;
  const key = message.guild.id + ":" + message.author.id;
  const now = Date.now();
  const stamps = (recent.get(key) ?? []).filter((time) => now - time < rules.window_seconds * 1000);
  stamps.push(now);
  recent.set(key, stamps);

  const tooMany = stamps.length > rules.max_messages || message.mentions.users.size > rules.max_mentions;
  if (!tooMany) return;

  recent.set(key, []);
  await message.delete().catch(() => null);
  if (rules.action === "timeout" && message.member) {
    await message.member.timeout(5 * 60 * 1000, "Chống spam").catch(() => null);
  }
  if (rules.action === "kick" && message.member) {
    await message.member.kick("Chống spam").catch(() => null);
  }
  await pushLog("warn", "antispam", "Xử lý spam của " + message.author.username, message.guild.id);
});

client.on(Events.InteractionCreate, async (interaction) => {
  if (!interaction.isChatInputCommand() || interaction.commandName !== "ticket") return;
  const guild = interaction.guild;
  if (!guild) return;

  if (!configs.has(guild.id)) await loadConfig(guild.id);
  const cfg = configs.get(guild.id);
  if (!cfg || !cfg.config.tickets.enabled) {
    await interaction.reply({ content: "Hệ thống ticket chưa được bật cho server này.", ephemeral: true });
    return;
  }

  const sub = interaction.options.getSubcommand();

  if (sub === "open") {
    const subject = interaction.options.getString("subject") ?? "Hỗ trợ";
    const number = Math.floor(Date.now() / 1000) % 10000;
    const overwrites = [
      { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
      {
        id: interaction.user.id,
        allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages],
      },
    ];
    if (cfg.config.tickets.support_role_id) {
      overwrites.push({
        id: cfg.config.tickets.support_role_id,
        allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages],
      });
    }

    const channel = await guild.channels.create({
      name: "ticket-" + number,
      type: ChannelType.GuildText,
      parent: cfg.config.tickets.category_id ?? undefined,
      permissionOverwrites: overwrites,
    });

    const embed = new EmbedBuilder()
      .setTitle("Ticket #" + number)
      .setDescription(cfg.config.tickets.welcome_message || "Đội ngũ hỗ trợ sẽ phản hồi sớm.")
      .addFields({ name: "Chủ đề", value: subject });

    await channel.send({ content: "<@" + interaction.user.id + ">", embeds: [embed] });
    await saveTicket({
      action: "open",
      guild_id: guild.id,
      channel_id: channel.id,
      ticket_number: number,
      subject,
      requester_discord_id: interaction.user.id,
      requester_name: interaction.user.username,
    });
    await interaction.reply({ content: "Đã tạo ticket: <#" + channel.id + ">", ephemeral: true });
    return;
  }

  const channel = interaction.channel;
  let transcript = "";
  if (channel && channel.isTextBased()) {
    const messages = await channel.messages.fetch({ limit: 100 }).catch(() => null);
    if (messages) {
      transcript = Array.from(messages.values())
        .reverse()
        .map((item) => item.author.username + ": " + item.content)
        .join("\n");
    }
  }

  await saveTicket({
    action: "close",
    channel_id: interaction.channelId,
    transcript,
    closed_by: interaction.user.username,
  });
  await interaction.reply({ content: "Ticket đã đóng. Kênh sẽ bị xoá sau 5 giây." });
  setTimeout(() => {
    if (channel && "delete" in channel) channel.delete().catch(() => null);
  }, 5000);
});

client.once(Events.ClientReady, async (ready) => {
  console.log("[ready] " + ready.user.tag);
  await registerCommands(clientId, token);
  await syncGuilds(
    ready.guilds.cache.map((guild) => ({
      guild_id: guild.id,
      name: guild.name,
      icon: guild.iconURL() ?? "",
      member_count: guild.memberCount,
    })),
  );
  for (const guild of ready.guilds.cache.values()) await loadConfig(guild.id);
  await pushLog("info", "bot.ready", "Bot trực tuyến với " + ready.guilds.cache.size + " server");
});

setInterval(async () => {
  try {
    await pushHeartbeat({
      bot_username: client.user?.username ?? "",
      guild_count: client.guilds.cache.size,
      latency_ms: Math.round(client.ws.ping),
      uptime_seconds: Math.round((Date.now() - startedAt) / 1000),
      version: "1.0.0",
      host: process.env.RAILWAY_SERVICE_NAME ?? "railway",
    });
  } catch (error) {
    console.warn("[heartbeat]", String(error));
  }
}, 60000);

setInterval(async () => {
  for (const guild of client.guilds.cache.values()) await loadConfig(guild.id);
}, 60000);

client.on(Events.Error, (error) => console.error("[client]", error));
client.on(Events.ShardDisconnect, () =>
  pushLog("warn", "gateway.disconnect", "Mất kết nối gateway, đang thử lại").catch(() => null),
);
client.on(Events.ShardReconnect, () =>
  pushLog("info", "gateway.reconnect", "Đã kết nối lại gateway").catch(() => null),
);

http
  .createServer((request, response) => {
    if (request.url === "/health") {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ ok: true, uptime: Math.round((Date.now() - startedAt) / 1000) }));
      return;
    }
    response.writeHead(404);
    response.end();
  })
  .listen(port, () => console.log("[health] listening on " + port));

client.login(token);
