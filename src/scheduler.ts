import { Markup } from "telegraf";
import type { Telegraf } from "telegraf";
import { fmtDateTime } from "./time";
import * as repo from "./repo";

export function startScheduler(bot: Telegraf): void {
  const tick = async () => {
    try {
      const due = repo.remindersDue();
      for (const booking of due) {
        repo.markReminderSent(booking.id);
        const when = fmtDateTime(new Date(booking.starts_at));
        try {
          await bot.telegram.sendMessage(
            booking.user_chat_id,
            `Через 2 часа тренировка: ${when}.\nПридёте?`,
            Markup.inlineKeyboard([
              Markup.button.callback("✅ Приду", `conf:${booking.id}:yes`),
              Markup.button.callback("❌ Не приду", `conf:${booking.id}:no`),
            ]),
          );
        } catch (err) {
          console.error(`Не отправилось напоминание клиенту ${booking.user_chat_id}:`, err);
        }
      }
    } catch (err) {
      console.error("[scheduler]", err);
    }
    try {
      const completed = repo.completePastBookings();
      if (completed > 0) {
        console.log(`Завершено тренировок: ${completed}`);
      }
    } catch (err) {
      console.error("[scheduler]", err);
    }
  };

  Bun.cron("* * * * *", () => {
    tick();
  });
}
