import {
  ChatInputCommandInteraction,
  EmbedBuilder,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from "discord.js";
import { BlacklistTargetType, PrismaClient } from "@prisma/client";

const ALLOWED_ROLE_NAME = "Uma Index Keepers";

/**
 * Normalize an X/Twitter handle or profile URL into a lowercase handle without "@".
 */
export function parseXHandle(input: string): string {
  return input
    .trim()
    .replace(/^https?:\/\/(?:www\.)?(?:x\.com|twitter\.com)\//i, "")
    .split(/[/?#]/)[0]
    .replace(/^@/, "")
    .trim()
    .toLowerCase();
}

/**
 * Verify whether the invoking user is allowed to manage the blacklist.
 */
function hasKeeperPermission(
  interaction: ChatInputCommandInteraction,
): boolean {
  if (!interaction.inGuild() || !interaction.member) return false;

  // 1. Allow if the user matches ADMIN_USER_ID in .env
  if (
    process.env.ADMIN_USER_ID &&
    interaction.user.id === process.env.ADMIN_USER_ID
  ) {
    return true;
  }

  // 2. Allow if the user has Administrator permission in the server
  if (interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
    return true;
  }

  // 3. Check for the "Uma Index Keepers" role (or KEEPER_ROLE_ID if configured)
  const keeperRoleId = process.env.KEEPER_ROLE_ID?.trim();
  const roles = interaction.member.roles;

  if ("cache" in roles) {
    return roles.cache.some(
      (role) =>
        (keeperRoleId && role.id === keeperRoleId) ||
        role.name.toLowerCase() === ALLOWED_ROLE_NAME.toLowerCase(),
    );
  }

  if (keeperRoleId && Array.isArray(roles)) {
    return roles.includes(keeperRoleId);
  }

  return false;
}

export const blacklistCommandData = new SlashCommandBuilder()
  .setName("blacklist")
  .setDescription("Manage blacklisted X accounts skipped during daily updates")
  .addSubcommand((sub) =>
    sub
      .setName("add")
      .setDescription("Add an X account to the blacklist")
      .addStringOption((opt) =>
        opt
          .setName("handle")
          .setDescription(
            "X handle or profile URL (e.g. to_zaemon, @to_zaemon, https://x.com/to_zaemon)",
          )
          .setRequired(true),
      )
      .addStringOption((opt) =>
        opt
          .setName("type")
          .setDescription("Blacklist scope (default: ALL)")
          .addChoices(
            { name: "Both Artist & Translator (ALL)", value: "ALL" },
            { name: "Artist Only", value: "ARTIST" },
            { name: "Translator Only", value: "TRANSLATOR" },
          ),
      )
      .addStringOption((opt) =>
        opt
          .setName("reason")
          .setDescription("Reason for blacklisting (optional)"),
      ),
  )
  .addSubcommand((sub) =>
    sub
      .setName("remove")
      .setDescription("Remove an X account from the blacklist")
      .addStringOption((opt) =>
        opt
          .setName("handle")
          .setDescription("X handle or profile URL to remove")
          .setRequired(true),
      ),
  )
  .addSubcommand((sub) =>
    sub
      .setName("list")
      .setDescription("View all currently blacklisted accounts")
      .addStringOption((opt) =>
        opt
          .setName("type")
          .setDescription("Filter by blacklist type")
          .addChoices(
            { name: "All", value: "ALL_FILTER" },
            { name: "Artist", value: "ARTIST" },
            { name: "Translator", value: "TRANSLATOR" },
          ),
      ),
  );

export async function handleBlacklistCommand(
  interaction: ChatInputCommandInteraction,
  prisma: PrismaClient,
): Promise<void> {
  if (!hasKeeperPermission(interaction)) {
    await interaction.reply({
      content: `⛔ Only members with the **${ALLOWED_ROLE_NAME}** role can use this command.`,
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  // Defer reply ephemerally to avoid Discord's 3-second interaction timeout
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
        await interaction.editReply("❌ Invalid handle.");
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
        `✅ Added **@${saved.handle}** to the blacklist (Type: \`${saved.type}\`${saved.reason ? ` — Reason: *${saved.reason}*` : ""}).`,
      );
      return;
    }

    if (subcommand === "remove") {
      const rawHandle = interaction.options.getString("handle", true);
      const handle = parseXHandle(rawHandle);

      if (!handle) {
        await interaction.editReply("❌ Invalid handle.");
        return;
      }

      const deleted = await prisma.blacklistedAccount.deleteMany({
        where: { handle },
      });

      if (deleted.count === 0) {
        await interaction.editReply(
          `⚠️ **@${handle}** was not found in the blacklist.`,
        );
        return;
      }

      await interaction.editReply(
        `🗑️ Removed **@${handle}** from the blacklist.`,
      );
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
        await interaction.editReply("📭 The blacklist is currently empty.");
        return;
      }

      const lines = list.map(
        (item, idx) =>
          `**${idx + 1}.** \`@${item.handle}\` — \`${item.type}\`${item.reason ? ` *(${item.reason})*` : ""}`,
      );

      const embed = new EmbedBuilder()
        .setTitle(`🛡️ Blacklisted Accounts (${list.length})`)
        .setColor(0xf43f5e)
        .setDescription(lines.join("\n").slice(0, 4000));

      await interaction.editReply({ embeds: [embed] });
    }
  } catch (err) {
    console.error("[/blacklist] Error:", err);
    await interaction.editReply(
      `❌ An error occurred while accessing the database: \`${err instanceof Error ? err.message : String(err)}\``,
    );
  }
}
