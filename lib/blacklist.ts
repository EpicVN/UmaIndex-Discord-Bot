import {
  ChatInputCommandInteraction,
  EmbedBuilder,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from "discord.js";
import { BlacklistTargetType, PrismaClient } from "@prisma/client";

export function parseXHandle(input: string): string {
  return input
    .trim()
    .replace(/^https?:\/\/(?:www\.)?(?:x\.com|twitter\.com)\//i, "")
    .split(/[/?#]/)[0]
    .replace(/^@/, "")
    .trim()
    .toLowerCase();
}

export const blacklistCommandData = new SlashCommandBuilder()
  .setName("blacklist")
  .setDescription("Quản lý danh sách tài khoản X bị chặn khi crawl daily")
  .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
  .addSubcommand((sub) =>
    sub
      .setName("add")
      .setDescription("Thêm tài khoản X vào blacklist")
      .addStringOption((opt) =>
        opt
          .setName("handle")
          .setDescription(
            "Handle hoặc link X (vd: to_zaemon, @to_zaemon, https://x.com/to_zaemon)",
          )
          .setRequired(true),
      )
      .addStringOption((opt) =>
        opt
          .setName("type")
          .setDescription("Phạm vi chặn (mặc định: ALL)")
          .addChoices(
            { name: "Cả Artist & Translator (ALL)", value: "ALL" },
            { name: "Chỉ Artist", value: "ARTIST" },
            { name: "Chỉ Translator", value: "TRANSLATOR" },
          ),
      )
      .addStringOption((opt) =>
        opt.setName("reason").setDescription("Lý do chặn (không bắt buộc)"),
      ),
  )
  .addSubcommand((sub) =>
    sub
      .setName("remove")
      .setDescription("Gỡ tài khoản X khỏi blacklist")
      .addStringOption((opt) =>
        opt
          .setName("handle")
          .setDescription("Handle hoặc link X cần gỡ")
          .setRequired(true),
      ),
  )
  .addSubcommand((sub) =>
    sub
      .setName("list")
      .setDescription("Xem danh sách tài khoản đang bị chặn")
      .addStringOption((opt) =>
        opt
          .setName("type")
          .setDescription("Lọc theo loại")
          .addChoices(
            { name: "Tất cả", value: "ALL_FILTER" },
            { name: "Artist", value: "ARTIST" },
            { name: "Translator", value: "TRANSLATOR" },
          ),
      ),
  );

export async function handleBlacklistCommand(
  interaction: ChatInputCommandInteraction,
  prisma: PrismaClient,
): Promise<void> {
  if (
    process.env.ADMIN_USER_ID &&
    interaction.user.id !== process.env.ADMIN_USER_ID
  ) {
    await interaction.reply({
      content: "⛔ Bạn không có quyền thực hiện lệnh này.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  try {
    const subcommand = interaction.options.getSubcommand();

    if (subcommand === "add") {
      const rawHandle = interaction.options.getString("handle", true);
      const handle = parseXHandle(rawHandle);
      const type = (interaction.options.getString("type") ||
        "ALL") as BlacklistTargetType;
      const reason = interaction.options.getString("reason") || null;

      if (!handle || !/^[a-z0-9_.-]+$/i.test(handle)) {
        await interaction.editReply("❌ Handle không hợp lệ.");
        return;
      }

      const saved = await prisma.blacklistedAccount.upsert({
        where: { handle },
        update: {
          type,
          reason,
          addedBy: interaction.user.tag,
        },
        create: {
          handle,
          type,
          reason,
          addedBy: interaction.user.tag,
        },
      });

      await interaction.editReply(
        `✅ Đã đưa **@${saved.handle}** vào blacklist (Loại: \`${saved.type}\`${saved.reason ? ` — Lý do: *${saved.reason}*` : ""}).`,
      );
      return;
    }

    if (subcommand === "remove") {
      const rawHandle = interaction.options.getString("handle", true);
      const handle = parseXHandle(rawHandle);

      if (!handle) {
        await interaction.editReply("❌ Handle không hợp lệ.");
        return;
      }

      const deleted = await prisma.blacklistedAccount.deleteMany({
        where: { handle },
      });

      if (deleted.count === 0) {
        await interaction.editReply(
          `⚠️ Không tìm thấy **@${handle}** trong blacklist.`,
        );
        return;
      }

      await interaction.editReply(`🗑️ Đã gỡ **@${handle}** khỏi blacklist.`);
      return;
    }

    if (subcommand === "list") {
      const filterType = interaction.options.getString("type") || "ALL_FILTER";

      const list = await prisma.blacklistedAccount.findMany({
        where:
          filterType === "ARTIST"
            ? { type: { in: ["ARTIST", "ALL"] } }
            : filterType === "TRANSLATOR"
              ? { type: { in: ["TRANSLATOR", "ALL"] } }
              : undefined,
        orderBy: { createdAt: "desc" },
      });

      if (list.length === 0) {
        await interaction.editReply("📭 Danh sách blacklist hiện đang trống.");
        return;
      }

      const lines = list.map(
        (item, idx) =>
          `**${idx + 1}.** \`@${item.handle}\` — \`${item.type}\`${item.reason ? ` *(${item.reason})*` : ""}`,
      );

      const embed = new EmbedBuilder()
        .setTitle(`🛡️ Blacklist Accounts (${list.length})`)
        .setColor(0xf43f5e)
        .setDescription(lines.join("\n").slice(0, 4000));

      await interaction.editReply({ embeds: [embed] });
    }
  } catch (err) {
    console.error("[/blacklist] Error:", err);
    await interaction.editReply(
      `❌ Đã xảy ra lỗi khi thao tác với database: \`${err instanceof Error ? err.message : String(err)}\``,
    );
  }
}
