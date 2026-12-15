const BASE_URL = process.env.BASE44_API_URL ?? "";
const BOT_KEY = process.env.BOT_API_KEY ?? "";

export type GuildConfig = {
  guild_id: string;
  server_id: string;
  config: {
    welcome: { enabled: boolean; channel_id: string | null; message: string };
    antispam: {
      enabled: boolean;
      max_mentions: number;
      max_messages: number;
      window_seconds: number;
      action: string;
    };
    autorole: { enabled: boolean; role_id: string | null };
    tickets: {
      enabled: boolean;
      category_id: string | null;
      support_role_id: string | null;
      welcome_message: string;
    };
  };
  pending_template: null | {
    id: string;
    name: string;
    categories: Array<{ name: string; channels: Array<{ name: string; type: string }> }>;
    roles: Array<{ name: string; color?: string; hoist?: boolean }>;
  };
};

async function request(path: string, init?: RequestInit) {
  const response = await fetch(BASE_URL + path, {
    ...init,
    headers: { "content-type": "application/json", "x-bot-key": BOT_KEY, ...(init?.headers ?? {}) },
  });
  if (!response.ok) throw new Error(path + " -> HTTP " + response.status);
  return response;
}

export async function fetchConfig(guildId: string): Promise<GuildConfig> {
  const response = await request("/api/public-routes/bot/config?guild_id=" + guildId);
  return (await response.json()) as GuildConfig;
}

export async function confirmTemplate(guildId: string, templateId: string) {
  await request("/api/public-routes/bot/template", {
    method: "POST",
    body: JSON.stringify({ guild_id: guildId, template_id: templateId }),
  });
}

export async function pushHeartbeat(payload: Record<string, unknown>) {
  await request("/api/public-routes/bot/heartbeat", { method: "POST", body: JSON.stringify(payload) });
}

export async function pushLog(level: string, event: string, message: string, guildId = "") {
  await request("/api/public-routes/bot/logs", {
    method: "POST",
    body: JSON.stringify({ level, event, message, guild_id: guildId }),
  });
}

export async function syncGuilds(guilds: Array<Record<string, unknown>>) {
  await request("/api/public-routes/bot/sync", { method: "POST", body: JSON.stringify({ guilds }) });
}

export async function saveTicket(payload: Record<string, unknown>) {
  await request("/api/public-routes/bot/tickets", { method: "POST", body: JSON.stringify(payload) });
}
