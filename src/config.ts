function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    console.error(`Не задана переменная окружения ${name}`);
    process.exit(1);
  }
  return value;
}

export const config = {
  botToken: required("BOT_TOKEN"),
  trainerChatId: Number.parseInt(required("TRAINER_CHAT_ID"), 10),
  timezone: process.env.TIMEZONE ?? "Europe/Moscow",
  trainingDurationMin: Number.parseInt(process.env.TRAINING_DURATION_MIN ?? "60", 10),
  bookingHorizonDays: Number.parseInt(process.env.BOOKING_HORIZON_DAYS ?? "14", 10),
  reminderLeadMin: 120,
  dbPath: process.env.DB_PATH ?? "./data/bot.db",
};

if (Number.isNaN(config.trainerChatId)) {
  console.error("TRAINER_CHAT_ID должен быть числом");
  process.exit(1);
}

if (Number.isNaN(config.trainingDurationMin) || config.trainingDurationMin <= 0) {
  console.error("TRAINING_DURATION_MIN должен быть положительным числом");
  process.exit(1);
}

try {
  new Intl.DateTimeFormat("ru-RU", { timeZone: config.timezone });
} catch {
  console.error(`Неверная таймзона: ${config.timezone}`);
  process.exit(1);
}
