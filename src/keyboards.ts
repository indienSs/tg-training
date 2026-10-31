import { Markup } from "telegraf";

export const BTN = {
  book: "📅 Записаться",
  my: "📋 Мои записи",
  schedule: "🗓 Расписание",
  addSlots: "➕ Слоты",
  broadcast: "📣 Рассылка",
} as const;

export const clientMenu = Markup.keyboard([[BTN.book, BTN.my]]).resize();

export const trainerMenu = Markup.keyboard([
  [BTN.schedule, BTN.addSlots],
  [BTN.broadcast],
]).resize();

export function chunk<T>(items: T[], size: number): T[][] {
  const rows: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    rows.push(items.slice(i, i + size));
  }
  return rows;
}
