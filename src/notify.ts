import { Markup } from "telegraf";
import type { Context, Telegraf } from "telegraf";
import { config } from "./config";

export function userLabel(user: {
  first_name?: string | undefined;
  username?: string | undefined;
}): string {
  const name = user.first_name?.trim();
  const uname = user.username ? `@${user.username}` : "";
  return [name, uname].filter(Boolean).join(" ") || "клиент";
}

export async function notifyTrainer(bot: Telegraf, text: string): Promise<void> {
  try {
    await bot.telegram.sendMessage(config.trainerChatId, text);
  } catch (err) {
    console.error("[notify]", err);
  }
}

type ExtraEdit = ReturnType<typeof Markup.inlineKeyboard>;

export async function safeEdit(ctx: Context, text: string, extra?: ExtraEdit): Promise<void> {
  try {
    if (extra) {
      await ctx.editMessageText(text, extra);
    } else {
      await ctx.editMessageText(text);
    }
  } catch (err) {
    const desc = String((err as { description?: string })?.description ?? err);
    if (!desc.includes("message is not modified")) {
      console.error("[edit]", err);
    }
  }
}
