import { Markup } from "telegraf";
import type { Context, Telegraf } from "telegraf";
import { config } from "../config";
import { BTN, chunk, trainerMenu } from "../keyboards";
import { safeEdit } from "../notify";
import * as repo from "../repo";
import {
  fmtDateShort,
  fmtDateTime,
  fmtTime,
  pad2,
  parseDateInput,
  parseTimeInput,
  todayStartUtc,
  zonedToUtc,
} from "../time";

type SlotWizard = { step: "date" } | { step: "times"; y: number; m: number; d: number };

let slotWizard: SlotWizard | null = null;
let awaitingBroadcast = false;
let broadcastDraft: { messageId: number } | null = null;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function isTrainer(ctx: Context): boolean {
  return ctx.from?.id === config.trainerChatId;
}

export function registerTrainer(bot: Telegraf): void {
  bot.command("cancel", async (ctx) => {
    if (!isTrainer(ctx)) {
      return;
    }
    slotWizard = null;
    awaitingBroadcast = false;
    broadcastDraft = null;
    await ctx.reply("Действие отменено.", trainerMenu);
  });

  bot.command("slots", startSlotWizard);
  bot.command("schedule", showSchedule);
  bot.command("broadcast", startBroadcast);

  bot.hears(BTN.addSlots, startSlotWizard);
  bot.hears(BTN.schedule, showSchedule);
  bot.hears(BTN.broadcast, startBroadcast);

  bot.action(/^slotdel:(\d+)$/, async (ctx) => {
    if (!isTrainer(ctx)) {
      await ctx.answerCbQuery();
      return;
    }
    const result = repo.deleteSlotByTrainer(Number(ctx.match[1]));
    await ctx.answerCbQuery();
    if (!result.ok) {
      await safeEdit(ctx, "Слот не найден.");
      return;
    }
    const when = fmtDateTime(new Date(result.startsAt));
    if (result.clientChatId !== null) {
      try {
        await bot.telegram.sendMessage(
          result.clientChatId,
          `Тренер отменил вашу тренировку ${when}. Запишитесь на другое время через «📅 Записаться».`,
        );
      } catch (err) {
        console.error("[slotdel]", err);
      }
    }
    await safeEdit(
      ctx,
      `🗑 Слот ${when} удалён${result.clientChatId !== null ? ", клиент уведомлён" : ""}.`,
    );
  });

  bot.action("bc:go", async (ctx) => {
    if (!isTrainer(ctx) || !broadcastDraft) {
      await ctx.answerCbQuery("Нет черновика");
      return;
    }
    const draft = broadcastDraft;
    broadcastDraft = null;
    awaitingBroadcast = false;
    await ctx.answerCbQuery();
    await safeEdit(ctx, "Рассылка запущена…");
    const ids = repo.allUserChatIds();
    let sent = 0;
    let failed = 0;
    for (const chatId of ids) {
      try {
        await bot.telegram.copyMessage(chatId, config.trainerChatId, draft.messageId);
        sent++;
      } catch (err) {
        failed++;
        const desc = String(
          (err as { response?: { description?: string } })?.response?.description ?? err,
        );
        if (/blocked|deactivated|Forbidden|403/i.test(desc)) {
          repo.deleteUser(chatId);
        } else {
          console.error("[broadcast]", err);
        }
      }
      await sleep(66);
    }
    repo.logBroadcast(`msg#${draft.messageId}`, sent, failed);
    await ctx.reply(
      `Рассылка завершена: доставлено ${sent}, ошибок ${failed}${failed > 0 ? " (недоступные клиенты удалены)" : ""}.`,
    );
  });

  bot.action("bc:no", async (ctx) => {
    if (!isTrainer(ctx)) {
      await ctx.answerCbQuery();
      return;
    }
    broadcastDraft = null;
    awaitingBroadcast = false;
    await ctx.answerCbQuery();
    await safeEdit(ctx, "Рассылка отменена.");
  });

  bot.use(async (ctx, next) => {
    if (!ctx.message || !isTrainer(ctx)) {
      return next();
    }
    if ("text" in ctx.message && ctx.message.text?.startsWith("/")) {
      return next();
    }
    if (slotWizard) {
      await handleSlotWizard(ctx);
      return;
    }
    if (awaitingBroadcast) {
      await handleBroadcastDraft(bot, ctx);
      return;
    }
    return next();
  });
}

async function startSlotWizard(ctx: Context): Promise<void> {
  if (!isTrainer(ctx)) {
    return;
  }
  slotWizard = { step: "date" };
  await ctx.reply(
    "Создание слотов, шаг 1 из 2.\nОтправьте дату: ДД.ММ или ДД.ММ.ГГГГ (например, 05.11).\n/cancel — отмена.",
  );
}

async function handleSlotWizard(ctx: Context): Promise<void> {
  const wizard = slotWizard;
  if (!wizard) {
    return;
  }
  const messageText = ctx.message && "text" in ctx.message ? ctx.message.text : undefined;
  if (wizard.step === "date") {
    const parsed = parseDateInput(messageText ?? "");
    if (!parsed) {
      await ctx.reply("Не понял дату. Формат: ДД.ММ или ДД.ММ.ГГГГ, например 05.11");
      return;
    }
    const today = todayStartUtc().getTime();
    let start = zonedToUtc(parsed.y, parsed.m, parsed.d, 0, 0).getTime();
    if (start < today && !parsed.explicitYear) {
      parsed.y += 1;
      start = zonedToUtc(parsed.y, parsed.m, parsed.d, 0, 0).getTime();
    }
    if (start < today) {
      await ctx.reply("Эта дата уже прошла. Введите будущую дату.");
      return;
    }
    slotWizard = { step: "times", y: parsed.y, m: parsed.m, d: parsed.d };
    await ctx.reply(
      `День: ${pad2(parsed.d)}.${pad2(parsed.m)}.${parsed.y}.\nШаг 2 из 2 — отправьте время(а) через пробел, например: 10:00 11:30`,
    );
    return;
  }
  const parts = (messageText ?? "")
    .trim()
    .split(/[\s,;]+/)
    .filter(Boolean);
  const times = parts
    .map(parseTimeInput)
    .filter((t): t is { hh: number; mm: number } => t !== null);
  if (parts.length === 0 || times.length !== parts.length) {
    await ctx.reply("Не понял время. Формат: ЧЧ:ММ через пробел, например 10:00 11:30");
    return;
  }
  const now = Date.now();
  const valid: Date[] = [];
  let past = 0;
  for (const t of times) {
    const dt = zonedToUtc(wizard.y, wizard.m, wizard.d, t.hh, t.mm);
    if (dt.getTime() <= now) {
      past++;
    } else {
      valid.push(dt);
    }
  }
  const created = repo.insertSlots(valid);
  slotWizard = null;
  const summary = [`создано ${created}`];
  const dup = valid.length - created;
  if (dup > 0) {
    summary.push(`пропущено дублей ${dup}`);
  }
  if (past > 0) {
    summary.push(`в прошлом ${past}`);
  }
  await ctx.reply(
    `Слоты на ${pad2(wizard.d)}.${pad2(wizard.m)}.${wizard.y}: ${summary.join(", ")}.`,
    trainerMenu,
  );
}

async function showSchedule(ctx: Context): Promise<void> {
  if (!isTrainer(ctx)) {
    return;
  }
  const rows = repo.scheduleRows();
  if (rows.length === 0) {
    await ctx.reply("Слотов нет. Создайте их через «➕ Слоты» или команду /slots.");
    return;
  }
  const lines = rows.map((r) => {
    if (r.status === "free") {
      return `• ${fmtDateTime(new Date(r.starts_at))} — свободен`;
    }
    const client =
      [r.client_name, r.client_username ? `@${r.client_username}` : ""].filter(Boolean).join(" ") ||
      "клиент";
    return `• ${fmtDateTime(new Date(r.starts_at))} — записан: ${client}`;
  });
  const buttons = rows.map((r) =>
    Markup.button.callback(
      `🗑 ${fmtDateShort(new Date(r.starts_at))} ${fmtTime(new Date(r.starts_at))}`,
      `slotdel:${r.id}`,
    ),
  );
  await ctx.reply(
    `Ближайшие слоты:\n${lines.join("\n")}\n\n🗑 — удалить слот:`,
    Markup.inlineKeyboard(chunk(buttons, 2)),
  );
}

async function startBroadcast(ctx: Context): Promise<void> {
  if (!isTrainer(ctx)) {
    return;
  }
  awaitingBroadcast = true;
  broadcastDraft = null;
  await ctx.reply(
    `Рассылка.\nОтправьте сообщение для клиентов — текст или медиа (я сохраню форматирование).\nКлиентов в базе: ${repo.countUsers()}.\n/cancel — отмена.`,
  );
}

async function handleBroadcastDraft(bot: Telegraf, ctx: Context): Promise<void> {
  const message = ctx.message;
  if (!message || !ctx.chat) {
    return;
  }
  broadcastDraft = { messageId: message.message_id };
  await bot.telegram.copyMessage(ctx.chat.id, ctx.chat.id, message.message_id);
  await ctx.reply(
    "Предпросмотр выше. Можно отправить другое сообщение — оно заменит черновик.",
    Markup.inlineKeyboard([
      Markup.button.callback("✅ Отправить всем", "bc:go"),
      Markup.button.callback("❌ Отмена", "bc:no"),
    ]),
  );
}
