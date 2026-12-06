import { ORDER_STATUS_LABELS, type OrderStatus } from "./contracts";
const numbers = new Intl.NumberFormat("fa-IR");
const dates = new Intl.DateTimeFormat("fa-IR", {
  timeZone: "Asia/Tehran",
  month: "long",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});
export const number = (value: number) => numbers.format(value);
export const money = (value: number) => `${numbers.format(value)} تومان`;
export const date = (value: string) => dates.format(new Date(value));
export const statusLabel = (value: OrderStatus) => ORDER_STATUS_LABELS[value];
