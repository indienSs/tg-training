import { Telegraf } from "telegraf";
import { config } from "./config";
import { closeDb, initDb } from "./db";
import { upsertUser } from "./repo";
import { registerClient } from "./handlers/client";
import { registerTrainer } from "./handlers/trainer";
import { startScheduler } from "./scheduler";

initDb();

const bot = new Telegraf(config.botToken);

bot.use(async (ctx, next) => {
  if (ctx.from && ctx.from.id !== config.trainerChatId) {
    upsertUser(ctx.from.id, ctx.from.username ?? null, ctx.from.first_name ?? null);
  }
  return next();
});

bot.catch((err) => {
  console.error("[bot]", err);
});

registerTrainer(bot);
registerClient(bot);
startScheduler(bot);

bot.launch().then(
  () => {
    console.log("Бот остановлен");
    closeDb();
  },
  (err) => {
    console.error("Не удалось запустить бота:", err);
    closeDb();
    process.exit(1);
  },
);

function shutdown(signal: string): void {
  try {
    bot.stop(signal);
  } catch {
    closeDb();
    process.exit(0);
  }
}

process.once("SIGINT", () => shutdown("SIGINT"));
process.once("SIGTERM", () => shutdown("SIGTERM"));
