import { Markup } from "telegraf";
import type { Telegraf } from "telegraf";
import { config } from "../config";
import { BTN, chunk, clientMenu, trainerMenu } from "../keyboards";
import { notifyTrainer, safeEdit, userLabel } from "../notify";
import * as repo from "../repo";
import { dateKey, fmtDateShort, fmtDateTime, fmtTime } from "../time";

export function registerClient(bot: Telegraf): void {
  bot.start(async (ctx) => {
    if (ctx.from.id === config.trainerChatId) {
      await ctx.reply(
        "Панель тренера:\n🗓 Расписание — ближайшие слоты и удаление\n➕ Слоты — создать слоты на день\n📣 Рассылка — сообщение всем клиентам",
        trainerMenu,
      );
      return;
    }
    await ctx.reply(
      "Привет! Здесь можно записаться на тренировку, посмотреть и отменить свои записи.",
      clientMenu,
    );
  });

  bot.hears(BTN.book, async (ctx) => {
    const slots = repo.freeFutureSlots();
    if (slots.length === 0) {
      await ctx.reply(
        "Свободных слотов пока нет. Загляните позже или напишите тренеру.",
        clientMenu,
      );
      return;
    }
    const byDay = new Map<string, repo.Slot[]>();
    for (const slot of slots) {
      const key = dateKey(new Date(slot.starts_at));
      const day = byDay.get(key);
      if (day) {
        day.push(slot);
      } else {
        byDay.set(key, [slot]);
      }
    }
    const buttons = [...byDay.values()].map((daySlots) =>
      Markup.button.callback(
        fmtDateShort(new Date(daySlots[0].starts_at)),
        `book:d:${dateKey(new Date(daySlots[0].starts_at))}`,
      ),
    );
    await ctx.reply("Выберите день:", Markup.inlineKeyboard(chunk(buttons, 2)));
  });

  bot.action(/^book:d:(\d{4}-\d{2}-\d{2})$/, async (ctx) => {
    const key = ctx.match[1];
    const slots = repo.freeFutureSlots().filter((s) => dateKey(new Date(s.starts_at)) === key);
    await ctx.answerCbQuery();
    if (slots.length === 0) {
      await safeEdit(ctx, "На этот день свободных слотов больше нет.");
      return;
    }
    const buttons = slots.map((s) =>
      Markup.button.callback(fmtTime(new Date(s.starts_at)), `book:s:${s.id}`),
    );
    await safeEdit(
      ctx,
      `Запись на ${fmtDateShort(new Date(slots[0].starts_at))}. Выберите время:`,
      Markup.inlineKeyboard(chunk(buttons, 3)),
    );
  });

  bot.action(/^book:s:(\d+)$/, async (ctx) => {
    const slot = repo.slotById(Number(ctx.match[1]));
    await ctx.answerCbQuery();
    if (!slot || slot.status !== "free") {
      await safeEdit(ctx, "Этот слот уже заняли. Выберите другой день.");
      return;
    }
    await safeEdit(
      ctx,
      `Записаться на ${fmtDateTime(new Date(slot.starts_at))}?`,
      Markup.inlineKeyboard([
        Markup.button.callback("✅ Подтвердить", `book:c:${slot.id}`),
        Markup.button.callback("❌ Отмена", "book:x"),
      ]),
    );
  });

  bot.action("book:x", async (ctx) => {
    await ctx.answerCbQuery();
    await safeEdit(ctx, "Запись не создана.");
  });

  bot.action(/^book:c:(\d+)$/, async (ctx) => {
    const slotId = Number(ctx.match[1]);
    await ctx.answerCbQuery();
    const slot = repo.slotById(slotId);
    if (!slot) {
      await safeEdit(ctx, "Слот не найден.");
      return;
    }
    if (!repo.bookSlot(slotId, ctx.from.id)) {
      await safeEdit(ctx, "Слот только что заняли другим клиентом. Выберите другое время.");
      return;
    }
    const when = fmtDateTime(new Date(slot.starts_at));
    await safeEdit(ctx, `✅ Вы записаны: ${when}.\nЗа 2 часа до тренировки пришлю напоминание.`);
    await notifyTrainer(bot, `Новая запись: ${userLabel(ctx.from)} — ${when}`);
  });

  bot.hears(BTN.my, async (ctx) => {
    const list = repo.myBookings(ctx.from.id);
    if (list.length === 0) {
      await ctx.reply("Активных записей нет. Запишитесь через «📅 Записаться».", clientMenu);
      return;
    }
    const lines = list.map(
      (b) =>
        `• ${fmtDateTime(new Date(b.starts_at))}${b.status === "confirmed" ? " (подтверждена)" : ""}`,
    );
    const buttons = list.map((b) => [
      Markup.button.callback(
        `❌ ${fmtDateShort(new Date(b.starts_at))}, ${fmtTime(new Date(b.starts_at))}`,
        `myc:${b.id}`,
      ),
    ]);
    await ctx.reply(
      `Ваши записи:\n${lines.join("\n")}\n\nНажмите кнопку, чтобы отменить запись:`,
      Markup.inlineKeyboard(buttons),
    );
  });

  bot.action(/^myc:(\d+)$/, async (ctx) => {
    const result = repo.cancelBookingByUser(Number(ctx.match[1]), ctx.from.id);
    await ctx.answerCbQuery();
    if (!result.ok) {
      await safeEdit(ctx, "Эта запись уже не активна.");
      return;
    }
    const when = fmtDateTime(new Date(result.startsAt));
    await safeEdit(ctx, `Запись на ${when} отменена. Слот освобождён.`);
    await notifyTrainer(
      bot,
      `Клиент ${userLabel(ctx.from)} отменил запись на ${when}. Слот свободен.`,
    );
  });

  bot.action(/^conf:(\d+):(yes|no)$/, async (ctx) => {
    const bookingId = Number(ctx.match[1]);
    await ctx.answerCbQuery();
    if (ctx.match[2] === "yes") {
      const result = repo.confirmBooking(bookingId, ctx.from.id);
      if (!result.ok) {
        await safeEdit(ctx, "Ответ уже учтён.");
        return;
      }
      await safeEdit(ctx, `✅ Отлично! Ждём вас на тренировке.`);
      await notifyTrainer(
        bot,
        `Подтвердил тренировку: ${userLabel(ctx.from)} — ${fmtDateTime(new Date(result.startsAt))}`,
      );
      return;
    }
    const result = repo.declineBooking(bookingId, ctx.from.id);
    if (!result.ok) {
      await safeEdit(ctx, "Ответ уже учтён.");
      return;
    }
    await safeEdit(
      ctx,
      "Запись отменена, слот освобождён. Запишитесь на другое время через «📅 Записаться».",
    );
    await notifyTrainer(
      bot,
      `❌ ${userLabel(ctx.from)} не придёт на ${fmtDateTime(new Date(result.startsAt))}. Слот освобождён.`,
    );
  });

  bot.on("text", async (ctx) => {
    await ctx.reply("Не понял команду. Используйте кнопки меню.", clientMenu);
  });
}
