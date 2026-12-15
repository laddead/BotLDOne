import { REST, Routes, SlashCommandBuilder, PermissionFlagsBits } from "discord.js";

const commands = [
  new SlashCommandBuilder()
    .setName("ticket")
    .setDescription("Mở hoặc đóng ticket hỗ trợ")
    .addSubcommand((sub) =>
      sub
        .setName("open")
        .setDescription("Mở ticket mới")
        .addStringOption((option) =>
          option.setName("subject").setDescription("Chủ đề cần hỗ trợ").setRequired(true),
        ),
    )
    .addSubcommand((sub) => sub.setName("close").setDescription("Đóng ticket hiện tại")),
  new SlashCommandBuilder()
    .setName("setup")
    .setDescription("Áp dụng template server đã chọn trên website")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),
].map((command) => command.toJSON());

export async function registerCommands(clientId: string, token: string) {
  const rest = new REST({ version: "10" }).setToken(token);
  await rest.put(Routes.applicationCommands(clientId), { body: commands });
}
