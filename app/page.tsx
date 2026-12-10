"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import * as L from "lucide-react";
import type { User } from "@supabase/supabase-js";
import { getSupabaseBrowserClient, getLocallyStoredUser } from "@/lib/supabase/client";
import { withDeadline } from "@/lib/connectivity";
import {
  enqueueOfflineTransaction,
  listOfflineTransactions,
  loadOfflineSnapshot,
  removeOfflineTransaction,
  saveOfflineSnapshot,
  type MoneyDataSnapshot,
  type OfflineTransactionPayload,
} from "@/lib/offline";
import { CondominiumSection } from "./condominium";
import { TfrHistory } from "./tfr-history";
import { remainingVouchers, voucherLabel } from "@/lib/money/vouchers";
import { accountView, isFutureAccountMovement } from "@/lib/money/account-view";
import {
  formatItalianDate,
  loadMoneyData,
  toIsoDate,
  type MoneyAccount,
  type MoneyBudget,
  type MoneyCard,
  type MoneyCategory,
  type MoneyFinancing,
  type MoneyRecurrence,
  type MoneyTransaction,
} from "@/lib/money/data";

type Section =
  | "Dashboard"
  | "Bilancio"
  | "Transazioni"
  | "Non contabilizzate"
  | "Pianificate"
  | "Abbonamenti"
  | "Finanziamenti"
  | "Riassunto"
  | "Conti"
  | "TFR e Fondo"
  | "Condominio"
  | "Carte di credito"
  | "Budget"
  | "Debiti"
  | "Report"
  | "Informazioni"
  | "Impostazioni";

type Transaction = {
  id: string;
  label: string;
  category: string;
  account: string;
  notes?: string;
  destinationAccountName?: string | null;
  date: string;
  amount: number;
  icon: string;
  color: string;
  categoryColor?: string;
  accounted?: boolean;
  isRefund?: boolean;
  refundOf?: string;
  accountId?: string;
  cardId?: string | null;
  destinationAccountId?: string | null;
  categoryId?: string | null;
  recurrenceId?: string | null;
  dateISO?: string;
  kind?: MoneyTransaction["kind"];
  voucherCount?: number | null;
  dueDate?: string | null;
  confirmedAt?: string | null;
  planned?: boolean;
  subscription?: boolean;
  automaticAccounting?: boolean;
  frequency?: "daily" | "weekly" | "monthly" | "yearly";
  intervalCount?: number;
  occurrenceLimit?: number | null;
  recurrencePlaceholder?: boolean;
  currency?: string;
  destinationCurrency?: string;
  destinationAmount?: number | null;
  exchangeRate?: number | null;
  offlinePending?: boolean;
};

type AccountDraft = {
  verifyAccounting: boolean;
  name: string;
  type: MoneyAccount["type"];
  openingBalance: number;
  voucherUnitValue: number | null;
  notes: string;
  icon: string;
  currency: string;
  exchangeRate: number;
  isContainer: boolean;
  parentAccountId: string | null;
  accountRole: MoneyAccount["accountRole"];
  annualInterestRate: number;
};

type DashboardPreferences = {
  accountIds: string[];
};

type TransactionTemplate = {
  id: string;
  name: string;
  kind: "income" | "expense";
  amount: number;
  category: string;
  account: string;
  notes: string;
};

const DASHBOARD_PREFERENCES_KEY = "money-elite-dashboard-preferences-v1";
const ACCOUNT_ORDER_KEY = "money-elite-account-order-v1";
const TRANSACTION_TEMPLATES_KEY = "money-elite-transaction-templates-v1";
const PRIMARY_CURRENCY_KEY = "money-elite-primary-currency-v1";
const BUDGET_NOTIFICATIONS_KEY = "money-elite-budget-notifications-v1";
const ISO_CURRENCIES = [
  "EUR",
  "USD",
  "GBP",
  "EGP",
  "CHF",
  "JPY",
  "CAD",
  "AUD",
  "AED",
  "ALL",
  "ARS",
  "BRL",
  "CNY",
  "CZK",
  "DKK",
  "HKD",
  "HUF",
  "INR",
  "ISK",
  "MAD",
  "MXN",
  "NOK",
  "NZD",
  "PLN",
  "RON",
  "SEK",
  "SGD",
  "THB",
  "TRY",
  "ZAR",
];

const loadTransactionTemplates = (): TransactionTemplate[] => {
  if (typeof window === "undefined") return [];
  try {
    const value = JSON.parse(
      window.localStorage.getItem(TRANSACTION_TEMPLATES_KEY) || "[]",
    );
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
};
const saveTransactionTemplates = (templates: TransactionTemplate[]) => {
  window.localStorage.setItem(
    TRANSACTION_TEMPLATES_KEY,
    JSON.stringify(templates),
  );
  window.dispatchEvent(new Event("money-elite-templates-changed"));
  void (async () => {
    const supabase = getSupabaseBrowserClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return;
    if (templates.length) {
      const { error } = await supabase.from("transaction_templates").upsert(
        templates.map((template) => ({
          id: template.id,
          user_id: user.id,
          name: template.name,
          kind: template.kind,
          amount: template.amount,
          category: template.category,
          account: template.account,
          notes: template.notes,
        })),
        { onConflict: "id" },
      );
      if (error) {
        console.warn("Sincronizzazione modelli non disponibile", error.message);
        return;
      }
    }
    const { data: remote } = await supabase
      .from("transaction_templates")
      .select("id")
      .eq("user_id", user.id);
    const removed = (remote || [])
      .map((row) => row.id)
      .filter((id) => !templates.some((template) => template.id === id));
    if (removed.length)
      await supabase
        .from("transaction_templates")
        .delete()
        .in("id", removed)
        .eq("user_id", user.id);
  })();
};

const syncTransactionTemplates = async () => {
  const supabase = getSupabaseBrowserClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return;
  const local = loadTransactionTemplates();
  let { data, error } = await supabase
    .from("transaction_templates")
    .select("*")
    .eq("user_id", user.id)
    .order("updated_at", { ascending: false });
  if (error) return;
  if (!data?.length && local.length) {
    await supabase.from("transaction_templates").upsert(
      local.map((template) => ({
        id: template.id,
        user_id: user.id,
        name: template.name,
        kind: template.kind,
        amount: template.amount,
        category: template.category,
        account: template.account,
        notes: template.notes,
      })),
      { onConflict: "id" },
    );
    const refreshed = await supabase
      .from("transaction_templates")
      .select("*")
      .eq("user_id", user.id)
      .order("updated_at", { ascending: false });
    data = refreshed.data;
    error = refreshed.error;
    if (error) return;
  }
  const templates: TransactionTemplate[] = (data || []).map((row) => ({
    id: row.id,
    name: row.name,
    kind: row.kind,
    amount: Number(row.amount),
    category: row.category,
    account: row.account,
    notes: row.notes || "",
  }));
  window.localStorage.setItem(
    TRANSACTION_TEMPLATES_KEY,
    JSON.stringify(templates),
  );
  window.dispatchEvent(new Event("money-elite-templates-changed"));
};

const sortAccountsBySavedOrder = (accounts: MoneyAccount[]) => {
  if (typeof window === "undefined") return accounts;
  try {
    const saved = JSON.parse(
      window.localStorage.getItem(ACCOUNT_ORDER_KEY) || "[]",
    ) as string[];
    if (!Array.isArray(saved) || !saved.length) return accounts;
    const positions = new Map(saved.map((id, index) => [id, index]));
    return [...accounts].sort(
      (a, b) =>
        (positions.get(a.id) ?? Number.MAX_SAFE_INTEGER) -
        (positions.get(b.id) ?? Number.MAX_SAFE_INTEGER),
    );
  } catch {
    return accounts;
  }
};

const nav: { label: Section; icon: string }[] = [
  { label: "Dashboard", icon: "dashboard" },
  { label: "Bilancio", icon: "balance" },
  { label: "Transazioni", icon: "transactions" },
  { label: "Non contabilizzate", icon: "check" },
  { label: "Pianificate", icon: "planned" },
  { label: "Abbonamenti", icon: "subscriptions" },
  { label: "Finanziamenti", icon: "financing" },
  { label: "Riassunto", icon: "list" },
  { label: "Conti", icon: "accounts" },
  { label: "Carte di credito", icon: "card" },
  { label: "TFR e Fondo", icon: "pension" },
  { label: "Budget", icon: "budget" },
  { label: "Condominio", icon: "building" },
  { label: "Report", icon: "report" },
  { label: "Informazioni", icon: "info" },
  { label: "Impostazioni", icon: "settings" },
];

const initialTransactions: Transaction[] = [
  {
    id: "demo-1",
    label: "Stipendio",
    category: "Entrate",
    account: "Conto principale",
    date: "28 Lug 2026",
    amount: 2450,
    icon: "income",
    color: "green",
  },
  {
    id: "demo-2",
    label: "Esselunga",
    category: "Spesa alimentare",
    account: "Carta Elite",
    date: "27 Lug 2026",
    amount: -86.4,
    icon: "groceries",
    color: "orange",
  },
  {
    id: "demo-3",
    label: "Netflix",
    category: "Abbonamenti",
    account: "Carta Elite",
    date: "26 Lug 2026",
    amount: -17.99,
    icon: "streaming",
    color: "purple",
  },
  {
    id: "demo-4",
    label: "Eni Plenitude",
    category: "Casa e utenze",
    account: "Conto principale",
    date: "25 Lug 2026",
    amount: -64.8,
    icon: "energy",
    color: "blue",
  },
  {
    id: "demo-5",
    label: "Pranzo",
    category: "Ristoranti",
    account: "Contanti",
    date: "24 Lug 2026",
    amount: -24.5,
    icon: "food",
    color: "red",
    accounted: false,
  },
  {
    id: "demo-6",
    label: "Amazon",
    category: "Spese Personali › Amazon",
    account: "Revolut",
    date: "23 Lug 2026",
    amount: -50.99,
    icon: "package",
    color: "orange",
  },
  {
    id: "demo-7",
    label: "Carburante",
    category: "Trasporti › Carburante",
    account: "Carta Elite",
    date: "22 Lug 2026",
    amount: -62,
    icon: "fuel",
    color: "blue",
  },
  {
    id: "demo-8",
    label: "Farmacia",
    category: "Salute › Farmacia",
    account: "Conto principale",
    date: "21 Lug 2026",
    amount: -18.7,
    icon: "medical",
    color: "red",
  },
  {
    id: "demo-9",
    label: "Rimborso farmacia",
    category: "Rimborso · Salute › Farmacia",
    account: "Conto principale",
    date: "21 Lug 2026",
    amount: 10,
    icon: "refund",
    color: "green",
    isRefund: true,
    refundOf: "demo-8",
  },
  {
    id: "demo-10",
    label: "Vodafone",
    category: "Casa › Vodafone",
    account: "Conto principale",
    date: "20 Lug 2026",
    amount: -29.9,
    icon: "technology",
    color: "blue",
  },
  {
    id: "demo-11",
    label: "Cinema",
    category: "Divertimento › Cinema",
    account: "Contanti",
    date: "19 Lug 2026",
    amount: -12,
    icon: "cinema",
    color: "purple",
  },
  {
    id: "demo-12",
    label: "Supermercato",
    category: "Alimenti › Supermercato",
    account: "Carta Elite",
    date: "18 Lug 2026",
    amount: -74.35,
    icon: "groceries",
    color: "orange",
  },
  {
    id: "demo-13",
    label: "Parcheggio",
    category: "Trasporti › Parcheggio",
    account: "Contanti",
    date: "17 Lug 2026",
    amount: -4.5,
    icon: "parking",
    color: "blue",
  },
  {
    id: "demo-14",
    label: "Spotify",
    category: "Abbonamenti › Spotify",
    account: "Revolut",
    date: "16 Lug 2026",
    amount: -10.99,
    icon: "music",
    color: "purple",
  },
];

const budgets = [
  { name: "Spesa alimentare", spent: 286, limit: 400, color: "#e6a35b" },
  { name: "Ristoranti", spent: 142, limit: 250, color: "#7859ce" },
  { name: "Trasporti", spent: 96, limit: 180, color: "#4a89b7" },
  { name: "Tempo libero", spent: 118, limit: 200, color: "#4f9d82" },
];

const money = (value: number) =>
  new Intl.NumberFormat("it-IT", {
    style: "currency",
    currency: "EUR",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);
const accountMoney = (value: number, currency = "EUR") =>
  new Intl.NumberFormat("it-IT", {
    style: "currency",
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);

const parseItalianAmount = (value: FormDataEntryValue | string | null) => {
  const text = String(value ?? "").trim();
  if (!text) return 0;
  const normalized = text.includes(",")
    ? text.replace(/\./g, "").replace(",", ".")
    : text;
  const amount = Number(normalized);
  return Number.isFinite(amount) ? amount : 0;
};

const amountInput = (value: number | null | undefined) =>
  value == null ? "" : value.toFixed(2).replace(".", ",");

const addOneMonth = (isoDate: string) => {
  const date = new Date(`${isoDate}T12:00:00`);
  date.setMonth(date.getMonth() + 1);
  return toIsoDate(date);
};

const nextRecurrenceDate = (recurrence: MoneyRecurrence) => {
  const interval = Math.max(1, recurrence.intervalCount || 1);
  const date = new Date(`${recurrence.nextDate}T12:00:00`);
  if (recurrence.frequency === "daily") date.setDate(date.getDate() + interval);
  if (recurrence.frequency === "weekly")
    date.setDate(date.getDate() + 7 * interval);
  if (recurrence.frequency === "monthly") {
    const originalDay = date.getDate();
    date.setDate(1);
    date.setMonth(date.getMonth() + interval);
    const lastDay = new Date(
      date.getFullYear(),
      date.getMonth() + 1,
      0,
    ).getDate();
    date.setDate(Math.min(originalDay, lastDay));
  }
  if (recurrence.frequency === "yearly") {
    const originalMonth = date.getMonth();
    const originalDay = date.getDate();
    date.setDate(1);
    date.setFullYear(date.getFullYear() + interval);
    date.setMonth(originalMonth);
    const lastDay = new Date(
      date.getFullYear(),
      originalMonth + 1,
      0,
    ).getDate();
    date.setDate(Math.min(originalDay, lastDay));
  }
  return toIsoDate(date);
};

const recurrenceCycleProgress = (recurrence: MoneyRecurrence) => {
  const interval = Math.max(1, recurrence.intervalCount || 1);
  const end = new Date(`${recurrence.nextDate}T12:00:00`);
  const start = new Date(end);
  if (recurrence.frequency === "daily")
    start.setDate(start.getDate() - interval);
  if (recurrence.frequency === "weekly")
    start.setDate(start.getDate() - 7 * interval);
  if (recurrence.frequency === "monthly") {
    const dueDay = start.getDate();
    start.setDate(1);
    start.setMonth(start.getMonth() - interval);
    start.setDate(
      Math.min(
        dueDay,
        new Date(start.getFullYear(), start.getMonth() + 1, 0).getDate(),
      ),
    );
  }
  if (recurrence.frequency === "yearly") {
    const dueMonth = start.getMonth();
    const dueDay = start.getDate();
    start.setDate(1);
    start.setFullYear(start.getFullYear() - interval);
    start.setMonth(dueMonth);
    start.setDate(
      Math.min(
        dueDay,
        new Date(start.getFullYear(), dueMonth + 1, 0).getDate(),
      ),
    );
  }
  const today = new Date(`${toIsoDate(new Date())}T12:00:00`);
  const duration = end.getTime() - start.getTime();
  if (duration <= 0) return 100;
  return Math.max(
    0,
    Math.min(100, ((today.getTime() - start.getTime()) / duration) * 100),
  );
};

const recurrenceOccurrencesUntil = (
  recurrence: MoneyRecurrence,
  limitIso: string,
) => {
  const dates: string[] = [];
  let cursor = recurrence.nextDate;
  let count = recurrence.occurrenceCount;
  while (recurrence.active && cursor <= limitIso && dates.length < 500) {
    dates.push(cursor);
    count += 1;
    if (
      recurrence.occurrenceLimit !== null &&
      count >= recurrence.occurrenceLimit
    )
      break;
    const next = nextRecurrenceDate({ ...recurrence, nextDate: cursor });
    if (next === cursor || (recurrence.endDate && next > recurrence.endDate))
      break;
    cursor = next;
  }
  return dates;
};

const scheduledExpenseTotals = (
  recurrences: MoneyRecurrence[],
  transactions: Transaction[],
  filter?: (item: MoneyRecurrence) => boolean,
) => {
  const today = toIsoDate(new Date());
  const month = today.slice(0, 7);
  const year = today.slice(0, 4);
  const yearEnd = `${year}-12-31`;
  const eligible = recurrences.filter(
    (item) =>
      item.kind === "expense" && item.active && (!filter || filter(item)),
  );
  const recurrenceIds = new Set(eligible.map((item) => item.id));
  const historical = transactions.filter(
    (item) =>
      item.kind === "expense" &&
      Boolean(item.recurrenceId && recurrenceIds.has(item.recurrenceId)) &&
      Boolean(item.dueDate),
  );
  const historicalKeys = new Set(
    historical.map((item) => `${item.recurrenceId}:${item.dueDate}`),
  );
  const projected = eligible.flatMap((item) =>
    recurrenceOccurrencesUntil(item, yearEnd)
      .filter((date) => !historicalKeys.has(`${item.id}:${date}`))
      .map((date) => ({
        recurrenceId: item.id,
        dueDate: date,
        amount: item.amount,
        confirmed: false,
      })),
  );
  const all = [
    ...historical.map((item) => ({
      recurrenceId: item.recurrenceId!,
      dueDate: item.dueDate!,
      amount: Math.abs(item.amount),
      confirmed: Boolean(item.confirmedAt),
    })),
    ...projected,
  ];
  return {
    monthRemaining: all
      .filter(
        (item) =>
          !item.confirmed &&
          item.dueDate >= today &&
          item.dueDate.startsWith(month),
      )
      .reduce((sum, item) => sum + item.amount, 0),
    yearRemaining: all
      .filter(
        (item) =>
          !item.confirmed && item.dueDate >= today && item.dueDate <= yearEnd,
      )
      .reduce((sum, item) => sum + item.amount, 0),
    monthTotal: all
      .filter((item) => item.dueDate.startsWith(month))
      .reduce((sum, item) => sum + item.amount, 0),
  };
};

const monthKeyFromDate = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
const monthLabel = (monthKey: string) => {
  const [year, month] = monthKey.split("-").map(Number);
  return new Intl.DateTimeFormat("it-IT", {
    month: "long",
    year: "numeric",
  }).format(new Date(year, month - 1, 1));
};
const shiftMonthKey = (monthKey: string, delta: number) => {
  const [year, month] = monthKey.split("-").map(Number);
  return monthKeyFromDate(new Date(year, month - 1 + delta, 1));
};
const dateInMonth = (isoDate: string | undefined, monthKey: string) =>
  Boolean(isoDate?.startsWith(monthKey));
// Planned transactions are forecasts until confirmation. Only effective transactions
// may affect balances, budgets, card debt or financial summaries.
const isEffectiveTransaction = (transaction: Transaction) =>
  !transaction.dueDate || Boolean(transaction.confirmedAt);
const netExpenses = (transactions: Transaction[]) => {
  const expenses = transactions
    .filter((transaction) => transaction.kind === "expense")
    .reduce((sum, transaction) => sum + Math.abs(transaction.amount), 0);
  const refunds = transactions
    .filter(
      (transaction) => transaction.kind === "refund" || transaction.isRefund,
    )
    .reduce((sum, transaction) => sum + Math.abs(transaction.amount), 0);
  return Math.max(0, expenses - refunds);
};
const netBudgetSpend = (
  transactions: Transaction[],
  categoryIds: Set<string>,
  startDate: string,
  endDate: string,
) => {
  const periodRows = transactions.filter(
    (transaction) =>
      isEffectiveTransaction(transaction) &&
      Boolean(
        transaction.dateISO &&
        transaction.dateISO >= startDate &&
        transaction.dateISO <= endDate,
      ),
  );
  const expenses = periodRows.filter(
    (transaction) =>
      transaction.kind === "expense" &&
      Boolean(
        transaction.categoryId && categoryIds.has(transaction.categoryId),
      ),
  );
  const expenseIds = new Set(expenses.map((transaction) => transaction.id));
  const refunds = periodRows.filter(
    (transaction) =>
      (transaction.kind === "refund" || transaction.isRefund) &&
      (Boolean(
        transaction.categoryId && categoryIds.has(transaction.categoryId),
      ) ||
        Boolean(transaction.refundOf && expenseIds.has(transaction.refundOf))),
  );
  return Math.max(
    0,
    expenses.reduce(
      (sum, transaction) => sum + Math.abs(transaction.amount),
      0,
    ) -
      refunds.reduce(
        (sum, transaction) => sum + Math.abs(transaction.amount),
        0,
      ),
  );
};
const monthBounds = (dateISO: string) => {
  const [year, month] = dateISO.slice(0, 7).split("-").map(Number);
  const start = `${year}-${String(month).padStart(2, "0")}-01`;
  const end = toIsoDate(new Date(year, month, 0, 12));
  return { start, end };
};
const budgetBounds = (budget: MoneyBudget, referenceISO: string) =>
  budget.periodType === "days" && budget.expiresAt
    ? { start: budget.startsAt, end: budget.expiresAt }
    : monthBounds(referenceISO);
const budgetIsExpired = (budget: MoneyBudget, referenceISO: string) =>
  budget.periodType === "days" &&
  Boolean(budget.expiresAt && referenceISO > budget.expiresAt);
const budgetIsApplicable = (budget: MoneyBudget, referenceISO: string) => {
  if (!budget.active || budgetIsExpired(budget, referenceISO)) return false;
  if (budget.periodType === "monthly") return true;
  return (
    referenceISO >= budget.startsAt &&
    Boolean(budget.expiresAt && referenceISO <= budget.expiresAt)
  );
};
const cardCycleBounds = (monthKey: string, cycleStartDay: number) => {
  const [year, month] = monthKey.split("-").map(Number);
  const start = new Date(
    year,
    month - 1,
    Math.max(1, Math.min(31, cycleStartDay)),
    12,
  );
  if (start.getMonth() !== month - 1) start.setDate(0);
  const nextStart = new Date(start);
  nextStart.setMonth(nextStart.getMonth() + 1);
  if (nextStart.getDate() !== start.getDate()) nextStart.setDate(0);
  const end = new Date(nextStart);
  end.setDate(end.getDate() - 1);
  return { start: toIsoDate(start), end: toIsoDate(end) };
};
const currentCardCycleMonth = (card: MoneyCard, today = new Date()) => {
  if (card.periodType === "no_period") return monthKeyFromDate(today);
  const startDay = Math.max(1, Math.min(31, card.cycleStartDay ?? 1));
  return today.getDate() < startDay
    ? shiftMonthKey(monthKeyFromDate(today), -1)
    : monthKeyFromDate(today);
};
const compactDate = (isoDate: string) =>
  new Intl.DateTimeFormat("it-IT", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(new Date(`${isoDate}T12:00:00`));

const transactionFromDatabase = (
  row: MoneyTransaction,
  accounts: MoneyAccount[],
  categories: MoneyCategory[],
  cards: MoneyCard[],
): Transaction => {
  const account = accounts.find((item) => item.id === row.accountId);
  const destinationAccount = accounts.find(
    (item) => item.id === row.destinationAccountId,
  );
  const card = cards.find((item) => item.id === row.cardId);
  const category = categories.find((item) => item.id === row.categoryId);
  const parent = category?.parentId
    ? categories.find((item) => item.id === category.parentId)
    : null;
  const categoryLabel = category
    ? parent
      ? `${parent.name} › ${category.name}`
      : category.name
    : row.kind === "transfer"
      ? "Trasferimento tra conti"
      : "Senza categoria";
  const titleBase =
    category?.name ??
    (row.kind === "transfer" ? "Giroconto" : "Senza categoria");
  const signedAmount =
    row.kind === "expense" || row.kind === "card_repayment"
      ? -row.amount
      : row.amount;
  return {
    id: row.id,
    label:
      row.kind === "transfer"
        ? "Giroconto"
        : row.kind === "refund"
          ? `${titleBase} (Rimborso)`
          : titleBase,
    category: categoryLabel,
    account:
      row.kind === "card_repayment"
        ? (account?.name ?? "Conto archiviato")
        : (card?.name ?? account?.name ?? "Conto archiviato"),
    notes: row.notes ?? "",
    destinationAccountName: destinationAccount?.name ?? null,
    accountId: row.accountId,
    cardId: row.cardId,
    destinationAccountId: row.destinationAccountId,
    categoryId: row.categoryId,
    recurrenceId: row.recurrenceId,
    date: formatItalianDate(row.transactionDate),
    dateISO: row.transactionDate,
    dueDate: row.dueDate,
    confirmedAt: row.confirmedAt,
    amount: signedAmount,
    currency: account?.currency || "EUR",
    destinationCurrency: destinationAccount?.currency || null || undefined,
    destinationAmount: row.destinationAmount,
    exchangeRate: row.exchangeRate,
    icon: category
      ? categoryVisual(category).icon
      : row.kind === "transfer" || row.kind === "card_repayment"
        ? "transfer"
        : row.kind === "refund"
          ? "refund"
          : row.kind === "income"
            ? "income"
            : "expense",
    color:
      row.kind === "income" || row.kind === "refund"
        ? "green"
        : row.kind === "transfer" || row.kind === "card_repayment"
          ? "blue"
          : "orange",
    categoryColor: category
      ? categoryVisual(category).color
      : row.kind === "transfer" || row.kind === "card_repayment"
        ? "#247ee8"
        : row.kind === "income" || row.kind === "refund"
          ? "#559476"
          : "#c9716c",
    accounted: Boolean(row.accountedAt),
    isRefund: row.kind === "refund",
    refundOf: row.refundOfId ?? undefined,
    kind: row.kind,
    voucherCount: row.voucherCount,
  };
};

const assetPath = (path: string) =>
  `${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}${path}`;

const iconMap: Record<string, L.LucideIcon> = {
  dashboard: L.LayoutDashboard,
  balance: L.Scale,
  transactions: L.ArrowUpDown,
  planned: L.CalendarClock,
  subscriptions: L.Repeat2,
  financing: L.HandCoins,
  pension: L.ShieldCheck,
  repeat: L.RefreshCw,
  accounts: L.WalletCards,
  card: L.CreditCard,
  budget: L.ChartNoAxesColumnIncreasing,
  debts: L.HandCoins,
  report: L.ChartPie,
  category: L.Shapes,
  settings: L.Settings,
  notification: L.Bell,
  income: L.ArrowDownLeft,
  expense: L.ArrowUpRight,
  transfer: L.ArrowLeftRight,
  groceries: L.ShoppingCart,
  streaming: L.MonitorPlay,
  energy: L.Zap,
  food: L.Utensils,
  bank: L.Landmark,
  cash: L.Banknote,
  savings: L.PiggyBank,
  voucher: L.Ticket,
  home: L.House,
  gift: L.Gift,
  refund: L.RotateCcw,
  document: L.FileText,
  work: L.BriefcaseBusiness,
  cloud: L.Cloud,
  music: L.Music2,
  furniture: L.Sofa,
  car: L.CarFront,
  coffee: L.Coffee,
  package: L.Package,
  hammer: L.Hammer,
  health: L.HeartPulse,
  medical: L.Pill,
  travel: L.Plane,
  fuel: L.Fuel,
  clothes: L.Shirt,
  technology: L.Smartphone,
  finance: L.BadgeEuro,
  trash: L.Trash2,
  archive: L.Archive,
  edit: L.Pencil,
  building: L.Building2,
  parking: L.CircleParking,
  flame: L.Flame,
  light: L.Lightbulb,
  cleaning: L.SprayCan,
  bike: L.Bike,
  bus: L.BusFront,
  beach: L.Umbrella,
  sea: L.Waves,
  cinema: L.Clapperboard,
  fun: L.Sparkles,
  tax: L.ReceiptText,
  sport: L.Dumbbell,
  more: L.MoreHorizontal,
  plus: L.Plus,
  close: L.X,
  back: L.ArrowLeft,
  forward: L.ChevronRight,
  search: L.Search,
  calendar: L.CalendarDays,
  logout: L.LogOut,
  pause: L.Pause,
  play: L.Play,
  copy: L.Copy,
  info: L.Info,
  cigarette: L.Cigarette,
  drink: L.Martini,
  perfume: L.SprayCan,
  betting: L.Dices,
  justice: L.Scale,
  garage: L.Warehouse,
  star: L.Star,
  eye: L.Eye,
  eyeOff: L.EyeOff,
  check: L.Check,
  down: L.ChevronDown,
  up: L.ChevronUp,
  clock: L.Clock3,
  stethoscope: L.Stethoscope,
  list: L.List,
  apple: L.Apple,
  mail: L.Mail,
  tv: L.Tv,
  glasses: L.Glasses,
  garden: L.Flower2,
  hotel: L.BedDouble,
  personal: L.UserRound,
  restaurant: L.UtensilsCrossed,
  shopping: L.ShoppingBag,
  receipt: L.Receipt,
  euro: L.Euro,
  calculator: L.Calculator,
  phone: L.Phone,
  wifi: L.Wifi,
  barber: L.Scissors,
  headphones: L.Headphones,
};

function AppIcon({ name, size = 18 }: { name: string; size?: number }) {
  if (name === "brand-apple")
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
        <path
          fill="currentColor"
          d="M16.7 12.7c0-2.6 2.1-3.9 2.2-4-1.2-1.8-3.2-2-3.9-2-1.7-.2-3.2 1-4.1 1-.9 0-2.2-1-3.7-1-1.9 0-3.7 1.1-4.7 2.8-2 3.4-.5 8.5 1.4 11.2.9 1.3 2 2.8 3.5 2.7 1.4-.1 1.9-.9 3.6-.9 1.7 0 2.1.9 3.6.9 1.5 0 2.5-1.3 3.4-2.7 1.1-1.5 1.5-3 1.5-3.1-.1 0-2.9-1.1-2.9-4.9ZM13.9 5c.8-1 1.3-2.4 1.2-3.8-1.2.1-2.7.8-3.5 1.8-.7.8-1.4 2.2-1.2 3.5 1.3.1 2.7-.6 3.5-1.5Z"
        />
      </svg>
    );
  if (name === "brand-spotify")
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden="true"
      >
        <circle cx="12" cy="12" r="10" fill="currentColor" />
        <path
          d="M6.8 9.2c3.7-1.1 7.8-.8 11.1.9M7.6 12.4c3.1-.8 6.6-.5 9.4.8M8.3 15.4c2.6-.6 5.3-.3 7.7.7"
          stroke="white"
          strokeWidth="1.45"
          strokeLinecap="round"
        />
      </svg>
    );
  if (name === "brand-chatgpt")
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden="true"
      >
        <path
          d="M12 3.1a4.1 4.1 0 0 1 7 3v2.2a4.1 4.1 0 0 1 1.4 7.8l-1.9 1.1a4.1 4.1 0 0 1-6.8 3.9l-1.9-1.1a4.1 4.1 0 0 1-7-3v-2.2a4.1 4.1 0 0 1-1.4-7.8l1.9-1.1A4.1 4.1 0 0 1 10.1 2L12 3.1Z"
          stroke="currentColor"
          strokeWidth="1.65"
          strokeLinejoin="round"
        />
        <path
          d="m8.1 7.2 3.9-2.3 3.9 2.3v4.6L12 14.1l-3.9-2.3V7.2Zm0 4.6v4.5l3.9 2.3 3.9-2.3v-4.5"
          stroke="currentColor"
          strokeWidth="1.35"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  if (name === "brand-sky-netflix")
    return (
      <svg width={size} height={size} viewBox="0 0 28 24" aria-hidden="true">
        <text
          x="1"
          y="10"
          fill="currentColor"
          fontSize="8"
          fontWeight="800"
          fontStyle="italic"
        >
          sky
        </text>
        <path
          d="M17 4v16M17 4l8 16M25 4v16"
          stroke="currentColor"
          strokeWidth="2.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  if (name === "brand-amazon")
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
        <text x="6" y="15" fill="currentColor" fontSize="15" fontWeight="800">
          a
        </text>
        <path
          d="M4.5 18c4.4 2.7 9.5 2.8 14.3.3M16.8 17.3l2.4.5-.8 2.2"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  if (name === "brand-allianz")
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
        <circle
          cx="12"
          cy="12"
          r="9.5"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
        />
        <path
          d="M7.5 7.5v9M12 6v12M16.5 7.5v9"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
        />
      </svg>
    );
  if (name === "light-gas")
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden="true"
      >
        <path
          d="M9.5 14.5c-1.8-1-3-2.9-3-5a5.5 5.5 0 0 1 11 0c0 1.4-.5 2.6-1.3 3.6M9.5 17h4M10.3 20h2.4"
          stroke="currentColor"
          strokeWidth="1.65"
          strokeLinecap="round"
        />
        <path
          d="M17.5 20.5c-2 0-3.3-1.4-3.3-3.1 0-1.9 1.6-3.1 2.7-4.6.2 1.4 1.4 2.1 2.1 3.2.5-.6.8-1.2.9-1.9 1.2 1.2 1.8 2.3 1.8 3.5 0 1.6-1.4 2.9-3.2 2.9Z"
          stroke="currentColor"
          strokeWidth="1.45"
          strokeLinejoin="round"
        />
      </svg>
    );
  if (name === "perfume-bottle")
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden="true"
      >
        <path
          d="M9 3h6v3H9zM10 6v2l-3 2v10h10V10l-3-2V6M8.5 13.5h7v4h-7z"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinejoin="round"
        />
        <path
          d="M16 5h3"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
        />
      </svg>
    );
  if (name === "broom")
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden="true"
      >
        <path
          d="m15.8 3-6 10M8.8 12l6 3.6-3.2 5.4-8-4.8L7 12.8c.5-.5 1.2-.8 1.8-.8Z"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="m6.2 15.1 6 3.6M9.5 13.2l6 3.6"
          stroke="currentColor"
          strokeWidth="1.2"
        />
      </svg>
    );
  if (name === "rental-car")
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden="true"
      >
        <path
          d="M3 14.5 5 9h10l2 5.5V19h-2v-2H5v2H3v-4.5ZM5 14h10M6.5 11h7"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle
          cx="18.5"
          cy="7"
          r="2.2"
          stroke="currentColor"
          strokeWidth="1.5"
        />
        <path
          d="M20.6 7H23M22 7v1.5"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
      </svg>
    );
  if (name === "bank-logo-revolut" || name === "bank-logo-mediolanum")
    return (
      <img
        className="bank-logo-icon"
        src={assetPath(
          name === "bank-logo-revolut"
            ? "/bank-revolut.png"
            : "/bank-mediolanum.png",
        )}
        alt={name === "bank-logo-revolut" ? "Revolut" : "Mediolanum"}
        style={{ width: size, height: size }}
      />
    );
  if (name === "telepass")
    return (
      <span
        className="letter-icon"
        style={{ fontSize: Math.max(11, size - 3) }}
      >
        T
      </span>
    );
  const Icon = iconMap[name] || L.Circle;
  return <Icon size={size} strokeWidth={1.8} />;
}

const categoryIcon = (name: string) => {
  const icons: Record<string, string> = {
    "730": "document",
    Abbigliamento: "clothes",
    Abbonamenti: "subscriptions",
    Alimenti: "groceries",
    "Altri lavori": "work",
    Amazon: "brand-amazon",
    Apple: "brand-apple",
    "App Store": "brand-apple",
    "Assicurazione auto": "brand-allianz",
    Assicurazione: "brand-allianz",
    Allianz: "brand-allianz",
    Arredamento: "furniture",
    Automobile: "car",
    Bar: "coffee",
    "Busta lettera mail": "mail",
    Box: "garage",
    "Buoni pasto": "voucher",
    Carburante: "fuel",
    Casa: "home",
    Caffè: "coffee",
    ChatGPT: "brand-chatgpt",
    Cinema: "cinema",
    Condominio: "building",
    Cosmesi: "perfume-bottle",
    "Cura Personale": "health",
    Discoteca: "music",
    Divertimento: "fun",
    "Divertimento Viaggi": "fun",
    Drink: "drink",
    Farmacia: "medical",
    Finanziamenti: "finance",
    Gas: "flame",
    Giardino: "garden",
    Guadagni: "income",
    Hotel: "hotel",
    iCloud: "cloud",
    Lavori: "hammer",
    "Lenti a contatto": "eye",
    Luce: "light",
    "Luce e Gas": "light-gas",
    Mare: "sea",
    Medici: "stethoscope",
    Occhiali: "glasses",
    Multe: "justice",
    Noleggio: "rental-car",
    Parcheggio: "parking",
    "Pranzi/Cene": "food",
    "Pranzi/Cene Viaggi": "food",
    "Prodotti Casa": "cleaning",
    "Proventi Finanziari": "finance",
    Pulizie: "broom",
    Reddito: "income",
    Regali: "gift",
    Regalo: "gift",
    Rifiuti: "trash",
    Rimborso: "refund",
    Riscaldamento: "flame",
    Salute: "health",
    Scommesse: "betting",
    Scooter: "bike",
    "Sky e Netflix": "brand-sky-netflix",
    "Spese Personali": "clothes",
    Spotify: "brand-spotify",
    Barbiere: "barber",
    Cuffie: "headphones",
    Profumo: "perfume-bottle",
    Sport: "sport",
    Stipendio: "finance",
    Straordinari: "clock",
    Supermercato: "groceries",
    Tabacchi: "cigarette",
    Tasse: "justice",
    Tecnologia: "technology",
    Telepass: "telepass",
    Trasporti: "car",
    "Trasporti pubblici": "bus",
    "Trasporti Viaggi": "travel",
    Viaggi: "travel",
    Vodafone: "technology",
    TV: "tv",
    Tv: "tv",
  };
  return icons[name] || "circle";
};

const categoryColor = (name: string) => {
  const groups: [string[], string][] = [
    [
      [
        "Reddito",
        "Stipendio",
        "Straordinari",
        "730",
        "Altri lavori",
        "Buoni pasto",
      ],
      "#16A05D",
    ],
    [["Guadagni", "Regalo", "Regali", "Rimborso"], "#00866E"],
    [["Proventi Finanziari"], "#C98500"],
    [["Alimenti", "Bar", "Drink", "Pranzi/Cene", "Supermercato"], "#F07818"],
    [["Salute", "Farmacia", "Medici", "Sport", "Lenti a contatto"], "#D93F55"],
    [
      [
        "Casa",
        "Arredamento",
        "Condominio",
        "Gas",
        "Giardino",
        "Lavori",
        "Luce",
        "Luce e Gas",
        "Prodotti Casa",
        "Pulizie",
        "Riscaldamento",
        "Rifiuti",
        "Vodafone",
      ],
      "#2878C7",
    ],
    [
      [
        "Abbonamenti",
        "App Store",
        "Finanziamenti",
        "iCloud",
        "Sky e Netflix",
        "Spotify",
      ],
      "#7651C6",
    ],
    [
      [
        "Spese Personali",
        "Abbigliamento",
        "Amazon",
        "Cosmesi",
        "Cura Personale",
        "Scommesse",
        "Tabacchi",
        "Tecnologia",
      ],
      "#D43A91",
    ],
    [
      [
        "Trasporti",
        "Automobile",
        "Box",
        "Carburante",
        "Noleggio",
        "Parcheggio",
        "Scooter",
        "Telepass",
        "Trasporti pubblici",
      ],
      "#009BB5",
    ],
    [
      [
        "Viaggi",
        "Divertimento Viaggi",
        "Hotel",
        "Pranzi/Cene Viaggi",
        "Trasporti Viaggi",
      ],
      "#00A184",
    ],
    [["Divertimento", "Cinema", "Discoteca", "Mare"], "#9B42C6"],
    [["Tasse", "Multe"], "#596579"],
  ];
  return groups.find(([names]) => names.includes(name))?.[1] || "#5C718A";
};

// Le categorie storiche di Money Elite hanno una propria identita visiva.
// I vecchi seed del database assegnavano spesso alle sottocategorie l'icona del padre:
// per i nomi standard usiamo quindi la mappa canonica, lasciando intatte le categorie personalizzate.
const canonicalCategoryNames = new Set([
  "730",
  "Abbigliamento",
  "Abbonamenti",
  "Alimenti",
  "Altri lavori",
  "Amazon",
  "App Store",
  "Arredamento",
  "Automobile",
  "Bar",
  "Box",
  "Buoni pasto",
  "Carburante",
  "Casa",
  "Cinema",
  "Condominio",
  "Cosmesi",
  "Cura Personale",
  "Discoteca",
  "Divertimento",
  "Divertimento Viaggi",
  "Drink",
  "Farmacia",
  "Finanziamenti",
  "Gas",
  "Giardino",
  "Guadagni",
  "Hotel",
  "iCloud",
  "Lavori",
  "Lenti a contatto",
  "Luce",
  "Luce e Gas",
  "Mare",
  "Medici",
  "Multe",
  "Noleggio",
  "Parcheggio",
  "Pranzi/Cene",
  "Pranzi/Cene Viaggi",
  "Prodotti Casa",
  "Proventi Finanziari",
  "Pulizie",
  "Reddito",
  "Regali",
  "Regalo",
  "Rifiuti",
  "Rimborso",
  "Riscaldamento",
  "Salute",
  "Scommesse",
  "Scooter",
  "Sky e Netflix",
  "Spese Personali",
  "Spotify",
  "Sport",
  "Stipendio",
  "Straordinari",
  "Supermercato",
  "Tabacchi",
  "Tasse",
  "Tecnologia",
  "Telepass",
  "Trasporti",
  "Trasporti pubblici",
  "Trasporti Viaggi",
  "Viaggi",
  "Vodafone",
]);

const categoryVisual = (
  category: Pick<MoneyCategory, "name" | "icon" | "color">,
) => ({
  icon: category.icon || categoryIcon(category.name) || "circle",
  color: category.color || categoryColor(category.name) || "#678098",
});

const categoryVisualByName = (value: string, categories: MoneyCategory[]) => {
  const leaf = value.split("›").at(-1)?.trim() || value;
  const category = categories.find((item) => item.name === leaf);
  return category
    ? categoryVisual(category)
    : { icon: categoryIcon(leaf), color: categoryColor(leaf) };
};

const mealVoucherLeaf = (value: string) =>
  value.split("›").at(-1)?.trim().toLocaleLowerCase("it") === "buoni pasto";

function Logo() {
  return (
    <div className="brand">
      <img
        className="brand-mark"
        src={assetPath("/money-elite-icon.png")}
        alt="Money Elite"
      />
      <div>
        <strong>Money Elite</strong>
        <small>Il tuo denaro, con stile.</small>
      </div>
    </div>
  );
}

function Sidebar({
  active,
  setActive,
  email,
  signOut,
}: {
  active: Section;
  setActive: (s: Section) => void;
  email: string;
  signOut: () => void;
}) {
  return (
    <aside className="sidebar">
      <Logo />
      <nav>
        <p className="nav-title">PANORAMICA</p>
        {nav.slice(0, 4).map((item) => (
          <button
            key={item.label}
            className={`${active === item.label ? "active" : ""} nav-${item.icon}`}
            onClick={() => setActive(item.label)}
          >
            <span>
              <AppIcon name={item.icon} />
            </span>
            {item.label}
          </button>
        ))}
        <p className="nav-title menu-group">PIANIFICAZIONE</p>
        {nav.slice(4, 8).map((item) => (
          <button
            key={item.label}
            className={`nested ${active === item.label ? "active" : ""} nav-${item.icon}`}
            onClick={() => setActive(item.label)}
          >
            <span>
              <AppIcon name={item.icon} />
            </span>
            {item.label === "Pianificate"
              ? "Transazioni pianificate"
              : item.label}
          </button>
        ))}
        <p className="nav-title">GESTIONE</p>
        {nav.slice(8, 12).map((item) => (
          <button
            key={item.label}
            className={`${active === item.label ? "active" : ""} nav-${item.icon}`}
            onClick={() => setActive(item.label)}
          >
            <span>
              <AppIcon name={item.icon} />
            </span>
            {item.label}
          </button>
        ))}
        <p className="nav-title">CONDOMINIO</p>
        {nav.slice(12, 13).map((item) => (
          <button
            key={item.label}
            className={`${active === item.label ? "active" : ""} nav-${item.icon}`}
            onClick={() => setActive(item.label)}
          >
            <span>
              <AppIcon name={item.icon} />
            </span>
            {item.label}
          </button>
        ))}
        <p className="nav-title">ANALISI</p>
        {nav.slice(13).map((item) => (
          <button
            key={item.label}
            className={`${active === item.label ? "active" : ""} nav-${item.icon}`}
            onClick={() => setActive(item.label)}
          >
            <span>
              <AppIcon name={item.icon} />
            </span>
            {item.label}
          </button>
        ))}
      </nav>
      <div className="profile">
        <div className="avatar">MD</div>
        <div>
          <b>Marco</b>
          <small title={email}>Profilo personale</small>
        </div>
        <button onClick={signOut} aria-label="Esci dall’account" title="Esci">
          <AppIcon name="logout" size={17} />
        </button>
      </div>
    </aside>
  );
}

function LoginScreen({ onSignedIn }: { onSignedIn: (user: User) => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    const { data, error: signInError } =
      await getSupabaseBrowserClient().auth.signInWithPassword({
        email: email.trim(),
        password,
      });

    if (signInError || !data.user) {
      setError("Email o password non corretti.");
      setBusy(false);
      return;
    }

    onSignedIn(data.user);
  };

  return (
    <main className="login-page">
      <section className="login-card">
        <div className="login-brand">
          <img src={assetPath("/money-elite-icon.png")} alt="" />
          <div>
            <h1>Money Elite</h1>
            <p>Il tuo denaro, con stile.</p>
          </div>
        </div>
        <div className="login-heading">
          <span>AREA PERSONALE</span>
          <h2>Bentornato, Marco</h2>
          <p>Accedi per consultare i tuoi conti e le tue transazioni.</p>
        </div>
        <form onSubmit={submit}>
          <label>
            Email
            <input
              type="email"
              autoComplete="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              required
            />
          </label>
          <label>
            Password
            <span className="password-field">
              <input
                type={showPassword ? "text" : "password"}
                autoComplete="current-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                required
              />
              <button
                type="button"
                onClick={() => setShowPassword((value) => !value)}
                aria-label={
                  showPassword ? "Nascondi password" : "Mostra password"
                }
              >
                <AppIcon name={showPassword ? "eyeOff" : "eye"} size={18} />
              </button>
            </span>
          </label>
          {error && (
            <p className="login-error" role="alert">
              {error}
            </p>
          )}
          <button className="login-submit" disabled={busy}>
            {busy ? "Accesso in corso…" : "Accedi"}
          </button>
        </form>
        <p className="login-security">
          <AppIcon name="check" size={14} /> Accesso protetto e dati personali
          separati tramite Supabase.
        </p>
      </section>
    </main>
  );
}

function Header({ active }: { active: Section }) {
  const title =
    active === "Pianificate"
      ? "Transazioni pianificate"
      : active === "Debiti"
        ? "Debiti e crediti"
        : active;
  const todayLabel = new Intl.DateTimeFormat("it-IT", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(new Date());
  return (
    <header>
      <div>
        <p>{todayLabel}</p>
        <h1>{title}</h1>
      </div>
    </header>
  );
}

function Sparkline({
  mode = "wealth",
  weekData = [],
  wealthData = [],
}: {
  mode?: "wealth" | "week" | "month";
  weekData?: { date: string; value: number }[];
  wealthData?: { label: string; value: number }[];
}) {
  if (mode === "week") {
    const maximum = Math.max(1, ...weekData.map((day) => day.value));
    return (
      <div className="weekly-bars" aria-label="Spese degli ultimi sette giorni">
        {weekData.map(({ date, value }) => (
          <div className="week-bar" key={date}>
            <b>{money(value)}</b>
            <i
              style={{
                height: `${value > 0 ? Math.max(5, (value / maximum) * 100) : 0}%`,
              }}
            />
            <span>
              {date.slice(8, 10)}/{date.slice(5, 7)}
            </span>
          </div>
        ))}
      </div>
    );
  }
  if (mode === "wealth") {
    const values = wealthData.map((point) => point.value);
    const minimum = Math.min(...values, 0);
    const maximum = Math.max(...values, 1);
    const range = Math.max(maximum - minimum, 1);
    const points = wealthData
      .map(
        (point, index) =>
          `${wealthData.length > 1 ? (index / (wealthData.length - 1)) * 100 : 50},${36 - ((point.value - minimum) / range) * 30}`,
      )
      .join(" ");
    return (
      <div
        className="sparkline wealth wealth-history"
        aria-label="Andamento del patrimonio negli ultimi dodici mesi"
      >
        <div className="chart-grid">
          <span />
          <span />
          <span />
          <span />
        </div>
        <svg viewBox="0 0 100 42" preserveAspectRatio="none" aria-hidden="true">
          <defs>
            <linearGradient id="wealth-fill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#4292b8" stopOpacity=".42" />
              <stop offset="100%" stopColor="#4292b8" stopOpacity=".05" />
            </linearGradient>
          </defs>
          <polygon points={`0,42 ${points} 100,42`} fill="url(#wealth-fill)" />
          <polyline
            points={points}
            fill="none"
            stroke="#237ca8"
            strokeWidth="2.4"
            vectorEffect="non-scaling-stroke"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
        <div className="chart-months">
          {wealthData.map((point, index) => (
            <span key={`${point.label}-${index}`}>{point.label}</span>
          ))}
        </div>
      </div>
    );
  }
  const months = ["1", "5", "10", "15", "20", "25", "29"];
  return (
    <div className={`sparkline ${mode}`} aria-label="Grafico finanziario">
      <div className="chart-grid">
        <span />
        <span />
        <span />
        <span />
      </div>
      <div className="area" />
      <div className="line" />
      <div className="dot" />
      <div className="chart-months">
        {months.map((x) => (
          <span key={x}>{x}</span>
        ))}
      </div>
    </div>
  );
}

function Dashboard({
  transactions,
  accounts,
  cards,
  budgets,
  categories,
  recurrences,
  primaryCurrency,
  dashboardAccountIds,
  setActive,
  confirmTransaction,
  openTransaction,
}: {
  transactions: Transaction[];
  accounts: MoneyAccount[];
  cards: MoneyCard[];
  budgets: MoneyBudget[];
  categories: MoneyCategory[];
  recurrences: MoneyRecurrence[];
  primaryCurrency: string;
  dashboardAccountIds: string[];
  setActive: (s: Section) => void;
  confirmTransaction: (t: Transaction) => void | Promise<void>;
  openTransaction: (t: Transaction) => void;
}) {
  const [chart, setChart] = useState<"week" | "wealth">("week");
  const today = toIsoDate(new Date());
  const currentMonth = today.slice(0, 7);
  const effectiveTransactions = transactions.filter(isEffectiveTransaction);
  const primaryMoney = (value: number) => accountMoney(value, primaryCurrency);
  const inPrimary = (transaction: Transaction) =>
    Math.abs(transaction.amount) /
    Math.max(
      accounts.find(
        (account) =>
          account.id === transaction.accountId ||
          account.name === transaction.account,
      )?.exchangeRate || 1,
      0.00000001,
    );
  const monthTransactions = effectiveTransactions.filter((transaction) =>
    transaction.dateISO?.startsWith(currentMonth),
  );
  const income = monthTransactions
    .filter((transaction) => transaction.kind === "income")
    .reduce((sum, transaction) => sum + inPrimary(transaction), 0);
  const expenses = Math.max(
    0,
    monthTransactions
      .filter((transaction) => transaction.kind === "expense")
      .reduce((sum, transaction) => sum + inPrimary(transaction), 0) -
      monthTransactions
        .filter(
          (transaction) =>
            transaction.kind === "refund" || transaction.isRefund,
        )
        .reduce((sum, transaction) => sum + inPrimary(transaction), 0),
  );
  const balance = income - expenses;
  const visibleAccounts = accounts.filter(
    (account) => !account.archived && !account.hidden && !account.isContainer,
  );
  const dashboardAccounts = dashboardAccountIds
    .map((id) => visibleAccounts.find((account) => account.id === id))
    .filter((account): account is MoneyAccount => Boolean(account));
  const savings = visibleAccounts
    .filter((account) => account.type === "savings")
    .reduce(
      (sum, account) =>
        sum + account.balance / Math.max(account.exchangeRate || 1, 0.00000001),
      0,
    );
  const liquidity = visibleAccounts
    .filter((account) => account.type !== "savings")
    .reduce(
      (sum, account) =>
        sum + account.balance / Math.max(account.exchangeRate || 1, 0.00000001),
      0,
    );
  const wealth = liquidity + savings;
  const foreignHoldings = Array.from(
    visibleAccounts
      .filter(
        (account) =>
          account.currency !== primaryCurrency && account.balance > 0,
      )
      .reduce(
        (map, account) =>
          map.set(
            account.currency,
            (map.get(account.currency) || 0) + account.balance,
          ),
        new Map<string, number>(),
      )
      .entries(),
  );
  const cardDebt = cards
    .filter((card) => !card.archived)
    .reduce(
      (sum, card) =>
        sum +
        Math.max(
          0,
          effectiveTransactions
            .filter((t) => t.cardId === card.id)
            .reduce(
              (subtotal, t) =>
                subtotal +
                (t.kind === "card_repayment"
                  ? -Math.abs(t.amount)
                  : t.amount < 0
                    ? Math.abs(t.amount)
                    : 0),
              0,
            ),
        ),
      0,
    );
  const dashboardBudgets = budgets
    .filter((item) => budgetIsApplicable(item, today))
    .map((item) => {
      const category = categories.find((c) => c.id === item.categoryId);
      const categoryIds = new Set([
        item.categoryId,
        ...categories
          .filter((child) => child.parentId === item.categoryId)
          .map((child) => child.id),
      ]);
      const bounds = budgetBounds(item, today);
      const spent = netBudgetSpend(
        effectiveTransactions,
        categoryIds,
        bounds.start,
        bounds.end,
      );
      return {
        name: category?.name || "Categoria",
        spent,
        limit: item.amount,
        color: category?.color || "#7c65b5",
      };
    });
  const sevenDaysAgo = new Date();
  sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 6);
  const netPrimary = (rows: Transaction[]) =>
    Math.max(
      0,
      rows
        .filter((t) => t.kind === "expense")
        .reduce((sum, t) => sum + inPrimary(t), 0) -
        rows
          .filter((t) => t.kind === "refund" || t.isRefund)
          .reduce((sum, t) => sum + inPrimary(t), 0),
    );
  const weekData = Array.from({ length: 7 }, (_, index) => {
    const date = new Date(sevenDaysAgo);
    date.setDate(sevenDaysAgo.getDate() + index);
    const iso = toIsoDate(date);
    return {
      date: iso,
      value: netPrimary(
        effectiveTransactions.filter(
          (transaction) => transaction.dateISO === iso,
        ),
      ),
    };
  });
  const weekExpenses = netPrimary(
    effectiveTransactions.filter(
      (transaction) =>
        transaction.dateISO &&
        transaction.dateISO >= toIsoDate(sevenDaysAgo) &&
        transaction.dateISO <= today,
    ),
  );
  const transactionWealthEffect = (transaction: Transaction) => {
    const source = accounts.find(
      (account) =>
        account.id === transaction.accountId ||
        account.name === transaction.account,
    );
    const sourceValue =
      Math.abs(transaction.amount) /
      Math.max(source?.exchangeRate || 1, 0.00000001);
    if (transaction.kind === "transfer") {
      const destination = accounts.find(
        (account) =>
          account.id === transaction.destinationAccountId ||
          account.name === transaction.destinationAccountName,
      );
      const destinationValue =
        Math.abs(transaction.destinationAmount ?? transaction.amount) /
        Math.max(destination?.exchangeRate || 1, 0.00000001);
      return destinationValue - sourceValue;
    }
    return transaction.kind === "expense" ||
      transaction.kind === "card_repayment"
      ? -sourceValue
      : sourceValue;
  };
  const wealthData = Array.from({ length: 12 }, (_, index) => {
    const month = new Date();
    month.setDate(1);
    month.setMonth(month.getMonth() - 11 + index);
    const cutoff =
      index === 11
        ? today
        : toIsoDate(new Date(month.getFullYear(), month.getMonth() + 1, 0, 12));
    const laterEffect = effectiveTransactions
      .filter(
        (transaction) =>
          transaction.dateISO &&
          transaction.dateISO > cutoff &&
          transaction.dateISO <= today,
      )
      .reduce(
        (sum, transaction) => sum + transactionWealthEffect(transaction),
        0,
      );
    return {
      label: new Intl.DateTimeFormat("it-IT", { month: "short" })
        .format(month)
        .replace(".", ""),
      value: wealth - laterEffect,
    };
  });
  const recurrenceDuePending = recurrences
    .filter((item) => item.active && item.nextDate <= today)
    .map((recurrence) => {
      const existing = transactions.find(
        (item) =>
          item.recurrenceId === recurrence.id &&
          !item.confirmedAt &&
          (item.dueDate || item.dateISO) === recurrence.nextDate,
      );
      if (existing) return existing;
      const account = accounts.find((item) => item.id === recurrence.accountId);
      const card = cards.find((item) => item.id === recurrence.cardId);
      const destination = accounts.find(
        (item) => item.id === recurrence.destinationAccountId,
      );
      const category = categories.find(
        (item) => item.id === recurrence.categoryId,
      );
      const amount =
        recurrence.kind === "expense"
          ? -Math.abs(recurrence.amount)
          : Math.abs(recurrence.amount);
      return {
        id: `recurrence:${recurrence.id}:${recurrence.nextDate}`,
        label:
          recurrence.kind === "transfer"
            ? "Giroconto"
            : category?.name || recurrence.notes || "Pianificata",
        category: category?.name || "Senza categoria",
        account: card?.name || account?.name || "Conto archiviato",
        notes: recurrence.notes,
        destinationAccountName: destination?.name || null,
        accountId: recurrence.accountId || undefined,
        cardId: recurrence.cardId,
        destinationAccountId: recurrence.destinationAccountId,
        categoryId: recurrence.categoryId,
        recurrenceId: recurrence.id,
        date: formatItalianDate(recurrence.nextDate),
        dateISO: recurrence.nextDate,
        dueDate: recurrence.nextDate,
        confirmedAt: null,
        amount,
        icon: category?.icon || recurrence.kind,
        color:
          recurrence.kind === "income"
            ? "green"
            : recurrence.kind === "transfer"
              ? "blue"
              : "orange",
        kind: recurrence.kind,
        planned: true,
        automaticAccounting: recurrence.automaticAccounting,
        recurrencePlaceholder: true,
      } satisfies Transaction;
    });
  const activeRecurrenceIds = new Set(
    recurrences.filter((item) => item.active).map((item) => item.id),
  );
  const pendingKeys = new Set(
    recurrenceDuePending.map(
      (item) => `${item.recurrenceId}:${item.dueDate || item.dateISO}`,
    ),
  );
  const additionalPending = transactions.filter(
    (item) =>
      item.recurrenceId &&
      activeRecurrenceIds.has(item.recurrenceId) &&
      !item.confirmedAt &&
      Boolean(item.dateISO || item.dueDate) &&
      (item.dateISO || item.dueDate || "") <= today &&
      !pendingKeys.has(`${item.recurrenceId}:${item.dueDate || item.dateISO}`),
  );
  const duePending = [...recurrenceDuePending, ...additionalPending].sort(
    (a, b) =>
      (a.dueDate || a.dateISO || "").localeCompare(
        b.dueDate || b.dateISO || "",
      ),
  );
  const futurePlanned = recurrences
    .filter((item) => item.active && item.nextDate > today)
    .sort((a, b) => a.nextDate.localeCompare(b.nextDate))
    .slice(0, 5);
  const recent = transactions
    .filter(
      (item) =>
        (!item.dueDate || item.confirmedAt) &&
        (!item.cardId || item.kind === "card_repayment"),
    )
    .slice(0, 5);
  const currentMonthLabel = new Intl.DateTimeFormat("it-IT", {
    month: "long",
    year: "numeric",
  }).format(new Date());
  return (
    <>
      {duePending.length > 0 && (
        <section className="pending-confirmations panel">
          <div className="pending-heading">
            <div>
              <span className="pending-badge">●</span>
              <div>
                <h3>Da confermare</h3>
                <p>
                  {duePending.length}{" "}
                  {duePending.length === 1
                    ? "transazione pianificata richiede"
                    : "transazioni pianificate richiedono"}{" "}
                  la tua conferma
                </p>
              </div>
            </div>
            <button onClick={() => setActive("Pianificate")}>
              Vedi pianificate →
            </button>
          </div>
          <div className="pending-items">
            {duePending.map((item) => (
              <div className="pending-item" key={item.id}>
                <div className="pending-date">
                  <b>{item.date.split(" ")[0]}</b>
                  <span>{item.date.split(" ")[1]}</span>
                </div>
                <div>
                  <b>{item.label}</b>
                  <span>
                    {item.account}
                    {item.notes?.trim() ? ` • ${item.notes.trim()}` : ""}
                  </span>
                </div>
                <strong>{money(item.amount)}</strong>
                <button onClick={() => void confirmTransaction(item)}>
                  Conferma
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="dashboard-overview-grid">
        <button
          className="dashboard-month-balance panel"
          onClick={() => setActive("Bilancio")}
        >
          <div className="panel-title">
            <div>
              <h3>Bilancio del mese</h3>
              <p>{currentMonthLabel}</p>
            </div>
            <AppIcon name="forward" size={18} />
          </div>
          <div className="dashboard-balance-content">
            <div
              className="dashboard-balance-donut"
              style={{
                background: `conic-gradient(#559476 0 ${income + expenses > 0 ? Math.round((income / (income + expenses)) * 100) : 50}%,#c9716c ${income + expenses > 0 ? Math.round((income / (income + expenses)) * 100) : 50}% 100%)`,
              }}
            >
              <div>
                <strong>{primaryMoney(balance)}</strong>
                <span>SALDO</span>
              </div>
            </div>
            <div className="dashboard-balance-lines">
              <div>
                <span>
                  <i className="income-dot" />
                  Entrate
                </span>
                <strong className="positive">{primaryMoney(income)}</strong>
              </div>
              <div>
                <span>
                  <i className="expense-dot" />
                  Uscite
                </span>
                <strong>{primaryMoney(-expenses)}</strong>
              </div>
              <div className="total">
                <span>Saldo del mese</span>
                <strong className={balance >= 0 ? "positive" : ""}>
                  {primaryMoney(balance)}
                </strong>
              </div>
            </div>
          </div>
        </button>

        <article className="balance-card dark dashboard-wealth-card dashboard-wealth-overview">
          <div className="wealth-main-grid">
            <button
              className="wealth-total-link"
              onClick={() => setActive("Conti")}
            >
              <div className="card-heading">
                <span>Patrimonio totale</span>
                <AppIcon name="forward" size={18} />
              </div>
              <div className="wealth-total-line">
                <h2>{primaryMoney(wealth)}</h2>
                {foreignHoldings.length > 0 && (
                  <div className="foreign-holdings">
                    {foreignHoldings.map(([currency, value]) => (
                      <span key={currency}>
                        di cui {accountMoney(value, currency)}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </button>
            <div className="wealth-account-balances">
              <div className="wealth-account-heading">
                <strong>Saldi conti</strong>
                <button onClick={() => setActive("Impostazioni")}>
                  Preferenze
                </button>
              </div>
              <div className="wealth-account-list">
                {dashboardAccounts.map((account) => (
                  <button key={account.id} onClick={() => setActive("Conti")}>
                    <span>{account.name}</span>
                    <b>{accountMoney(account.balance, account.currency)}</b>
                  </button>
                ))}
                {!dashboardAccounts.length && (
                  <p>Scegli i conti da mostrare nelle Impostazioni.</p>
                )}
              </div>
            </div>
          </div>
          <div className="balance-breakdown">
            <div>
              <small>LIQUIDITÀ</small>
              <b>{primaryMoney(liquidity)}</b>
            </div>
            <div>
              <small>CARTA DI CREDITO</small>
              <b className="card-debt">{primaryMoney(-cardDebt)}</b>
            </div>
            <div>
              <small>RISPARMI</small>
              <b>{primaryMoney(savings)}</b>
            </div>
          </div>
        </article>
      </section>

      <section className="panel insight-panel dashboard-spending-chart">
        <div className="panel-title dashboard-chart-title">
          <div>
            <h3>Andamento finanziario</h3>
            <p>Spese recenti e patrimonio complessivo</p>
          </div>
        </div>
        <div className="chart-tabs spending-tabs">
          <button
            className={chart === "week" ? "active" : ""}
            onClick={() => setChart("week")}
          >
            <span>Ultimi 7 giorni</span>
            <b>{primaryMoney(weekExpenses)}</b>
          </button>
          <button
            className={chart === "wealth" ? "active" : ""}
            onClick={() => setChart("wealth")}
          >
            <span>Andamento patrimonio</span>
            <b>{primaryMoney(wealth)}</b>
          </button>
        </div>
        <div className="insight-chart">
          <div>
            <small>
              {chart === "week" ? "SPESA SETTIMANALE" : "ULTIMI 12 MESI"}
            </small>
            <h3>
              {chart === "week"
                ? `Media ${primaryMoney(weekExpenses / 7)} al giorno`
                : primaryMoney(wealth)}
            </h3>
          </div>
          <Sparkline mode={chart} weekData={weekData} wealthData={wealthData} />
        </div>
      </section>

      <section className="dashboard-stack">
        <article className="panel budget-panel dashboard-budget">
          <div className="panel-title">
            <div>
              <h3>Budget mensili</h3>
              <p>{currentMonthLabel}</p>
            </div>
            <button className="text-button" onClick={() => setActive("Budget")}>
              Gestisci →
            </button>
          </div>
          <div className="dashboard-budget-grid">
            {dashboardBudgets.map((b) => (
              <div className="budget-row" key={b.name}>
                <div>
                  <b>{b.name}</b>
                  <span>
                    {money(b.spent)} di {money(b.limit)}
                  </span>
                </div>
                <div className="progress">
                  <i
                    style={{
                      width: `${Math.min(100, (b.spent / b.limit) * 100)}%`,
                      background: b.color,
                    }}
                  />
                </div>
                <small>{Math.round((b.spent / b.limit) * 100)}%</small>
              </div>
            ))}
            {!dashboardBudgets.length && (
              <div className="empty">Nessun budget creato per questo mese.</div>
            )}
          </div>
          {dashboardBudgets.length > 0 && (
            <div className="budget-footer">
              <span>Budget disponibile</span>
              <strong>
                {money(
                  dashboardBudgets.reduce(
                    (sum, item) => sum + item.limit - item.spent,
                    0,
                  ),
                )}
              </strong>
            </div>
          )}
        </article>

        <article className="panel transactions dashboard-list">
          <div className="panel-title">
            <div>
              <h3>Transazioni recenti</h3>
              <p>Gli ultimi movimenti registrati</p>
            </div>
            <button
              className="text-button"
              onClick={() => setActive("Transazioni")}
            >
              Vedi tutte →
            </button>
          </div>
          <div className="transaction-list">
            {recent.map((t) => (
              <TransactionRow key={t.id} t={t} onOpen={openTransaction} />
            ))}
          </div>
        </article>

        <article className="panel planned-panel">
          <div className="panel-title">
            <div>
              <h3>Transazioni pianificate</h3>
              <p>I prossimi movimenti previsti</p>
            </div>
            <button
              className="text-button"
              onClick={() => setActive("Pianificate")}
            >
              Gestisci →
            </button>
          </div>
          <div className="planned-grid">
            {futurePlanned.map((item) => {
              const category = categories.find(
                (category) => category.id === item.categoryId,
              );
              const account =
                cards.find((card) => card.id === item.cardId)?.name ||
                accounts.find((account) => account.id === item.accountId)
                  ?.name ||
                "Conto";
              const signedAmount =
                item.kind === "expense"
                  ? -Math.abs(item.amount)
                  : Math.abs(item.amount);
              const date = formatItalianDate(item.nextDate).split(" ");
              return (
                <button
                  className="planned-item"
                  key={item.id}
                  onClick={() => setActive("Pianificate")}
                >
                  <div className="planned-date">
                    <b>{date[0]}</b>
                    <span>{date[1]}</span>
                  </div>
                  <div>
                    <b>{category?.name || item.notes || "Pianificata"}</b>
                    <span>
                      {account}
                      {item.notes?.trim() ? ` • ${item.notes.trim()}` : ""}
                    </span>
                  </div>
                  <strong className={signedAmount > 0 ? "positive" : ""}>
                    {money(signedAmount)}
                  </strong>
                </button>
              );
            })}
            {!futurePlanned.length && (
              <div className="empty">
                Nessuna transazione pianificata in arrivo.
              </div>
            )}
          </div>
        </article>
      </section>
    </>
  );
}

type ActionKind = "expense" | "income" | "transfer";

function QuickActions({
  openAction,
  allowTransfer = true,
  plannedLabels = false,
}: {
  openAction: (kind: ActionKind) => void;
  allowTransfer?: boolean;
  plannedLabels?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className={open ? "quick-actions open" : "quick-actions"}>
      <div className="quick-menu">
        <button
          onClick={() => {
            setOpen(false);
            openAction("expense");
          }}
        >
          <span className="quick-icon expense">
            <AppIcon name="expense" />
          </span>
          <b>{plannedLabels ? "Uscita pianificata" : "Uscita"}</b>
        </button>
        <button
          onClick={() => {
            setOpen(false);
            openAction("income");
          }}
        >
          <span className="quick-icon income">
            <AppIcon name="income" />
          </span>
          <b>{plannedLabels ? "Entrata pianificata" : "Entrata"}</b>
        </button>
        {allowTransfer && (
          <button
            onClick={() => {
              setOpen(false);
              openAction("transfer");
            }}
          >
            <span className="quick-icon transfer">
              <AppIcon name="transfer" />
            </span>
            <b>
              {plannedLabels
                ? "Trasferimento pianificato"
                : "Trasferisci fondi"}
            </b>
          </button>
        )}
      </div>
      <button
        className="quick-main"
        onClick={() => setOpen((x) => !x)}
        aria-label="Apri azioni rapide"
      >
        <AppIcon name={open ? "close" : "plus"} size={23} />
      </button>
    </div>
  );
}

function TransactionRow({
  t,
  onOpen,
  cardView = false,
  future = false,
}: {
  t: Transaction;
  onOpen?: (t: Transaction) => void;
  cardView?: boolean;
  future?: boolean;
}) {
  const categoryTitle =
    t.category
      .replace(/^Rimborso\s*[·:-]?\s*/i, "")
      .split("›")
      .at(-1)
      ?.trim() || "Senza categoria";
  const title =
    t.kind === "card_repayment"
      ? "Ripagamento carta"
      : t.kind === "transfer"
        ? "Giroconto"
        : `${categoryTitle}${t.isRefund ? " (Rimborso)" : ""}`;
  const subtitle =
    t.kind === "card_repayment"
      ? cardView
        ? `Accredito ricevuto da ${t.account}`
        : `Trasferimento dal conto per il pagamento della carta${t.notes?.trim() ? ` • ${t.notes.trim()}` : ""}`
      : t.kind === "transfer"
        ? `Trasferimento tra conti: ${t.account} → ${t.destinationAccountName || "Conto destinazione"}`
        : `${t.account}${t.notes?.trim() ? ` • ${t.notes.trim()}` : ""}`;
  const displayAmount =
    cardView && t.kind === "card_repayment" ? Math.abs(t.amount) : t.amount;
  return (
    <button
      type="button"
      className={`transaction-row ${onOpen ? "clickable" : ""} ${future ? "account-future-transaction" : ""}`}
      onClick={() => onOpen?.(t)}
    >
      <div
        className={`transaction-icon ${t.color}`}
        style={{
          color: t.categoryColor || undefined,
          background: t.categoryColor ? `${t.categoryColor}18` : undefined,
        }}
      >
        <AppIcon name={t.icon} />
        {t.accounted === false && (
          <i className="unaccounted" title="Da contabilizzare">
            ?
          </i>
        )}
      </div>
      <div className="transaction-info">
        <b>
          {title}
          {t.offlinePending && (
            <small className="offline-transaction-badge">Da sincronizzare</small>
          )}
        </b>
        <span>{subtitle}</span>
      </div>
      <div className="transaction-amount">
        <b className={displayAmount > 0 ? "positive" : ""}>
          {displayAmount > 0 ? "+" : ""}
          {accountMoney(displayAmount, t.currency)}
        </b>
        {t.kind === "transfer" && t.destinationAmount && (
          <small>
            → {accountMoney(t.destinationAmount, t.destinationCurrency)}
          </small>
        )}
        <span className={future ? "account-future-date" : undefined}>
          {future && <small className="account-future-badge">Futura</small>}
          {t.date}
        </span>
      </div>
      <i
        className={`transaction-direction-line ${t.kind === "transfer" || (t.kind === "card_repayment" && !cardView) ? "transfer" : displayAmount >= 0 ? "income" : "expense"}`}
        aria-hidden="true"
      />
    </button>
  );
}

const sectionData: Record<
  Exclude<Section, "Dashboard" | "Transazioni" | "Non contabilizzate">,
  { title: string; intro: string; action: string }
> = {
  Bilancio: {
    title: "Bilancio",
    intro: "Entrate, uscite e risultato mese per mese.",
    action: "Esporta bilancio",
  },
  Pianificate: {
    title: "Transazioni pianificate",
    intro: "Tutti i movimenti previsti in ordine di scadenza.",
    action: "Nuova pianificata",
  },
  Abbonamenti: {
    title: "Abbonamenti",
    intro: "Costi ricorrenti, prossime scadenze e media mensile.",
    action: "Nuovo abbonamento",
  },
  Finanziamenti: {
    title: "Finanziamenti",
    intro: "Rate, importi residui e saldi anticipati.",
    action: "Nuovo finanziamento",
  },
  Riassunto: {
    title: "Riassunto pianificazione",
    intro: "Tutte le spese ricorrenti previste in un unico elenco.",
    action: "",
  },
  Conti: {
    title: "I tuoi conti",
    intro: "Saldi e disponibilità aggiornati in un unico posto.",
    action: "Aggiungi conto",
  },
  "TFR e Fondo": {
    title: "TFR e Fondo",
    intro: "TFR e contributi maturati, versati e ancora da incassare.",
    action: "Nuova mensilità",
  },
  Condominio: {
    title: "Condominio",
    intro: "Preventivi, consuntivi e rate delle gestioni condominiali.",
    action: "Nuovo preventivo",
  },
  "Carte di credito": {
    title: "Carte di credito",
    intro: "Controlla plafond, addebiti e date di chiusura.",
    action: "Aggiungi carta",
  },
  Budget: {
    title: "Budget",
    intro: "Definisci i limiti mensili e controlla quanto resta.",
    action: "Crea budget",
  },
  Debiti: {
    title: "Debiti e crediti",
    intro: "Una sezione opzionale per ricordare chi deve dare cosa.",
    action: "Nuovo debito",
  },
  Report: {
    title: "Report e analisi",
    intro: "Leggi le tue abitudini e confronta i periodi.",
    action: "Esporta report",
  },
  Informazioni: {
    title: "Informazioni",
    intro: "Versione, tecnologia e indicazioni utili sull'app.",
    action: "",
  },
  Impostazioni: {
    title: "Impostazioni",
    intro: "Personalizza Money Elite e gestisci i tuoi dati.",
    action: "Salva modifiche",
  },
};

function GenericSection({
  section,
  onAdd,
  onNewFinancing,
  onEditFinancing,
  accounts,
  cards,
  budgets,
  recurrences,
  financings,
  categories,
  transactions,
  primaryCurrency,
  onChangePrimaryCurrency,
  dashboardAccountIds,
  onChangeDashboardAccounts,
  onSaveAccount,
  onToggleAccount,
  onArchiveAccount,
  onDeleteAccount,
  onMoveAccount,
  openTransaction,
  editRecurrence,
  duplicateRecurrence,
  refresh,
}: {
  section: Exclude<
    Section,
    "Dashboard" | "Transazioni" | "Non contabilizzate"
  >;
  onAdd: (kind: ActionKind, defaultAccount?: string, cardId?: string) => void;
  onNewFinancing: () => void;
  onEditFinancing: (item: MoneyFinancing) => void;
  accounts: MoneyAccount[];
  cards: MoneyCard[];
  budgets: MoneyBudget[];
  recurrences: MoneyRecurrence[];
  financings: MoneyFinancing[];
  categories: MoneyCategory[];
  transactions: Transaction[];
  primaryCurrency: string;
  onChangePrimaryCurrency: (currency: string) => Promise<void>;
  dashboardAccountIds: string[];
  onChangeDashboardAccounts: (ids: string[]) => void;
  onSaveAccount: (draft: AccountDraft, account?: MoneyAccount) => Promise<void>;
  onToggleAccount: (account: MoneyAccount) => Promise<void>;
  onArchiveAccount: (account: MoneyAccount) => Promise<void>;
  onDeleteAccount: (account: MoneyAccount) => Promise<void>;
  onMoveAccount: (accountId: string, direction: -1 | 1) => void;
  openTransaction: (transaction: Transaction) => void;
  editRecurrence: (recurrence: MoneyRecurrence) => void;
  duplicateRecurrence: (recurrence: MoneyRecurrence) => void;
  refresh: () => Promise<void>;
}) {
  const legacyCards: Record<
    string,
    { name: string; sub: string; value: string; icon: string }[]
  > = {
    Conti: [
      {
        name: "Conto principale",
        sub: "Banca ·•• 4832",
        value: "€ 8.940,65",
        icon: "B",
      },
      { name: "Contanti", sub: "Portafoglio", value: "€ 520,00", icon: "€" },
      {
        name: "Risparmi",
        sub: "Fondo personale",
        value: "€ 3.380,00",
        icon: "R",
      },
    ],
    "Carte di credito": [
      {
        name: "Carta Elite",
        sub: "Credito ·•• 7391",
        value: "€ 1.146,30 usati",
        icon: "E",
      },
      {
        name: "Carta quotidiana",
        sub: "Debito ·•• 2048",
        value: "Collegata al conto",
        icon: "Q",
      },
    ],
    Debiti: [
      {
        name: "Prestito a Luca",
        sub: "Scadenza 15 agosto",
        value: "+€ 120,00",
        icon: "L",
      },
      {
        name: "Cena di gruppo",
        sub: "Da restituire a Sara",
        value: "−€ 32,00",
        icon: "S",
      },
    ],
  };
  if (section === "Budget")
    return (
      <BudgetSection
        budgets={budgets}
        categories={categories}
        transactions={transactions}
        refresh={refresh}
      />
    );
  if (section === "Report")
    return (
      <ReportSectionInteractive
        transactions={transactions}
        accounts={accounts}
        categories={categories}
        recurrences={recurrences}
        primaryCurrency={primaryCurrency}
      />
    );
  if (section === "Informazioni") return <InformationSection />;
  if (section === "Impostazioni")
    return (
      <SettingsSection
        accounts={accounts}
        categories={categories}
        refresh={refresh}
        primaryCurrency={primaryCurrency}
        onChangePrimaryCurrency={onChangePrimaryCurrency}
        dashboardAccountIds={dashboardAccountIds}
        onChangeDashboardAccounts={onChangeDashboardAccounts}
      />
    );
  if (section === "Bilancio")
    return (
      <BalanceHistorySection
        onAdd={onAdd}
        transactions={transactions}
        accounts={accounts}
        primaryCurrency={primaryCurrency}
        openTransaction={openTransaction}
      />
    );
  if (section === "Pianificate")
    return (
      <PlannedSection
        recurrences={recurrences}
        transactions={transactions}
        financings={financings}
        accounts={accounts}
        cards={cards}
        categories={categories}
        refresh={refresh}
        onEdit={editRecurrence}
        onDuplicate={duplicateRecurrence}
      />
    );
  if (section === "Abbonamenti")
    return (
      <SubscriptionsSection
        recurrences={recurrences}
        transactions={transactions}
        categories={categories}
        refresh={refresh}
        onEdit={editRecurrence}
      />
    );
  if (section === "Finanziamenti")
    return (
      <FinancingSection
        financings={financings}
        recurrences={recurrences}
        transactions={transactions}
        accounts={accounts}
        cards={cards}
        refresh={refresh}
        onNew={onNewFinancing}
        onEdit={onEditFinancing}
      />
    );
  if (section === "Riassunto")
    return (
      <PlanningSummarySection
        recurrences={recurrences}
        transactions={transactions}
        financings={financings}
        accounts={accounts}
        cards={cards}
        categories={categories}
      />
    );
  if (section === "Conti")
    return (
      <AccountsSectionReal
        onAdd={onAdd}
        accounts={accounts}
        transactions={transactions}
        onSaveAccount={onSaveAccount}
        onToggleAccount={onToggleAccount}
        onArchiveAccount={onArchiveAccount}
        onDeleteAccount={onDeleteAccount}
        onMoveAccount={onMoveAccount}
        openTransaction={openTransaction}
      />
    );
  if (section === "TFR e Fondo") return <PensionFundSection />;
  if (section === "Condominio")
    return (
      <CondominiumSection
        accounts={accounts}
        categories={categories}
        transactions={transactions}
        refreshMoney={refresh}
      />
    );
  if (section === "Carte di credito")
    return (
      <CreditCardsSection
        onAdd={onAdd}
        cards={cards}
        accounts={accounts}
        transactions={transactions}
        refresh={refresh}
        openTransaction={openTransaction}
      />
    );
  const info = sectionData[section];
  return (
    <section className="section-page">
      <div className="section-toolbar">
        <button className="outline">＋ {info.action}</button>
      </div>
      <div className="item-grid">
        {(legacyCards[section] || []).map((item) => (
          <article className="item-card" key={item.name}>
            <div className="item-icon">{item.icon}</div>
            <div className="item-body">
              <small>{item.sub}</small>
              <h3>{item.name}</h3>
              <strong>{item.value}</strong>
            </div>
            <button>•••</button>
          </article>
        ))}
        <button className="add-card">
          <span>＋</span>
          {info.action}
        </button>
      </div>
    </section>
  );
}

function AccountModal({
  account,
  accounts = [],
  primaryCurrency = typeof window !== "undefined"
    ? window.localStorage.getItem(PRIMARY_CURRENCY_KEY) || "EUR"
    : "EUR",
  close,
  save,
}: {
  account?: MoneyAccount | "new" | null;
  accounts?: MoneyAccount[];
  primaryCurrency?: string;
  close: () => void;
  save: (draft: AccountDraft, account?: MoneyAccount) => Promise<void>;
}) {
  const currentAccount = account && account !== "new" ? account : undefined;
  const [availableAccounts, setAvailableAccounts] =
    useState<MoneyAccount[]>(accounts);
  const [name, setName] = useState(currentAccount?.name ?? "");
  const [type, setType] = useState<MoneyAccount["type"]>(
    currentAccount?.type ?? "bank",
  );
  const [openingBalance, setOpeningBalance] = useState(
    currentAccount ? amountInput(currentAccount.openingBalance) : "",
  );
  const [voucherUnitValue, setVoucherUnitValue] = useState(
    amountInput(currentAccount?.voucherUnitValue ?? 8),
  );
  const [notes, setNotes] = useState(currentAccount?.notes ?? "");
  const [verifyAccounting, setVerifyAccounting] = useState(currentAccount?.verifyAccounting ?? false);
  const [icon, setIcon] = useState(currentAccount?.icon ?? "bank");
  const [currency, setCurrency] = useState(
    currentAccount?.currency ?? primaryCurrency,
  );
  const [exchangeRate, setExchangeRate] = useState(
    currentAccount?.exchangeRate
      ? String(currentAccount.exchangeRate).replace(".", ",")
      : "1",
  );
  const [isContainer, setIsContainer] = useState(
    currentAccount?.isContainer ?? false,
  );
  const [parentAccountId, setParentAccountId] = useState(
    currentAccount?.parentAccountId ?? "",
  );
  const [accountRole, setAccountRole] = useState<MoneyAccount["accountRole"]>(
    currentAccount?.accountRole ?? "standard",
  );
  const [annualInterestRate, setAnnualInterestRate] = useState(
    amountInput(currentAccount?.annualInterestRate),
  );
  const [busy, setBusy] = useState(false);
  const parsedVoucherValue = parseItalianAmount(voucherUnitValue) || 8;
  const standardAccountIcons = [
    "bank",
    "cash",
    "savings",
    "voucher",
    "card",
    "building",
    "finance",
    "home",
    "car",
    "travel",
    "work",
  ];
  const accountIcons = [
    "bank-logo-revolut",
    "bank-logo-mediolanum",
    ...standardAccountIcons,
  ];
  useEffect(() => {
    if (accounts.length) {
      setAvailableAccounts(accounts);
      return;
    }
    void getSupabaseBrowserClient()
      .from("accounts")
      .select("*")
      .is("archived_at", null)
      .then(({ data }) =>
        setAvailableAccounts(
          (data || []).map((row) => ({
            id: row.id,
            name: row.name,
            type: row.type,
            openingBalance: Number(row.opening_balance || 0),
            verifyAccounting: Boolean(row.verify_accounting),
            balance: 0,
            voucherUnitValue: null,
            voucherCount: 0,
            hidden: false,
            archived: false,
            icon: row.icon || "bank",
            color: row.color || "#7051bf",
            notes: row.notes || "",
            currency: row.currency || "EUR",
            exchangeRate: Number(row.exchange_rate || 1),
            sortOrder: Number(row.sort_order || 0),
            isContainer: Boolean(row.is_container),
            parentAccountId: row.parent_account_id || null,
            accountRole: row.account_role || "standard",
            annualInterestRate: Number(row.annual_interest_rate || 0),
            interestLastAccrualDate: row.interest_last_accrual_date || null,
            interestRemainder: Number(row.interest_remainder || 0),
          })),
        ),
      );
  }, [accounts]);
  const containers = availableAccounts.filter(
    (item) =>
      item.isContainer && !item.archived && item.id !== currentAccount?.id,
  );
  return (
    <div className="modal-backdrop">
      <form
        className="modal entity-modal"
        onSubmit={async (event) => {
          event.preventDefault();
          setBusy(true);
          await save(
            {
              name: name.trim(),
              verifyAccounting,
              type: isContainer ? "other" : type,
              openingBalance: isContainer
                ? 0
                : parseItalianAmount(openingBalance),
              voucherUnitValue:
                !isContainer && type === "meal_vouchers"
                  ? parsedVoucherValue
                  : null,
              notes,
              icon,
              currency,
              exchangeRate:
                currency === primaryCurrency
                  ? 1
                  : Math.max(0.00000001, parseItalianAmount(exchangeRate)),
              isContainer,
              parentAccountId: isContainer ? null : parentAccountId || null,
              accountRole: isContainer ? "standard" : accountRole,
              annualInterestRate:
                !isContainer && accountRole === "deposit"
                  ? Math.max(0, parseItalianAmount(annualInterestRate))
                  : 0,
            },
            currentAccount,
          );
          setBusy(false);
        }}
      >
        <div className="modal-title">
          <div>
            <small>{currentAccount ? "MODIFICA CONTO" : "NUOVO CONTO"}</small>
            <h2>{currentAccount ? currentAccount.name : "Crea nuovo conto"}</h2>
          </div>
        </div>
        <label>
          Nome
          <input
            required
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Es. Conto principale"
          />
        </label>
        <label>
          Struttura
          <select
            value={isContainer ? "container" : "account"}
            onChange={(event) =>
              setIsContainer(event.target.value === "container")
            }
            disabled={Boolean(account)}
          >
            <option value="account">Conto operativo</option>
            <option value="container">Conto contenitore</option>
          </select>
          <small>
            {isContainer
              ? "Raggruppa più conti senza avere un saldo proprio."
              : "Può ricevere transazioni e trasferimenti."}
          </small>
        </label>
        {!isContainer && (
          <>
            <label>
              Tipo di conto
              <select
                value={type}
                onChange={(event) =>
                  setType(event.target.value as MoneyAccount["type"])
                }
                disabled={Boolean(account)}
              >
                <option value="bank">Conto corrente</option>
                <option value="cash">Contanti</option>
                <option value="savings">Conto deposito</option>
                <option value="meal_vouchers">Buoni pasto</option>
                <option value="other">Altro</option>
              </select>
            </label>
            <label>
              Appartiene a
              <select
                value={parentAccountId}
                onChange={(event) => setParentAccountId(event.target.value)}
              >
                <option value="">Nessun contenitore</option>
                {containers.map((item) => (
                  <option value={item.id} key={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </label>
            {parentAccountId && (
              <label>
                Ruolo nel contenitore
                <select
                  value={accountRole}
                  onChange={(event) => {
                    const role = event.target
                      .value as MoneyAccount["accountRole"];
                    setAccountRole(role);
                    if (role === "deposit") setType("savings");
                  }}
                >
                  <option value="main">Conto principale</option>
                  <option value="pocket">Pocket</option>
                  <option value="deposit">Conto deposito</option>
                  <option value="standard">Altro</option>
                </select>
              </label>
            )}
          </>
        )}
        <label>
          Valuta
          <select
            value={currency}
            onChange={(event) => {
              setCurrency(event.target.value);
              if (event.target.value === primaryCurrency) setExchangeRate("1");
            }}
            disabled={type === "meal_vouchers"}
          >
            {ISO_CURRENCIES.map((value) => (
              <option key={value}>{value}</option>
            ))}
          </select>
        </label>
        {!isContainer &&
          currency !== primaryCurrency &&
          type !== "meal_vouchers" && (
            <label>
              Tasso fisso del conto
              <span className="exchange-rate-input">
                <b>1 {primaryCurrency} =</b>
                <input
                  required
                  type="text"
                  inputMode="decimal"
                  value={exchangeRate}
                  onChange={(event) => setExchangeRate(event.target.value)}
                />
                <b>{currency}</b>
              </span>
              <small>
                Usato per patrimonio, Dashboard, budget e statistiche.
              </small>
            </label>
          )}
        <div className="account-icon-field">
          <span>
            {isContainer ? "Logo del contenitore" : "Icona del conto"}
          </span>
          <div className="account-icon-choices bank-logo-choices">
            {accountIcons.map((value) => (
              <button
                type="button"
                className={icon === value ? "selected" : ""}
                key={value}
                title={
                  value === "bank-logo-revolut"
                    ? "Revolut"
                    : value === "bank-logo-mediolanum"
                      ? "Mediolanum"
                      : "Icona conto"
                }
                onClick={() => setIcon(value)}
              >
                <AppIcon
                  name={value}
                  size={value.startsWith("bank-logo-") ? 28 : 19}
                />
              </button>
            ))}
          </div>
        </div>
        {!isContainer &&
          (type === "meal_vouchers" ? (
            <>
              <label>
                Valore di ogni buono
                <div className="amount-input">
                  <span>€</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={voucherUnitValue}
                    onChange={(event) =>
                      setVoucherUnitValue(event.target.value)
                    }
                    placeholder="8,00"
                  />
                </div>
              </label>
              <label>
                Numero iniziale di buoni
                <input
                  type="text"
                  inputMode="numeric"
                  value={
                    openingBalance
                      ? String(
                          Math.round(
                            parseItalianAmount(openingBalance) /
                              parsedVoucherValue,
                          ),
                        )
                      : ""
                  }
                  onChange={(event) =>
                    setOpeningBalance(
                      String(
                        Math.max(0, Number(event.target.value) || 0) *
                          parsedVoucherValue,
                      ).replace(".", ","),
                    )
                  }
                  placeholder="0"
                />
              </label>
            </>
          ) : (
            <label>
              Importo iniziale
              <input
                type="text"
                inputMode="decimal"
                value={openingBalance}
                onChange={(event) => setOpeningBalance(event.target.value)}
                placeholder="0,00"
              />
            </label>
          ))}
        {!isContainer && (
          <label className="checkbox-line account-verification-option">
            <input type="checkbox" checked={verifyAccounting}
              onChange={(event) => setVerifyAccounting(event.target.checked)} />
            <span>Verifica contabilizzazione</span>
          </label>
        )}
        {!isContainer && accountRole === "deposit" && (
          <label>
            Interesse annuo lordo (%)
            <input
              type="text"
              inputMode="decimal"
              value={annualInterestRate}
              onChange={(event) => setAnnualInterestRate(event.target.value)}
              placeholder="2,00"
            />
            <small>
              L’interesse viene calcolato sul saldo e accreditato ogni giorno.
            </small>
          </label>
        )}
        <label>
          Note
          <input
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            placeholder="Opzionale"
          />
        </label>
        <div className="modal-actions">
          <button type="button" className="cancel" onClick={close}>
            Annulla
          </button>
          <button className="save-action transfer" disabled={busy}>
            {busy ? "Salvataggio…" : "Salva"}
          </button>
        </div>
      </form>
    </div>
  );
}

function AccountsSectionReal({
  onAdd,
  accounts,
  transactions,
  onSaveAccount,
  onToggleAccount,
  onArchiveAccount,
  onDeleteAccount,
  onMoveAccount,
  openTransaction,
}: {
  onAdd: (kind: ActionKind, defaultAccount?: string) => void;
  accounts: MoneyAccount[];
  transactions: Transaction[];
  onSaveAccount: (draft: AccountDraft, account?: MoneyAccount) => Promise<void>;
  onToggleAccount: (account: MoneyAccount) => Promise<void>;
  onArchiveAccount: (account: MoneyAccount) => Promise<void>;
  onDeleteAccount: (account: MoneyAccount) => Promise<void>;
  onMoveAccount: (accountId: string, direction: -1 | 1) => void;
  openTransaction: (transaction: Transaction) => void;
}) {
  const [editor, setEditor] = useState<MoneyAccount | "new" | null>(null);
  const [menu, setMenu] = useState<string | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [detailMonth, setDetailMonth] = useState(monthKeyFromDate(new Date()));
  const [accountToday, setAccountToday] = useState(() => toIsoDate(new Date()));
  useEffect(() => {
    const updateDay = () => setAccountToday(toIsoDate(new Date()));
    const timer = window.setInterval(updateDay, 60000);
    window.addEventListener("focus", updateDay);
    document.addEventListener("visibilitychange", updateDay);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", updateDay);
      document.removeEventListener("visibilitychange", updateDay);
    };
  }, []);
  const [archivedOpen, setArchivedOpen] = useState(false);
  const [nonAccountedOnly, setNonAccountedOnly] = useState(false);
  const [openContainers, setOpenContainers] = useState<Set<string>>(
    () =>
      new Set(
        accounts
          .filter((account) => account.isContainer)
          .map((account) => account.id),
      ),
  );
  const rawActiveAccounts = accounts.filter((account) => !account.archived);
  const operationalAccounts = rawActiveAccounts.filter(
    (account) => !account.isContainer,
  );
  const activeAccounts = rawActiveAccounts
    .filter((account) => !account.parentAccountId)
    .flatMap((root) =>
      root.isContainer
        ? [
            {
              ...root,
              balance: rawActiveAccounts
                .filter(
                  (child) => child.parentAccountId === root.id && !child.hidden,
                )
                .reduce(
                  (sum, child) =>
                    sum +
                    child.balance /
                      Math.max(child.exchangeRate || 1, 0.00000001),
                  0,
                ),
              currency: "EUR",
            },
            ...rawActiveAccounts.filter(
              (child) => child.parentAccountId === root.id,
            ),
          ]
        : [root],
    );
  const archivedAccounts = accounts.filter((account) => account.archived);
  const visibleTotal = operationalAccounts
    .filter((account) => !account.hidden)
    .reduce(
      (sum, account) =>
        sum + account.balance / Math.max(account.exchangeRate || 1, 0.00000001),
      0,
    );
  const detail = accounts.find((account) => account.id === detailId);
  if (detail) {
    const accountTransactions = transactions.filter(
      (transaction) =>
        isEffectiveTransaction(transaction) &&
        (!transaction.cardId || transaction.kind === "card_repayment") &&
        (transaction.accountId === detail.id ||
          transaction.destinationAccountId === detail.id),
    );
    const signedTransactions = accountTransactions.map((transaction) =>
        transaction.kind === "transfer"
          ? {
              ...transaction,
              currency: detail.currency,
              amount:
                transaction.destinationAccountId === detail.id
                  ? Math.abs(
                      transaction.destinationAmount ?? transaction.amount,
                    )
                  : -Math.abs(transaction.amount),
            }
          : transaction,
      );
    const view = accountView(signedTransactions, detail.openingBalance, detailMonth,
      accountToday, Boolean(detail.verifyAccounting), nonAccountedOnly);
    const rows = view.visible;
    return (
      <section className="section-page">
        <div className="inner-page-header compact-account-header">
          <button aria-label="Torna ai conti" onClick={() => setDetailId(null)}>
            <AppIcon name="back" />
          </button>
          <div>
            <small>CONTO</small>
            <h2>{detail.name}</h2>
          </div>
        </div>
        <div className="account-transaction-filters">
          <div className="period-nav icon-period-nav">
            <button
              aria-label="Mese precedente"
              title="Mese precedente"
              onClick={() =>
                setDetailMonth((month) => shiftMonthKey(month, -1))
              }
            >
              <AppIcon name="back" size={18} />
            </button>
            <strong>{monthLabel(detailMonth)}</strong>
            <button
              aria-label="Mese successivo"
              title="Mese successivo"
              onClick={() => setDetailMonth((month) => shiftMonthKey(month, 1))}
            >
              <AppIcon name="forward" size={18} />
            </button>
          </div>
          <button
            type="button"
            className={`nc-filter ${nonAccountedOnly ? "active" : ""}`}
            aria-pressed={nonAccountedOnly}
            title="Mostra solo le transazioni non contabilizzate"
            onClick={() => setNonAccountedOnly((value) => !value)}
          >
            NC
          </button>
        </div>
        <div className="account-compact-summary">
          <span>Saldo ad oggi</span>
          <strong>{accountMoney(view.todayBalance, detail.currency)}</strong>
          <small>
            {rows.length} {rows.length === 1 ? "movimento" : "movimenti"}
            {detail.type === "meal_vouchers"
              ? ` · ${voucherLabel(view.todayBalance, detail.voucherUnitValue)}`
              : ""}
          </small>
        </div>
        {view.showEndBalance && (
          <div className="account-compact-summary account-projected-summary">
            <span>Saldo al {formatItalianDate(view.endDate)}</span>
            <strong>{accountMoney(view.endBalance, detail.currency)}</strong>
          </div>
        )}
        {detail.verifyAccounting ? (
          <>
            <h3 className="account-ledger-heading">Da contabilizzare <small>Tutti i mesi · {view.pending.length}</small></h3>
            <article className="panel month-transactions">
              {view.pending.length ? view.pending.map(transaction => (
                <TransactionRow key={transaction.id} t={transaction} onOpen={openTransaction}
                  future={isFutureAccountMovement(transaction.dateISO, accountToday)} />
              )) : <div className="empty">Nessuna transazione da contabilizzare.</div>}
            </article>
            {!nonAccountedOnly && (
              <div className="account-accounted-group">
                <h3 className="account-ledger-heading">Contabilizzate <small>{monthLabel(detailMonth)} · {view.accounted.length}</small></h3>
                <article className="panel month-transactions">
                  {view.accounted.length ? view.accounted.map(transaction => (
                    <TransactionRow key={transaction.id} t={transaction} onOpen={openTransaction}
                      future={isFutureAccountMovement(transaction.dateISO, accountToday)} />
                  )) : <div className="empty">Nessuna transazione contabilizzata in {monthLabel(detailMonth)}.</div>}
                </article>
              </div>
            )}
          </>
        ) : (
        <article className="panel month-transactions">
          {rows.length ? (
            rows.map((transaction) => (
              <TransactionRow
                key={transaction.id}
                t={transaction}
                onOpen={openTransaction}
                future={isFutureAccountMovement(transaction.dateISO, accountToday)}
              />
            ))
          ) : (
            <div className="empty">
              Nessuna transazione in {monthLabel(detailMonth)}.
            </div>
          )}
        </article>
        )}
        {!detail.archived && (
          <QuickActions openAction={(kind) => onAdd(kind, detail.name)} />
        )}
      </section>
    );
  }
  const roots = rawActiveAccounts.filter((account) => !account.parentAccountId);
  const renderOperationalAccount = (
    account: MoneyAccount,
    index: number,
    child = false,
  ) => (
    <article
      className={`account-row ${child ? "account-child-row" : ""} ${account.type === "meal_vouchers" ? "voucher-account" : ""} ${account.hidden ? "hidden-account" : ""}`}
      key={account.id}
      onClick={() => {
        setDetailId(account.id);
        setDetailMonth(monthKeyFromDate(new Date()));
      }}
    >
      <div className="item-icon real-icon">
        <AppIcon name={account.icon} />
      </div>
      <div>
        <small className="account-role-label">
          {child
            ? account.accountRole === "main"
              ? "CONTO PRINCIPALE"
              : account.accountRole === "pocket"
                ? "POCKET"
                : account.accountRole === "deposit"
                  ? "CONTO DEPOSITO"
                  : "SOTTOCONTO"
            : "CONTO"}
        </small>
        <h3>{account.name}</h3>
        <strong>
          {account.hidden
            ? "Saldo nascosto"
            : accountMoney(account.balance, account.currency)}
          {account.type === "meal_vouchers" && !account.hidden && <span className="voucher-balance-count"> · {remainingVouchers(account.balance, account.voucherUnitValue).toLocaleString("it-IT")} buoni</span>}
        </strong>
        {account.accountRole === "deposit" && (
          <span className="interest-label">
            {account.annualInterestRate.toLocaleString("it-IT")}% annuo ·
            accredito giornaliero
          </span>
        )}
      </div>
      <button
        className="eye-button modern"
        onClick={(event) => {
          event.stopPropagation();
          void onToggleAccount(account);
        }}
      >
        <AppIcon name={account.hidden ? "eyeOff" : "eye"} size={18} />
      </button>
      <button
        onClick={(event) => {
          event.stopPropagation();
          onAdd("transfer", account.name);
        }}
      >
        <AppIcon name="transfer" size={18} />
      </button>
      <button
        onClick={(event) => {
          event.stopPropagation();
          setMenu(menu === account.id ? null : account.id);
        }}
      >
        <AppIcon name="more" size={19} />
      </button>
      {menu === account.id && (
        <div
          className="account-menu"
          onClick={(event) => event.stopPropagation()}
        >
          <button onClick={() => onMoveAccount(account.id, -1)}>
            <AppIcon name="up" /> Sposta più in alto
          </button>
          <button onClick={() => onMoveAccount(account.id, 1)}>
            <AppIcon name="down" /> Sposta più in basso
          </button>
          <button onClick={() => onAdd("income", account.name)}>
            <AppIcon name="income" /> Aggiungi entrata
          </button>
          <button onClick={() => onAdd("expense", account.name)}>
            <AppIcon name="expense" /> Aggiungi uscita
          </button>
          <button
            onClick={() => {
              setEditor(account);
              setMenu(null);
            }}
          >
            <AppIcon name="edit" /> Modifica conto
          </button>
          <button onClick={() => void onArchiveAccount(account)}>
            <AppIcon name="archive" /> Archivia conto
          </button>
          <button
            className="danger"
            onClick={() => void onDeleteAccount(account)}
          >
            <AppIcon name="trash" /> Elimina conto
          </button>
        </div>
      )}
    </article>
  );
  return (
    <section className="section-page">
      <div className="accounts-total">
        <div>
          <small>TOTALE DEI CONTI VISIBILI</small>
        </div>
        <strong>{money(visibleTotal)}</strong>
      </div>
      <div className="accounts-list account-hierarchy">
        {roots.map((root, index) => {
          if (!root.isContainer) return renderOperationalAccount(root, index);
          const children = rawActiveAccounts.filter(
            (child) => child.parentAccountId === root.id,
          );
          const aggregate = children
            .filter((child) => !child.hidden)
            .reduce(
              (sum, child) =>
                sum +
                child.balance / Math.max(child.exchangeRate || 1, 0.00000001),
              0,
            );
          const expanded = openContainers.has(root.id);
          return (
            <section
              className={`account-master ${expanded ? "open" : ""}`}
              key={root.id}
            >
              <article className="account-master-row">
                <button
                  className="master-toggle"
                  onClick={() =>
                    setOpenContainers((current) => {
                      const next = new Set(current);
                      if (next.has(root.id)) next.delete(root.id);
                      else next.add(root.id);
                      return next;
                    })
                  }
                >
                  <span className="item-icon real-icon">
                    <AppIcon name={root.icon} />
                  </span>
                  <span>
                    <small>
                      CONTO CONTENITORE · {children.length}{" "}
                      {children.length === 1 ? "SOTTOCONTO" : "SOTTOCONTI"}
                    </small>
                    <b>{root.name}</b>
                  </span>
                  <strong>{money(aggregate)}</strong>
                  <AppIcon name={expanded ? "up" : "down"} size={18} />
                </button>
                <button
                  className="master-more"
                  onClick={() => setMenu(menu === root.id ? null : root.id)}
                >
                  <AppIcon name="more" size={19} />
                </button>
                {menu === root.id && (
                  <div className="account-menu master-menu">
                    <button
                      onClick={() => {
                        setEditor(root);
                        setMenu(null);
                      }}
                    >
                      <AppIcon name="edit" /> Modifica contenitore
                    </button>
                    <button onClick={() => void onArchiveAccount(root)}>
                      <AppIcon name="archive" /> Archivia contenitore
                    </button>
                    <button
                      className="danger"
                      onClick={() => void onDeleteAccount(root)}
                    >
                      <AppIcon name="trash" /> Elimina contenitore
                    </button>
                  </div>
                )}
              </article>
              {expanded && (
                <div className="account-children">
                  {children.map((child, childIndex) =>
                    renderOperationalAccount(child, childIndex, true),
                  )}
                  {!children.length && (
                    <div className="empty">Nessun sottoconto collegato.</div>
                  )}
                </div>
              )}
            </section>
          );
        })}
      </div>
      {archivedAccounts.length > 0 && (
        <div className={`archived-accounts ${archivedOpen ? "open" : ""}`}>
          <button
            className="archived-toggle"
            onClick={() => setArchivedOpen((value) => !value)}
          >
            <b>Conti archiviati</b>
            <span>{archivedAccounts.length}</span>
            <AppIcon name={archivedOpen ? "up" : "down"} size={17} />
          </button>
          {archivedOpen &&
            archivedAccounts.map((account) => (
              <button
                key={account.id}
                onClick={() => !account.isContainer && setDetailId(account.id)}
              >
                <span>
                  <AppIcon name={account.icon} />
                </span>
                <div>
                  <b>{account.name}</b>
                  <small>
                    {account.isContainer ? "Contenitore" : "Sola consultazione"}
                  </small>
                </div>
                <strong>
                  {account.isContainer
                    ? "—"
                    : accountMoney(account.balance, account.currency)}
                </strong>
              </button>
            ))}
        </div>
      )}
      <button
        className="quick-main quick-standalone"
        onClick={() => setEditor("new")}
      >
        <AppIcon name="plus" size={22} />
      </button>
      {editor && (
        <AccountModal
          accounts={accounts}
          account={editor === "new" ? undefined : editor}
          close={() => setEditor(null)}
          save={async (draft, current) => {
            await onSaveAccount(draft, current);
            setEditor(null);
          }}
        />
      )}
    </section>
  );
  /* Vecchio rendering mantenuto solo come riferimento durante la migrazione visiva. */
  return (
    <section className="section-page">
      <div className="accounts-total">
        <div>
          <small>TOTALE DEI CONTI VISIBILI</small>
        </div>
        <strong>{money(visibleTotal)}</strong>
      </div>
      <div className="accounts-list">
        {activeAccounts.map((account, index) => (
          <article
            className={`account-row ${account.type === "meal_vouchers" ? "voucher-account" : ""} ${account.hidden ? "hidden-account" : ""}`}
            key={account.id}
            onClick={() => {
              setDetailId(account.id);
              setDetailMonth(monthKeyFromDate(new Date()));
            }}
          >
            <div className="item-icon real-icon">
              <AppIcon name={account.icon} />
            </div>
            <div>
              <h3>{account.name}</h3>
              <strong>
                {account.hidden
                  ? "Saldo nascosto"
                  : accountMoney(account.balance, account.currency)}
                {account.type === "meal_vouchers" && !account.hidden && <span className="voucher-balance-count"> · {remainingVouchers(account.balance, account.voucherUnitValue).toLocaleString("it-IT")} buoni</span>}
              </strong>
            </div>
            <button
              className="eye-button modern"
              onClick={(event) => {
                event.stopPropagation();
                void onToggleAccount(account);
              }}
            >
              <AppIcon name={account.hidden ? "eyeOff" : "eye"} size={18} />
            </button>
            <button
              onClick={(event) => {
                event.stopPropagation();
                onAdd("transfer", account.name);
              }}
            >
              <AppIcon name="transfer" size={18} />
            </button>
            <button
              onClick={(event) => {
                event.stopPropagation();
                setMenu(menu === account.id ? null : account.id);
              }}
            >
              <AppIcon name="more" size={19} />
            </button>
            {menu === account.id && (
              <div
                className="account-menu"
                onClick={(event) => event.stopPropagation()}
              >
                <button
                  disabled={index === 0}
                  onClick={() => onMoveAccount(account.id, -1)}
                >
                  <AppIcon name="up" /> Sposta più in alto
                </button>
                <button
                  disabled={index === activeAccounts.length - 1}
                  onClick={() => onMoveAccount(account.id, 1)}
                >
                  <AppIcon name="down" /> Sposta più in basso
                </button>
                <button onClick={() => onAdd("income", account.name)}>
                  <AppIcon name="income" /> Aggiungi entrata
                </button>
                <button onClick={() => onAdd("expense", account.name)}>
                  <AppIcon name="expense" /> Aggiungi uscita
                </button>
                <button
                  onClick={() => {
                    setEditor(account);
                    setMenu(null);
                  }}
                >
                  <AppIcon name="edit" /> Modifica conto
                </button>
                <button onClick={() => void onArchiveAccount(account)}>
                  <AppIcon name="archive" /> Archivia conto
                </button>
                <button
                  className="danger"
                  onClick={() => void onDeleteAccount(account)}
                >
                  <AppIcon name="trash" /> Elimina conto
                </button>
              </div>
            )}
          </article>
        ))}
      </div>
      {archivedAccounts.length > 0 && (
        <div className={`archived-accounts ${archivedOpen ? "open" : ""}`}>
          <button
            className="archived-toggle"
            onClick={() => setArchivedOpen((value) => !value)}
          >
            <b>Conti archiviati</b>
            <span>{archivedAccounts.length}</span>
            <AppIcon name={archivedOpen ? "up" : "down"} size={17} />
          </button>
          {archivedOpen &&
            archivedAccounts.map((account) => (
              <button key={account.id} onClick={() => setDetailId(account.id)}>
                <span>
                  <AppIcon name={account.icon} />
                </span>
                <div>
                  <b>{account.name}</b>
                  <small>Sola consultazione</small>
                </div>
                <strong>
                  {accountMoney(account.balance, account.currency)}
                </strong>
              </button>
            ))}
        </div>
      )}
      <button
        className="quick-main quick-standalone"
        onClick={() => setEditor("new")}
      >
        <AppIcon name="plus" size={22} />
      </button>
      {editor && (
        <AccountModal
          account={editor === "new" ? undefined : editor}
          close={() => setEditor(null)}
          save={async (draft, account) => {
            await onSaveAccount(draft, account);
            setEditor(null);
          }}
        />
      )}
    </section>
  );
}

function AccountsSection({
  onAdd,
}: {
  onAdd: (kind: ActionKind, defaultAccount?: string) => void;
}) {
  const [newAccount, setNewAccount] = useState(false);
  const [menu, setMenu] = useState<string | null>(null);
  const [detailAccount, setDetailAccount] = useState<string | null>(null);
  const [hiddenAccounts, setHiddenAccounts] = useState<Set<string>>(new Set());
  const [archivedAccounts, setArchivedAccounts] = useState<Set<string>>(
    new Set(),
  );
  const accounts = [
    {
      name: "Conto principale",
      sub: "Banca ·•• 4832",
      balance: 8940.65,
      icon: "bank",
    },
    { name: "Contanti", sub: "Portafoglio", balance: 520, icon: "cash" },
    { name: "Risparmi", sub: "Conto deposito", balance: 3380, icon: "savings" },
    {
      name: "Buoni pasto",
      sub: "18 buoni disponibili · € 8,00 ciascuno",
      balance: 144,
      icon: "voucher",
      voucher: true,
    },
  ];
  const activeAccounts = accounts.filter((a) => !archivedAccounts.has(a.name));
  const archived = accounts.filter((a) => archivedAccounts.has(a.name));
  const visibleTotal = activeAccounts
    .filter((a) => !hiddenAccounts.has(a.name))
    .reduce((sum, a) => sum + a.balance, 0);
  const toggleHidden = (name: string) =>
    setHiddenAccounts((current) => {
      const next = new Set(current);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  const archive = (name: string) => {
    setArchivedAccounts((current) => new Set(current).add(name));
    setMenu(null);
  };
  if (detailAccount) {
    const account = accounts.find((a) => a.name === detailAccount)!;
    const monthEndDelta =
      detailAccount === "Conto principale"
        ? -679.9
        : detailAccount === "Carta Elite"
          ? -29.9
          : detailAccount === "Buoni pasto"
            ? 24
            : 0;
    const rows =
      detailAccount === "Buoni pasto"
        ? [
            {
              id: "demo-91",
              label: "Ricarica buoni pasto",
              category: "Reddito › Buoni pasto",
              account: "Buoni pasto",
              date: "29 Lug 2026",
              amount: 160,
              icon: "voucher",
              color: "green",
            } as Transaction,
            {
              id: "demo-92",
              label: "Pranzi/Cene",
              category: "Alimenti › Buoni pasto",
              account: "Buoni pasto",
              date: "28 Lug 2026",
              amount: -16,
              icon: "food",
              color: "orange",
            } as Transaction,
          ]
        : initialTransactions.filter((t) => t.account === detailAccount);
    return (
      <section className="section-page">
        <div className="inner-page-header">
          <button onClick={() => setDetailAccount(null)}>
            <AppIcon name="back" />
          </button>
          <div>
            <small>CONTO · LUGLIO 2026</small>
            <h2>{detailAccount}</h2>
            <p>Transazioni del mese corrente</p>
          </div>
        </div>
        <div className="account-detail-summary">
          <div className="item-icon real-icon">
            <AppIcon name={account.icon} />
          </div>
          <div className="account-balance-pair">
            <div>
              <small>SALDO ALLA DATA DI OGGI</small>
              <strong>{money(account.balance)}</strong>
            </div>
            <div>
              <small>SALDO PREVISTO AL 31 LUGLIO</small>
              <strong>{money(account.balance + monthEndDelta)}</strong>
            </div>
            {account.voucher && <span>18 buoni da {money(8)}</span>}
          </div>
        </div>
        <div className="future-balance-note">
          <AppIcon name="planned" size={16} />
          <span>
            Il saldo previsto comprende anche le transazioni inserite con una
            data futura entro la fine del mese.
          </span>
        </div>
        <article className="panel month-transactions">
          {rows.length ? (
            rows.map((t) => <TransactionRow key={t.id} t={t} />)
          ) : (
            <div className="empty">
              Nessuna transazione per questo conto nel mese corrente.
            </div>
          )}
        </article>
        <QuickActions openAction={(kind) => onAdd(kind, detailAccount)} />
      </section>
    );
  }
  return (
    <section className="section-page">
      <p className="section-help">
        Tocca un conto per vedere le transazioni del mese corrente.
      </p>
      <div className="accounts-total">
        <div>
          <small>TOTALE DEI CONTI VISIBILI</small>
          <span>I conti nascosti non sono inclusi</span>
        </div>
        <strong>{money(visibleTotal)}</strong>
      </div>
      <div className="accounts-list">
        {activeAccounts.map((a) => {
          const hidden = hiddenAccounts.has(a.name);
          return (
            <article
              className={`account-row ${a.voucher ? "voucher-account" : ""} ${hidden ? "hidden-account" : ""}`}
              key={a.name}
              onClick={() => setDetailAccount(a.name)}
            >
              <div className="item-icon real-icon">
                <AppIcon name={a.icon} />
              </div>
              <div>
                <small>{a.sub}</small>
                <h3>{a.name}</h3>
                <strong>{hidden ? "Saldo nascosto" : money(a.balance)}</strong>
                {a.voucher && !hidden && (
                  <div className="voucher-meter">
                    <i style={{ width: "60%" }} />
                    <span>18 buoni</span>
                  </div>
                )}
              </div>
              <button
                className="eye-button modern"
                title={hidden ? "Mostra conto" : "Nascondi conto"}
                onClick={(e) => {
                  e.stopPropagation();
                  toggleHidden(a.name);
                }}
              >
                <AppIcon name={hidden ? "eyeOff" : "eye"} size={17} />
              </button>
              <button
                title="Trasferisci fondi"
                onClick={(e) => {
                  e.stopPropagation();
                  onAdd("transfer", a.name);
                }}
              >
                <AppIcon name="transfer" size={17} />
              </button>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  setMenu(menu === a.name ? null : a.name);
                }}
              >
                <AppIcon name="more" size={18} />
              </button>
              {menu === a.name && (
                <div
                  className="account-menu"
                  onClick={(e) => e.stopPropagation()}
                >
                  {a.voucher && (
                    <button onClick={() => onAdd("income", a.name)}>
                      <AppIcon name="voucher" size={14} /> Ricarica buoni
                    </button>
                  )}
                  <button onClick={() => onAdd("income", a.name)}>
                    <AppIcon name="income" size={14} /> Aggiungi entrata
                  </button>
                  <button onClick={() => onAdd("expense", a.name)}>
                    <AppIcon name="expense" size={14} /> Aggiungi uscita
                  </button>
                  <button>
                    <AppIcon name="edit" size={14} /> Modifica conto
                  </button>
                  <button onClick={() => archive(a.name)}>
                    <AppIcon name="archive" size={14} /> Archivia conto
                  </button>
                  <button className="danger">
                    <AppIcon name="trash" size={14} /> Elimina conto
                  </button>
                </div>
              )}
            </article>
          );
        })}
      </div>
      {archived.length > 0 && (
        <div className="archived-accounts">
          <div>
            <b>Conti archiviati</b>
            <span>Le transazioni passate restano in bilanci e report.</span>
          </div>
          {archived.map((a) => (
            <button key={a.name} onClick={() => setDetailAccount(a.name)}>
              <span>
                <AppIcon name={a.icon} />
              </span>
              <div>
                <b>{a.name}</b>
                <small>Archiviato · sola consultazione</small>
              </div>
              <strong>
                <AppIcon name="forward" size={16} />
              </strong>
            </button>
          ))}
        </div>
      )}
      <button
        className="quick-main quick-standalone"
        onClick={() => setNewAccount(true)}
      >
        <AppIcon name="plus" size={22} />
      </button>
      {newAccount && (
        <SimpleEntityModal
          title="Crea nuovo conto"
          close={() => setNewAccount(false)}
          type="account"
        />
      )}
    </section>
  );
}

function CreditCardsSection({
  onAdd,
  cards,
  accounts,
  transactions,
  refresh,
  openTransaction,
}: {
  onAdd: (kind: ActionKind, defaultAccount?: string, cardId?: string) => void;
  cards: MoneyCard[];
  accounts: MoneyAccount[];
  transactions: Transaction[];
  refresh: () => Promise<void>;
  openTransaction: (transaction: Transaction) => void;
}) {
  const [editor, setEditor] = useState<MoneyCard | "new" | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [cycleMonth, setCycleMonth] = useState(monthKeyFromDate(new Date()));
  const [actions, setActions] = useState(false);
  const [repay, setRepay] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const visibleCards = cards.filter((card) => !card.archived);
  const archivedCards = cards.filter((card) => card.archived);
  const cycleRowsFor = (card: MoneyCard, monthKey: string) => {
    if (card.periodType === "no_period")
      return transactions.filter(
        (t) => isEffectiveTransaction(t) && t.cardId === card.id,
      );
    const { start, end } = cardCycleBounds(monthKey, card.cycleStartDay ?? 1);
    return transactions.filter(
      (t) =>
        isEffectiveTransaction(t) &&
        t.cardId === card.id &&
        Boolean(t.dateISO) &&
        t.dateISO! >= start &&
        t.dateISO! <= end,
    );
  };
  const chargeDebtFromRows = (rows: Transaction[]) =>
    rows.reduce(
      (sum, t) =>
        t.kind === "expense"
          ? sum + Math.abs(t.amount)
          : t.kind === "refund" || t.isRefund
            ? sum - Math.abs(t.amount)
            : sum,
      0,
    );
  const cycleDebtFor = (card: MoneyCard, monthKey: string) => {
    if (card.periodType === "no_period")
      return Math.max(
        0,
        chargeDebtFromRows(
          transactions.filter(
            (t) => isEffectiveTransaction(t) && t.cardId === card.id,
          ),
        ),
      );
    const { start, end } = cardCycleBounds(monthKey, card.cycleStartDay ?? 1);
    const cardRows = transactions.filter(
      (t) => isEffectiveTransaction(t) && t.cardId === card.id,
    );
    const byId = new Map(cardRows.map((t) => [t.id, t]));
    const belongsToCycle = (t: Transaction) => {
      const original = t.refundOf ? byId.get(t.refundOf) : undefined;
      const referenceDate = original?.dateISO ?? t.dateISO;
      return Boolean(
        referenceDate && referenceDate >= start && referenceDate <= end,
      );
    };
    return Math.max(
      0,
      chargeDebtFromRows(
        cardRows.filter(
          (t) => t.kind !== "card_repayment" && belongsToCycle(t),
        ),
      ),
    );
  };
  const repaymentsFor = (card: MoneyCard) =>
    transactions
      .filter(
        (t) =>
          isEffectiveTransaction(t) &&
          t.cardId === card.id &&
          t.kind === "card_repayment",
      )
      .reduce((sum, t) => sum + Math.abs(t.amount), 0);
  const debtFor = (card: MoneyCard) =>
    cycleDebtFor(card, currentCardCycleMonth(card));
  const totalDebtFor = (card: MoneyCard) =>
    Math.max(
      0,
      chargeDebtFromRows(
        transactions.filter(
          (t) => isEffectiveTransaction(t) && t.cardId === card.id,
        ),
      ) - repaymentsFor(card),
    );
  const closedDebtFor = (card: MoneyCard) => {
    if (card.periodType === "no_period") return totalDebtFor(card);
    const currentStart = cardCycleBounds(
      currentCardCycleMonth(card),
      card.cycleStartDay ?? 1,
    ).start;
    const cardRows = transactions.filter(
      (t) => isEffectiveTransaction(t) && t.cardId === card.id,
    );
    const byId = new Map(cardRows.map((t) => [t.id, t]));
    const closedCharges = cardRows.filter((t) => {
      if (t.kind === "card_repayment") return false;
      const original = t.refundOf ? byId.get(t.refundOf) : undefined;
      return Boolean(
        (original?.dateISO ?? t.dateISO) &&
        (original?.dateISO ?? t.dateISO)! < currentStart,
      );
    });
    return Math.max(0, chargeDebtFromRows(closedCharges) - repaymentsFor(card));
  };
  const archiveCard = async (card: MoneyCard) => {
    const outstanding = totalDebtFor(card);
    if (outstanding > 0.005) {
      window.alert(
        `Prima di estinguere ${card.name} devi ripagare il debito residuo di ${money(outstanding)}.`,
      );
      return;
    }
    if (
      !window.confirm(
        `Estinguere ${card.name}? La carta verrà rimossa da quelle attive, ma tutte le operazioni storiche resteranno conservate.`,
      )
    )
      return;
    const { error } = await getSupabaseBrowserClient()
      .from("cards")
      .update({ archived_at: new Date().toISOString() })
      .eq("id", card.id);
    if (error) {
      window.alert(error.message);
      return;
    }
    setDetailId(null);
    setEditor(null);
    setActions(false);
    await refresh();
  };
  const detail = cards.find((card) => card.id === detailId);
  if (detail) {
    const rows = cycleRowsFor(detail, cycleMonth);
    const due = cycleDebtFor(detail, cycleMonth);
    const payableOutstanding = closedDebtFor(detail);
    const linked = accounts.find(
      (account) => account.id === detail.linkedAccountId,
    );
    const bounds =
      detail.periodType === "monthly"
        ? cardCycleBounds(cycleMonth, detail.cycleStartDay ?? 1)
        : null;
    return (
      <section className="section-page">
        <div className="inner-page-header">
          <button onClick={() => setDetailId(null)}>
            <AppIcon name="back" />
          </button>
          <div>
            <small>
              {detail.archived ? "CARTA ESTINTA" : "CARTA DI CREDITO"}
            </small>
            <h2>{detail.name}</h2>
            <p>
              {detail.archived
                ? "Sola consultazione · operazioni storiche conservate"
                : detail.periodType === "monthly"
                  ? `Ciclo dal giorno ${detail.cycleStartDay ?? 1} · addebito il ${detail.paymentDay ?? 1}`
                  : "Carta senza periodo"}
            </p>
          </div>
          {!detail.archived && (
            <button
              className="outline edit-card-button"
              onClick={() => setEditor(detail)}
            >
              <AppIcon name="edit" size={15} /> Modifica carta
            </button>
          )}
        </div>
        {bounds && (
          <div className="period-nav">
            <button
              onClick={() => setCycleMonth((month) => shiftMonthKey(month, -1))}
            >
              <AppIcon name="back" size={15} /> Ciclo precedente
            </button>
            <strong>
              {compactDate(bounds.start)} – {compactDate(bounds.end)}
            </strong>
            <button
              onClick={() => setCycleMonth((month) => shiftMonthKey(month, 1))}
            >
              Ciclo successivo <AppIcon name="forward" size={15} />
            </button>
          </div>
        )}
        <div className="card-due-summary">
          <span>Ammontare dovuto nel ciclo</span>
          <strong>{money(due)}</strong>
        </div>
        <article className="panel month-transactions">
          {rows.length ? (
            rows.map((t) => (
              <TransactionRow
                key={t.id}
                t={t}
                onOpen={openTransaction}
                cardView
              />
            ))
          ) : (
            <div className="empty">Nessun movimento nel ciclo selezionato.</div>
          )}
        </article>
        {!detail.archived && (
          <div className={actions ? "card-actions open" : "card-actions"}>
            <div>
              <button onClick={() => setRepay(true)}>
                <span>
                  <AppIcon name="card" />
                </span>
                Ripaga
              </button>
              <button onClick={() => onAdd("transfer", linked?.name)}>
                <span>
                  <AppIcon name="transfer" />
                </span>
                Trasferisci fondi
              </button>
              <button onClick={() => onAdd("income", linked?.name, detail.id)}>
                <span>
                  <AppIcon name="income" />
                </span>
                Entrata
              </button>
              <button onClick={() => onAdd("expense", linked?.name, detail.id)}>
                <span>
                  <AppIcon name="expense" />
                </span>
                Uscita
              </button>
              <button
                className="danger"
                onClick={() => void archiveCard(detail)}
              >
                <span>
                  <AppIcon name="archive" />
                </span>
                Estingui carta
              </button>
            </div>
            <button
              className="quick-main"
              onClick={() => setActions((x) => !x)}
            >
              <AppIcon name={actions ? "close" : "plus"} size={23} />
            </button>
          </div>
        )}
        {repay && (
          <CardRepayModal
            card={detail}
            due={payableOutstanding}
            accounts={accounts}
            close={() => setRepay(false)}
            refresh={refresh}
          />
        )}{" "}
        {editor && (
          <CardModal
            card={editor === "new" ? undefined : editor}
            accounts={accounts}
            close={() => setEditor(null)}
            refresh={refresh}
          />
        )}
      </section>
    );
  }
  const totalDue = visibleCards.reduce(
    (sum, card) => sum + closedDebtFor(card),
    0,
  );
  return (
    <section className="section-page">
      <div className="cards-total">
        <span>AMMONTARE DOVUTO · CICLI CONCLUSI</span>
        <strong>{money(totalDue)}</strong>
      </div>
      {visibleCards.length ? (
        visibleCards.map((card) => {
          const due = Math.max(0, debtFor(card));
          const limit = card.creditLimit || 0;
          const percent = limit
            ? Math.min(100, Math.round((due / limit) * 100))
            : 0;
          return (
            <button
              className="credit-card-panel"
              key={card.id}
              onClick={() => {
                setDetailId(card.id);
                setCycleMonth(currentCardCycleMonth(card));
              }}
            >
              <div>
                <small>{card.name.toUpperCase()}</small>
                <h3>{money(due)}</h3>
                <span>Debito ciclo corrente</span>
              </div>
              <div className="credit-period">
                <span>
                  {card.periodType === "monthly"
                    ? `Ciclo dal ${card.cycleStartDay ?? 1}`
                    : "Senza ciclo"}
                </span>
                <b>{percent}%</b>
                <span>{card.paymentDay ? `Pag. ${card.paymentDay}` : ""}</span>
                <div className="progress">
                  <i style={{ width: `${percent}%` }} />
                </div>
                <p>
                  {limit
                    ? `Limite ${money(limit)} · Residuo ${money(Math.max(0, limit - due))}`
                    : "Nessun limite impostato"}
                </p>
              </div>
              <i>›</i>
            </button>
          );
        })
      ) : (
        <div className="empty panel">
          Nessuna carta di credito attiva. Aggiungine una con il pulsante +.
        </div>
      )}
      {archivedCards.length > 0 && (
        <div className="archived-cards">
          <button
            className="archived-cards-toggle"
            onClick={() => setShowArchived((value) => !value)}
          >
            <span>Carte estinte ({archivedCards.length})</span>
            <AppIcon name={showArchived ? "up" : "down"} size={17} />
          </button>
          {showArchived && (
            <div>
              {archivedCards.map((card) => (
                <button
                  key={card.id}
                  onClick={() => {
                    setDetailId(card.id);
                    setCycleMonth(currentCardCycleMonth(card));
                  }}
                >
                  <span>
                    <AppIcon name="archive" size={17} />
                  </span>
                  <div>
                    <b>{card.name}</b>
                    <small>Estinta · sola consultazione</small>
                  </div>
                  <AppIcon name="forward" size={16} />
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      <button
        className="quick-main quick-standalone"
        onClick={() => setEditor("new")}
      >
        <AppIcon name="plus" size={22} />
      </button>
      {editor && (
        <CardModal
          card={editor === "new" ? undefined : editor}
          accounts={accounts}
          close={() => setEditor(null)}
          refresh={refresh}
        />
      )}
    </section>
  );
}

function CardModal({
  card,
  accounts,
  close,
  refresh,
}: {
  card?: MoneyCard;
  accounts: MoneyAccount[];
  close: () => void;
  refresh: () => Promise<void>;
}) {
  const [saving, setSaving] = useState(false);
  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSaving(true);
    const fd = new FormData(event.currentTarget);
    const {
      data: { user },
    } = await getSupabaseBrowserClient().auth.getUser();
    if (!user) {
      setSaving(false);
      return;
    }
    const payload = {
      user_id: user.id,
      name: String(fd.get("name") || "").trim(),
      linked_account_id: String(fd.get("account") || "") || null,
      credit_limit: parseItalianAmount(fd.get("limit")),
      period_type: fd.get("period") === "no_period" ? "no_period" : "monthly",
      cycle_start_day: Number(fd.get("cycle")) || 1,
      payment_day: Number(fd.get("payment")) || 1,
      automatic_payment: fd.get("automatic") === "on",
    };
    const result = card
      ? await getSupabaseBrowserClient()
          .from("cards")
          .update(payload)
          .eq("id", card.id)
      : await getSupabaseBrowserClient().from("cards").insert(payload);
    if (result.error) {
      alert(result.error.message);
      setSaving(false);
      return;
    }
    await refresh();
    close();
  };
  return (
    <div className="modal-backdrop">
      <form className="modal entity-modal" onSubmit={save}>
        <div className="modal-title">
          <div>
            <small>{card ? "MODIFICA CARTA" : "NUOVA CARTA"}</small>
            <h2>{card ? card.name : "Crea una carta di credito"}</h2>
          </div>
        </div>
        <label>
          Nome
          <input
            name="name"
            required
            defaultValue={card?.name ?? ""}
            placeholder="Es. Carta Elite"
          />
        </label>
        <label>
          Conto associato
          <select
            name="account"
            required
            defaultValue={
              card?.linkedAccountId ?? accounts.find((a) => !a.archived)?.id
            }
          >
            {accounts
              .filter((a) => !a.archived)
              .map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
          </select>
        </label>
        <label>
          Limite
          <input
            name="limit"
            type="text"
            inputMode="decimal"
            defaultValue={amountInput(card?.creditLimit)}
            placeholder="5.000,00"
          />
        </label>
        <label>
          Tipo di carta
          <select name="period" defaultValue={card?.periodType ?? "monthly"}>
            <option value="monthly">Mensile</option>
            <option value="no_period">Senza periodo</option>
          </select>
        </label>
        <div className="form-grid">
          <label>
            Giorno inizio ciclo
            <select name="cycle" defaultValue={card?.cycleStartDay ?? 1}>
              {Array.from({ length: 31 }, (_, i) => (
                <option key={i + 1}>{i + 1}</option>
              ))}
            </select>
          </label>
          <label>
            Giorno addebito
            <select name="payment" defaultValue={card?.paymentDay ?? 1}>
              {Array.from({ length: 31 }, (_, i) => (
                <option key={i + 1}>{i + 1}</option>
              ))}
            </select>
          </label>
        </div>
        <label className="checkbox-line">
          <input
            name="automatic"
            type="checkbox"
            defaultChecked={card?.automaticPayment ?? false}
          />{" "}
          Addebito automatico
        </label>
        <div className="modal-actions">
          <button type="button" className="cancel" onClick={close}>
            Annulla
          </button>
          <button className="save-action transfer" disabled={saving}>
            {saving ? "Salvataggio…" : "Salva"}
          </button>
        </div>
      </form>
    </div>
  );
}

function CardRepayModal({
  card,
  due,
  accounts,
  close,
  refresh,
}: {
  card: MoneyCard;
  due: number;
  accounts: MoneyAccount[];
  close: () => void;
  refresh: () => Promise<void>;
}) {
  const paymentAccounts = accounts.filter(
    (account) =>
      !account.archived &&
      !account.isContainer &&
      account.type === "bank" &&
      (!account.parentAccountId || account.accountRole === "main"),
  );
  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const fd = new FormData(event.currentTarget);
    const accountId = String(fd.get("account"));
    const amount = parseItalianAmount(fd.get("amount"));
    if (!paymentAccounts.some((account) => account.id === accountId)) {
      alert("Seleziona un conto corrente principale.");
      return;
    }
    if (amount <= 0 || amount > due + 0.005) {
      alert(
        `Puoi ripagare al massimo ${money(due)}, relativo ai cicli già conclusi.`,
      );
      return;
    }
    const {
      data: { user },
    } = await getSupabaseBrowserClient().auth.getUser();
    if (!user) return;
    const { error } = await getSupabaseBrowserClient()
      .from("transactions")
      .insert({
        user_id: user.id,
        kind: "card_repayment",
        account_id: accountId,
        card_id: card.id,
        amount,
        transaction_date: toIsoDate(new Date()),
        confirmed_at: new Date().toISOString(),
        accounted_at: new Date().toISOString(),
        notes: `Trasferimento per ripagamento ${card.name}`,
      });
    if (error) {
      alert(error.message);
      return;
    }
    await refresh();
    close();
  };
  return (
    <div className="modal-backdrop">
      <form className="modal entity-modal" onSubmit={save}>
        <div className="modal-title">
          <div>
            <small>TRASFERIMENTO ALLA CARTA</small>
            <h2>Ripaga {card.name}</h2>
          </div>
        </div>
        <div className="repay-due">
          <span>Cicli conclusi da ripagare</span>
          <strong>{money(due)}</strong>
        </div>
        <label>
          Valore
          <input
            name="amount"
            type="text"
            inputMode="decimal"
            defaultValue={amountInput(due)}
            required
          />
        </label>
        <label>
          Conto corrente di pagamento
          <select name="account" required>
            {paymentAccounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </label>
        {!paymentAccounts.length && (
          <div className="empty">
            Non è disponibile alcun conto corrente principale.
          </div>
        )}
        <div className="modal-actions">
          <button type="button" className="cancel" onClick={close}>
            Annulla
          </button>
          <button
            className="save-action transfer"
            disabled={!paymentAccounts.length || due <= 0.005}
          >
            Salva trasferimento
          </button>
        </div>
      </form>
    </div>
  );
}

function SimpleEntityModal({
  title,
  close,
  type,
}: {
  title: string;
  close: () => void;
  type: "account" | "card";
}) {
  const [accountType, setAccountType] = useState("Normale");
  const [voucherValue, setVoucherValue] = useState(8);
  const [voucherCount, setVoucherCount] = useState(0);
  return (
    <div className="modal-backdrop" onMouseDown={close}>
      <form
        className="modal entity-modal"
        onMouseDown={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          close();
        }}
      >
        <div className="modal-title">
          <div>
            <small>{type === "account" ? "NUOVO CONTO" : "NUOVA CARTA"}</small>
            <h2>{title}</h2>
          </div>
          <button type="button" onClick={close}>
            ×
          </button>
        </div>
        <label>
          Nome
          <input
            required
            placeholder={
              type === "account" ? "Es. Conto principale" : "Es. Carta Elite"
            }
          />
        </label>
        {type === "account" ? (
          <>
            <label>
              Tipo di conto
              <select
                value={accountType}
                onChange={(e) => setAccountType(e.target.value)}
              >
                <option>Normale</option>
                <option>Conto deposito</option>
                <option>Buoni pasto</option>
              </select>
            </label>
            {accountType === "Buoni pasto" ? (
              <div className="voucher-fields">
                <div className="voucher-explainer">
                  <span className="real-icon">
                    <AppIcon name="voucher" size={21} />
                  </span>
                  <div>
                    <b>Conto Buoni pasto</b>
                    <small>
                      Gestisci quantità e controvalore come un normale conto.
                    </small>
                  </div>
                </div>
                <label>
                  Valore di ogni buono
                  <div className="amount-input">
                    <span>€</span>
                    <input
                      type="number"
                      min=".01"
                      step=".01"
                      value={voucherValue}
                      onChange={(e) => setVoucherValue(Number(e.target.value))}
                    />
                  </div>
                </label>
                <label>
                  Numero iniziale di buoni
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={voucherCount}
                    onChange={(e) => setVoucherCount(Number(e.target.value))}
                  />
                </label>
                <div className="voucher-preview">
                  <span>Saldo iniziale</span>
                  <strong>
                    {voucherCount} buoni · {money(voucherValue * voucherCount)}
                  </strong>
                </div>
              </div>
            ) : (
              <>
                <label>
                  Valuta
                  <select>
                    <option>EUR — €</option>
                    <option>USD — $</option>
                  </select>
                </label>
                <label>
                  Importo iniziale
                  <input type="number" step=".01" placeholder="0,00" />
                </label>
              </>
            )}
          </>
        ) : (
          <>
            <label>
              Conto associato
              <select>
                <option>Conto principale</option>
                <option>Contanti</option>
              </select>
            </label>
            <label>
              Limite
              <input type="number" step=".01" placeholder="5.000,00" />
            </label>
            <label>
              Tipo di carta
              <select>
                <option>Mensile</option>
                <option>Senza periodo</option>
              </select>
            </label>
            <label>
              Giorno di inizio ciclo
              <select>
                {Array.from({ length: 31 }, (_, i) => (
                  <option key={i + 1}>{i + 1}</option>
                ))}
              </select>
            </label>
            <div className="modal-toggle">
              <div>
                <b>Pagamenti automatici</b>
                <span>Ripaga automaticamente a fine ciclo</span>
              </div>
              <button type="button">
                <i />
              </button>
            </div>
          </>
        )}
        <label>
          Note
          <input placeholder="Opzionale" />
        </label>
        <div className="modal-actions">
          <button type="button" className="cancel" onClick={close}>
            Annulla
          </button>
          <button className="save-action transfer">Salva</button>
        </div>
      </form>
    </div>
  );
}

function RepayModal({ close }: { close: () => void }) {
  return (
    <div className="modal-backdrop" onMouseDown={close}>
      <form
        className="modal entity-modal"
        onMouseDown={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          close();
        }}
      >
        <div className="modal-title">
          <div>
            <small>PAGAMENTO CARTA</small>
            <h2>Ripaga Carta Elite</h2>
          </div>
          <button type="button" onClick={close}>
            ×
          </button>
        </div>
        <div className="repay-due">
          <span>Ammontare dovuto</span>
          <strong>€ 1.146,30</strong>
          <small>Periodo 21/07/26 — 20/08/26</small>
        </div>
        <label>
          Valore
          <input type="number" step=".01" placeholder="0,00" />
        </label>
        <label>
          Tasso di interesse
          <input type="number" step=".01" placeholder="0,00%" />
        </label>
        <label>
          Conto di pagamento
          <select>
            <option>Conto principale</option>
            <option>Contanti</option>
          </select>
        </label>
        <label>
          Data
          <button type="button" className="date-wheel-trigger">
            <span>◫</span>
            <b>29 Luglio 2026</b>
            <i>›</i>
          </button>
        </label>
        <div className="modal-actions">
          <button type="button" className="cancel" onClick={close}>
            Annulla
          </button>
          <button className="save-action transfer">Salva pagamento</button>
        </div>
      </form>
    </div>
  );
}

function BalanceHistorySection({
  onAdd,
  transactions,
  accounts,
  primaryCurrency,
  openTransaction,
}: {
  onAdd: (kind: ActionKind) => void;
  transactions: Transaction[];
  accounts: MoneyAccount[];
  primaryCurrency: string;
  openTransaction: (transaction: Transaction) => void;
}) {
  const [selectedMonth, setSelectedMonth] = useState<string | null>(null);
  const [detail, setDetail] = useState<
    | "transactions"
    | "income"
    | "expense"
    | "incomeTransactions"
    | "expenseTransactions"
    | null
  >(null);
  const effective = transactions.filter(isEffectiveTransaction);
  const currentMonth = monthKeyFromDate(new Date());
  const monthKeys = Array.from(
    new Set([
      currentMonth,
      ...effective
        .map((item) => item.dateISO?.slice(0, 7))
        .filter((value): value is string => Boolean(value)),
    ]),
  )
    .sort()
    .reverse();
  const converted = (item: Transaction) =>
    Math.abs(item.amount) /
    Math.max(
      accounts.find(
        (account) =>
          account.id === item.accountId || account.name === item.account,
      )?.exchangeRate || 1,
      0.00000001,
    );
  const months = monthKeys.map((key) => {
    const rows = effective.filter((item) => dateInMonth(item.dateISO, key));
    const income = rows
      .filter((item) => item.kind === "income")
      .reduce((sum, item) => sum + converted(item), 0);
    const expense = Math.max(
      0,
      rows
        .filter((item) => item.kind === "expense")
        .reduce((sum, item) => sum + converted(item), 0) -
        rows
          .filter((item) => item.kind === "refund" || item.isRefund)
          .reduce((sum, item) => sum + converted(item), 0),
    );
    return { key, label: monthLabel(key), income, expense };
  });
  const selectedRows = selectedMonth
    ? effective.filter((item) => dateInMonth(item.dateISO, selectedMonth))
    : [];
  if (selectedMonth && detail) {
    const transactionPage =
      detail === "transactions" ||
      detail === "incomeTransactions" ||
      detail === "expenseTransactions";
    return (
      <section className="section-page balance-page">
        <div className="inner-page-header">
          <button onClick={() => setDetail(null)}>←</button>
          <div>
            <small>BILANCIO</small>
            <h2>
              {detail === "transactions"
                ? "Transazioni"
                : detail === "incomeTransactions"
                  ? "Entrate del mese"
                  : detail === "expenseTransactions"
                    ? "Uscite del mese"
                    : detail === "income"
                      ? "Entrate"
                      : "Uscite"}
            </h2>
            <p>
              {monthLabel(selectedMonth)} · {primaryCurrency}
            </p>
          </div>
        </div>
        {transactionPage ? (
          <BalanceTransactionPage
            filter={detail}
            transactions={selectedRows}
            openTransaction={openTransaction}
          />
        ) : (
          <InteractiveCategoryBalance
            detail={detail}
            transactions={selectedRows}
            accounts={accounts}
            primaryCurrency={primaryCurrency}
            openTransaction={openTransaction}
          />
        )}
        <QuickActions allowTransfer={false} openAction={onAdd} />
      </section>
    );
  }
  return (
    <section className="section-page">
      <div className="section-toolbar">
        <button className="outline">↓ Esporta bilancio</button>
      </div>
      <div className="history-list">
        {months.map(({ key, label, income, expense }) => {
          const total = income - expense;
          const share =
            income + expense > 0
              ? Math.round((income / (income + expense)) * 100)
              : 50;
          return (
            <button
              className="history-row"
              key={key}
              onClick={() => setSelectedMonth(key)}
            >
              <div
                className="mini-donut"
                style={{
                  background: `conic-gradient(#559476 0 ${share}%,#c96360 ${share}% 100%)`,
                }}
              />
              <div>
                <h3>{label}</h3>
                <span>Apri dettagli del mese →</span>
              </div>
              <div className="history-values">
                <span>
                  Entrate{" "}
                  <b className="positive">
                    + {accountMoney(income, primaryCurrency)}
                  </b>
                </span>
                <span>
                  Uscite <b>− {accountMoney(expense, primaryCurrency)}</b>
                </span>
                <strong className={total >= 0 ? "positive" : ""}>
                  Totale {total >= 0 ? "+ " : "− "}
                  {accountMoney(Math.abs(total), primaryCurrency)}
                </strong>
              </div>
            </button>
          );
        })}
      </div>
      {selectedMonth && (
        <div
          className="modal-backdrop balance-overlay"
          onMouseDown={() => setSelectedMonth(null)}
        >
          <div
            className="balance-dialog"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <div className="balance-dialog-title">
              <div>
                <small>BILANCIO</small>
                <h2>{monthLabel(selectedMonth)}</h2>
              </div>
              <button onClick={() => setSelectedMonth(null)}>×</button>
            </div>
            <p>Scegli cosa vuoi consultare</p>
            <div className="balance-options">
              <button onClick={() => setDetail("transactions")}>
                <span>☷</span>
                <div>
                  <b>Transazioni</b>
                  <small>Tutti i movimenti del mese</small>
                </div>
                <i>→</i>
              </button>
              <button onClick={() => setDetail("income")}>
                <span className="green-ring">◐</span>
                <div>
                  <b>Entrate</b>
                  <small>Totale e categorie delle entrate</small>
                </div>
                <i>→</i>
              </button>
              <button onClick={() => setDetail("expense")}>
                <span className="red-ring">◐</span>
                <div>
                  <b>Uscite</b>
                  <small>Totale netto e categorie delle uscite</small>
                </div>
                <i>→</i>
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

function BalanceTransactionPage({
  filter,
  transactions,
  openTransaction,
}: {
  filter: "transactions" | "incomeTransactions" | "expenseTransactions";
  transactions: Transaction[];
  openTransaction: (transaction: Transaction) => void;
}) {
  const rows =
    filter === "incomeTransactions"
      ? transactions.filter((t) => t.kind === "income")
      : filter === "expenseTransactions"
        ? transactions.filter(
            (t) => t.kind === "expense" || t.kind === "refund",
          )
        : transactions;
  const total = rows.reduce((sum, t) => sum + t.amount, 0);
  return (
    <article className="panel month-transactions">
      <div className="month-total">
        Totale{" "}
        <strong className={total >= 0 ? "positive" : ""}>
          {total >= 0 ? "+ " : "− "}
          {money(Math.abs(total))}
        </strong>
      </div>
      {rows.map((t) => (
        <TransactionRow key={t.id} t={t} onOpen={openTransaction} />
      ))}
      {!rows.length && (
        <div className="empty">Nessun movimento nel mese selezionato.</div>
      )}
    </article>
  );
}

function BalanceMonthDetail({
  detail,
  transactions,
}: {
  detail: "income" | "expense";
  transactions: Transaction[];
}) {
  const income = detail === "income";
  const relevant = transactions.filter((item) =>
    income
      ? item.kind === "income"
      : item.kind === "expense" || item.kind === "refund",
  );
  const grouped = new Map<string, number>();
  relevant.forEach((item) => {
    const name = item.category || "Senza categoria";
    const value = income
      ? Math.abs(item.amount)
      : item.kind === "refund"
        ? -Math.abs(item.amount)
        : Math.abs(item.amount);
    grouped.set(name, (grouped.get(name) || 0) + value);
  });
  const rows = Array.from(grouped.entries())
    .filter(([, value]) => value > 0)
    .sort((a, b) => b[1] - a[1]);
  const total = income
    ? relevant.reduce((sum, item) => sum + Math.abs(item.amount), 0)
    : netExpenses(relevant);
  return (
    <div className="category-detail">
      <div className={`large-donut ${income ? "income" : "expense"}`}>
        <div>
          <strong>{money(total)}</strong>
          <span>{income ? "Entrate" : "Uscite nette"}</span>
        </div>
      </div>
      {rows.map(([name, value], i) => (
        <div className="legend-row" key={name}>
          <i className={`legend-c${i % 4}`} />
          <b>{name}</b>
          <span>
            {total > 0 ? `${Math.round((value / total) * 100)}%` : "0%"}
          </span>
          <strong>{money(value)}</strong>
        </div>
      ))}
      {!rows.length && (
        <div className="empty">Nessun movimento nel mese selezionato.</div>
      )}
    </div>
  );
}

function InteractiveCategoryBalance({
  detail,
  transactions,
  accounts,
  primaryCurrency,
  openTransaction,
}: {
  detail: "income" | "expense";
  transactions: Transaction[];
  accounts: MoneyAccount[];
  primaryCurrency: string;
  openTransaction: (transaction: Transaction) => void;
}) {
  const [level, setLevel] = useState<"root" | "child">("root");
  const [selectedRoot, setSelectedRoot] = useState<string | null>(null);
  const [selectedSlice, setSelectedSlice] = useState<string | null>(null);
  const [listMode, setListMode] = useState(false);
  const relevant = transactions.filter((item) =>
    detail === "income"
      ? item.kind === "income"
      : item.kind === "expense" || item.kind === "refund",
  );
  const converted = (item: Transaction) =>
    Math.abs(item.amount) /
    Math.max(
      accounts.find(
        (account) =>
          account.id === item.accountId || account.name === item.account,
      )?.exchangeRate || 1,
      0.00000001,
    );
  const rootName = (item: Transaction) =>
    item.category
      .replace(/^Rimborso\s*[·:-]?\s*/i, "")
      .split("›")[0]
      ?.trim() || "Senza categoria";
  const childName = (item: Transaction) =>
    item.category
      .replace(/^Rimborso\s*[·:-]?\s*/i, "")
      .split("›")
      .at(-1)
      ?.trim() || "Senza sottocategoria";
  const value = (item: Transaction) =>
    detail === "expense" && (item.kind === "refund" || item.isRefund)
      ? -converted(item)
      : converted(item);
  const scoped =
    level === "child" && selectedRoot
      ? relevant.filter((item) => rootName(item) === selectedRoot)
      : relevant;
  const grouped = new Map<string, number>();
  scoped.forEach((item) => {
    const name = level === "root" ? rootName(item) : childName(item);
    grouped.set(name, (grouped.get(name) || 0) + value(item));
  });
  const palette = [
    "#ef5350",
    "#1da7df",
    "#4caf58",
    "#ff9800",
    "#f4d835",
    "#8e63ce",
    "#3b9b91",
    "#d46f9d",
  ];
  const rows = Array.from(grouped.entries())
    .filter(([, amount]) => amount > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([name, amount], index) => ({
      name,
      amount,
      color: palette[index % palette.length],
    }));
  const total = rows.reduce((sum, row) => sum + row.amount, 0);
  const circumference = 2 * Math.PI * 42;
  let running = 0;
  const selected = selectedSlice
    ? rows.find((row) => row.name === selectedSlice)
    : null;
  const listed = listMode
    ? scoped.filter(
        (item) =>
          (level === "root" ? rootName(item) : childName(item)) ===
          selectedSlice,
      )
    : [];
  if (listMode)
    return (
      <div className="balance-drill-list">
        <div className="balance-drill-heading">
          <button onClick={() => setListMode(false)}>
            <AppIcon name="back" />
          </button>
          <div>
            <small>{level === "root" ? "CATEGORIA" : "SOTTOCATEGORIA"}</small>
            <h3>{selectedSlice}</h3>
          </div>
          <strong>
            {accountMoney(selected?.amount || 0, primaryCurrency)}
          </strong>
        </div>
        <article className="panel month-transactions">
          {listed.map((item) => (
            <TransactionRow key={item.id} t={item} onOpen={openTransaction} />
          ))}
          {!listed.length && <div className="empty">Nessuna transazione.</div>}
        </article>
      </div>
    );
  return (
    <div className="interactive-category-balance">
      <div className="balance-drill-heading">
        {level === "child" && (
          <button
            onClick={() => {
              setLevel("root");
              setSelectedSlice(selectedRoot);
              setSelectedRoot(null);
            }}
          >
            <AppIcon name="back" />
          </button>
        )}
        <div>
          <small>{detail === "income" ? "GUADAGNI" : "SPESE"}</small>
          <h3>{level === "root" ? "Categorie principali" : selectedRoot}</h3>
        </div>
        <strong>{accountMoney(total, primaryCurrency)}</strong>
      </div>
      <div className="interactive-donut-card">
        <svg
          viewBox="0 0 100 100"
          className="interactive-donut"
          aria-label="Grafico categorie"
        >
          <circle
            cx="50"
            cy="50"
            r="42"
            fill="none"
            stroke="#ecebea"
            strokeWidth="14"
          />
          {rows.map((row) => {
            const portion = total ? row.amount / total : 0;
            const offset = running;
            running += portion;
            return (
              <circle
                key={row.name}
                cx="50"
                cy="50"
                r="42"
                fill="none"
                stroke={row.color}
                strokeWidth={selectedSlice === row.name ? 18 : 14}
                strokeDasharray={`${portion * circumference} ${circumference}`}
                strokeDashoffset={-offset * circumference}
                transform="rotate(-90 50 50)"
                onClick={() => setSelectedSlice(row.name)}
                className="donut-segment"
              />
            );
          })}
        </svg>
        <div className="donut-center">
          {selected ? (
            <>
              <b>{selected.name}</b>
              <strong>{accountMoney(selected.amount, primaryCurrency)}</strong>
            </>
          ) : (
            <>
              <b>Totale</b>
              <strong>{accountMoney(total, primaryCurrency)}</strong>
            </>
          )}
        </div>
        {selected && (
          <div className="donut-actions">
            {level === "root" && (
              <button
                title="Apri sottocategorie"
                onClick={() => {
                  setSelectedRoot(selected.name);
                  setLevel("child");
                  setSelectedSlice(null);
                }}
              >
                <AppIcon name="search" />
              </button>
            )}
            <button
              title="Mostra transazioni"
              onClick={() => setListMode(true)}
            >
              <AppIcon name="list" />
            </button>
          </div>
        )}
      </div>
      <div className="interactive-legend">
        {rows.map((row) => (
          <button
            key={row.name}
            className={selectedSlice === row.name ? "selected" : ""}
            onClick={() => setSelectedSlice(row.name)}
          >
            <i style={{ background: row.color }} />
            <b>{row.name}</b>
            <span>{total ? Math.round((row.amount / total) * 100) : 0}%</span>
            <strong>{accountMoney(row.amount, primaryCurrency)}</strong>
          </button>
        ))}
      </div>
    </div>
  );
}

type FinancingDraft = {
  name: string;
  lender: string;
  purchaseAmount: number;
  financedAmount: number;
  totalRepayment: number;
  installmentCount: number;
  firstDueDate: string;
  accountId: string;
  cardId: string | null;
  categoryId: string;
  automaticAccounting: boolean;
  notes: string;
  installmentSchedule: { number: number; date: string; amount: number }[];
};

function FinancingModal({
  accounts,
  cards,
  categories,
  transactions,
  financing,
  recurrence,
  close,
  save,
}: {
  accounts: MoneyAccount[];
  cards: MoneyCard[];
  categories: MoneyCategory[];
  transactions: Transaction[];
  financing?: MoneyFinancing;
  recurrence?: MoneyRecurrence;
  close: () => void;
  save: (draft: FinancingDraft, financing?: MoneyFinancing) => Promise<void>;
}) {
  const expenseRoots = categories
    .filter((item) => item.kind === "expense" && !item.parentId)
    .sort((a, b) => a.name.localeCompare(b.name, "it"));
  const initialCategory = categories.find(
    (item) => item.id === recurrence?.categoryId,
  );
  const [rootId, setRootId] = useState(
    initialCategory?.parentId || initialCategory?.id || "",
  );
  const children = categories
    .filter((item) => item.parentId === rootId)
    .sort((a, b) => a.name.localeCompare(b.name, "it"));
  const [working, setWorking] = useState(false);
  const [automaticAccounting, setAutomaticAccounting] = useState(
    recurrence?.automaticAccounting ?? false,
  );
  const [totalValue, setTotalValue] = useState(
    amountInput(financing?.totalRepayment),
  );
  const [installmentCountValue, setInstallmentCountValue] = useState(
    String(financing?.installmentCount ?? 12),
  );
  const [firstDateValue, setFirstDateValue] = useState(
    financing?.firstDueDate ?? toIsoDate(new Date()),
  );
  const [schedule, setSchedule] = useState(
    (financing?.installmentSchedule ?? []).map((item) => ({
      ...item,
      amount: amountInput(item.amount),
    })),
  );
  const paidDueDates = new Set(
    financing
      ? transactions
          .filter(
            (item) =>
              item.recurrenceId === financing.recurrenceId &&
              Boolean(item.confirmedAt) &&
              Boolean(item.dueDate),
          )
          .map((item) => item.dueDate!)
      : [],
  );
  const generateSchedule = () => {
    const total = Math.abs(parseItalianAmount(totalValue));
    const count = Math.max(1, Number(installmentCountValue) || 1);
    if (!total) return;
    const base = Math.floor((total / count) * 100) / 100;
    const first = Math.round((total - base * (count - 1)) * 100) / 100;
    setSchedule(
      Array.from({ length: count }, (_, index) => {
        const date = new Date(`${firstDateValue}T12:00:00`);
        const day = date.getDate();
        date.setDate(1);
        date.setMonth(date.getMonth() + index);
        date.setDate(
          Math.min(
            day,
            new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate(),
          ),
        );
        return {
          number: index + 1,
          date: toIsoDate(date),
          amount: amountInput(index === 0 ? first : base),
        };
      }),
    );
  };
  const initialSource = recurrence?.cardId
    ? `card:${recurrence.cardId}`
    : recurrence?.accountId
      ? `account:${recurrence.accountId}`
      : "";
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const fd = new FormData(event.currentTarget);
    const source = String(fd.get("source") || "");
    const installmentCount =
      schedule.length || Math.max(1, Number(fd.get("installments") || 1));
    const normalizedSchedule = schedule.map((item) => ({
      ...item,
      amount: Math.abs(parseItalianAmount(item.amount)),
    }));
    const purchaseAmount = Math.abs(
      parseItalianAmount(fd.get("purchaseAmount")),
    );
    const financedAmount =
      Math.abs(parseItalianAmount(fd.get("financedAmount"))) || purchaseAmount;
    const totalRepayment = normalizedSchedule.length
      ? Math.round(
          normalizedSchedule.reduce((sum, item) => sum + item.amount, 0) * 100,
        ) / 100
      : Math.abs(parseItalianAmount(fd.get("totalRepayment"))) ||
        financedAmount;
    const categoryId = String(fd.get("category") || rootId);
    const cardId = source.startsWith("card:") ? source.slice(5) : null;
    const card = cards.find((item) => item.id === cardId);
    const accountId =
      card?.linkedAccountId ||
      (source.startsWith("account:") ? source.slice(8) : "");
    if (
      !purchaseAmount ||
      !financedAmount ||
      !totalRepayment ||
      !categoryId ||
      !accountId
    )
      return;
    setWorking(true);
    try {
      await save(
        {
          name: String(fd.get("name") || "").trim(),
          lender: String(fd.get("lender") || "").trim(),
          purchaseAmount,
          financedAmount,
          totalRepayment,
          installmentCount,
          firstDueDate:
            schedule[0]?.date || String(fd.get("firstDueDate") || ""),
          accountId,
          cardId,
          categoryId,
          automaticAccounting,
          notes: String(fd.get("notes") || "").trim(),
          installmentSchedule: normalizedSchedule,
        },
        financing,
      );
      close();
    } catch (error) {
      alert(
        error instanceof Error
          ? error.message
          : "Impossibile salvare il finanziamento.",
      );
    } finally {
      setWorking(false);
    }
  };
  return (
    <div className="modal-backdrop" onMouseDown={() => !working && close()}>
      <form
        className="modal entity-modal financing-modal"
        onSubmit={submit}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="modal-title">
          <div>
            <small>
              {financing ? "MODIFICA FINANZIAMENTO" : "NUOVO FINANZIAMENTO"}
            </small>
            <h2>
              {financing
                ? "Modifica il piano rateale"
                : "Crea il piano rateale"}
            </h2>
          </div>
          <button type="button" onClick={close}>
            <AppIcon name="close" />
          </button>
        </div>
        <label>
          Nome finanziamento
          <input
            name="name"
            required
            autoFocus
            defaultValue={financing?.name}
            placeholder="Es. iPhone 17 Pro Max"
          />
        </label>
        <label>
          Finanziaria o creditore
          <input
            name="lender"
            placeholder="Facoltativo"
            defaultValue={financing?.lender}
          />
        </label>
        <div className="financing-form-grid">
          <label>
            Importo acquisto
            <input
              name="purchaseAmount"
              required
              inputMode="decimal"
              placeholder="0,00"
              defaultValue={amountInput(financing?.purchaseAmount)}
            />
          </label>
          <label>
            Importo finanziato
            <input
              name="financedAmount"
              required
              inputMode="decimal"
              placeholder="0,00"
              defaultValue={amountInput(financing?.financedAmount)}
            />
          </label>
          <label>
            Totale da restituire
            <input
              name="totalRepayment"
              required
              inputMode="decimal"
              placeholder="0,00"
              value={totalValue}
              onChange={(event) => setTotalValue(event.target.value)}
            />
          </label>
          <label>
            Numero rate
            <input
              name="installments"
              required
              type="text"
              inputMode="numeric"
              pattern="[0-9]*"
              value={installmentCountValue}
              onChange={(event) =>
                setInstallmentCountValue(event.target.value.replace(/\D/g, ""))
              }
              onBlur={() => {
                if (!installmentCountValue) setInstallmentCountValue("1");
              }}
            />
          </label>
        </div>
        <label>
          Data prima rata
          <input
            name="firstDueDate"
            required
            type="date"
            value={firstDateValue}
            onChange={(event) => setFirstDateValue(event.target.value)}
          />
        </label>
        <button
          type="button"
          className="outline financing-generate"
          onClick={generateSchedule}
        >
          Calcola e mostra le rate
        </button>
        {schedule.length > 0 && (
          <div className="installment-editor">
            <div className="installment-editor-head">
              <b>Piano rateale</b>
              <span>
                Totale{" "}
                {money(
                  schedule.reduce(
                    (sum, item) =>
                      sum + Math.abs(parseItalianAmount(item.amount)),
                    0,
                  ),
                )}
              </span>
            </div>
            {schedule.map((item, index) => {
              const paymentState = financing
                ? paidDueDates.has(item.date)
                  ? "paid"
                  : "unpaid"
                : "";
              return (
                <div
                  className={`installment-edit-row ${paymentState}`}
                  key={item.number}
                >
                  <b>
                    Rata {item.number}
                    {paymentState && (
                      <small>
                        {paymentState === "paid" ? "PAGATA" : "DA PAGARE"}
                      </small>
                    )}
                  </b>
                  <input
                    type="date"
                    value={item.date}
                    onChange={(event) =>
                      setSchedule((current) =>
                        current.map((row, rowIndex) =>
                          rowIndex === index
                            ? { ...row, date: event.target.value }
                            : row,
                        ),
                      )
                    }
                  />
                  <label className="installment-amount-field">
                    <span>€</span>
                    <input
                      inputMode="decimal"
                      value={item.amount}
                      aria-label={`Importo rata ${item.number}`}
                      onChange={(event) => {
                        setSchedule((current) =>
                          current.map((row, rowIndex) =>
                            rowIndex === index
                              ? { ...row, amount: event.target.value }
                              : row,
                          ),
                        );
                      }}
                    />
                  </label>
                </div>
              );
            })}
          </div>
        )}
        <label>
          Conto o carta
          <select name="source" required defaultValue={initialSource}>
            <option value="" disabled>
              Seleziona
            </option>
            {accounts
              .filter((item) => !item.archived && !item.isContainer)
              .map((item) => (
                <option value={`account:${item.id}`} key={item.id}>
                  {item.name}
                </option>
              ))}
            {cards
              .filter((item) => !item.archived)
              .map((item) => (
                <option value={`card:${item.id}`} key={item.id}>
                  {item.name} · carta di credito
                </option>
              ))}
          </select>
        </label>
        <label>
          Categoria
          <select
            value={rootId}
            onChange={(event) => setRootId(event.target.value)}
            required
          >
            <option value="" disabled>
              Seleziona categoria
            </option>
            {expenseRoots.map((item) => (
              <option value={item.id} key={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        </label>
        {rootId && (
          <label>
            Sottocategoria
            <select
              name="category"
              required
              defaultValue={initialCategory?.parentId ? initialCategory.id : ""}
            >
              <option value="" disabled>
                Seleziona sottocategoria
              </option>
              {children.map((item) => (
                <option value={item.id} key={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <div className="modal-toggle">
          <div>
            <b>Contabilizzazione automatica</b>
            <span>Le rate confermate saranno già contabilizzate</span>
          </div>
          <button
            type="button"
            className={automaticAccounting ? "on" : ""}
            onClick={() => setAutomaticAccounting((value) => !value)}
          >
            <i />
          </button>
        </div>
        <label>
          Note
          <textarea
            name="notes"
            rows={2}
            placeholder="Facoltative"
            defaultValue={financing?.notes}
          />
        </label>
        <div className="modal-actions">
          <button type="button" className="cancel" onClick={close}>
            Annulla
          </button>
          <button className="save-action expense" disabled={working}>
            {working
              ? "Salvataggio…"
              : financing
                ? "Salva modifiche"
                : "Crea finanziamento"}
          </button>
        </div>
      </form>
    </div>
  );
}

function FinancingSection({
  financings,
  recurrences,
  transactions,
  accounts,
  cards,
  refresh,
  onNew,
  onEdit,
}: {
  financings: MoneyFinancing[];
  recurrences: MoneyRecurrence[];
  transactions: Transaction[];
  accounts: MoneyAccount[];
  cards: MoneyCard[];
  refresh: () => Promise<void>;
  onNew: () => void;
  onEdit: (item: MoneyFinancing) => void;
}) {
  const [settling, setSettling] = useState<MoneyFinancing | null>(null);
  const [settlementAmount, setSettlementAmount] = useState("");
  const [working, setWorking] = useState(false);
  const [deleting, setDeleting] = useState<MoneyFinancing | null>(null);
  const [deletePaid, setDeletePaid] = useState(false);
  const paidRows = (item: MoneyFinancing) =>
    transactions.filter(
      (transaction) =>
        transaction.recurrenceId === item.recurrenceId &&
        transaction.kind === "expense" &&
        Boolean(transaction.confirmedAt),
    );
  const paidAmount = (item: MoneyFinancing) =>
    paidRows(item).reduce((sum, row) => sum + Math.abs(row.amount), 0);
  const paidCount = (item: MoneyFinancing) => paidRows(item).length;
  const remaining = (item: MoneyFinancing) =>
    item.status === "active"
      ? Math.max(0, item.totalRepayment - paidAmount(item))
      : 0;
  const finalPaidAmount = (item: MoneyFinancing) => {
    if (item.status === "completed") return item.totalRepayment;
    if (item.status === "settled")
      return paidAmount(item) + (item.settlementAmount ?? 0);
    return paidAmount(item);
  };
  const openSettlement = (item: MoneyFinancing) => {
    setSettling(item);
    setSettlementAmount(amountInput(remaining(item)));
  };
  const removeFinancing = async () => {
    if (!deleting) return;
    setWorking(true);
    try {
      const supabase = getSupabaseBrowserClient();
      await supabase
        .from("transactions")
        .delete()
        .eq("recurrence_id", deleting.recurrenceId)
        .is("confirmed_at", null);
      if (deletePaid)
        await supabase
          .from("transactions")
          .delete()
          .eq("recurrence_id", deleting.recurrenceId);
      const { error: financeError } = await supabase
        .from("financings")
        .delete()
        .eq("id", deleting.id);
      if (financeError) throw financeError;
      const { error: recurrenceError } = await supabase
        .from("recurrences")
        .delete()
        .eq("id", deleting.recurrenceId);
      if (recurrenceError) throw recurrenceError;
      setDeleting(null);
      await refresh();
    } catch (error) {
      alert(
        error instanceof Error
          ? error.message
          : "Impossibile eliminare il finanziamento.",
      );
    } finally {
      setWorking(false);
    }
  };
  const settle = async () => {
    if (!settling) return;
    const amount = Math.abs(parseItalianAmount(settlementAmount));
    if (!amount) return;
    const recurrence = recurrences.find(
      (item) => item.id === settling.recurrenceId,
    );
    if (!recurrence?.accountId) return;
    setWorking(true);
    try {
      const supabase = getSupabaseBrowserClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) throw new Error("Sessione non disponibile.");
      const today = toIsoDate(new Date());
      const now = new Date().toISOString();
      const { data: created, error: transactionError } = await supabase
        .from("transactions")
        .insert({
          user_id: user.id,
          kind: "expense",
          account_id: recurrence.accountId,
          card_id: recurrence.cardId,
          category_id: recurrence.categoryId,
          recurrence_id: null,
          amount,
          transaction_date: today,
          due_date: null,
          confirmed_at: now,
          accounted_at: recurrence.automaticAccounting ? now : null,
          notes: `Saldo anticipato · ${settling.name}`,
        })
        .select("id")
        .single();
      if (transactionError) throw transactionError;
      const { error: financeError } = await supabase
        .from("financings")
        .update({
          status: "settled",
          settled_at: now,
          settlement_amount: amount,
          settlement_transaction_id: created.id,
        })
        .eq("id", settling.id);
      if (financeError) throw financeError;
      const { error: recurrenceError } = await supabase
        .from("recurrences")
        .update({ active: false })
        .eq("id", settling.recurrenceId);
      if (recurrenceError) throw recurrenceError;
      await supabase
        .from("transactions")
        .delete()
        .eq("recurrence_id", settling.recurrenceId)
        .is("confirmed_at", null);
      setSettling(null);
      await refresh();
    } catch (error) {
      alert(
        error instanceof Error
          ? error.message
          : "Impossibile saldare il finanziamento.",
      );
    } finally {
      setWorking(false);
    }
  };
  const groups: [string, MoneyFinancing[]][] = [
    ["ATTIVI", financings.filter((item) => item.status === "active")],
    [
      "SALDATI E COMPLETATI",
      financings.filter(
        (item) => item.status === "completed" || item.status === "settled",
      ),
    ],
  ];
  const today = toIsoDate(new Date());
  const month = today.slice(0, 7);
  const yearEnd = `${today.slice(0, 4)}-12-31`;
  const financeSchedule = financings
    .filter((item) => item.status === "active")
    .flatMap((item) =>
      item.installmentSchedule.map((rate) => ({
        ...rate,
        paid: transactions.some(
          (transaction) =>
            transaction.recurrenceId === item.recurrenceId &&
            transaction.dueDate === rate.date &&
            Boolean(transaction.confirmedAt),
        ),
      })),
    );
  const financeTotals = {
    monthRemaining: financeSchedule
      .filter(
        (rate) =>
          !rate.paid && rate.date >= today && rate.date.startsWith(month),
      )
      .reduce((sum, rate) => sum + rate.amount, 0),
    yearRemaining: financeSchedule
      .filter(
        (rate) => !rate.paid && rate.date >= today && rate.date <= yearEnd,
      )
      .reduce((sum, rate) => sum + rate.amount, 0),
    monthTotal: financeSchedule
      .filter((rate) => rate.date.startsWith(month))
      .reduce((sum, rate) => sum + rate.amount, 0),
  };
  return (
    <section className="section-page financing-page">
      <div className="subscription-summary">
        <div>
          <small>RIMANENTE QUESTO MESE</small>
          <strong>{money(financeTotals.monthRemaining)}</strong>
        </div>
        <div>
          <small>RIMANENTE QUEST’ANNO</small>
          <strong>{money(financeTotals.yearRemaining)}</strong>
        </div>
        <div>
          <small>TOTALE DEL MESE</small>
          <strong>{money(financeTotals.monthTotal)}</strong>
        </div>
      </div>
      {groups.map(([title, items]) =>
        items.length ? (
          <div className="financing-group" key={title}>
            <h3>{title}</h3>
            <div className="financing-grid">
              {items.map((item) => {
                const recurrence = recurrences.find(
                  (row) => row.id === item.recurrenceId,
                );
                const isClosed = item.status !== "active";
                const count = paidCount(item);
                const progress = isClosed
                  ? 100
                  : Math.min(100, (count / item.installmentCount) * 100);
                const account =
                  cards.find((card) => card.id === recurrence?.cardId)?.name ||
                  accounts.find(
                    (account) => account.id === recurrence?.accountId,
                  )?.name ||
                  "Conto";
                return (
                  <article className="panel financing-card" key={item.id}>
                    <div className="financing-card-head">
                      <span>
                        <AppIcon name="financing" />
                      </span>
                      <div>
                        <small>{item.lender || "FINANZIAMENTO"}</small>
                        <h3>{item.name}</h3>
                      </div>
                      {isClosed ? (
                        <b className="financing-completed-label">
                          SALDATO E COMPLETATO
                        </b>
                      ) : (
                        <b>
                          {count}/{item.installmentCount}
                        </b>
                      )}
                    </div>
                    <div
                      className={`progress ${isClosed ? "financing-progress-completed" : ""}`}
                    >
                      <i style={{ width: `${progress}%` }} />
                    </div>
                    <div className="financing-values">
                      <div>
                        <small>PAGATO</small>
                        <b>{money(finalPaidAmount(item))}</b>
                      </div>
                      <div>
                        <small>RESIDUO</small>
                        <b>{money(remaining(item))}</b>
                      </div>
                      <div>
                        <small>PROSSIMA RATA</small>
                        <b>
                          {!isClosed && recurrence?.active
                            ? formatItalianDate(recurrence.nextDate)
                            : "—"}
                        </b>
                      </div>
                    </div>
                    <p>
                      {account} · {money(item.regularInstallmentAmount)} al mese
                    </p>
                    {item.status === "active" && (
                      <div className="financing-actions">
                        <button
                          className="outline"
                          onClick={() => onEdit(item)}
                        >
                          <AppIcon name="edit" size={15} /> Modifica
                        </button>
                        <button
                          className="outline financing-settle"
                          onClick={() => openSettlement(item)}
                        >
                          Salda
                        </button>
                        <button
                          className="outline danger"
                          onClick={() => {
                            setDeleting(item);
                            setDeletePaid(false);
                          }}
                        >
                          <AppIcon name="trash" size={15} /> Elimina
                        </button>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          </div>
        ) : null,
      )}
      {!financings.length && (
        <div className="empty panel financing-empty">
          <AppIcon name="financing" size={30} />
          <h3>Nessun finanziamento</h3>
          <p>
            Crea un piano rateale senza registrare l’acquisto iniziale come
            spesa.
          </p>
          <button className="primary" onClick={onNew}>
            ＋ Nuovo finanziamento
          </button>
        </div>
      )}
      {settling && (
        <div
          className="modal-backdrop"
          onMouseDown={() => !working && setSettling(null)}
        >
          <div
            className="modal entity-modal"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="modal-title">
              <div>
                <small>SALDO ANTICIPATO</small>
                <h2>{settling.name}</h2>
              </div>
              <button onClick={() => setSettling(null)}>
                <AppIcon name="close" />
              </button>
            </div>
            <p>
              Le rate future saranno annullate e verrà registrata una normale
              uscita. Potrai successivamente collegarle un rimborso.
            </p>
            <label>
              Importo effettivo del saldo
              <input
                value={settlementAmount}
                onChange={(event) => setSettlementAmount(event.target.value)}
                inputMode="decimal"
              />
            </label>
            <div className="modal-actions">
              <button className="cancel" onClick={() => setSettling(null)}>
                Annulla
              </button>
              <button
                className="save-action expense"
                disabled={working}
                onClick={() => void settle()}
              >
                {working ? "Salvataggio…" : "Conferma saldo"}
              </button>
            </div>
          </div>
        </div>
      )}
      {deleting && (
        <div
          className="modal-backdrop"
          onMouseDown={() => !working && setDeleting(null)}
        >
          <div
            className="modal entity-modal"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="modal-title">
              <div>
                <small>ELIMINA FINANZIAMENTO</small>
                <h2>{deleting.name}</h2>
              </div>
              <button onClick={() => setDeleting(null)}>
                <AppIcon name="close" />
              </button>
            </div>
            <p>
              Le rate future e le transazioni ancora in attesa saranno sempre
              eliminate.
            </p>
            <label className="delete-paid-choice">
              <input
                type="checkbox"
                checked={deletePaid}
                onChange={(event) => setDeletePaid(event.target.checked)}
              />
              <span>
                <b>Elimina anche le rate già pagate</b>
                <small>
                  Se disattivato, le uscite già confermate rimangono nello
                  storico.
                </small>
              </span>
            </label>
            <div className="modal-actions">
              <button className="cancel" onClick={() => setDeleting(null)}>
                Annulla
              </button>
              <button
                className="save-action expense"
                disabled={working}
                onClick={() => void removeFinancing()}
              >
                {working ? "Eliminazione…" : "Elimina finanziamento"}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

function PlannedSection({
  recurrences,
  transactions,
  financings,
  accounts,
  cards,
  categories,
  refresh,
  onEdit,
  onDuplicate,
}: {
  recurrences: MoneyRecurrence[];
  transactions: Transaction[];
  financings: MoneyFinancing[];
  accounts: MoneyAccount[];
  cards: MoneyCard[];
  categories: MoneyCategory[];
  refresh: () => Promise<void>;
  onEdit: (recurrence: MoneyRecurrence) => void;
  onDuplicate: (recurrence: MoneyRecurrence) => void;
}) {
  const [selected, setSelected] = useState<MoneyRecurrence | null>(null);
  const [working, setWorking] = useState(false);
  const [showPaused, setShowPaused] = useState(false);
  const plannedRecurrences = recurrences;
  const pausedCount = plannedRecurrences.filter((item) => !item.active).length;
  const items = plannedRecurrences
    .filter((item) => item.active || showPaused)
    .sort((a, b) => a.nextDate.localeCompare(b.nextDate));
  const signed = (item: MoneyRecurrence) =>
    item.kind === "expense" ? -item.amount : item.amount;
  const totals = scheduledExpenseTotals(recurrences, transactions);
  const financingIds = new Set(financings.map((item) => item.recurrenceId));
  const sourceLabel = (item: MoneyRecurrence) =>
    financingIds.has(item.id)
      ? "FINANZIAMENTO"
      : item.isSubscription
        ? "ABBONAMENTO"
        : "PIANIFICATA";
  const labelFor = (item: MoneyRecurrence) => {
    const category = categories.find((c) => c.id === item.categoryId);
    const parent = category?.parentId
      ? categories.find((c) => c.id === category.parentId)
      : null;
    if (item.notes) return item.notes;
    return category
      ? parent
        ? `${parent.name} › ${category.name}`
        : category.name
      : "Pianificata";
  };
  const accountFor = (item: MoneyRecurrence) =>
    cards.find((c) => c.id === item.cardId)?.name ||
    accounts.find((a) => a.id === item.accountId)?.name ||
    "Conto";
  const run = async (action: () => Promise<void>) => {
    setWorking(true);
    try {
      await action();
      await refresh();
      setSelected(null);
    } catch (error) {
      alert(
        error instanceof Error ? error.message : "Operazione non riuscita.",
      );
    } finally {
      setWorking(false);
    }
  };
  const repeatNow = (item: MoneyRecurrence) =>
    run(async () => {
      if (!item.accountId)
        throw new Error("La pianificata non ha un conto valido.");
      const supabase = getSupabaseBrowserClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) throw new Error("Sessione non disponibile.");
      const today = toIsoDate(new Date());
      const { data: existing, error: lookupError } = await supabase
        .from("transactions")
        .select("id")
        .eq("recurrence_id", item.id)
        .eq("due_date", item.nextDate)
        .is("confirmed_at", null)
        .limit(1)
        .maybeSingle();
      if (lookupError) throw lookupError;
      if (existing) {
        const { error } = await supabase
          .from("transactions")
          .update({ transaction_date: today })
          .eq("id", existing.id);
        if (error) throw error;
        return;
      }
      const { error } = await supabase.from("transactions").insert({
        user_id: user.id,
        kind: item.kind,
        account_id: item.accountId,
        destination_account_id:
          item.kind === "transfer" ? item.destinationAccountId : null,
        card_id: item.cardId,
        category_id: item.kind === "transfer" ? null : item.categoryId,
        recurrence_id: item.id,
        transfer_group_id:
          item.kind === "transfer" ? crypto.randomUUID() : null,
        amount: Math.abs(item.amount),
        transaction_date: today,
        due_date: item.nextDate,
        confirmed_at: null,
        accounted_at: null,
        notes: item.notes?.trim() || null,
      });
      if (error) throw error;
    });
  const skip = (item: MoneyRecurrence) =>
    run(async () => {
      const nextDate = nextRecurrenceDate(item);
      if (
        !window.confirm(
          `Saltare la ripetizione del ${formatItalianDate(item.nextDate)}? La nuova scadenza sarà ${formatItalianDate(nextDate)}.`,
        )
      )
        return;
      const { error } = await getSupabaseBrowserClient()
        .from("recurrences")
        .update({ next_date: nextDate })
        .eq("id", item.id)
        .eq("next_date", item.nextDate);
      if (error) throw error;
    });
  const togglePause = (item: MoneyRecurrence) =>
    run(async () => {
      const { error } = await getSupabaseBrowserClient()
        .from("recurrences")
        .update({ active: !item.active })
        .eq("id", item.id);
      if (error) throw error;
    });
  const remove = (item: MoneyRecurrence) =>
    run(async () => {
      if (
        !window.confirm(
          "Eliminare definitivamente questa transazione pianificata?",
        )
      )
        return;
      const { error } = await getSupabaseBrowserClient()
        .from("recurrences")
        .delete()
        .eq("id", item.id);
      if (error) throw error;
    });
  return (
    <section className="section-page">
      <div className="subscription-summary">
        <div>
          <small>RIMANENTE QUESTO MESE</small>
          <strong>{money(totals.monthRemaining)}</strong>
        </div>
        <div>
          <small>RIMANENTE QUEST’ANNO</small>
          <strong>{money(totals.yearRemaining)}</strong>
        </div>
        <div>
          <small>TOTALE DEL MESE</small>
          <strong>{money(totals.monthTotal)}</strong>
        </div>
      </div>
      {pausedCount > 0 && (
        <div className="paused-recurrences-toggle">
          <button
            className={showPaused ? "active" : ""}
            onClick={() => setShowPaused((value) => !value)}
          >
            <AppIcon name={showPaused ? "eyeOff" : "eye"} size={17} />
            {showPaused
              ? "Nascondi in pausa"
              : `Mostra in pausa (${pausedCount})`}
          </button>
        </div>
      )}
      <article className="panel schedule-list">
        {items.length ? (
          items.map((item) => {
            const category = categories.find((c) => c.id === item.categoryId);
            const amount = signed(item);
            return (
              <button
                className={`schedule-row planned-recurrence-row ${item.active ? "" : "paused"}`}
                key={item.id}
                onClick={() => setSelected(item)}
              >
                <div
                  className="schedule-icon"
                  style={{
                    color: category?.color || "#7c65b5",
                    background: `${category?.color || "#7c65b5"}18`,
                  }}
                >
                  <AppIcon
                    name={
                      item.kind === "transfer"
                        ? "transfer"
                        : category?.icon || item.kind
                    }
                  />
                </div>
                <div className="planned-main">
                  <small
                    className={`source-badge ${sourceLabel(item).toLowerCase()}`}
                  >
                    {sourceLabel(item)}
                  </small>
                  <b>{labelFor(item)}</b>
                  <span>
                    {accountFor(item)} ·{" "}
                    {item.active
                      ? item.frequency === "monthly"
                        ? "Mensile"
                        : item.frequency
                      : "In pausa"}
                  </span>
                </div>
                <div>
                  <strong className={amount > 0 ? "positive" : ""}>
                    {amount > 0 ? "+" : ""}
                    {money(amount)}
                  </strong>
                  <span>{formatItalianDate(item.nextDate)}</span>
                </div>
                <AppIcon name="more" size={18} />
                <i
                  className={
                    item.kind === "transfer"
                      ? "transfer-line"
                      : amount > 0
                        ? "income-line"
                        : "expense-line"
                  }
                />
              </button>
            );
          })
        ) : (
          <div className="empty">Nessuna transazione pianificata.</div>
        )}
      </article>
      {selected && (
        <div
          className="modal-backdrop planned-menu-backdrop"
          onMouseDown={() => !working && setSelected(null)}
        >
          <div
            className="planned-action-menu"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div>
              <small>{sourceLabel(selected)}</small>
              <h3>{labelFor(selected)}</h3>
              <button onClick={() => setSelected(null)} aria-label="Chiudi">
                <AppIcon name="close" />
              </button>
            </div>
            <button
              disabled={working || !selected.active}
              onClick={() => void repeatNow(selected)}
            >
              <AppIcon name="repeat" /> Ripeti ora
            </button>
            {!financingIds.has(selected.id) && (
              <>
                <button
                  disabled={working || !selected.active}
                  onClick={() => void skip(selected)}
                >
                  <AppIcon name="planned" /> Salta questa ripetizione
                </button>
                <button
                  disabled={working}
                  onClick={() => {
                    setSelected(null);
                    onEdit(selected);
                  }}
                >
                  <AppIcon name="edit" /> Modifica
                </button>
                <button
                  disabled={working}
                  onClick={() => {
                    setSelected(null);
                    onDuplicate(selected);
                  }}
                >
                  <AppIcon name="copy" /> Duplica
                </button>
                <button
                  disabled={working}
                  onClick={() => void togglePause(selected)}
                >
                  <AppIcon name={selected.active ? "pause" : "play"} />{" "}
                  {selected.active ? "Metti in pausa" : "Riattiva"}
                </button>
                <button
                  className="danger"
                  disabled={working}
                  onClick={() => void remove(selected)}
                >
                  <AppIcon name="trash" /> Elimina
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

function SubscriptionsSection({
  recurrences,
  transactions,
  categories,
  refresh,
  onEdit,
}: {
  recurrences: MoneyRecurrence[];
  transactions: Transaction[];
  categories: MoneyCategory[];
  refresh: () => Promise<void>;
  onEdit: (recurrence: MoneyRecurrence) => void;
}) {
  const subscriptions = recurrences.filter(
    (item) => item.isSubscription && item.active,
  );
  const totals = scheduledExpenseTotals(
    recurrences,
    transactions,
    (item) => item.isSubscription,
  );
  const remove = async (id: string) => {
    if (!window.confirm("Eliminare questo abbonamento?")) return;
    const { error } = await getSupabaseBrowserClient()
      .from("recurrences")
      .update({ active: false })
      .eq("id", id);
    if (error) {
      alert(error.message);
      return;
    }
    await refresh();
  };
  return (
    <section className="section-page">
      <div className="subscription-summary">
        <div>
          <small>RIMANENTE QUESTO MESE</small>
          <strong>{money(totals.monthRemaining)}</strong>
        </div>
        <div>
          <small>RIMANENTE QUEST’ANNO</small>
          <strong>{money(totals.yearRemaining)}</strong>
        </div>
        <div>
          <small>TOTALE DEL MESE</small>
          <strong>{money(totals.monthTotal)}</strong>
        </div>
      </div>
      <article className="panel subscription-list">
        {subscriptions.length ? (
          subscriptions.map((item) => {
            const cycleProgress = recurrenceCycleProgress(item);
            const category = categories.find((c) => c.id === item.categoryId);
            const note = item.notes.toLocaleLowerCase("it");
            const inferredChild =
              category && !category.parentId
                ? categories
                    .filter((child) => child.parentId === category.id)
                    .find((child) =>
                      child.name
                        .toLocaleLowerCase("it")
                        .split(/\s+/)
                        .some((word) => word.length > 3 && note.includes(word)),
                    )
                : null;
            const visualCategory = inferredChild || category;
            const visual = visualCategory
              ? categoryVisual(visualCategory)
              : { icon: "subscriptions", color: "#7651C6" };
            return (
              <div className="subscription-row" key={item.id}>
                <div
                  className="subscription-icon"
                  style={{
                    color: visual.color,
                    background: `${visual.color}18`,
                  }}
                >
                  <AppIcon name={visual.icon} />
                </div>
                <div
                  className="subscription-body subscription-edit-area"
                  role="button"
                  tabIndex={0}
                  onClick={() => onEdit(item)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ")
                      onEdit(item);
                  }}
                >
                  <h3>{item.notes || category?.name || "Abbonamento"}</h3>
                  <div className="subscription-dates">
                    <span>Prossima data</span>
                    <b>{formatItalianDate(item.nextDate)}</b>
                    <span>
                      {item.frequency === "monthly"
                        ? "Ogni mese"
                        : item.frequency}
                    </span>
                  </div>
                  <div className="progress">
                    <i
                      style={{
                        width: `${cycleProgress}%`,
                        background: visual.color,
                      }}
                    />
                  </div>
                  <strong>
                    {money(item.amount)} ogni{" "}
                    {item.frequency === "monthly" ? "mese" : item.frequency}
                  </strong>
                  <small>{visualCategory?.name || "Senza categoria"}</small>
                </div>
                <button
                  type="button"
                  onClick={() => onEdit(item)}
                  aria-label="Modifica abbonamento"
                >
                  <AppIcon name="edit" />
                </button>
                <button
                  type="button"
                  onClick={() => void remove(item.id)}
                  aria-label="Elimina abbonamento"
                >
                  <AppIcon name="trash" />
                </button>
              </div>
            );
          })
        ) : (
          <div className="empty">
            Nessun abbonamento. Usa il + per aggiungere una spesa pianificata
            come abbonamento.
          </div>
        )}
      </article>
    </section>
  );
}

function PlanningSummarySection({
  recurrences,
  transactions,
  financings,
  accounts,
  cards,
  categories,
}: {
  recurrences: MoneyRecurrence[];
  transactions: Transaction[];
  financings: MoneyFinancing[];
  accounts: MoneyAccount[];
  cards: MoneyCard[];
  categories: MoneyCategory[];
}) {
  const totals = scheduledExpenseTotals(recurrences, transactions);
  const financingByRecurrence = new Map(
    financings.map((item) => [item.recurrenceId, item]),
  );
  const items = recurrences
    .filter((item) => item.active && item.kind === "expense")
    .sort((a, b) => a.nextDate.localeCompare(b.nextDate));
  const sourceFor = (item: MoneyRecurrence) =>
    financingByRecurrence.has(item.id)
      ? "FINANZIAMENTO"
      : item.isSubscription
        ? "ABBONAMENTO"
        : "PIANIFICATA";
  const frequencyFor = (item: MoneyRecurrence) => {
    const interval = Math.max(1, item.intervalCount || 1);
    if (item.frequency === "daily")
      return interval === 1 ? "Ogni giorno" : `Ogni ${interval} giorni`;
    if (item.frequency === "weekly")
      return interval === 1 ? "Ogni settimana" : `Ogni ${interval} settimane`;
    if (item.frequency === "yearly")
      return interval === 1 ? "Ogni anno" : `Ogni ${interval} anni`;
    return interval === 1 ? "Ogni mese" : `Ogni ${interval} mesi`;
  };
  return (
    <section className="section-page planning-summary-page">
      <div className="subscription-summary">
        <div>
          <small>RIMANENTE QUESTO MESE</small>
          <strong>{money(totals.monthRemaining)}</strong>
        </div>
        <div>
          <small>RIMANENTE QUEST’ANNO</small>
          <strong>{money(totals.yearRemaining)}</strong>
        </div>
        <div>
          <small>TOTALE DEL MESE</small>
          <strong>{money(totals.monthTotal)}</strong>
        </div>
      </div>
      <article className="panel subscription-list planning-summary-list">
        {items.length ? (
          items.map((item) => {
            const financing = financingByRecurrence.get(item.id);
            const category = categories.find((row) => row.id === item.categoryId);
            const parent = category?.parentId
              ? categories.find((row) => row.id === category.parentId)
              : null;
            const visual = category
              ? categoryVisual(category)
              : { icon: "planned", color: "#607080" };
            const source = sourceFor(item);
            const amount =
              financing?.installmentSchedule[item.occurrenceCount]?.amount ??
              item.amount;
            const account =
              cards.find((row) => row.id === item.cardId)?.name ||
              accounts.find((row) => row.id === item.accountId)?.name ||
              "Conto";
            return (
              <div className="subscription-row planning-summary-row" key={item.id}>
                <div
                  className="subscription-icon"
                  style={{ color: visual.color, background: `${visual.color}18` }}
                >
                  <AppIcon name={visual.icon} />
                </div>
                <div className="subscription-body">
                  <small className={`source-badge ${source.toLowerCase()}`}>
                    {source}
                  </small>
                  <h3>{item.notes || category?.name || "Spesa pianificata"}</h3>
                  <div className="subscription-dates">
                    <span>Prossima data</span>
                    <b>{formatItalianDate(item.nextDate)}</b>
                    <span>{frequencyFor(item)}</span>
                  </div>
                  <div className="progress">
                    <i
                      style={{
                        width: `${recurrenceCycleProgress(item)}%`,
                        background: visual.color,
                      }}
                    />
                  </div>
                  <strong>{money(amount)} · {account}</strong>
                  <small>
                    {parent ? `${parent.name} › ${category?.name}` : category?.name || "Senza categoria"}
                  </small>
                </div>
              </div>
            );
          })
        ) : (
          <div className="empty">Nessuna spesa pianificata attiva.</div>
        )}
      </article>
    </section>
  );
}

function BudgetSection({
  budgets,
  categories,
  transactions,
  refresh,
}: {
  budgets: MoneyBudget[];
  categories: MoneyCategory[];
  transactions: Transaction[];
  refresh: () => Promise<void>;
}) {
  const [editor, setEditor] = useState<MoneyBudget | "new" | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);
  const today = toIsoDate(new Date());
  const details = budgets.map((item) => {
    const category = categories.find((c) => c.id === item.categoryId);
    const categoryIds = new Set([
      item.categoryId,
      ...categories
        .filter((child) => child.parentId === item.categoryId)
        .map((child) => child.id),
    ]);
    const bounds = budgetBounds(item, today);
    const spent = netBudgetSpend(
      transactions,
      categoryIds,
      bounds.start,
      bounds.end,
    );
    return {
      item,
      category,
      spent,
      bounds,
      expired: budgetIsExpired(item, today),
      applicable: budgetIsApplicable(item, today),
    };
  });
  const activeDetails = details.filter((item) => item.applicable);
  const total = activeDetails.reduce((sum, item) => sum + item.item.amount, 0);
  const spent = activeDetails.reduce((sum, item) => sum + item.spent, 0);
  const remove = async (id: string) => {
    if (!window.confirm("Eliminare questo budget?")) return;
    const { error } = await getSupabaseBrowserClient()
      .from("budgets")
      .delete()
      .eq("id", id);
    if (error) {
      alert(error.message);
      return;
    }
    await refresh();
  };
  const toggle = async (item: MoneyBudget) => {
    const expired = budgetIsExpired(item, today);
    const activating = !item.active || expired;
    const payload: Record<string, unknown> = { active: activating };
    if (activating && expired && item.periodType === "days") {
      const days = Math.max(1, item.durationDays || 1);
      const end = new Date(`${today}T12:00:00`);
      end.setDate(end.getDate() + days - 1);
      payload.starts_at = today;
      payload.expires_at = toIsoDate(end);
    }
    const supabase = getSupabaseBrowserClient();
    if (activating) {
      const { error: pauseError } = await supabase
        .from("budgets")
        .update({ active: false })
        .eq("category_id", item.categoryId)
        .neq("id", item.id);
      if (pauseError) return alert(pauseError.message);
    }
    const { error } = await supabase
      .from("budgets")
      .update(payload)
      .eq("id", item.id);
    if (error) return alert(error.message);
    await refresh();
  };
  const selected = details.find((detail) => detail.item.id === detailId);
  if (selected) {
    const categoryIds = new Set([
      selected.item.categoryId,
      ...categories
        .filter((child) => child.parentId === selected.item.categoryId)
        .map((child) => child.id),
    ]);
    const periodRows = transactions.filter(
      (transaction) =>
        isEffectiveTransaction(transaction) &&
        Boolean(
          transaction.dateISO &&
          transaction.dateISO >= selected.bounds.start &&
          transaction.dateISO <= selected.bounds.end,
        ),
    );
    const expenseRows = periodRows.filter(
      (transaction) =>
        transaction.kind === "expense" &&
        Boolean(
          transaction.categoryId && categoryIds.has(transaction.categoryId),
        ),
    );
    const expenseIds = new Set(
      expenseRows.map((transaction) => transaction.id),
    );
    const refundRows = periodRows.filter(
      (transaction) =>
        (transaction.kind === "refund" || transaction.isRefund) &&
        (Boolean(
          transaction.categoryId && categoryIds.has(transaction.categoryId),
        ) ||
          Boolean(
            transaction.refundOf && expenseIds.has(transaction.refundOf),
          )),
    );
    const rows = [...expenseRows, ...refundRows].sort((a, b) =>
      (b.dateISO || "").localeCompare(a.dateISO || ""),
    );
    return (
      <section className="section-page budget-detail-page">
        <div className="inner-page-header">
          <button onClick={() => setDetailId(null)}>
            <AppIcon name="back" />
          </button>
          <div>
            <small>
              BUDGET · {formatItalianDate(selected.bounds.start)} –{" "}
              {formatItalianDate(selected.bounds.end)}
            </small>
            <h2>{selected.category?.name || "Categoria"}</h2>
            <p>Uscite e rimborsi che compongono la spesa netta</p>
          </div>
          <button
            className="outline edit-card-button"
            onClick={() => setEditor(selected.item)}
          >
            <AppIcon name="edit" size={15} /> Modifica
          </button>
        </div>
        <div className="big-budget">
          <div>
            <small>BUDGET</small>
            <h2>{money(selected.item.amount)}</h2>
          </div>
          <div>
            <small>SPESA NETTA</small>
            <h2>{money(selected.spent)}</h2>
          </div>
          <div>
            <small>DISPONIBILE</small>
            <h2
              className={
                selected.item.amount - selected.spent >= 0 ? "positive" : ""
              }
            >
              {money(selected.item.amount - selected.spent)}
            </h2>
          </div>
        </div>
        <article className="panel month-transactions">
          {rows.length ? (
            rows.map((transaction) => (
              <TransactionRow key={transaction.id} t={transaction} />
            ))
          ) : (
            <div className="empty">
              Nessuna transazione nell’intervallo di questo budget.
            </div>
          )}
        </article>
        {editor && editor !== "new" && (
          <BudgetModal
            budget={editor}
            categories={categories}
            close={() => setEditor(null)}
            refresh={refresh}
          />
        )}
      </section>
    );
  }
  return (
    <section className="section-page">
      <div className="budget-month-row">
        <div>
          <small>BUDGET</small>
          <h2>Regole di spesa</h2>
        </div>
        <button className="outline" onClick={() => setEditor("new")}>
          ＋ Crea budget
        </button>
      </div>
      <div className="big-budget">
        <div>
          <small>BUDGET TOTALI</small>
          <h2>{money(total)}</h2>
        </div>
        <div>
          <small>SPESO</small>
          <h2>{money(spent)}</h2>
        </div>
        <div>
          <small>DISPONIBILE</small>
          <h2 className="positive">{money(total - spent)}</h2>
        </div>
      </div>
      <div className="item-grid">
        {details.length ? (
          details.map(
            ({ item, category, spent, bounds, expired, applicable }) => (
              <article
                className="item-card budget-card budget-card-clickable"
                key={item.id}
                onClick={() => setDetailId(item.id)}
              >
                <div className="item-body">
                  <small>
                    {item.periodType === "monthly"
                      ? "MENSILE · SI RINNOVA"
                      : `${item.durationDays} GIORNI · ${formatItalianDate(bounds.start)} – ${formatItalianDate(bounds.end)}`}
                  </small>
                  <h3>{category?.name || "Categoria"}</h3>
                  <span
                    className={`budget-status ${applicable ? "active" : "inactive"}`}
                  >
                    {expired
                      ? "Scaduto"
                      : item.active
                        ? "Attivo"
                        : "Disattivato"}
                  </span>
                  <div className="progress">
                    <i
                      style={{
                        width: `${Math.min(100, (spent / item.amount) * 100)}%`,
                        background: category?.color || "#7c65b5",
                      }}
                    />
                  </div>
                  <strong>
                    {money(spent)} <span>di {money(item.amount)}</span>
                  </strong>
                </div>
                <div className="budget-card-actions">
                  <button
                    onClick={(event) => {
                      event.stopPropagation();
                      void toggle(item);
                    }}
                    aria-label={
                      item.active && !expired
                        ? "Disattiva budget"
                        : "Attiva budget"
                    }
                  >
                    <AppIcon
                      name={item.active && !expired ? "pause" : "play"}
                    />
                  </button>
                  <button
                    onClick={(event) => {
                      event.stopPropagation();
                      setEditor(item);
                    }}
                    aria-label="Modifica budget"
                  >
                    <AppIcon name="edit" />
                  </button>
                  <button
                    onClick={(event) => {
                      event.stopPropagation();
                      void remove(item.id);
                    }}
                    aria-label="Elimina budget"
                  >
                    <AppIcon name="trash" />
                  </button>
                  <button
                    onClick={(event) => {
                      event.stopPropagation();
                      setDetailId(item.id);
                    }}
                    aria-label="Vedi transazioni"
                  >
                    <AppIcon name="list" />
                  </button>
                </div>
              </article>
            ),
          )
        ) : (
          <div className="empty panel">Nessun budget creato.</div>
        )}
      </div>
      {editor && (
        <BudgetModal
          budget={editor === "new" ? undefined : editor}
          categories={categories}
          close={() => setEditor(null)}
          refresh={refresh}
        />
      )}
    </section>
  );
}

function BudgetModal({
  budget,
  categories,
  close,
  refresh,
}: {
  budget?: MoneyBudget;
  categories: MoneyCategory[];
  close: () => void;
  refresh: () => Promise<void>;
}) {
  const [periodType, setPeriodType] = useState<"monthly" | "days">(
    budget?.periodType || "monthly",
  );
  const leaves = categories.filter(
    (c) =>
      c.kind === "expense" &&
      !categories.some((parent) => parent.parentId === c.id),
  );
  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const fd = new FormData(event.currentTarget);
    const {
      data: { user },
    } = await getSupabaseBrowserClient().auth.getUser();
    if (!user) return;
    const startsAt = String(fd.get("startsAt") || toIsoDate(new Date()));
    const durationDays = Math.max(1, Number(fd.get("durationDays") || 1));
    const expiration = new Date(`${startsAt}T12:00:00`);
    expiration.setDate(expiration.getDate() + durationDays - 1);
    const payload = {
      user_id: user.id,
      category_id: String(fd.get("category")),
      amount: parseItalianAmount(fd.get("amount")),
      month: `${startsAt.slice(0, 7)}-01`,
      active: budget?.active ?? true,
      period_type: periodType,
      duration_days: periodType === "days" ? durationDays : null,
      starts_at: startsAt,
      expires_at: periodType === "days" ? toIsoDate(expiration) : null,
    };
    const supabase = getSupabaseBrowserClient();
    if (payload.active) {
      let query = supabase
        .from("budgets")
        .update({ active: false })
        .eq("category_id", payload.category_id);
      if (budget) query = query.neq("id", budget.id);
      const { error: pauseError } = await query;
      if (pauseError) return alert(pauseError.message);
    }
    const { error } = budget
      ? await supabase.from("budgets").update(payload).eq("id", budget.id)
      : await supabase.from("budgets").insert(payload);
    if (error) {
      alert(error.message);
      return;
    }
    await refresh();
    close();
  };
  return (
    <div className="modal-backdrop">
      <form className="modal entity-modal" onSubmit={save}>
        <div className="modal-title">
          <div>
            <small>{budget ? "MODIFICA BUDGET" : "NUOVO BUDGET"}</small>
            <h2>{budget ? "Modifica budget" : "Crea budget"}</h2>
          </div>
        </div>
        <label>
          Categoria
          <select name="category" required defaultValue={budget?.categoryId}>
            {leaves.map((c) => {
              const parent = c.parentId
                ? categories.find((p) => p.id === c.parentId)
                : null;
              return (
                <option key={c.id} value={c.id}>
                  {parent ? `${parent.name} › ` : ""}
                  {c.name}
                </option>
              );
            })}
          </select>
        </label>
        <label>
          Ammontare
          <input
            name="amount"
            type="text"
            inputMode="decimal"
            defaultValue={amountInput(budget?.amount)}
            placeholder="0,00"
            required
          />
        </label>
        <label>
          Durata
          <select
            name="periodType"
            value={periodType}
            onChange={(event) =>
              setPeriodType(event.target.value as "monthly" | "days")
            }
          >
            <option value="monthly">Mensile, senza scadenza</option>
            <option value="days">Per un numero di giorni</option>
          </select>
        </label>
        {periodType === "days" && (
          <div className="budget-duration-fields">
            <label>
              Data di inizio
              <input
                name="startsAt"
                type="date"
                defaultValue={budget?.startsAt || toIsoDate(new Date())}
                required
              />
            </label>
            <label>
              Numero di giorni
              <input
                name="durationDays"
                type="number"
                min="1"
                inputMode="numeric"
                defaultValue={budget?.durationDays || 30}
                required
              />
            </label>
          </div>
        )}
        <div className="modal-actions">
          <button type="button" className="cancel" onClick={close}>
            Annulla
          </button>
          <button className="save-action transfer">
            {budget ? "Salva modifiche" : "Salva"}
          </button>
        </div>
      </form>
    </div>
  );
}

function ReportSection({
  transactions,
  accounts,
  categories,
  recurrences,
  primaryCurrency,
}: {
  transactions: Transaction[];
  accounts: MoneyAccount[];
  categories: MoneyCategory[];
  recurrences: MoneyRecurrence[];
  primaryCurrency: string;
}) {
  const [view, setView] = useState<"overview" | "future">("overview");
  const converted = (amount: number, accountId?: string) =>
    Math.abs(amount) /
    Math.max(
      accounts.find((account) => account.id === accountId)?.exchangeRate || 1,
      0.00000001,
    );
  const effective = transactions.filter(isEffectiveTransaction);
  const monthKeys = Array.from({ length: 6 }, (_, index) => {
    const date = new Date();
    date.setDate(1);
    date.setMonth(date.getMonth() - 5 + index);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
  });
  const monthly = monthKeys.map((key) => {
    const rows = effective.filter((item) => item.dateISO?.startsWith(key));
    return {
      key,
      label: monthLabel(key).split(" ")[0].slice(0, 3),
      income: rows
        .filter((item) => item.kind === "income" || item.kind === "refund")
        .reduce((sum, item) => sum + converted(item.amount, item.accountId), 0),
      expense: rows
        .filter((item) => item.kind === "expense")
        .reduce((sum, item) => sum + converted(item.amount, item.accountId), 0),
    };
  });
  const maximum = Math.max(
    1,
    ...monthly.flatMap((item) => [item.income, item.expense]),
  );
  const currentMonth = monthKeys.at(-1)!;
  const currentExpenses = effective.filter(
    (item) => item.kind === "expense" && item.dateISO?.startsWith(currentMonth),
  );
  const categoryTotals = Array.from(
    currentExpenses
      .reduce((map, item) => {
        const category = categories.find(
          (value) => value.id === item.categoryId,
        );
        const root = category?.parentId
          ? categories.find((value) => value.id === category.parentId)
          : category;
        const name = root?.name || "Senza categoria";
        map.set(
          name,
          (map.get(name) || 0) + converted(item.amount, item.accountId),
        );
        return map;
      }, new Map<string, number>())
      .entries(),
  ).sort((a, b) => b[1] - a[1]);
  const futureLimit = new Date();
  futureLimit.setMonth(futureLimit.getMonth() + 12);
  const futureLimitIso = toIsoDate(futureLimit);
  const today = toIsoDate(new Date());
  const futureRows = recurrences
    .filter((item) => item.active)
    .flatMap((recurrence) => {
      const rows: {
        date: string;
        name: string;
        kind: string;
        amount: number;
        accountId: string | null;
      }[] = [];
      let cursor = recurrence.nextDate;
      let count = recurrence.occurrenceCount;
      while (cursor <= futureLimitIso && rows.length < 370) {
        if (cursor >= today)
          rows.push({
            date: cursor,
            name:
              categories.find(
                (category) => category.id === recurrence.categoryId,
              )?.name ||
              recurrence.notes ||
              "Pianificata",
            kind: recurrence.kind,
            amount: converted(
              recurrence.amount,
              recurrence.accountId || undefined,
            ),
            accountId: recurrence.accountId,
          });
        count++;
        if (
          recurrence.occurrenceLimit !== null &&
          count >= recurrence.occurrenceLimit
        )
          break;
        const next = nextRecurrenceDate({ ...recurrence, nextDate: cursor });
        if (
          next === cursor ||
          (recurrence.endDate && next > recurrence.endDate)
        )
          break;
        cursor = next;
      }
      return rows;
    })
    .sort((a, b) => a.date.localeCompare(b.date));
  const futureMonths = Array.from({ length: 12 }, (_, index) => {
    const date = new Date();
    date.setDate(1);
    date.setMonth(date.getMonth() + index);
    const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
    const rows = futureRows.filter((item) => item.date.startsWith(key));
    const income = rows
      .filter((item) => item.kind === "income")
      .reduce((sum, item) => sum + item.amount, 0);
    const expense = rows
      .filter((item) => item.kind === "expense")
      .reduce((sum, item) => sum + item.amount, 0);
    return {
      key,
      label: monthLabel(key),
      income,
      expense,
      balance: income - expense,
    };
  });
  const exportReport = () => {
    const content = {
      generatedAt: new Date().toISOString(),
      currency: primaryCurrency,
      monthly,
      future: futureMonths,
      futureTransactions: futureRows,
    };
    const blob = new Blob([JSON.stringify(content, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `Money_Elite_report_${toIsoDate(new Date())}.json`;
    link.click();
    URL.revokeObjectURL(url);
  };
  return (
    <section className="section-page report-real">
      <div className="section-toolbar">
        <div className="report-tabs">
          <button
            className={view === "overview" ? "active" : ""}
            onClick={() => setView("overview")}
          >
            Analisi
          </button>
          <button
            className={view === "future" ? "active" : ""}
            onClick={() => setView("future")}
          >
            Futuro
          </button>
        </div>
        <button className="outline" onClick={exportReport}>
          ↓ Esporta report
        </button>
      </div>
      {view === "overview" ? (
        <div className="report-grid">
          <article className="panel report-chart">
            <div className="panel-title">
              <div>
                <h3>Entrate e uscite</h3>
                <p>Ultimi 6 mesi · {primaryCurrency}</p>
              </div>
            </div>
            <div className="bars">
              {monthly.map((item) => (
                <div key={item.key}>
                  <i
                    className="report-income"
                    style={{ height: `${(item.income / maximum) * 100}%` }}
                  />
                  <i
                    className="report-expense"
                    style={{ height: `${(item.expense / maximum) * 100}%` }}
                  />
                  <span>{item.label}</span>
                </div>
              ))}
            </div>
            <div className="report-legend">
              <span>● Entrate</span>
              <span>● Uscite</span>
            </div>
          </article>
          <article className="panel category-report">
            <h3>Uscite per categoria</h3>
            <p className="report-period">{monthLabel(currentMonth)}</p>
            <div className="report-category-list">
              {categoryTotals.map(([name, value]) => (
                <div key={name}>
                  <span>{name}</span>
                  <b>{accountMoney(value, primaryCurrency)}</b>
                </div>
              ))}
              {!categoryTotals.length && (
                <div className="empty">Nessuna uscita nel mese.</div>
              )}
            </div>
          </article>
        </div>
      ) : (
        <>
          <article className="panel future-summary">
            <div>
              <small>PREVISIONE 12 MESI</small>
              <h3>{futureRows.length} movimenti pianificati</h3>
            </div>
            <div>
              <span>Entrate previste</span>
              <b className="positive">
                {accountMoney(
                  futureMonths.reduce((sum, item) => sum + item.income, 0),
                  primaryCurrency,
                )}
              </b>
            </div>
            <div>
              <span>Uscite previste</span>
              <b>
                {accountMoney(
                  -futureMonths.reduce((sum, item) => sum + item.expense, 0),
                  primaryCurrency,
                )}
              </b>
            </div>
          </article>
          <article className="panel future-table">
            <div className="future-row future-head">
              <b>Mese</b>
              <b>Entrate</b>
              <b>Uscite</b>
              <b>Saldo</b>
            </div>
            {futureMonths.map((item) => (
              <div className="future-row" key={item.key}>
                <b>{item.label}</b>
                <span className="positive">
                  {accountMoney(item.income, primaryCurrency)}
                </span>
                <span>{accountMoney(-item.expense, primaryCurrency)}</span>
                <strong className={item.balance >= 0 ? "positive" : ""}>
                  {accountMoney(item.balance, primaryCurrency)}
                </strong>
              </div>
            ))}
          </article>
        </>
      )}
    </section>
  );
}

function ReportSectionInteractive({
  transactions,
  accounts,
  categories,
  recurrences,
  primaryCurrency,
}: {
  transactions: Transaction[];
  accounts: MoneyAccount[];
  categories: MoneyCategory[];
  recurrences: MoneyRecurrence[];
  primaryCurrency: string;
}) {
  const [view, setView] = useState<"analysis" | "category" | "future">(
    "analysis",
  );
  const [period, setPeriod] = useState<1 | 3 | 6 | 12>(6);
  const [movement, setMovement] = useState<"all" | "income" | "expense">("all");
  const [reportCategoryId, setReportCategoryId] = useState("");
  const [reportCategoryOpen, setReportCategoryOpen] = useState(false);
  const [reportCategoryExpanded, setReportCategoryExpanded] = useState<
    string | null
  >(null);
  const [showCategoryTransactions, setShowCategoryTransactions] =
    useState(false);
  const converted = (amount: number, accountId?: string | null) =>
    Math.abs(amount) /
    Math.max(
      accounts.find((account) => account.id === accountId)?.exchangeRate || 1,
      0.00000001,
    );
  const effective = transactions.filter(isEffectiveTransaction);
  const monthKeys = Array.from({ length: period }, (_, index) => {
    const date = new Date();
    date.setDate(1);
    date.setMonth(date.getMonth() - (period - 1) + index);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
  });
  const monthly = monthKeys.map((key) => {
    const rows = effective.filter((item) => item.dateISO?.startsWith(key));
    const income = rows
      .filter((item) => item.kind === "income" || item.kind === "refund")
      .reduce((sum, item) => sum + converted(item.amount, item.accountId), 0);
    const expense = rows
      .filter((item) => item.kind === "expense")
      .reduce((sum, item) => sum + converted(item.amount, item.accountId), 0);
    return {
      key,
      label: monthLabel(key),
      income,
      expense,
      balance: income - expense,
    };
  });
  const filteredRows = effective.filter(
    (item) =>
      monthKeys.some((key) => item.dateISO?.startsWith(key)) &&
      (movement === "all" ||
        (movement === "income" &&
          (item.kind === "income" || item.kind === "refund")) ||
        (movement === "expense" && item.kind === "expense")),
  );
  const totalIncome = monthly.reduce((sum, item) => sum + item.income, 0);
  const totalExpense = monthly.reduce((sum, item) => sum + item.expense, 0);
  const totalBalance = totalIncome - totalExpense;
  const chartMaximum = Math.max(
    1,
    ...monthly.flatMap((item) =>
      movement === "income"
        ? [item.income]
        : movement === "expense"
          ? [item.expense]
          : [item.income, item.expense],
    ),
  );
  const categorySource =
    movement === "income"
      ? filteredRows.filter(
          (item) => item.kind === "income" || item.kind === "refund",
        )
      : filteredRows.filter((item) => item.kind === "expense");
  const categoryRows = Array.from(
    categorySource
      .reduce((map, item) => {
        const category = categories.find(
          (value) => value.id === item.categoryId,
        );
        const root = category?.parentId
          ? categories.find((value) => value.id === category.parentId)
          : category;
        const name = root?.name || "Senza categoria";
        const value = converted(item.amount, item.accountId);
        map.set(name, (map.get(name) || 0) + value);
        return map;
      }, new Map<string, number>())
      .entries(),
  ).sort((a, b) => b[1] - a[1]);
  const reportCategory =
    categories.find((category) => category.id === reportCategoryId) || null;
  const reportCategoryChildren =
    reportCategory && !reportCategory.parentId
      ? categories
          .filter((category) => category.parentId === reportCategory.id)
          .map((category) => category.id)
      : [];
  const categoryMatches = (transaction: Transaction) =>
    Boolean(
      reportCategory &&
      (transaction.categoryId === reportCategory.id ||
        reportCategoryChildren.includes(transaction.categoryId || "")),
    );
  const categoryPeriodRows = effective.filter(
    (item) =>
      monthKeys.some((key) => item.dateISO?.startsWith(key)) &&
      categoryMatches(item),
  );
  const categoryMovementRows = categoryPeriodRows.filter(
    (item) =>
      movement === "all" ||
      (movement === "income" &&
        (item.kind === "income" || item.kind === "refund")) ||
      (movement === "expense" && item.kind === "expense"),
  );
  const categoryIncome = categoryPeriodRows
    .filter((item) => item.kind === "income" || item.kind === "refund")
    .reduce((sum, item) => sum + converted(item.amount, item.accountId), 0);
  const categoryExpense = categoryPeriodRows
    .filter((item) => item.kind === "expense")
    .reduce((sum, item) => sum + converted(item.amount, item.accountId), 0);
  const categoryBalance = categoryIncome - categoryExpense;
  const categoryMonthly = monthKeys.map((key) => {
    const rows = categoryPeriodRows.filter((item) =>
      item.dateISO?.startsWith(key),
    );
    return {
      key,
      label: monthLabel(key),
      income: rows
        .filter((item) => item.kind === "income" || item.kind === "refund")
        .reduce((sum, item) => sum + converted(item.amount, item.accountId), 0),
      expense: rows
        .filter((item) => item.kind === "expense")
        .reduce((sum, item) => sum + converted(item.amount, item.accountId), 0),
    };
  });
  const categoryChartMaximum = Math.max(
    1,
    ...categoryMonthly.flatMap((item) =>
      movement === "income"
        ? [item.income]
        : movement === "expense"
          ? [item.expense]
          : [item.income, item.expense],
    ),
  );
  const reportCategoryRoots = categories
    .filter((category) => !category.parentId)
    .sort(
      (a, b) =>
        a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name, "it"),
    );
  const currentWealth = accounts
    .filter(
      (account) => !account.archived && !account.hidden && !account.isContainer,
    )
    .reduce(
      (sum, account) =>
        sum + account.balance / Math.max(account.exchangeRate || 1, 0.00000001),
      0,
    );
  const futureLimit = new Date();
  futureLimit.setMonth(futureLimit.getMonth() + 12);
  const futureLimitIso = toIsoDate(futureLimit);
  const today = toIsoDate(new Date());
  const futureTransactions = recurrences
    .filter((item) => item.active)
    .flatMap((recurrence) => {
      const rows: {
        date: string;
        name: string;
        kind: MoneyRecurrence["kind"];
        amount: number;
      }[] = [];
      let cursor = recurrence.nextDate;
      let count = recurrence.occurrenceCount;
      while (cursor <= futureLimitIso && rows.length < 370) {
        if (cursor >= today)
          rows.push({
            date: cursor,
            name:
              categories.find(
                (category) => category.id === recurrence.categoryId,
              )?.name ||
              recurrence.notes ||
              "Pianificata",
            kind: recurrence.kind,
            amount: converted(recurrence.amount, recurrence.accountId),
          });
        count++;
        if (
          recurrence.occurrenceLimit !== null &&
          count >= recurrence.occurrenceLimit
        )
          break;
        const next = nextRecurrenceDate({ ...recurrence, nextDate: cursor });
        if (
          next === cursor ||
          Boolean(recurrence.endDate && next > recurrence.endDate)
        )
          break;
        cursor = next;
      }
      return rows;
    });
  let projectedWealth = currentWealth;
  const futureMonths = Array.from({ length: 12 }, (_, index) => {
    const date = new Date();
    date.setDate(1);
    date.setMonth(date.getMonth() + index);
    const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
    const rows = futureTransactions.filter((item) => item.date.startsWith(key));
    const income = rows
      .filter((item) => item.kind === "income")
      .reduce((sum, item) => sum + item.amount, 0);
    const expense = rows
      .filter((item) => item.kind === "expense")
      .reduce((sum, item) => sum + item.amount, 0);
    projectedWealth += income - expense;
    return {
      key,
      label: new Intl.DateTimeFormat("it-IT", { month: "short" })
        .format(date)
        .replace(".", ""),
      income,
      expense,
      balance: income - expense,
      wealth: projectedWealth,
    };
  });
  const wealthValues = [
    currentWealth,
    ...futureMonths.map((item) => item.wealth),
  ];
  const wealthMin = Math.min(...wealthValues);
  const wealthMax = Math.max(...wealthValues);
  const wealthRange = Math.max(wealthMax - wealthMin, 1);
  const wealthPoints = wealthValues
    .map(
      (value, index) =>
        `${(index / (wealthValues.length - 1)) * 100},${36 - ((value - wealthMin) / wealthRange) * 30}`,
    )
    .join(" ");
  return (
    <section className="section-page report-explorer">
      <div className="report-main-switch report-three-switch">
        <button
          className={view === "analysis" ? "active" : ""}
          onClick={() => setView("analysis")}
        >
          Analisi
        </button>
        <button
          className={view === "category" ? "active" : ""}
          onClick={() => setView("category")}
        >
          Per categoria
        </button>
        <button
          className={view === "future" ? "active" : ""}
          onClick={() => setView("future")}
        >
          Futuro
        </button>
      </div>
      {view === "analysis" ? (
        <>
          <div className="report-controls panel">
            <label>
              Periodo
              <select
                value={period}
                onChange={(event) =>
                  setPeriod(Number(event.target.value) as 1 | 3 | 6 | 12)
                }
              >
                <option value="1">Questo mese</option>
                <option value="3">Ultimi 3 mesi</option>
                <option value="6">Ultimi 6 mesi</option>
                <option value="12">Ultimi 12 mesi</option>
              </select>
            </label>
            <div className="movement-filter">
              <button
                className={movement === "all" ? "active" : ""}
                onClick={() => setMovement("all")}
              >
                Tutto
              </button>
              <button
                className={movement === "income" ? "active" : ""}
                onClick={() => setMovement("income")}
              >
                Entrate
              </button>
              <button
                className={movement === "expense" ? "active" : ""}
                onClick={() => setMovement("expense")}
              >
                Uscite
              </button>
            </div>
          </div>
          <div className="report-kpis">
            <article>
              <span>Entrate</span>
              <b className="positive">
                {accountMoney(totalIncome, primaryCurrency)}
              </b>
            </article>
            <article>
              <span>Uscite</span>
              <b>{accountMoney(-totalExpense, primaryCurrency)}</b>
            </article>
            <article>
              <span>Risultato</span>
              <b className={totalBalance >= 0 ? "positive" : ""}>
                {accountMoney(totalBalance, primaryCurrency)}
              </b>
            </article>
            <article>
              <span>Media mensile</span>
              <b>
                {accountMoney(
                  (movement === "income"
                    ? totalIncome
                    : movement === "expense"
                      ? totalExpense
                      : Math.abs(totalBalance)) / period,
                  primaryCurrency,
                )}
              </b>
            </article>
          </div>
          <div className="report-grid">
            <article className="panel report-chart">
              <div className="panel-title">
                <div>
                  <h3>Andamento mensile</h3>
                  <p>
                    {movement === "all"
                      ? "Entrate e uscite"
                      : movement === "income"
                        ? "Solo entrate"
                        : "Solo uscite"}
                  </p>
                </div>
              </div>
              <div className="bars interactive-bars">
                {monthly.map((item) => (
                  <div key={item.key}>
                    {movement !== "expense" && (
                      <i
                        className="report-income"
                        title={accountMoney(item.income, primaryCurrency)}
                        style={{
                          height: `${(item.income / chartMaximum) * 100}%`,
                        }}
                      />
                    )}
                    {movement !== "income" && (
                      <i
                        className="report-expense"
                        title={accountMoney(item.expense, primaryCurrency)}
                        style={{
                          height: `${(item.expense / chartMaximum) * 100}%`,
                        }}
                      />
                    )}
                    <span>{item.label.slice(0, 3)}</span>
                  </div>
                ))}
              </div>
            </article>
            <article className="panel category-report">
              <h3>
                {movement === "income" ? "Entrate" : "Uscite"} per categoria
              </h3>
              <div className="report-category-list">
                {categoryRows.slice(0, 10).map(([name, value]) => (
                  <div key={name}>
                    <span>{name}</span>
                    <b>{accountMoney(value, primaryCurrency)}</b>
                  </div>
                ))}
                {!categoryRows.length && (
                  <div className="empty">Nessun movimento nel periodo.</div>
                )}
              </div>
            </article>
          </div>
        </>
      ) : view === "category" ? (
        <>
          <div className="report-category-controls panel">
            <div>
              <small>CATEGORIA O SOTTOCATEGORIA</small>
              <button
                type="button"
                className="report-category-trigger"
                onClick={() => setReportCategoryOpen(true)}
              >
                {reportCategory ? (
                  (() => {
                    const visual = categoryVisual(reportCategory);
                    const parent = reportCategory.parentId
                      ? categories.find(
                          (category) => category.id === reportCategory.parentId,
                        )
                      : null;
                    return (
                      <>
                        <span
                          style={{
                            color: visual.color,
                            background: `${visual.color}18`,
                          }}
                        >
                          <AppIcon name={visual.icon} size={19} />
                        </span>
                        <b>
                          {parent ? `${parent.name} › ` : ""}
                          {reportCategory.name}
                        </b>
                        <i>⌄</i>
                      </>
                    );
                  })()
                ) : (
                  <>
                    <span>
                      <AppIcon name="category" size={19} />
                    </span>
                    <b>Seleziona categoria</b>
                    <i>⌄</i>
                  </>
                )}
              </button>
            </div>
            <label>
              Periodo
              <select
                value={period}
                onChange={(event) =>
                  setPeriod(Number(event.target.value) as 1 | 3 | 6 | 12)
                }
              >
                <option value="1">Questo mese</option>
                <option value="3">Ultimi 3 mesi</option>
                <option value="6">Ultimi 6 mesi</option>
                <option value="12">Ultimi 12 mesi</option>
              </select>
            </label>
            <div className="movement-filter">
              <button
                className={movement === "all" ? "active" : ""}
                onClick={() => setMovement("all")}
              >
                Tutto
              </button>
              <button
                className={movement === "income" ? "active" : ""}
                onClick={() => setMovement("income")}
              >
                Entrate
              </button>
              <button
                className={movement === "expense" ? "active" : ""}
                onClick={() => setMovement("expense")}
              >
                Uscite
              </button>
            </div>
          </div>
          {reportCategory ? (
            <>
              <div className="report-kpis category-report-kpis">
                <article>
                  <span>Entrate</span>
                  <b className="positive">
                    {accountMoney(categoryIncome, primaryCurrency)}
                  </b>
                </article>
                <article>
                  <span>Uscite</span>
                  <b>{accountMoney(-categoryExpense, primaryCurrency)}</b>
                </article>
                <article>
                  <span>Saldo</span>
                  <b className={categoryBalance >= 0 ? "positive" : ""}>
                    {accountMoney(categoryBalance, primaryCurrency)}
                  </b>
                </article>
                <article>
                  <span>Transazioni</span>
                  <b>{categoryMovementRows.length}</b>
                </article>
              </div>
              <article className="panel report-category-chart">
                <div className="panel-title">
                  <div>
                    <h3>Andamento di {reportCategory.name}</h3>
                    <p>
                      {period === 1 ? "Questo mese" : `Ultimi ${period} mesi`}
                    </p>
                  </div>
                  <button
                    type="button"
                    className="outline"
                    onClick={() =>
                      setShowCategoryTransactions((value) => !value)
                    }
                  >
                    {showCategoryTransactions
                      ? "Nascondi transazioni"
                      : `Vedi transazioni (${categoryMovementRows.length})`}
                  </button>
                </div>
                <div className="bars interactive-bars">
                  {categoryMonthly.map((item) => (
                    <div key={item.key}>
                      {movement !== "expense" && (
                        <i
                          className="report-income"
                          title={accountMoney(item.income, primaryCurrency)}
                          style={{
                            height: `${(item.income / categoryChartMaximum) * 100}%`,
                          }}
                        />
                      )}
                      {movement !== "income" && (
                        <i
                          className="report-expense"
                          title={accountMoney(item.expense, primaryCurrency)}
                          style={{
                            height: `${(item.expense / categoryChartMaximum) * 100}%`,
                          }}
                        />
                      )}
                      <span>{item.label.slice(0, 3)}</span>
                    </div>
                  ))}
                </div>
              </article>
              {showCategoryTransactions && (
                <article className="panel report-category-transactions">
                  <div className="panel-title">
                    <div>
                      <h3>Transazioni del periodo</h3>
                      <p>{categoryMovementRows.length} movimenti trovati</p>
                    </div>
                  </div>
                  {[...categoryMovementRows]
                    .sort((a, b) =>
                      (b.dateISO || "").localeCompare(a.dateISO || ""),
                    )
                    .map((item) => {
                      const itemCategory = categories.find(
                        (category) => category.id === item.categoryId,
                      );
                      const visual = itemCategory
                        ? categoryVisual(itemCategory)
                        : { icon: "transactions", color: "#777" };
                      const account = accounts.find(
                        (value) => value.id === item.accountId,
                      );
                      return (
                        <div className="report-transaction-row" key={item.id}>
                          <span
                            style={{
                              color: visual.color,
                              background: `${visual.color}18`,
                            }}
                          >
                            <AppIcon name={visual.icon} size={18} />
                          </span>
                          <div>
                            <b>{itemCategory?.name || item.label}</b>
                            <small>
                              {account?.name || item.account} · {item.date}
                            </small>
                            {item.notes && <small>{item.notes}</small>}
                          </div>
                          <strong
                            className={
                              item.kind === "income" || item.kind === "refund"
                                ? "positive"
                                : ""
                            }
                          >
                            {accountMoney(
                              item.amount,
                              account?.currency || primaryCurrency,
                            )}
                          </strong>
                        </div>
                      );
                    })}
                  {!categoryMovementRows.length && (
                    <div className="empty">
                      Nessuna transazione per questa categoria nel periodo.
                    </div>
                  )}
                </article>
              )}
            </>
          ) : (
            <article className="panel report-category-empty">
              <AppIcon name="category" size={28} />
              <h3>Seleziona una categoria</h3>
              <p>
                Scegli una categoria o sottocategoria dal pannello visuale per
                creare il report.
              </p>
            </article>
          )}
          {reportCategoryOpen && (
            <div
              className="modal-backdrop report-category-picker-layer"
              onMouseDown={() => setReportCategoryOpen(false)}
            >
              <div
                className="category-picker report-category-picker"
                onMouseDown={(event) => event.stopPropagation()}
              >
                <div className="category-picker-title">
                  <div>
                    <small>REPORT PER CATEGORIA</small>
                    <h3>Categoria e sottocategoria</h3>
                  </div>
                  <button
                    type="button"
                    onClick={() => setReportCategoryOpen(false)}
                  >
                    <AppIcon name="close" size={21} />
                  </button>
                </div>
                <div className="category-tree">
                  {reportCategoryRoots.map((root) => {
                    const visual = categoryVisual(root);
                    const children = categories
                      .filter((category) => category.parentId === root.id)
                      .sort((a, b) => a.name.localeCompare(b.name, "it"));
                    const expanded = reportCategoryExpanded === root.id;
                    return (
                      <div className="category-group" key={root.id}>
                        <button
                          type="button"
                          onClick={() => {
                            if (!children.length) {
                              setReportCategoryId(root.id);
                              setReportCategoryOpen(false);
                              setShowCategoryTransactions(false);
                            } else
                              setReportCategoryExpanded(
                                expanded ? null : root.id,
                              );
                          }}
                        >
                          <span
                            className="real-icon"
                            style={{
                              color: visual.color,
                              background: `${visual.color}18`,
                            }}
                          >
                            <AppIcon name={visual.icon} size={16} />
                          </span>
                          <b>{root.name}</b>
                          <small>
                            {root.kind === "income" ? "Entrata" : "Uscita"}
                          </small>
                          <i>
                            <AppIcon
                              name={
                                !children.length
                                  ? "forward"
                                  : expanded
                                    ? "up"
                                    : "down"
                              }
                              size={15}
                            />
                          </i>
                        </button>
                        {expanded && children.length > 0 && (
                          <div className="subcategory-list">
                            <button
                              type="button"
                              className="subcategory-choice report-root-choice"
                              onClick={() => {
                                setReportCategoryId(root.id);
                                setReportCategoryOpen(false);
                                setShowCategoryTransactions(false);
                              }}
                            >
                              <span
                                className="sub-symbol real-icon"
                                style={{
                                  color: visual.color,
                                  background: `${visual.color}18`,
                                }}
                              >
                                <AppIcon name={visual.icon} size={16} />
                              </span>
                              <div>
                                <b>Tutta la categoria {root.name}</b>
                              </div>
                            </button>
                            {children.map((child) => {
                              const childVisual = categoryVisual(child);
                              return (
                                <button
                                  type="button"
                                  className="subcategory-choice"
                                  key={child.id}
                                  onClick={() => {
                                    setReportCategoryId(child.id);
                                    setReportCategoryOpen(false);
                                    setShowCategoryTransactions(false);
                                  }}
                                >
                                  <span
                                    className="sub-symbol real-icon"
                                    style={{
                                      color: childVisual.color,
                                      background: `${childVisual.color}18`,
                                    }}
                                  >
                                    <AppIcon
                                      name={childVisual.icon}
                                      size={16}
                                    />
                                  </span>
                                  <div>
                                    <b>{child.name}</b>
                                  </div>
                                  <i>
                                    <AppIcon name="forward" size={14} />
                                  </i>
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </>
      ) : (
        <>
          <div className="future-kpis report-kpis">
            <article>
              <span>Patrimonio attuale</span>
              <b>{accountMoney(currentWealth, primaryCurrency)}</b>
            </article>
            <article>
              <span>Patrimonio tra 12 mesi</span>
              <b className={projectedWealth >= currentWealth ? "positive" : ""}>
                {accountMoney(projectedWealth, primaryCurrency)}
              </b>
            </article>
            <article>
              <span>Variazione prevista</span>
              <b
                className={
                  projectedWealth - currentWealth >= 0 ? "positive" : ""
                }
              >
                {accountMoney(projectedWealth - currentWealth, primaryCurrency)}
              </b>
            </article>
            <article>
              <span>Pianificate considerate</span>
              <b>{futureTransactions.length}</b>
            </article>
          </div>
          <article className="panel future-wealth-chart">
            <div className="panel-title">
              <div>
                <h3>Patrimonio futuro</h3>
                <p>
                  Proiezione dei prossimi 12 mesi basata sulle sole pianificate
                </p>
              </div>
            </div>
            <div className="future-chart-stage">
              <svg
                viewBox="0 0 100 42"
                preserveAspectRatio="none"
                aria-label="Andamento futuro del patrimonio"
              >
                <defs>
                  <linearGradient
                    id="future-wealth-fill"
                    x1="0"
                    y1="0"
                    x2="0"
                    y2="1"
                  >
                    <stop offset="0%" stopColor="#0787f5" stopOpacity=".36" />
                    <stop offset="100%" stopColor="#0787f5" stopOpacity=".04" />
                  </linearGradient>
                </defs>
                <polygon
                  points={`0,42 ${wealthPoints} 100,42`}
                  fill="url(#future-wealth-fill)"
                />
                <polyline
                  points={wealthPoints}
                  fill="none"
                  stroke="#0787f5"
                  strokeWidth="2.6"
                  vectorEffect="non-scaling-stroke"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              <div className="future-chart-labels">
                <span>Oggi</span>
                {futureMonths.map((item) => (
                  <span key={item.key}>{item.label}</span>
                ))}
              </div>
            </div>
          </article>
          <article className="panel future-table">
            <div className="future-row future-head">
              <b>Mese</b>
              <b>Entrate</b>
              <b>Uscite</b>
              <b>Patrimonio</b>
            </div>
            {futureMonths.map((item) => (
              <div className="future-row" key={item.key}>
                <b>{monthLabel(item.key)}</b>
                <span className="positive">
                  {accountMoney(item.income, primaryCurrency)}
                </span>
                <span>{accountMoney(-item.expense, primaryCurrency)}</span>
                <strong
                  className={item.wealth >= currentWealth ? "positive" : ""}
                >
                  {accountMoney(item.wealth, primaryCurrency)}
                </strong>
              </div>
            ))}
          </article>
        </>
      )}
    </section>
  );
}

function InformationSection() {
  return (
    <section className="section-page information-page">
      <div className="information-hero">
        <img src={assetPath("/money-elite-icon.png")} alt="Money Elite" />
        <div>
          <small>VERSIONE ATTUALE</small>
          <h2>Money Elite versione 14.5</h2>
          <p>
            Gestione personale di conti, transazioni, pianificate, abbonamenti,
            finanziamenti, carte e budget.
          </p>
        </div>
      </div>
      <div className="information-grid">
        <article className="panel">
          <AppIcon name="check" />
          <div>
            <h3>Dati protetti</h3>
            <p>
              I dati personali sono separati per utente e sincronizzati tramite
              Supabase.
            </p>
          </div>
        </article>
        <article className="panel">
          <AppIcon name="cloud" />
          <div>
            <h3>Sincronizzazione</h3>
            <p>
              L'app aggiorna automaticamente movimenti, conti, ricorrenze e
              modelli tra i dispositivi.
            </p>
          </div>
        </article>
        <article className="panel">
          <AppIcon name="technology" />
          <div>
            <h3>Compatibilità</h3>
            <p>
              Interfaccia ottimizzata per iPhone, desktop e installazione come
              web app.
            </p>
          </div>
        </article>
        <article className="panel">
          <AppIcon name="info" />
          <div>
            <h3>Note sulla versione</h3>
            <p>
              Riassunto completo della pianificazione e consultazione dei
              movimenti collegati alle rate condominiali.
            </p>
          </div>
        </article>
        <article className="panel copyright-card">
          <AppIcon name="info" />
          <div>
            <h3>Copyright</h3>
            <p>© 2026 Marco D'Agostino. Tutti i diritti riservati.</p>
          </div>
        </article>
      </div>
    </section>
  );
}

type PensionFundEntry = {
  id: string;
  competenceMonth: string;
  tfrAmount: number;
  personalContribution: number;
  employerContribution: number;
  destination: "fund" | "company";
  status: "pending" | "paid";
  paidAt: string | null;
  paidAmount: number | null;
  notes: string;
};

type PensionFundManualPayment = {
  id: string;
  paidAt: string;
  amount: number;
  notes: string;
};
type PensionFundCompanyTransfer = PensionFundManualPayment;
type PensionFundCompanyTfr = {
  initialAmount: number;
  currentBalance: number;
};

function PensionFundSection() {
  const [entries, setEntries] = useState<PensionFundEntry[]>([]);
  const [manualPayments, setManualPayments] = useState<
    PensionFundManualPayment[]
  >([]);
  const [companyTransfers, setCompanyTransfers] = useState<
    PensionFundCompanyTransfer[]
  >([]);
  const [companyTfr, setCompanyTfr] = useState<PensionFundCompanyTfr | null>(
    null,
  );
  const [busy, setBusy] = useState(true);
  const [editing, setEditing] = useState<PensionFundEntry | "new" | null>(null);
  const [entryDestination, setEntryDestination] = useState<"fund" | "company">(
    "fund",
  );
  const [confirming, setConfirming] = useState<PensionFundEntry | null>(null);
  const [addingPayment, setAddingPayment] = useState(false);
  const [editingCompanyTfr, setEditingCompanyTfr] = useState(false);
  const [paymentMode, setPaymentMode] = useState<
    "months" | "manual" | "company"
  >("months");
  const [selectedPendingIds, setSelectedPendingIds] = useState<string[]>([]);
  const [working, setWorking] = useState(false);
  const load = async () => {
    setBusy(true);
    const supabase = getSupabaseBrowserClient();
    const [
      { data: entryRows, error: entryError },
      { data: paymentRows, error: paymentError },
      { data: companyRows, error: companyError },
      { data: transferRows, error: transferError },
    ] = await Promise.all([
      supabase
        .from("pension_fund_entries")
        .select("*")
        .order("competence_month", { ascending: false }),
      supabase
        .from("pension_fund_manual_payments")
        .select("*")
        .order("paid_at", { ascending: false }),
      supabase.from("pension_fund_company_tfr").select("*").maybeSingle(),
      supabase
        .from("pension_fund_company_transfers")
        .select("*")
        .order("paid_at", { ascending: false }),
    ]);
    if (entryError || paymentError || companyError || transferError) {
      alert(
        entryError?.message ||
          paymentError?.message ||
          companyError?.message ||
          transferError?.message ||
          "Impossibile caricare il fondo pensione.",
      );
      setBusy(false);
      return;
    }
    setEntries(
      (entryRows || []).map((row) => ({
        id: row.id,
        competenceMonth: String(row.competence_month).slice(0, 7),
        tfrAmount: Number(row.tfr_amount),
        personalContribution: Number(row.personal_contribution || 0),
        employerContribution: Number(row.employer_contribution || 0),
        destination: row.destination === "company" ? "company" : "fund",
        status: row.status,
        paidAt: row.paid_at,
        paidAmount: row.paid_amount == null ? null : Number(row.paid_amount),
        notes: row.notes || "",
      })),
    );
    setManualPayments(
      (paymentRows || []).map((row) => ({
        id: row.id,
        paidAt: row.paid_at,
        amount: Number(row.amount),
        notes: row.notes || "",
      })),
    );
    setCompanyTfr(
      companyRows
        ? {
            initialAmount: Number(companyRows.initial_amount),
            currentBalance: Number(companyRows.current_balance),
          }
        : null,
    );
    setCompanyTransfers(
      (transferRows || []).map((row) => ({
        id: row.id,
        paidAt: row.paid_at,
        amount: Number(row.amount),
        notes: row.notes || "",
      })),
    );
    setBusy(false);
  };
  useEffect(() => {
    void load();
  }, []);
  const expected = (item: PensionFundEntry) =>
    item.tfrAmount + item.personalContribution + item.employerContribution;
  const totalMatured =
    entries
      .filter((item) => item.destination === "fund")
      .reduce((sum, item) => sum + expected(item), 0) +
    companyTransfers.reduce((sum, item) => sum + item.amount, 0);
  const totalPaid =
    entries
      .filter((item) => item.destination === "fund" && item.status === "paid")
      .reduce((sum, item) => sum + (item.paidAmount ?? expected(item)), 0) +
    manualPayments.reduce((sum, item) => sum + item.amount, 0) +
    companyTransfers.reduce((sum, item) => sum + item.amount, 0);
  const totalPending = entries
    .filter((item) => item.destination === "fund" && item.status === "pending")
    .reduce((sum, item) => sum + expected(item), 0);
  const monthLabel = (value: string) =>
    new Intl.DateTimeFormat("it-IT", { month: "long", year: "numeric" }).format(
      new Date(`${value}-01T12:00:00`),
    );
  const saveEntry = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!editing) return;
    setWorking(true);
    const fd = new FormData(event.currentTarget);
    const supabase = getSupabaseBrowserClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return;
    const payload = {
      user_id: user.id,
      competence_month: `${String(fd.get("month"))}-01`,
      tfr_amount: Math.abs(parseItalianAmount(fd.get("tfr"))),
      personal_contribution: Math.abs(parseItalianAmount(fd.get("personal"))),
      employer_contribution: Math.abs(parseItalianAmount(fd.get("employer"))),
      destination: String(fd.get("destination")),
      notes: String(fd.get("notes") || "").trim() || null,
      ...(editing !== "new" && editing.destination !== entryDestination
        ? { status: "pending", paid_at: null, paid_amount: null }
        : {}),
    };
    const result =
      editing === "new"
        ? await supabase.from("pension_fund_entries").insert(payload)
        : await supabase
            .from("pension_fund_entries")
            .update(payload)
            .eq("id", editing.id);
    setWorking(false);
    if (result.error) return alert(result.error.message);
    setEditing(null);
    await load();
  };
  const confirmPayment = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!confirming) return;
    const fd = new FormData(event.currentTarget);
    const { error } = await getSupabaseBrowserClient()
      .from("pension_fund_entries")
      .update({
        status: "paid",
        paid_at: String(fd.get("paidAt")),
        paid_amount: Math.abs(parseItalianAmount(fd.get("paidAmount"))),
      })
      .eq("id", confirming.id);
    if (error) return alert(error.message);
    setConfirming(null);
    await load();
  };
  const undoPayment = async (item: PensionFundEntry) => {
    if (!window.confirm("Rendere nuovamente questa mensilità non incassata?"))
      return;
    const { error } = await getSupabaseBrowserClient()
      .from("pension_fund_entries")
      .update({ status: "pending", paid_at: null, paid_amount: null })
      .eq("id", item.id);
    if (error) alert(error.message);
    else await load();
  };
  const saveCompanyTfr = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const fd = new FormData(event.currentTarget);
    const amount = Math.abs(parseItalianAmount(fd.get("companyTfr")));
    const supabase = getSupabaseBrowserClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return;
    const { error } = companyTfr
      ? await supabase
          .from("pension_fund_company_tfr")
          .update({
            current_balance: amount,
            updated_at: new Date().toISOString(),
          })
          .eq("user_id", user.id)
      : await supabase.from("pension_fund_company_tfr").insert({
          user_id: user.id,
          initial_amount: amount,
          current_balance: amount,
        });
    if (error) return alert(error.message);
    setEditingCompanyTfr(false);
    await load();
  };
  const addPayment = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const fd = new FormData(event.currentTarget);
    const paidAt = String(fd.get("paidAt"));
    const supabase = getSupabaseBrowserClient();
    if (paymentMode === "months") {
      if (!selectedPendingIds.length) return;
      const selected = entries.filter(
        (item) =>
          selectedPendingIds.includes(item.id) && item.destination === "fund",
      );
      const results = await Promise.all(
        selected.map((item) =>
          supabase
            .from("pension_fund_entries")
            .update({
              status: "paid",
              paid_at: paidAt,
              paid_amount: expected(item),
            })
            .eq("id", item.id),
        ),
      );
      const error = results.find((result) => result.error)?.error;
      if (error) return alert(error.message);
    } else if (paymentMode === "manual") {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) return;
      const { error } = await supabase
        .from("pension_fund_manual_payments")
        .insert({
          user_id: user.id,
          paid_at: paidAt,
          amount: Math.abs(parseItalianAmount(fd.get("amount"))),
          notes: String(fd.get("notes") || "").trim() || null,
        });
      if (error) return alert(error.message);
    } else {
      const amount = Math.abs(parseItalianAmount(fd.get("amount")));
      if (!amount || amount > (companyTfr?.currentBalance || 0)) {
        return alert("L’importo supera il TFR ancora disponibile in azienda.");
      }
      const { error } = await supabase.rpc("transfer_company_tfr", {
        transfer_amount: amount,
        transfer_date: paidAt,
        transfer_notes: String(fd.get("notes") || "").trim() || null,
      });
      if (error) return alert(error.message);
    }
    setAddingPayment(false);
    setSelectedPendingIds([]);
    await load();
  };
  const removeEntry = async (item: PensionFundEntry) => {
    if (
      !window.confirm(
        `Eliminare la mensilità di ${monthLabel(item.competenceMonth)}?`,
      )
    )
      return;
    const { error } = await getSupabaseBrowserClient()
      .from("pension_fund_entries")
      .delete()
      .eq("id", item.id);
    if (error) alert(error.message);
    else await load();
  };
  return (
    <section className="section-page pension-page">
      <div className="pension-summary">
        <div className="company-tfr-summary">
          <small>TFR MATURATO IN AZIENDA</small>
          <strong>{money(companyTfr?.currentBalance || 0)}</strong>
          <span>Non incluso nel fondo pensione</span>
          <button
            className="outline"
            onClick={() => setEditingCompanyTfr(true)}
          >
            {companyTfr ? "Modifica indicazione" : "Inserisci importo"}
          </button>
        </div>
        <div>
          <small>MATURATO NEL FONDO</small>
          <strong>{money(totalMatured)}</strong>
          <span>Compresi i trasferimenti dall’azienda</span>
        </div>
        <div className="pending">
          <small>ANCORA DA INCASSARE</small>
          <strong>{money(totalPending)}</strong>
        </div>
        <div className="paid">
          <small>REALMENTE INCASSATO</small>
          <strong>{money(totalPaid)}</strong>
        </div>
      </div>
      <div className="pension-toolbar">
        <button
          className="outline"
          onClick={() => {
            setPaymentMode("months");
            setAddingPayment(true);
          }}
        >
          ＋ Aggiungi versamento
        </button>
        <button
          className="primary"
          onClick={() => {
            setEntryDestination("fund");
            setEditing("new");
          }}
        >
          ＋ Nuova mensilità
        </button>
      </div>
      {!busy && <TfrHistory entries={entries} transfers={companyTransfers} />}
      <article className="panel pension-list">
        {busy ? (
          <div className="empty">Caricamento…</div>
        ) : (
          entries.map((item) => (
            <div
              className={`pension-row ${item.destination === "company" ? "company" : item.status}`}
              key={item.id}
            >
              <div className="pension-state">
                <AppIcon
                  name={
                    item.destination === "company"
                      ? "building"
                      : item.status === "paid"
                        ? "check"
                        : "clock"
                  }
                />
              </div>
              <div>
                <h3>{monthLabel(item.competenceMonth)}</h3>
                <p>
                  TFR {money(item.tfrAmount)}
                  {item.personalContribution
                    ? ` · Personale ${money(item.personalContribution)}`
                    : ""}
                  {item.employerContribution
                    ? ` · Datore ${money(item.employerContribution)}`
                    : ""}
                </p>
                {item.notes && <small>{item.notes}</small>}
              </div>
              <div className="pension-amount">
                <strong>
                  {money(
                    item.status === "paid"
                      ? (item.paidAmount ?? expected(item))
                      : expected(item),
                  )}
                </strong>
                <span>
                  {item.destination === "company"
                    ? "Accantonato in azienda"
                    : item.status === "paid"
                      ? `Incassato${item.paidAt ? ` il ${formatItalianDate(item.paidAt)}` : ""}`
                      : "Da incassare"}
                </span>
              </div>
              <div className="pension-actions">
                {item.destination === "fund" && item.status === "pending" && (
                  <button
                    className="confirm"
                    onClick={() => setConfirming(item)}
                  >
                    Conferma
                  </button>
                )}
                {item.destination === "fund" && item.status === "paid" && (
                  <button
                    className="undo"
                    onClick={() => void undoPayment(item)}
                  >
                    Annulla incasso
                  </button>
                )}
                <button
                  onClick={() => {
                    setEntryDestination(item.destination);
                    setEditing(item);
                  }}
                >
                  <AppIcon name="edit" />
                </button>
                <button
                  className="danger"
                  onClick={() => void removeEntry(item)}
                >
                  <AppIcon name="trash" />
                </button>
              </div>
            </div>
          ))
        )}
        {!busy && !entries.length && (
          <div className="empty">Nessuna mensilità registrata.</div>
        )}
      </article>
      {manualPayments.length > 0 && (
        <article className="panel pension-manual-list">
          <h3>Versamenti manuali</h3>
          {manualPayments.map((item) => (
            <div key={item.id}>
              <span>
                <AppIcon name="check" /> {formatItalianDate(item.paidAt)}
                {item.notes ? ` · ${item.notes}` : ""}
              </span>
              <strong>{money(item.amount)}</strong>
            </div>
          ))}
        </article>
      )}
      {companyTransfers.length > 0 && (
        <article className="panel pension-manual-list company-transfer-list">
          <h3>Trasferimenti TFR dall’azienda</h3>
          {companyTransfers.map((item) => (
            <div key={item.id}>
              <span>
                <AppIcon name="transfer" /> {formatItalianDate(item.paidAt)}
                {item.notes ? ` · ${item.notes}` : ""}
              </span>
              <div className="pension-transfer-actions">
                <strong>{money(item.amount)}</strong>
                <button
                  className="danger"
                  aria-label="Elimina trasferimento"
                  onClick={async () => {
                    if (
                      !window.confirm(
                        "Eliminare il trasferimento e ripristinare l’importo nel TFR in azienda?",
                      )
                    )
                      return;
                    const { error } = await getSupabaseBrowserClient().rpc(
                      "reverse_company_tfr_transfer",
                      { transfer_id: item.id },
                    );
                    if (error) alert(error.message);
                    else await load();
                  }}
                >
                  <AppIcon name="trash" size={15} />
                </button>
              </div>
            </div>
          ))}
        </article>
      )}
      {editingCompanyTfr && (
        <div
          className="modal-backdrop"
          onMouseDown={() => setEditingCompanyTfr(false)}
        >
          <form
            className="modal"
            onSubmit={saveCompanyTfr}
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="modal-title">
              <div>
                <small>INDICAZIONE SEPARATA</small>
                <h2>TFR lasciato in azienda</h2>
              </div>
              <button type="button" onClick={() => setEditingCompanyTfr(false)}>
                <AppIcon name="close" />
              </button>
            </div>
            <p className="modal-hint">
              Questo importo non viene sommato al fondo pensione. Diminuirà solo
              quando registrerai un trasferimento dall’azienda.
            </p>
            <label>
              Importo ancora in azienda
              <input
                name="companyTfr"
                inputMode="decimal"
                required
                defaultValue={amountInput(companyTfr?.currentBalance)}
                placeholder="0,00"
              />
            </label>
            <div className="modal-actions">
              <button
                type="button"
                className="cancel"
                onClick={() => setEditingCompanyTfr(false)}
              >
                Annulla
              </button>
              <button className="save-action transfer">
                Salva indicazione
              </button>
            </div>
          </form>
        </div>
      )}
      {editing && (
        <div
          className="modal-backdrop"
          onMouseDown={() => !working && setEditing(null)}
        >
          <form
            className="modal"
            onSubmit={saveEntry}
            onMouseDown={(e) => e.stopPropagation()}
          >
            <div className="modal-title">
              <div>
                <small>TFR E FONDO</small>
                <h2>
                  {editing === "new" ? "Nuova mensilità" : "Modifica mensilità"}
                </h2>
              </div>
              <button type="button" onClick={() => setEditing(null)}>
                <AppIcon name="close" />
              </button>
            </div>
            <label>
              Mese di competenza
              <input
                name="month"
                type="month"
                required
                defaultValue={
                  editing === "new"
                    ? toIsoDate(new Date()).slice(0, 7)
                    : editing.competenceMonth
                }
              />
            </label>
            <fieldset className="pension-destination-fieldset">
              <legend>Dove viene accantonato il TFR?</legend>
              <input
                type="hidden"
                name="destination"
                value={entryDestination}
              />
              <div className="type-switch">
                <button
                  type="button"
                  className={entryDestination === "fund" ? "selected" : ""}
                  onClick={() => setEntryDestination("fund")}
                >
                  Fondo pensione
                </button>
                <button
                  type="button"
                  className={entryDestination === "company" ? "selected" : ""}
                  onClick={() => setEntryDestination("company")}
                >
                  TFR in azienda
                </button>
              </div>
              <small>
                {entryDestination === "fund"
                  ? "La mensilità entrerà nei conteggi maturato, da incassare e incassato."
                  : "La mensilità aumenterà soltanto il TFR maturato in azienda."}
              </small>
            </fieldset>
            <label>
              TFR comunicato
              <input
                name="tfr"
                inputMode="decimal"
                required
                defaultValue={
                  editing === "new" ? "" : amountInput(editing.tfrAmount)
                }
                placeholder="0,00"
              />
            </label>
            {entryDestination === "fund" && (
              <div className="pension-form-grid">
                <label>
                  Contributo personale <small>Facoltativo</small>
                  <input
                    name="personal"
                    inputMode="decimal"
                    defaultValue={
                      editing === "new"
                        ? ""
                        : amountInput(editing.personalContribution)
                    }
                    placeholder="0,00"
                  />
                </label>
                <label>
                  Contributo datore <small>Facoltativo</small>
                  <input
                    name="employer"
                    inputMode="decimal"
                    defaultValue={
                      editing === "new"
                        ? ""
                        : amountInput(editing.employerContribution)
                    }
                    placeholder="0,00"
                  />
                </label>
              </div>
            )}
            <label>
              Note
              <textarea
                name="notes"
                defaultValue={editing === "new" ? "" : editing.notes}
              />
            </label>
            <div className="modal-actions">
              <button
                type="button"
                className="cancel"
                onClick={() => setEditing(null)}
              >
                Annulla
              </button>
              <button className="save-action transfer" disabled={working}>
                {working ? "Salvataggio…" : "Salva"}
              </button>
            </div>
          </form>
        </div>
      )}
      {confirming && (
        <div className="modal-backdrop" onMouseDown={() => setConfirming(null)}>
          <form
            className="modal"
            onSubmit={confirmPayment}
            onMouseDown={(e) => e.stopPropagation()}
          >
            <div className="modal-title">
              <div>
                <small>CONFERMA INCASSO</small>
                <h2>{monthLabel(confirming.competenceMonth)}</h2>
              </div>
              <button type="button" onClick={() => setConfirming(null)}>
                <AppIcon name="close" />
              </button>
            </div>
            <label>
              Data effettiva
              <input
                name="paidAt"
                type="date"
                required
                defaultValue={toIsoDate(new Date())}
              />
            </label>
            <label>
              Importo realmente accreditato
              <input
                name="paidAmount"
                inputMode="decimal"
                required
                defaultValue={amountInput(expected(confirming))}
              />
            </label>
            <div className="modal-actions">
              <button
                type="button"
                className="cancel"
                onClick={() => setConfirming(null)}
              >
                Annulla
              </button>
              <button className="save-action transfer">Conferma incasso</button>
            </div>
          </form>
        </div>
      )}
      {addingPayment && (
        <div
          className="modal-backdrop"
          onMouseDown={() => setAddingPayment(false)}
        >
          <form
            className="modal pension-payment-modal"
            onSubmit={addPayment}
            onMouseDown={(e) => e.stopPropagation()}
          >
            <div className="modal-title">
              <div>
                <small>TFR E FONDO</small>
                <h2>Aggiungi versamento</h2>
              </div>
              <button type="button" onClick={() => setAddingPayment(false)}>
                <AppIcon name="close" />
              </button>
            </div>
            <div className="type-switch">
              <button
                type="button"
                className={paymentMode === "months" ? "selected income" : ""}
                onClick={() => setPaymentMode("months")}
              >
                Mensilità da incassare
              </button>
              <button
                type="button"
                className={paymentMode === "manual" ? "selected income" : ""}
                onClick={() => setPaymentMode("manual")}
              >
                Inserimento manuale
              </button>
              <button
                type="button"
                className={paymentMode === "company" ? "selected income" : ""}
                disabled={!companyTfr?.currentBalance}
                onClick={() => setPaymentMode("company")}
              >
                Trasferisci da azienda
              </button>
            </div>
            <label>
              Data effettiva del versamento
              <input
                name="paidAt"
                type="date"
                required
                defaultValue={toIsoDate(new Date())}
              />
            </label>
            {paymentMode === "months" ? (
              <>
                <div className="pending-month-selector">
                  {entries
                    .filter(
                      (item) =>
                        item.destination === "fund" &&
                        item.status === "pending",
                    )
                    .map((item) => (
                      <label key={item.id}>
                        <input
                          type="checkbox"
                          checked={selectedPendingIds.includes(item.id)}
                          onChange={() =>
                            setSelectedPendingIds((current) =>
                              current.includes(item.id)
                                ? current.filter((id) => id !== item.id)
                                : [...current, item.id],
                            )
                          }
                        />
                        <span>
                          <b>{monthLabel(item.competenceMonth)}</b>
                          <small>TFR e contributi</small>
                        </span>
                        <strong>{money(expected(item))}</strong>
                      </label>
                    ))}
                  {!entries.some(
                    (item) =>
                      item.destination === "fund" && item.status === "pending",
                  ) && (
                    <div className="empty">Nessuna mensilità da incassare.</div>
                  )}
                </div>
                {selectedPendingIds.length > 0 && (
                  <div className="pending-selection-total">
                    <span>
                      {selectedPendingIds.length} mensilità selezionate
                    </span>
                    <strong>
                      {money(
                        entries
                          .filter((item) =>
                            selectedPendingIds.includes(item.id),
                          )
                          .reduce((sum, item) => sum + expected(item), 0),
                      )}
                    </strong>
                  </div>
                )}
              </>
            ) : (
              <>
                <label>
                  {paymentMode === "company"
                    ? `Importo da trasferire · disponibile ${money(companyTfr?.currentBalance || 0)}`
                    : "Importo realmente accreditato"}
                  <input
                    name="amount"
                    inputMode="decimal"
                    required
                    placeholder="0,00"
                  />
                </label>
                <label>
                  Descrizione o note
                  <textarea
                    name="notes"
                    placeholder={
                      paymentMode === "company"
                        ? "Es. Trasferimento TFR pregresso"
                        : "Es. Versamento iniziale"
                    }
                  />
                </label>
              </>
            )}
            <div className="modal-actions">
              <button
                type="button"
                className="cancel"
                onClick={() => setAddingPayment(false)}
              >
                Annulla
              </button>
              <button
                className="save-action transfer"
                disabled={
                  paymentMode === "months" && !selectedPendingIds.length
                }
              >
                Conferma versamento
              </button>
            </div>
          </form>
        </div>
      )}
    </section>
  );
}

type ManagedCategory = {
  id: string;
  name: string;
  type: "Entrata" | "Uscita";
  children: string[];
};

const startingManagedCategories: ManagedCategory[] = [
  {
    id: "income-1",
    name: "Guadagni",
    type: "Entrata",
    children: ["Regalo", "Rimborso"],
  },
  {
    id: "income-2",
    name: "Proventi Finanziari",
    type: "Entrata",
    children: [],
  },
  {
    id: "income-3",
    name: "Reddito",
    type: "Entrata",
    children: [
      "730",
      "Altri lavori",
      "Buoni pasto",
      "Stipendio",
      "Straordinari",
    ],
  },
  {
    id: "expense-1",
    name: "Abbonamenti",
    type: "Uscita",
    children: [
      "App Store",
      "Finanziamenti",
      "iCloud",
      "Sky e Netflix",
      "Spotify",
    ],
  },
  {
    id: "expense-2",
    name: "Alimenti",
    type: "Uscita",
    children: ["Bar", "Buoni pasto", "Drink", "Pranzi/Cene", "Supermercato"],
  },
  {
    id: "expense-3",
    name: "Casa",
    type: "Uscita",
    children: [
      "Arredamento",
      "Condominio",
      "Gas",
      "Giardino",
      "Lavori",
      "Luce",
      "Luce e Gas",
      "Prodotti Casa",
      "Pulizie",
      "Riscaldamento",
      "Rifiuti",
      "Vodafone",
    ],
  },
  {
    id: "expense-4",
    name: "Divertimento",
    type: "Uscita",
    children: ["Cinema", "Discoteca", "Divertimento", "Mare"],
  },
  {
    id: "expense-5",
    name: "Salute",
    type: "Uscita",
    children: ["Farmacia", "Lenti a contatto", "Medici", "Sport"],
  },
  {
    id: "expense-6",
    name: "Spese Personali",
    type: "Uscita",
    children: [
      "Abbigliamento",
      "Amazon",
      "Cosmesi",
      "Cura Personale",
      "Regali",
      "Scommesse",
      "Tabacchi",
      "Tecnologia",
    ],
  },
  {
    id: "expense-7",
    name: "Tasse",
    type: "Uscita",
    children: ["Multe", "Tasse"],
  },
  {
    id: "expense-8",
    name: "Trasporti",
    type: "Uscita",
    children: [
      "Automobile",
      "Box",
      "Carburante",
      "Noleggio",
      "Parcheggio",
      "Scooter",
      "Telepass",
      "Trasporti pubblici",
    ],
  },
  {
    id: "expense-9",
    name: "Viaggi",
    type: "Uscita",
    children: [
      "Divertimento Viaggi",
      "Hotel",
      "Pranzi/Cene Viaggi",
      "Trasporti Viaggi",
    ],
  },
];

function CategoryManagement({
  categories,
  refresh,
}: {
  categories: MoneyCategory[];
  refresh: () => Promise<void>;
}) {
  const [tab, setTab] = useState<"Entrata" | "Uscita">("Uscita");
  const [expanded, setExpanded] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const [editor, setEditor] = useState<{
    mode: "category" | "subcategory";
    categoryId?: string;
    oldName?: string;
  } | null>(null);
  const [draft, setDraft] = useState("");
  const [draftIcon, setDraftIcon] = useState("circle");
  const [draftColor, setDraftColor] = useState("#678098");
  const [draftParentId, setDraftParentId] = useState("");
  const iconChoices = [
    "home",
    "building",
    "furniture",
    "garage",
    "garden",
    "hammer",
    "light",
    "flame",
    "energy",
    "cleaning",
    "trash",
    "groceries",
    "shopping",
    "package",
    "coffee",
    "drink",
    "restaurant",
    "health",
    "medical",
    "stethoscope",
    "eye",
    "glasses",
    "income",
    "finance",
    "euro",
    "receipt",
    "document",
    "tax",
    "gift",
    "travel",
    "hotel",
    "sea",
    "beach",
    "car",
    "fuel",
    "parking",
    "bike",
    "bus",
    "telepass",
    "subscriptions",
    "streaming",
    "tv",
    "brand-sky-netflix",
    "brand-spotify",
    "brand-chatgpt",
    "brand-apple",
    "brand-amazon",
    "brand-allianz",
    "mail",
    "cloud",
    "technology",
    "phone",
    "wifi",
    "food",
    "sport",
    "work",
    "voucher",
    "music",
    "fun",
    "cinema",
    "betting",
    "cigarette",
    "clothes",
    "personal",
    "clock",
    "calculator",
    "light-gas",
    "barber",
    "perfume-bottle",
    "broom",
    "headphones",
    "rental-car",
  ];
  const iconLabels: Record<string, string> = {
    home: "Casa",
    building: "Condominio o edificio",
    furniture: "Arredamento",
    garage: "Box o garage",
    garden: "Giardino",
    hammer: "Lavori",
    light: "Luce",
    flame: "Gas o riscaldamento",
    energy: "Luce e gas",
    cleaning: "Spray o pulizie",
    trash: "Rifiuti",
    groceries: "Supermercato",
    shopping: "Acquisti",
    package: "Pacco o Amazon",
    coffee: "Caffè o bar",
    drink: "Drink",
    restaurant: "Pranzi e cene",
    health: "Salute",
    medical: "Farmaci",
    stethoscope: "Medici",
    eye: "Vista o lenti",
    glasses: "Occhiali",
    income: "Entrata o reddito",
    finance: "Finanziamenti",
    euro: "Euro",
    receipt: "Ricevuta",
    document: "Documento",
    tax: "Tasse o multe",
    gift: "Regalo",
    travel: "Viaggi",
    hotel: "Hotel",
    sea: "Onda mare",
    beach: "Spiaggia",
    car: "Automobile",
    fuel: "Carburante",
    parking: "Parcheggio",
    bike: "Scooter o bicicletta",
    bus: "Trasporti pubblici",
    telepass: "Telepass",
    subscriptions: "Abbonamenti",
    streaming: "Streaming",
    tv: "TV",
    "brand-sky-netflix": "Sky e Netflix",
    "brand-spotify": "Spotify",
    "brand-chatgpt": "ChatGPT",
    "brand-apple": "Apple",
    "brand-amazon": "Amazon",
    "brand-allianz": "Assicurazione auto Allianz",
    mail: "Busta lettera o mail",
    cloud: "Cloud",
    technology: "Tecnologia",
    phone: "Telefono",
    wifi: "Internet o Wi-Fi",
    food: "Cibo",
    sport: "Sport",
    work: "Lavoro",
    voucher: "Buoni pasto",
    music: "Musica",
    fun: "Divertimento",
    cinema: "Cinema",
    betting: "Scommesse",
    cigarette: "Tabacchi",
    clothes: "Abbigliamento",
    personal: "Cura personale",
    clock: "Straordinari o tempo",
    calculator: "Calcoli o contabilità",
    "light-gas": "Luce e gas",
    barber: "Forbici da barbiere",
    "perfume-bottle": "Profumo",
    broom: "Scopa o pulizie",
    headphones: "Cuffie",
    "rental-car": "Noleggio auto",
  };
  const visible = categories
    .filter(
      (item) =>
        !item.parentId &&
        item.kind === (tab === "Entrata" ? "income" : "expense"),
    )
    .map((item) => ({
      id: item.id,
      name: item.name,
      type: tab,
      children: categories
        .filter((child) => child.parentId === item.id)
        .sort((a, b) => a.name.localeCompare(b.name, "it"))
        .map((child) => child.name),
    }))
    .sort((a, b) => a.name.localeCompare(b.name, "it"));
  const styleFor = (name: string, parentId?: string) => {
    const item = categories.find(
      (category) =>
        category.name === name &&
        (parentId === undefined || category.parentId === parentId),
    );
    return {
      icon: item?.icon || categoryIcon(name),
      color: item?.color || categoryColor(name),
    };
  };
  const openEditor = (next: NonNullable<typeof editor>, value = "") => {
    const current = styleFor(value);
    setDraft(value);
    setDraftIcon(current.icon);
    setDraftColor(current.color);
    setDraftParentId(next.mode === "subcategory" ? next.categoryId || "" : "");
    setEditor(next);
  };
  const save = async () => {
    const name = draft.trim();
    if (!name || !editor) return;
    setWorking(true);
    try {
      const supabase = getSupabaseBrowserClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) throw new Error("Sessione non disponibile.");
      if (editor.mode === "category") {
        const result = editor.categoryId
          ? await supabase
              .from("categories")
              .update({ name, icon: draftIcon, color: draftColor })
              .eq("id", editor.categoryId)
          : await supabase.from("categories").insert({
              user_id: user.id,
              parent_id: null,
              kind: tab === "Entrata" ? "income" : "expense",
              name,
              icon: draftIcon,
              color: draftColor,
            });
        if (result.error) throw result.error;
      } else if (editor.categoryId) {
        const parent = categories.find((item) => item.id === draftParentId);
        if (!parent) throw new Error("Categoria principale non trovata.");
        const existingChild = editor.oldName
          ? categories.find(
              (item) =>
                item.parentId === editor.categoryId &&
                item.name === editor.oldName,
            )
          : null;
        const result = existingChild
          ? await supabase
              .from("categories")
              .update({
                name,
                icon: draftIcon,
                color: draftColor,
                parent_id: parent.id,
                kind: parent.kind,
              })
              .eq("id", existingChild.id)
          : await supabase.from("categories").insert({
              user_id: user.id,
              parent_id: parent.id,
              kind: parent.kind,
              name,
              icon: draftIcon,
              color: draftColor,
            });
        if (result.error) throw result.error;
      }
      setEditor(null);
      setDraft("");
      await refresh();
    } catch (error) {
      alert(
        error instanceof Error
          ? error.message
          : "Impossibile salvare la categoria.",
      );
    } finally {
      setWorking(false);
    }
  };
  const removeCategory = async (id: string) => {
    if (!window.confirm("Eliminare questa categoria e le sue sottocategorie?"))
      return;
    const { error } = await getSupabaseBrowserClient()
      .from("categories")
      .delete()
      .eq("id", id);
    if (error) alert(error.message);
    else await refresh();
  };
  const removeSubcategory = async (id: string, name: string) => {
    const child = categories.find(
      (item) => item.parentId === id && item.name === name,
    );
    if (!child || !window.confirm(`Eliminare la sottocategoria “${name}”?`))
      return;
    const { error } = await getSupabaseBrowserClient()
      .from("categories")
      .delete()
      .eq("id", child.id);
    if (error) alert(error.message);
    else await refresh();
  };
  return (
    <article className="panel settings-card category-management">
      <div className="category-management-heading">
        <div>
          <h3>Gestione categorie</h3>
          <p>Aggiungi, rinomina o elimina categorie e sottocategorie.</p>
        </div>
        <button
          className="primary compact"
          onClick={() => openEditor({ mode: "category" })}
        >
          <AppIcon name="plus" size={16} /> Categoria
        </button>
      </div>
      <div className="category-tabs">
        <button
          className={tab === "Entrata" ? "active income" : ""}
          onClick={() => setTab("Entrata")}
        >
          Entrate
        </button>
        <button
          className={tab === "Uscita" ? "active expense" : ""}
          onClick={() => setTab("Uscita")}
        >
          Uscite
        </button>
      </div>
      <div className="managed-category-list">
        {visible.map((category) => (
          <div className="managed-category" key={category.id}>
            <div className="managed-category-row">
              <button
                className="category-expand"
                onClick={() =>
                  setExpanded(expanded === category.id ? null : category.id)
                }
              >
                <span
                  className="managed-category-icon"
                  style={{
                    color: styleFor(category.name).color,
                    background: `${styleFor(category.name).color}18`,
                  }}
                >
                  <AppIcon name={styleFor(category.name).icon} size={17} />
                </span>
                <div>
                  <b>{category.name}</b>
                  <small>{category.children.length} sottocategorie</small>
                </div>
                <AppIcon
                  name={expanded === category.id ? "up" : "down"}
                  size={15}
                />
              </button>
              <button
                title="Aggiungi sottocategoria"
                onClick={() =>
                  openEditor({ mode: "subcategory", categoryId: category.id })
                }
              >
                <AppIcon name="plus" size={16} />
              </button>
              <button
                title="Modifica categoria"
                onClick={() =>
                  openEditor(
                    { mode: "category", categoryId: category.id },
                    category.name,
                  )
                }
              >
                <AppIcon name="edit" size={16} />
              </button>
              <button
                className="danger"
                title="Elimina categoria"
                onClick={() => void removeCategory(category.id)}
              >
                <AppIcon name="trash" size={16} />
              </button>
            </div>
            {expanded === category.id && (
              <div className="managed-subcategories">
                {category.children.map((child) => (
                  <div key={child}>
                    <span
                      className="managed-category-icon small"
                      style={{
                        color: styleFor(child, category.id).color,
                        background: `${styleFor(child, category.id).color}18`,
                      }}
                    >
                      <AppIcon
                        name={styleFor(child, category.id).icon}
                        size={15}
                      />
                    </span>
                    <b>{child}</b>
                    <button
                      title="Modifica sottocategoria"
                      onClick={() =>
                        openEditor(
                          {
                            mode: "subcategory",
                            categoryId: category.id,
                            oldName: child,
                          },
                          child,
                        )
                      }
                    >
                      <AppIcon name="edit" size={15} />
                    </button>
                    <button
                      className="danger"
                      title="Elimina sottocategoria"
                      onClick={() => void removeSubcategory(category.id, child)}
                    >
                      <AppIcon name="trash" size={15} />
                    </button>
                  </div>
                ))}
                {!category.children.length && <p>Nessuna sottocategoria.</p>}
              </div>
            )}
          </div>
        ))}
      </div>
      {editor && (
        <div className="modal-backdrop" onMouseDown={() => setEditor(null)}>
          <div
            className="modal category-editor"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <div className="modal-title">
              <div>
                <small>GESTIONE CATEGORIE</small>
                <h2>
                  {editor.mode === "category"
                    ? editor.categoryId
                      ? "Modifica"
                      : "Aggiungi"
                    : editor.oldName
                      ? "Modifica"
                      : "Aggiungi"}{" "}
                  {editor.mode === "category" ? "categoria" : "sottocategoria"}
                </h2>
              </div>
              <button onClick={() => setEditor(null)}>
                <AppIcon name="close" />
              </button>
            </div>
            <label>
              Nome
              <input
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                autoFocus
                placeholder={
                  editor.mode === "category" ? "Es. Istruzione" : "Es. Libri"
                }
              />
            </label>
            {editor.mode === "subcategory" && (
              <label>
                Categoria principale
                <select
                  value={draftParentId}
                  onChange={(event) => setDraftParentId(event.target.value)}
                  required
                >
                  {categories
                    .filter(
                      (item) =>
                        !item.parentId &&
                        item.kind ===
                          (tab === "Entrata" ? "income" : "expense"),
                    )
                    .sort((a, b) => a.name.localeCompare(b.name, "it"))
                    .map((item) => (
                      <option value={item.id} key={item.id}>
                        {item.name}
                      </option>
                    ))}
                </select>
                <small>
                  Spostandola, tutte le transazioni e le pianificazioni
                  collegate seguiranno automaticamente la sottocategoria.
                </small>
              </label>
            )}
            <div className="style-editor">
              <div>
                <span>Simbolo</span>
                <div className="icon-choice-grid">
                  {iconChoices.map((icon) => (
                    <button
                      className={draftIcon === icon ? "selected" : ""}
                      key={icon}
                      title={iconLabels[icon] || icon}
                      aria-label={iconLabels[icon] || icon}
                      onClick={() => setDraftIcon(icon)}
                      style={
                        draftIcon === icon
                          ? { color: draftColor, borderColor: draftColor }
                          : {}
                      }
                    >
                      <AppIcon name={icon} size={18} />
                    </button>
                  ))}
                </div>
              </div>
              <label>
                Colore
                <div className="color-editor">
                  <input
                    type="color"
                    value={draftColor}
                    onChange={(e) => setDraftColor(e.target.value)}
                  />
                  <span style={{ background: draftColor }} />
                  <b>{draftColor.toUpperCase()}</b>
                </div>
              </label>
              <div className="category-style-preview">
                <span
                  style={{ color: draftColor, background: `${draftColor}18` }}
                >
                  <AppIcon name={draftIcon} size={20} />
                </span>
                <div>
                  <small>ANTEPRIMA</small>
                  <b>{draft || "Nome categoria"}</b>
                </div>
              </div>
            </div>
            <div className="modal-actions">
              <button className="cancel" onClick={() => setEditor(null)}>
                Annulla
              </button>
              <button
                className="save-action transfer"
                disabled={working}
                onClick={() => void save()}
              >
                {working ? "Salvataggio…" : "Salva"}
              </button>
            </div>
          </div>
        </div>
      )}
    </article>
  );
}

function TemplateManagement({
  accounts,
  categories,
}: {
  accounts: MoneyAccount[];
  categories: MoneyCategory[];
}) {
  const [templates, setTemplates] = useState<TransactionTemplate[]>([]);
  const [editing, setEditing] = useState<TransactionTemplate | null>(null);
  useEffect(() => setTemplates(loadTransactionTemplates()), []);
  const persist = (next: TransactionTemplate[]) => {
    setTemplates(next);
    saveTransactionTemplates(next);
  };
  const create = () =>
    setEditing({
      id: crypto.randomUUID(),
      name: "",
      kind: "expense",
      amount: 0,
      category: "",
      account: accounts.find((a) => !a.archived)?.name || "",
      notes: "",
    });
  const roots = categories.filter((category) => !category.parentId);
  const categoryOptions = roots.flatMap((root) => [
    root.name,
    ...categories
      .filter((child) => child.parentId === root.id)
      .map((child) => `${root.name} › ${child.name}`),
  ]);
  return (
    <article className="panel settings-card template-management">
      <div className="template-heading">
        <div>
          <h3>Modelli di transazione</h3>
          <p>
            Salva le operazioni frequenti per compilare automaticamente entrate
            e uscite.
          </p>
        </div>
        <button className="primary compact" onClick={create}>
          <AppIcon name="plus" size={16} /> Modello
        </button>
      </div>
      <div className="template-settings-list">
        {templates.map((template) => (
          <div key={template.id}>
            <span className={`template-star ${template.kind}`}>
              <AppIcon name="star" size={17} />
            </span>
            <div>
              <b>{template.name}</b>
              <small>
                {template.category} · {template.account}
              </small>
            </div>
            <strong className={template.kind === "income" ? "positive" : ""}>
              {template.kind === "income" ? "+" : "−"}
              {money(template.amount)}
            </strong>
            <button
              onClick={() => setEditing(template)}
              aria-label="Modifica modello"
            >
              <AppIcon name="edit" size={16} />
            </button>
            <button
              className="danger"
              onClick={() =>
                persist(templates.filter((item) => item.id !== template.id))
              }
              aria-label="Elimina modello"
            >
              <AppIcon name="trash" size={16} />
            </button>
          </div>
        ))}
        {!templates.length && (
          <div className="empty">Nessun modello salvato.</div>
        )}
      </div>
      {editing && (
        <div className="modal-backdrop" onMouseDown={() => setEditing(null)}>
          <div
            className="modal template-editor"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="modal-title">
              <div>
                <small>MODELLI</small>
                <h2>
                  {templates.some((item) => item.id === editing.id)
                    ? "Modifica modello"
                    : "Nuovo modello"}
                </h2>
              </div>
              <button onClick={() => setEditing(null)}>
                <AppIcon name="close" />
              </button>
            </div>
            <label>
              Nome
              <input
                autoFocus
                value={editing.name}
                onChange={(event) =>
                  setEditing({ ...editing, name: event.target.value })
                }
                placeholder="Es. Carburante"
              />
            </label>
            <label>
              Tipo
              <select
                value={editing.kind}
                onChange={(event) =>
                  setEditing({
                    ...editing,
                    kind: event.target.value as TransactionTemplate["kind"],
                  })
                }
              >
                <option value="expense">Uscita</option>
                <option value="income">Entrata</option>
              </select>
            </label>
            <label>
              Valore
              <input
                type="text"
                inputMode="decimal"
                value={amountInput(editing.amount)}
                onChange={(event) =>
                  setEditing({
                    ...editing,
                    amount: Math.abs(parseItalianAmount(event.target.value)),
                  })
                }
              />
            </label>
            <label>
              Categoria
              <select
                value={editing.category}
                onChange={(event) =>
                  setEditing({ ...editing, category: event.target.value })
                }
              >
                <option value="">Seleziona categoria</option>
                {categoryOptions.map((value) => (
                  <option key={value}>{value}</option>
                ))}
              </select>
            </label>
            <label>
              Conto
              <select
                value={editing.account}
                onChange={(event) =>
                  setEditing({ ...editing, account: event.target.value })
                }
              >
                {accounts
                  .filter((account) => !account.archived)
                  .map((account) => (
                    <option key={account.id}>{account.name}</option>
                  ))}
              </select>
            </label>
            <label>
              Note
              <input
                value={editing.notes}
                onChange={(event) =>
                  setEditing({ ...editing, notes: event.target.value })
                }
                placeholder="Opzionale"
              />
            </label>
            <div className="modal-actions">
              <button className="cancel" onClick={() => setEditing(null)}>
                Annulla
              </button>
              <button
                className="save-action transfer"
                disabled={
                  !editing.name.trim() ||
                  !editing.category ||
                  editing.amount <= 0
                }
                onClick={() => {
                  persist([
                    ...templates.filter((item) => item.id !== editing.id),
                    editing,
                  ]);
                  setEditing(null);
                }}
              >
                Salva modello
              </button>
            </div>
          </div>
        </div>
      )}
    </article>
  );
}

function TemplateManagementVisual({
  accounts,
  categories,
}: {
  accounts: MoneyAccount[];
  categories: MoneyCategory[];
}) {
  const [templates, setTemplates] = useState<TransactionTemplate[]>([]);
  const [editing, setEditing] = useState<TransactionTemplate | null>(null);
  const [amount, setAmount] = useState("");
  const [categoryOpen, setCategoryOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  useEffect(() => setTemplates(loadTransactionTemplates()), []);
  const persist = (next: TransactionTemplate[]) => {
    try {
      saveTransactionTemplates(next);
      setTemplates(next);
      return true;
    } catch (error) {
      alert(
        error instanceof Error
          ? `Impossibile salvare il modello: ${error.message}`
          : "Impossibile salvare il modello.",
      );
      return false;
    }
  };
  const open = (template?: TransactionTemplate) => {
    const next = template || {
      id: crypto.randomUUID(),
      name: "",
      kind: "expense" as const,
      amount: 0,
      category: "",
      account: accounts.find((item) => !item.archived)?.name || "",
      notes: "",
    };
    setEditing(next);
    setAmount(next.amount ? amountInput(next.amount) : "");
  };
  const saveEditing = () => {
    if (!editing) return;
    const parsedAmount = Math.abs(parseItalianAmount(amount));
    if (!editing.name.trim()) {
      alert("Inserisci il nome del modello.");
      return;
    }
    if (!parsedAmount) {
      alert("Inserisci un valore maggiore di zero.");
      return;
    }
    if (!editing.category) {
      alert("Seleziona una categoria o sottocategoria.");
      return;
    }
    if (!editing.account) {
      alert("Seleziona un conto.");
      return;
    }
    const next = [
      ...templates.filter((item) => item.id !== editing.id),
      { ...editing, name: editing.name.trim(), amount: parsedAmount },
    ];
    if (persist(next)) setEditing(null);
  };
  const roots = categories.filter((category) => !category.parentId);
  return (
    <article className="panel settings-card template-management">
      <div className="template-heading">
        <div>
          <h3>Modelli di transazione</h3>
          <p>Compila rapidamente le operazioni che usi più spesso.</p>
        </div>
        <button
          type="button"
          className="primary compact"
          onClick={() => open()}
        >
          <AppIcon name="plus" size={16} /> Modello
        </button>
      </div>
      <div className="template-settings-list">
        {templates.map((template) => (
          <div key={template.id}>
            <span className={`template-star ${template.kind}`}>
              <AppIcon name="star" size={17} />
            </span>
            <div>
              <b>{template.name}</b>
              <small>
                {template.category} · {template.account}
              </small>
            </div>
            <strong className={template.kind === "income" ? "positive" : ""}>
              {template.kind === "income" ? "+" : "−"}
              {money(template.amount)}
            </strong>
            <button type="button" onClick={() => open(template)}>
              <AppIcon name="edit" size={16} />
            </button>
            <button
              type="button"
              className="danger"
              onClick={() =>
                persist(templates.filter((item) => item.id !== template.id))
              }
            >
              <AppIcon name="trash" size={16} />
            </button>
          </div>
        ))}
        {!templates.length && (
          <div className="empty">Nessun modello salvato.</div>
        )}
      </div>
      {editing && (
        <div className="modal-backdrop" onMouseDown={() => setEditing(null)}>
          <div
            className="modal template-editor visual-template-editor"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="modal-title">
              <div>
                <small>MODELLI</small>
                <h2>
                  {templates.some((item) => item.id === editing.id)
                    ? "Modifica modello"
                    : "Nuovo modello"}
                </h2>
              </div>
              <button type="button" onClick={() => setEditing(null)}>
                <AppIcon name="close" />
              </button>
            </div>
            <label>
              Nome
              <input
                autoFocus
                value={editing.name}
                onChange={(event) =>
                  setEditing({ ...editing, name: event.target.value })
                }
                placeholder="Es. Carburante"
              />
            </label>
            <label>
              Tipo
              <select
                value={editing.kind}
                onChange={(event) =>
                  setEditing({
                    ...editing,
                    kind: event.target.value as TransactionTemplate["kind"],
                    category: "",
                  })
                }
              >
                <option value="expense">Uscita</option>
                <option value="income">Entrata</option>
              </select>
            </label>
            <label>
              Valore
              <input
                type="text"
                inputMode="decimal"
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
                placeholder="0,00"
              />
            </label>
            <label>
              Categoria e sottocategoria
              <button
                type="button"
                className="category-select"
                onClick={() => setCategoryOpen(true)}
              >
                <span>
                  <AppIcon name="transactions" size={16} />
                </span>
                <b>{editing.category || "Seleziona categoria"}</b>
                <i>⌄</i>
              </button>
            </label>
            <label>
              Conto
              <button
                type="button"
                className="category-select"
                onClick={() => setAccountOpen(true)}
              >
                <span>
                  <AppIcon name="accounts" size={16} />
                </span>
                <b>{editing.account || "Seleziona conto"}</b>
                <i>⌄</i>
              </button>
            </label>
            <label>
              Note
              <input
                value={editing.notes}
                onChange={(event) =>
                  setEditing({ ...editing, notes: event.target.value })
                }
                placeholder="Opzionale"
              />
            </label>
            <div className="modal-actions">
              <button
                type="button"
                className="cancel"
                onClick={() => setEditing(null)}
              >
                Annulla
              </button>
              <button
                type="button"
                className="save-action transfer"
                onClick={saveEditing}
              >
                Salva modello
              </button>
            </div>
            {categoryOpen && (
              <div
                className="picker-dim-layer"
                onMouseDown={() => setCategoryOpen(false)}
              >
                <div
                  className="category-picker template-category-picker"
                  onMouseDown={(event) => event.stopPropagation()}
                >
                  <div className="category-picker-title">
                    <div>
                      <small>MODELLO</small>
                      <h3>Categoria e sottocategoria</h3>
                    </div>
                    <button
                      type="button"
                      onClick={() => setCategoryOpen(false)}
                    >
                      <AppIcon name="close" />
                    </button>
                  </div>
                  <div className="category-tree">
                    {roots
                      .filter((root) => root.kind === editing.kind)
                      .map((root) => {
                        const rootVisual = categoryVisual(root);
                        const children = categories.filter(
                          (child) => child.parentId === root.id,
                        );
                        return (
                          <div className="category-group" key={root.id}>
                            <button
                              type="button"
                              onClick={() => {
                                if (!children.length) {
                                  setEditing({
                                    ...editing,
                                    category: root.name,
                                  });
                                  setCategoryOpen(false);
                                }
                              }}
                            >
                              <span
                                style={{
                                  color: rootVisual.color,
                                  background: `${rootVisual.color}18`,
                                }}
                              >
                                <AppIcon name={rootVisual.icon} size={16} />
                              </span>
                              <b>{root.name}</b>
                            </button>
                            {children.length > 0 && (
                              <div className="subcategory-list">
                                {children.map((child) => {
                                  const visual = categoryVisual(child);
                                  return (
                                    <button
                                      type="button"
                                      className="subcategory-choice"
                                      key={child.id}
                                      onClick={() => {
                                        setEditing({
                                          ...editing,
                                          category: `${root.name} › ${child.name}`,
                                        });
                                        setCategoryOpen(false);
                                      }}
                                    >
                                      <span
                                        className="sub-symbol"
                                        style={{
                                          color: visual.color,
                                          background: `${visual.color}18`,
                                        }}
                                      >
                                        <AppIcon name={visual.icon} size={16} />
                                      </span>
                                      <div>
                                        <b>{child.name}</b>
                                      </div>
                                    </button>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        );
                      })}
                  </div>
                </div>
              </div>
            )}
            {accountOpen && (
              <div
                className="account-picker-layer"
                onMouseDown={() => setAccountOpen(false)}
              >
                <div
                  className="account-picker-card"
                  onMouseDown={(event) => event.stopPropagation()}
                >
                  <h3>Seleziona conto</h3>
                  {accounts
                    .filter((account) => !account.archived)
                    .map((account) => (
                      <button
                        type="button"
                        key={account.id}
                        onClick={() => {
                          setEditing({ ...editing, account: account.name });
                          setAccountOpen(false);
                        }}
                      >
                        <span>
                          <AppIcon name={account.icon} size={18} />
                        </span>
                        <b>{account.name}</b>
                        <strong>
                          {accountMoney(account.balance, account.currency)}
                        </strong>
                      </button>
                    ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </article>
  );
}

function SettingsSection({
  accounts,
  categories,
  refresh,
  primaryCurrency,
  onChangePrimaryCurrency,
  dashboardAccountIds,
  onChangeDashboardAccounts,
}: {
  accounts: MoneyAccount[];
  categories: MoneyCategory[];
  refresh: () => Promise<void>;
  primaryCurrency: string;
  onChangePrimaryCurrency: (currency: string) => Promise<void>;
  dashboardAccountIds: string[];
  onChangeDashboardAccounts: (ids: string[]) => void;
}) {
  const [exporting, setExporting] = useState(false);
  const [budgetNotifications, setBudgetNotifications] = useState(
    () =>
      typeof window === "undefined" ||
      window.localStorage.getItem(BUDGET_NOTIFICATIONS_KEY) !== "false",
  );
  const exportAllData = async () => {
    setExporting(true);
    try {
      const supabase = getSupabaseBrowserClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) throw new Error("Sessione non disponibile");
      const tableNames = [
        "profiles",
        "accounts",
        "cards",
        "categories",
        "recurrences",
        "transactions",
        "budgets",
        "debts",
        "transaction_templates",
      ] as const;
      const entries = await Promise.all(
        tableNames.map(async (table) => {
          const { data, error } = await supabase
            .from(table)
            .select("*")
            .eq(table === "profiles" ? "id" : "user_id", user.id);
          if (error) throw error;
          return [table, data || []] as const;
        }),
      );
      const backup = {
        application: "Money Elite",
        version: "4.8",
        exportedAt: new Date().toISOString(),
        userId: user.id,
        data: Object.fromEntries(entries),
        localPreferences: {
          dashboard: window.localStorage.getItem(DASHBOARD_PREFERENCES_KEY),
          accountOrder: window.localStorage.getItem(ACCOUNT_ORDER_KEY),
          primaryCurrency: window.localStorage.getItem(PRIMARY_CURRENCY_KEY),
          budgetNotifications: window.localStorage.getItem(
            BUDGET_NOTIFICATIONS_KEY,
          ),
        },
      };
      const blob = new Blob([JSON.stringify(backup, null, 2)], {
        type: "application/json",
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `Money_Elite_backup_${toIsoDate(new Date())}.json`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      alert(
        error instanceof Error
          ? error.message
          : "Impossibile esportare il backup.",
      );
    } finally {
      setExporting(false);
    }
  };
  const selectableAccounts = accounts.filter(
    (account) => !account.archived && !account.hidden && !account.isContainer,
  );
  const toggleDashboardAccount = (accountId: string) => {
    const next = dashboardAccountIds.includes(accountId)
      ? dashboardAccountIds.filter((id) => id !== accountId)
      : [...dashboardAccountIds, accountId];
    onChangeDashboardAccounts(next);
  };
  return (
    <section className="section-page settings-page">
      <div className="section-toolbar">
        <button className="primary">Salva modifiche</button>
      </div>
      <article className="panel settings-card">
        <h3>Preferenze generali</h3>
        <label>
          Nome profilo
          <input defaultValue="Marco" />
        </label>
        <label>
          Valuta principale
          <select
            value={primaryCurrency}
            onChange={(event) =>
              void onChangePrimaryCurrency(event.target.value)
            }
          >
            {ISO_CURRENCIES.map((value) => (
              <option key={value}>{value}</option>
            ))}
          </select>
          <small>
            Usata per patrimonio, Dashboard, grafici, budget e statistiche.
          </small>
        </label>
        <label>
          Inizio del mese
          <select>
            <option>Giorno 1</option>
            <option>Giorno 27</option>
          </select>
        </label>
        <div className="toggle-row">
          <div>
            <b>Notifiche budget</b>
            <span>Avvisami quando raggiungo o supero il limite</span>
          </div>
          <input
            type="checkbox"
            checked={budgetNotifications}
            onChange={(event) => {
              const enabled = event.target.checked;
              setBudgetNotifications(enabled);
              window.localStorage.setItem(
                BUDGET_NOTIFICATIONS_KEY,
                String(enabled),
              );
              if (
                enabled &&
                "Notification" in window &&
                Notification.permission === "default"
              )
                void Notification.requestPermission();
            }}
          />
        </div>
      </article>

      <article className="panel settings-card dashboard-preferences">
        <div className="dashboard-preferences-heading">
          <div>
            <h3>Dashboard</h3>
            <p>
              Scegli i conti da mostrare nella card Conti. Il totale resta
              visibile solo nel Patrimonio.
            </p>
          </div>
          <span>{dashboardAccountIds.length} selezionati</span>
        </div>
        <div className="dashboard-account-preferences">
          {selectableAccounts.map((account) => (
            <label key={account.id}>
              <span className="dashboard-preference-icon">
                <AppIcon name={account.icon} size={18} />
              </span>
              <span>
                <b>{account.name}</b>
                <small>{money(account.balance)}</small>
              </span>
              <input
                type="checkbox"
                checked={dashboardAccountIds.includes(account.id)}
                onChange={() => toggleDashboardAccount(account.id)}
              />
            </label>
          ))}
          {!selectableAccounts.length && (
            <div className="empty">Nessun conto disponibile.</div>
          )}
        </div>
      </article>

      <TemplateManagementVisual accounts={accounts} categories={categories} />
      <CategoryManagement categories={categories} refresh={refresh} />
      <article className="panel settings-card">
        <h3>Dati e sicurezza</h3>
        <p className="setting-note">
          Scarica un backup JSON completo di profilo, conti, transazioni,
          pianificate, categorie, budget, carte e modelli.
        </p>
        <button
          className="outline"
          disabled={exporting}
          onClick={() => void exportAllData()}
        >
          {exporting ? "Preparazione backup…" : "↓ Esporta tutti i dati"}
        </button>
      </article>
    </section>
  );
}

function TransactionsSection({
  transactions,
  openTransaction,
}: {
  transactions: Transaction[];
  openTransaction: (t: Transaction) => void;
}) {
  const [query, setQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [month, setMonth] = useState(monthKeyFromDate(new Date()));
  const [nonAccountedOnly, setNonAccountedOnly] = useState(false);
  const visibleTransactions = useMemo(
    () => transactions.filter((t) => t.kind !== "transfer"),
    [transactions],
  );
  const filtered = useMemo(
    () =>
      visibleTransactions.filter((t) => {
        const text =
          `${t.label} ${t.category} ${t.account} ${t.notes ?? ""}`.toLowerCase();
        return (
          text.includes(query.toLowerCase()) &&
          dateInMonth(t.dateISO, month) &&
          (!nonAccountedOnly || t.accounted === false)
        );
      }),
    [visibleTransactions, query, month, nonAccountedOnly],
  );
  return (
    <section className="section-page">
      <article className="panel full-list compact-transaction-list">
        <div className="transactions-toolbar">
          <div className={`compact-search ${searchOpen ? "is-open" : ""}`}>
            <button
              aria-label={searchOpen ? "Chiudi ricerca" : "Cerca transazione"}
              title={searchOpen ? "Chiudi ricerca" : "Cerca transazione"}
              onClick={() => {
                setSearchOpen((value) => !value);
                if (searchOpen) setQuery("");
              }}
            >
              <AppIcon name={searchOpen ? "close" : "search"} size={18} />
            </button>
            {searchOpen && (
              <input
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Cerca..."
              />
            )}
          </div>
          <div className="period-nav icon-period-nav">
            <button
              aria-label="Mese precedente"
              title="Mese precedente"
              onClick={() => setMonth((value) => shiftMonthKey(value, -1))}
            >
              <AppIcon name="back" size={18} />
            </button>
            <strong>{monthLabel(month)}</strong>
            <button
              aria-label="Mese successivo"
              title="Mese successivo"
              onClick={() => setMonth((value) => shiftMonthKey(value, 1))}
            >
              <AppIcon name="forward" size={18} />
            </button>
          </div>
          <button
            type="button"
            className={`nc-filter ${nonAccountedOnly ? "active" : ""}`}
            aria-pressed={nonAccountedOnly}
            title="Mostra solo le transazioni non contabilizzate"
            onClick={() => setNonAccountedOnly((value) => !value)}
          >
            NC
          </button>
        </div>
        {filtered.map((t) => (
          <TransactionRow t={t} key={t.id} onOpen={openTransaction} />
        ))}
        {!filtered.length && (
          <div className="empty">
            {nonAccountedOnly
              ? `Nessuna transazione non contabilizzata in ${monthLabel(month)}.`
              : `Nessuna transazione trovata in ${monthLabel(month)}.`}
          </div>
        )}
      </article>
    </section>
  );
}

function UnaccountedTransactionsSection({
  transactions,
  openTransaction,
}: {
  transactions: Transaction[];
  openTransaction: (t: Transaction) => void;
}) {
  const [query, setQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const filtered = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    return transactions.filter((transaction) => {
      if (transaction.kind === "transfer" || transaction.accounted !== false)
        return false;
      const text =
        `${transaction.label} ${transaction.category} ${transaction.account} ${transaction.notes ?? ""}`.toLowerCase();
      return !normalizedQuery || text.includes(normalizedQuery);
    });
  }, [transactions, query]);

  return (
    <section className="section-page">
      <article className="panel full-list compact-transaction-list">
        <div className="transactions-toolbar">
          <div className={`compact-search ${searchOpen ? "is-open" : ""}`}>
            <button
              aria-label={searchOpen ? "Chiudi ricerca" : "Cerca transazione"}
              title={searchOpen ? "Chiudi ricerca" : "Cerca transazione"}
              onClick={() => {
                setSearchOpen((value) => !value);
                if (searchOpen) setQuery("");
              }}
            >
              <AppIcon name={searchOpen ? "close" : "search"} size={18} />
            </button>
            {searchOpen && (
              <input
                autoFocus
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Cerca..."
              />
            )}
          </div>
          <span className="nc-filter active" title="Da contabilizzare">
            NC
          </span>
        </div>
        {filtered.map((transaction) => (
          <TransactionRow
            t={transaction}
            key={transaction.id}
            onOpen={openTransaction}
          />
        ))}
        {!filtered.length && (
          <div className="empty">
            {query.trim()
              ? "Nessuna transazione non contabilizzata corrisponde alla ricerca."
              : "Nessuna transazione da contabilizzare."}
          </div>
        )}
      </article>
    </section>
  );
}

function TransactionModal({
  kind,
  close,
  add,
  accounts,
  cards,
  categories,
  preset = "normal",
  defaultAccount,
  cardId,
  initial,
  editing = false,
  refundSource,
}: {
  kind: ActionKind;
  close: () => void;
  add: (t: Transaction) => void | Promise<void>;
  accounts: MoneyAccount[];
  cards: MoneyCard[];
  categories: MoneyCategory[];
  preset?: "normal" | "planned" | "subscription";
  defaultAccount?: string;
  cardId?: string;
  initial?: Transaction;
  editing?: boolean;
  refundSource?: Transaction;
}) {
  const usableAccounts = accounts.filter(
    (account) => !account.archived && !account.isContainer,
  );
  const accountDisplayName = (account: MoneyAccount) => {
    const parent = accounts.find((item) => item.id === account.parentAccountId);
    return parent ? `${parent.name} › ${account.name}` : account.name;
  };
  const [from, setFrom] = useState(
    (defaultAccount &&
    usableAccounts.some((account) => account.name === defaultAccount)
      ? defaultAccount
      : "") ||
      initial?.account ||
      usableAccounts[0]?.name ||
      "",
  );
  const [to, setTo] = useState(
    initial?.destinationAccountName ||
      initial?.destinationAccountId ||
      usableAccounts.find(
        (account) =>
          account.name !==
          (defaultAccount || initial?.account || usableAccounts[0]?.name),
      )?.name ||
      "",
  );
  const [selectedAccount, setSelectedAccount] = useState(
    (defaultAccount &&
    usableAccounts.some((account) => account.name === defaultAccount)
      ? defaultAccount
      : "") ||
      initial?.account ||
      "",
  );
  const [selectedCardId, setSelectedCardId] = useState<string | null>(
    cardId || initial?.cardId || null,
  );
  const [accounted, setAccounted] = useState(initial?.accounted ?? false);
  const [planned, setPlanned] = useState(
    initial?.planned ?? preset !== "normal",
  );
  const [subscription, setSubscription] = useState(
    initial?.subscription ?? preset === "subscription",
  );
  const [autoAccounted, setAutoAccounted] = useState(
    initial?.automaticAccounting ?? true,
  );
  const [categoryOpen, setCategoryOpen] = useState(
    !initial && !refundSource && kind !== "transfer",
  );
  const [templateOpen, setTemplateOpen] = useState(false);
  const [templates, setTemplates] = useState<TransactionTemplate[]>([]);
  const [amountValue, setAmountValue] = useState(
    initial ? amountInput(Math.abs(initial.amount)) : "",
  );
  const [receivedValue, setReceivedValue] = useState(
    initial?.destinationAmount ? amountInput(initial.destinationAmount) : "",
  );
  const [notesValue, setNotesValue] = useState(initial?.notes ?? "");
  const [categoryQuery, setCategoryQuery] = useState("");
  const [amountPadTarget, setAmountPadTarget] = useState<
    "amount" | "received" | "voucher" | null
  >(null);
  const pickerTouchY = useRef<number | null>(null);
  const categoryLayerRef = useRef<HTMLDivElement | null>(null);
  const transactionModalRef = useRef<HTMLFormElement | null>(null);
  const [accountOpen, setAccountOpen] = useState(false);
  const [dateOpen, setDateOpen] = useState(false);
  const [selectedDateISO, setSelectedDateISO] = useState(
    initial?.dateISO || toIsoDate(new Date()),
  );
  const [expandedCategory, setExpandedCategory] = useState("");
  const [selectedCategory, setSelectedCategory] = useState(
    initial?.category ||
      (kind === "income" ? "Reddito › Stipendio" : "Alimenti › Pranzi/Cene"),
  );
  const mealVoucherAccount = accounts.find(
    (account) => account.type === "meal_vouchers",
  );
  const voucherValue = mealVoucherAccount?.voucherUnitValue || 8;
  const [voucherCount, setVoucherCount] = useState(() =>
    initial?.voucherCount != null ? String(initial.voucherCount) : "",
  );
  const parsedVoucherCount = Number.parseInt(voucherCount, 10);
  const validVoucherCount =
    Number.isFinite(parsedVoucherCount) && parsedVoucherCount > 0
      ? parsedVoucherCount
      : 0;
  const [frequency, setFrequency] = useState<Transaction["frequency"]>(
    initial?.frequency ?? "monthly",
  );
  const [intervalCount, setIntervalCount] = useState(
    initial?.intervalCount ?? 1,
  );
  const [occurrenceLimit, setOccurrenceLimit] = useState(
    initial?.occurrenceLimit ?? 0,
  );
  useEffect(() => {
    const refreshTemplates = () => setTemplates(loadTransactionTemplates());
    refreshTemplates();
    window.addEventListener("money-elite-templates-changed", refreshTemplates);
    return () =>
      window.removeEventListener(
        "money-elite-templates-changed",
        refreshTemplates,
      );
  }, []);
  const isTransfer = kind === "transfer";
  const selectedCard = cards.find((card) => card.id === selectedCardId);
  const sourceAccount = usableAccounts.find((account) => account.name === from);
  const destinationAccount = usableAccounts.find(
    (account) => account.name === to,
  );
  const transactionAccount = selectedCard
    ? usableAccounts.find(
        (account) => account.id === selectedCard.linkedAccountId,
      )
    : usableAccounts.find((account) => account.name === selectedAccount);
  const amountCurrency = isTransfer
    ? sourceAccount?.currency || "EUR"
    : transactionAccount?.currency || "EUR";
  const proposedReceived = (
    raw: string,
    source = sourceAccount,
    destination = destinationAccount,
  ) => {
    const sent = Math.abs(parseItalianAmount(raw));
    if (!source || !destination) return sent;
    return (
      (sent / Math.max(source.exchangeRate || 1, 0.00000001)) *
      Math.max(destination.exchangeRate || 1, 0.00000001)
    );
  };
  const setSentAmount = (value: string) => {
    setAmountValue(value);
    if (isTransfer) setReceivedValue(amountInput(proposedReceived(value)));
  };
  const openAmountPad = (
    target: "amount" | "received" | "voucher",
    event: React.PointerEvent<HTMLInputElement>,
  ) => {
    if (
      typeof window !== "undefined" &&
      window.matchMedia("(max-width: 620px)").matches
    ) {
      event.preventDefault();
      event.currentTarget.blur();
      setAmountPadTarget(target);
    }
  };
  const nextAmountValue = (current: string, key: string) => {
    if (key === "backspace") return current.slice(0, -1);
    if (key === ",")
      return !current.includes(",") && !current.includes(".")
        ? `${current || "0"},`
        : current;
    if (/^\d$/.test(key)) {
      const decimal = current.split(/[,.]/)[1] || "";
      if (
        (current.includes(",") || current.includes(".")) &&
        decimal.length >= 2
      )
        return current;
      return current === "0" ? key : `${current}${key}`;
    }
    return current;
  };
  const pressAmountKey = (key: string) => {
    if (amountPadTarget === "amount")
      setAmountValue((current) => {
        const next = nextAmountValue(current, key);
        if (isTransfer) setReceivedValue(amountInput(proposedReceived(next)));
        return next;
      });
    else if (amountPadTarget === "received")
      setReceivedValue((current) => nextAmountValue(current, key));
    else if (amountPadTarget === "voucher")
      setVoucherCount((current) =>
        key === ","
          ? current
          : nextAmountValue(current, key).replace(/\D/g, ""),
      );
  };
  const containCategoryTouch = (event: React.TouchEvent<HTMLDivElement>) => {
    const currentY = event.touches[0]?.clientY ?? pickerTouchY.current;
    if (currentY == null) return;
    const previousY = pickerTouchY.current ?? currentY;
    pickerTouchY.current = currentY;
    const tree = (event.target as HTMLElement).closest(
      ".category-tree",
    ) as HTMLElement | null;
    if (!tree) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    const movingDown = currentY > previousY;
    const atTop = tree.scrollTop <= 0;
    const atBottom =
      Math.ceil(tree.scrollTop + tree.clientHeight) >= tree.scrollHeight;
    if (
      tree.scrollHeight <= tree.clientHeight ||
      (movingDown && atTop) ||
      (!movingDown && atBottom)
    )
      event.preventDefault();
    event.stopPropagation();
  };
  useEffect(() => {
    if (!categoryOpen) return;
    const layer = categoryLayerRef.current;
    const modal = transactionModalRef.current;
    if (!layer || !modal) return;
    const modalScroll = modal.scrollTop;
    const keepModalStill = () => {
      if (modal.scrollTop !== modalScroll) modal.scrollTop = modalScroll;
    };
    let lastY = 0;
    const start = (event: TouchEvent) => {
      lastY = event.touches[0]?.clientY ?? 0;
    };
    const move = (event: TouchEvent) => {
      const currentY = event.touches[0]?.clientY ?? lastY;
      const tree = (event.target as HTMLElement).closest(
        ".category-tree",
      ) as HTMLElement | null;
      const movingDown = currentY > lastY;
      lastY = currentY;
      const canScroll = tree && tree.scrollHeight > tree.clientHeight;
      const atTop = !tree || tree.scrollTop <= 0;
      const atBottom =
        !tree ||
        Math.ceil(tree.scrollTop + tree.clientHeight) >= tree.scrollHeight;
      if (!canScroll || (movingDown && atTop) || (!movingDown && atBottom))
        event.preventDefault();
      event.stopPropagation();
    };
    layer.addEventListener("touchstart", start, { passive: true });
    layer.addEventListener("touchmove", move, { passive: false });
    modal.addEventListener("scroll", keepModalStill, { passive: true });
    return () => {
      layer.removeEventListener("touchstart", start);
      layer.removeEventListener("touchmove", move);
      modal.removeEventListener("scroll", keepModalStill);
    };
  }, [categoryOpen]);
  useEffect(() => {
    if (isTransfer && !initial?.destinationAmount)
      setReceivedValue(amountInput(proposedReceived(amountValue)));
  }, [from, to]);
  const isMealVoucher = mealVoucherLeaf(selectedCategory);
  const pickerKind = refundSource
    ? "expense"
    : kind === "income"
      ? "income"
      : "expense";
  const categoryGroups = categories
    .filter((category) => category.kind === pickerKind && !category.parentId)
    .sort((a, b) => a.name.localeCompare(b.name, "it"))
    .map((root) => ({
      root,
      children: categories
        .filter((category) => category.parentId === root.id)
        .sort((a, b) => a.name.localeCompare(b.name, "it")),
    }));
  const normalizedCategoryQuery = categoryQuery.trim().toLocaleLowerCase("it");
  const visibleCategoryGroups = categoryGroups
    .map((group) => {
      const rootMatches = group.root.name
        .toLocaleLowerCase("it")
        .includes(normalizedCategoryQuery);
      return {
        ...group,
        children:
          normalizedCategoryQuery && !rootMatches
            ? group.children.filter((child) =>
                child.name
                  .toLocaleLowerCase("it")
                  .includes(normalizedCategoryQuery),
              )
            : group.children,
      };
    })
    .filter(
      (group) =>
        !normalizedCategoryQuery ||
        group.root.name
          .toLocaleLowerCase("it")
          .includes(normalizedCategoryQuery) ||
        group.children.length > 0,
    );
  const labels =
    kind === "expense"
      ? {
          eyebrow: "NUOVA USCITA",
          title: "Registra un’uscita",
          save: "Salva uscita",
          planned: "Uscita pianificata",
        }
      : kind === "income"
        ? {
            eyebrow: "NUOVA ENTRATA",
            title: "Registra un’entrata",
            save: "Salva entrata",
            planned: "Entrata pianificata",
          }
        : {
            eyebrow: "GIROCONTO",
            title: "Trasferisci fondi",
            save: "Trasferisci",
            planned: "Trasferimento pianificato",
          };
  const submit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const raw = isMealVoucher
      ? validVoucherCount * voucherValue
      : parseItalianAmount(fd.get("amount"));
    if (isMealVoucher && validVoucherCount < 1) {
      alert("Inserisci il numero dei buoni pasto.");
      return;
    }
    const notes = notesValue.trim();
    const category = isTransfer ? "Trasferimento tra conti" : selectedCategory;
    const categoryTitle =
      selectedCategory.split("›").at(-1)?.trim() || selectedCategory;
    const destinationAmount = isTransfer
      ? Math.abs(parseItalianAmount(receivedValue))
      : null;
    void add({
      id: editing && initial ? initial.id : crypto.randomUUID(),
      label: isTransfer
        ? "Giroconto"
        : `${categoryTitle}${refundSource ? " (Rimborso)" : ""}`,
      category,
      account: isTransfer ? from : selectedAccount,
      notes,
      cardId: isTransfer ? null : selectedCardId,
      destinationAccountId: isTransfer ? to : null,
      destinationAccountName: isTransfer ? to : null,
      date: formatItalianDate(selectedDateISO),
      dateISO: selectedDateISO,
      amount: kind === "expense" ? -Math.abs(raw) : Math.abs(raw),
      destinationAmount,
      exchangeRate:
        isTransfer && Math.abs(raw) > 0 && destinationAmount
          ? destinationAmount / Math.abs(raw)
          : null,
      currency: amountCurrency,
      destinationCurrency: destinationAccount?.currency,
      icon: refundSource
        ? "refund"
        : isTransfer
          ? "transfer"
          : kind === "expense"
            ? "expense"
            : "income",
      color: refundSource
        ? "green"
        : isTransfer
          ? "blue"
          : kind === "expense"
            ? "orange"
            : "green",
      accounted: planned ? false : accounted,
      isRefund: Boolean(refundSource),
      refundOf: refundSource?.id,
      kind: isTransfer ? "transfer" : refundSource ? "refund" : kind,
      voucherCount: isMealVoucher ? validVoucherCount : null,
      planned,
      subscription,
      automaticAccounting: autoAccounted,
      frequency,
      intervalCount,
      occurrenceLimit: occurrenceLimit > 0 ? occurrenceLimit : null,
      recurrenceId: editing ? (initial?.recurrenceId ?? null) : null,
      dueDate: editing ? (initial?.dueDate ?? null) : null,
      confirmedAt: editing ? (initial?.confirmedAt ?? null) : null,
    });
  };
  return (
    <div className="modal-backdrop">
      <form
        ref={transactionModalRef}
        className={`modal${categoryOpen ? " category-lock-active" : ""}`}
        onSubmit={submit}
      >
        <div className={`modal-accent ${kind}`} />
        <div className="modal-title">
          <div>
            <small>
              {refundSource
                ? "NUOVO RIMBORSO"
                : editing && subscription
                  ? "MODIFICA ABBONAMENTO"
                  : editing && planned
                    ? "MODIFICA PIANIFICATA"
                    : editing
                      ? "MODIFICA TRANSAZIONE"
                      : initial
                        ? "DUPLICA TRANSAZIONE"
                        : preset === "subscription"
                          ? "NUOVO ABBONAMENTO"
                          : preset === "planned"
                            ? "NUOVA PIANIFICATA"
                            : labels.eyebrow}
            </small>
            <h2>
              {refundSource
                ? "Registra il rimborso"
                : editing && subscription
                  ? "Modifica l’abbonamento"
                  : editing && planned
                    ? "Modifica la transazione pianificata"
                    : editing
                      ? "Modifica la transazione"
                      : initial
                        ? "Controlla la copia"
                        : preset === "subscription"
                          ? "Crea un abbonamento"
                          : preset === "planned"
                            ? "Crea una transazione pianificata"
                            : labels.title}
            </h2>
          </div>
        </div>
        {refundSource && (
          <div className="refund-source">
            <span>Spesa originale</span>
            <b>{refundSource.label}</b>
            <small>
              {money(Math.abs(refundSource.amount))} · {refundSource.account} ·{" "}
              {refundSource.date}
            </small>
          </div>
        )}
        {isMealVoucher ? (
          <div className="transaction-voucher-box">
            <div className="voucher-explainer">
              <span className="real-icon">
                <AppIcon name="voucher" size={21} />
              </span>
              <div>
                <b>
                  {kind === "income"
                    ? "Carica buoni pasto"
                    : "Utilizza buoni pasto"}
                </b>
                <small>
                  Il valore unitario impostato nel conto è {money(voucherValue)}
                  .
                </small>
              </div>
            </div>
            <label>
              Numero di buoni
              <input
                name="voucherCount"
                type="text"
                inputMode="none"
                value={voucherCount}
                onPointerDown={(event) => openAmountPad("voucher", event)}
                onChange={(e) =>
                  setVoucherCount(e.target.value.replace(/\D/g, ""))
                }
                required
              />
            </label>
            <input
              name="amount"
              type="hidden"
              value={validVoucherCount * voucherValue}
            />
            <div className="voucher-calculation">
              <span>
                {voucherCount || "0"} × {money(voucherValue)}
              </span>
              <strong>{money(validVoucherCount * voucherValue)}</strong>
            </div>
          </div>
        ) : (
          <label>
            {isTransfer ? "Importo inviato" : "Valore"}
            <div className="amount-input">
              <span>{amountCurrency}</span>
              <input
                name="amount"
                type="text"
                inputMode="none"
                required
                placeholder="0,00"
                value={amountValue}
                onPointerDown={(event) => openAmountPad("amount", event)}
                onChange={(event) => setSentAmount(event.target.value)}
              />
            </div>
          </label>
        )}
        {isTransfer ? (
          <div className="transfer-fields">
            <label>
              Da
              <select
                className="hierarchical-account-select"
                value={from}
                onChange={(e) => {
                  setFrom(e.target.value);
                  if (e.target.value === to)
                    setTo(
                      usableAccounts.find(
                        (account) => account.name !== e.target.value,
                      )?.name || "",
                    );
                }}
              >
                {usableAccounts.map((account) => (
                  <option key={account.id} value={account.name}>
                    {accountDisplayName(account)}
                  </option>
                ))}
              </select>
              <small>
                Disponibile:{" "}
                {accountMoney(
                  usableAccounts.find((account) => account.name === from)
                    ?.balance || 0,
                  usableAccounts.find((account) => account.name === from)
                    ?.currency,
                )}
              </small>
            </label>
            <div className="transfer-arrow">↓</div>
            <label>
              A
              <select
                className="hierarchical-account-select"
                value={to}
                onChange={(e) => setTo(e.target.value)}
              >
                {usableAccounts.map((account) => (
                  <option
                    key={account.id}
                    value={account.name}
                    disabled={account.name === from}
                  >
                    {accountDisplayName(account)}
                  </option>
                ))}
              </select>
              <small>
                Saldo:{" "}
                {accountMoney(
                  usableAccounts.find((account) => account.name === to)
                    ?.balance || 0,
                  usableAccounts.find((account) => account.name === to)
                    ?.currency,
                )}
              </small>
            </label>
            {sourceAccount &&
              destinationAccount &&
              sourceAccount.currency !== destinationAccount.currency && (
                <>
                  <label>
                    Importo ricevuto
                    <div className="amount-input received">
                      <span>{destinationAccount.currency}</span>
                      <input
                        type="text"
                        inputMode="none"
                        required
                        value={receivedValue}
                        onPointerDown={(event) =>
                          openAmountPad("received", event)
                        }
                        onChange={(event) =>
                          setReceivedValue(event.target.value)
                        }
                      />
                    </div>
                  </label>
                  <div className="effective-exchange-rate">
                    <span>Cambio applicato</span>
                    <b>
                      1 {sourceAccount.currency} ={" "}
                      {Math.abs(parseItalianAmount(amountValue)) > 0
                        ? (
                            Math.abs(parseItalianAmount(receivedValue)) /
                            Math.abs(parseItalianAmount(amountValue))
                          ).toLocaleString("it-IT", {
                            maximumFractionDigits: 6,
                          })
                        : "—"}{" "}
                      {destinationAccount.currency}
                    </b>
                  </div>
                </>
              )}
          </div>
        ) : (
          <>
            <label>
              <span className="field-label-heading">
                <span>Categoria e sottocategoria</span>
              </span>
              <button
                type="button"
                className="category-select"
                onClick={() => setCategoryOpen(true)}
              >
                <span>⌘</span>
                <b>
                  {refundSource
                    ? `Rimborso · ${selectedCategory}`
                    : selectedCategory}
                </b>
                <i>⌄</i>
              </button>
            </label>
            <label>
              Conto
              <button
                type="button"
                className="category-select account-select"
                disabled={isMealVoucher}
                onClick={() => setAccountOpen(true)}
              >
                <span>
                  <AppIcon name="accounts" size={16} />
                </span>
                <b>
                  {selectedCard?.name || selectedAccount || "Seleziona conto"}
                </b>
                <i>⌄</i>
              </button>
              {isMealVoucher && (
                <small className="auto-account-note">
                  {mealVoucherAccount?.name || "Buoni pasto"} selezionato
                  automaticamente
                </small>
              )}
            </label>
          </>
        )}
        <label>
          Data
          <button
            type="button"
            className="date-wheel-trigger"
            onClick={() => setDateOpen(true)}
          >
            <span>◫</span>
            <b>{formatItalianDate(selectedDateISO)}</b>
            <i>›</i>
          </button>
        </label>
        {!planned && (
          <div className="modal-toggle">
            <div>
              <b>Contabilizzata</b>
              <span>
                Disattivala se il movimento deve ancora essere verificato
              </span>
            </div>
            <button
              type="button"
              className={accounted ? "on" : ""}
              onClick={() => setAccounted((x) => !x)}
            >
              <i />
            </button>
          </div>
        )}
        {!refundSource && preset === "normal" && (
          <div className="modal-toggle">
            <div>
              <b>{labels.planned}</b>
              <span>Programma il movimento per una data futura</span>
            </div>
            <button
              type="button"
              className={planned ? "on" : ""}
              onClick={() => setPlanned((x) => !x)}
            >
              <i />
            </button>
          </div>
        )}
        {planned && (
          <div className="planning-details">
            <p>A partire dalla data selezionata</p>
            <div className="form-grid">
              <label>
                Ripeti ogni
                <input
                  type="number"
                  min="1"
                  value={intervalCount}
                  onChange={(event) =>
                    setIntervalCount(
                      Math.max(1, Number(event.target.value) || 1),
                    )
                  }
                />
              </label>
              <label>
                Frequenza
                <select
                  value={frequency}
                  onChange={(event) =>
                    setFrequency(event.target.value as Transaction["frequency"])
                  }
                >
                  <option value="daily">Giorno</option>
                  <option value="weekly">Settimana</option>
                  <option value="monthly">Mese</option>
                  <option value="yearly">Anno</option>
                </select>
              </label>
            </div>
            <label>
              Numero di volte
              <input
                type="number"
                min="0"
                value={occurrenceLimit}
                onChange={(event) =>
                  setOccurrenceLimit(
                    Math.max(0, Number(event.target.value) || 0),
                  )
                }
                placeholder="0 significa senza limiti"
              />
            </label>
            <div className="modal-toggle">
              <div>
                <b>Contabilizzazione automatica</b>
                <span>Il movimento sarà contabilizzato alla scadenza</span>
              </div>
              <button
                type="button"
                className={autoAccounted ? "on" : ""}
                onClick={() => setAutoAccounted((x) => !x)}
              >
                <i />
              </button>
            </div>
            {kind === "expense" && preset !== "subscription" && (
              <div className="modal-toggle">
                <div>
                  <b>È un abbonamento?</b>
                  <span>Mostralo nella pagina Abbonamenti</span>
                </div>
                <button
                  type="button"
                  className={subscription ? "on" : ""}
                  onClick={() => setSubscription((x) => !x)}
                >
                  <i />
                </button>
              </div>
            )}
            <label>
              Promemoria
              <select defaultValue="Nessun promemoria">
                <option>Nessun promemoria</option>
                <option>Il giorno prima</option>
                <option>3 giorni prima</option>
                <option>7 giorni prima</option>
              </select>
            </label>
          </div>
        )}
        {!isTransfer && (
          <label>
            Note
            <textarea
              name="notes"
              rows={3}
              value={notesValue}
              onChange={(event) => setNotesValue(event.target.value)}
              placeholder="Aggiungi una nota (opzionale)"
            />
          </label>
        )}
        <div className="modal-actions">
          <button type="button" className="cancel" onClick={close}>
            Annulla
          </button>
          <button className={`save-action ${kind}`}>
            {refundSource ? "Salva rimborso" : labels.save}
          </button>
        </div>
        {categoryOpen && (
          <div
            ref={categoryLayerRef}
            className="picker-dim-layer keyboard-aware-picker"
            onMouseDown={() => setCategoryOpen(false)}
            onWheel={(event) => event.stopPropagation()}
            onTouchStart={(event) => {
              pickerTouchY.current = event.touches[0]?.clientY ?? null;
            }}
            onTouchMove={containCategoryTouch}
            onTouchEnd={() => {
              pickerTouchY.current = null;
            }}
          >
            <div
              className="category-picker"
              onMouseDown={(event) => event.stopPropagation()}
            >
              <div className="category-picker-title">
                <div>
                  <small>SELEZIONA CATEGORIA</small>
                  <h3>Categoria e sottocategoria</h3>
                </div>
                <div className="category-picker-actions">
                  <button
                    type="button"
                    className="template-trigger picker-template-trigger"
                    onClick={() => {
                      setCategoryOpen(false);
                      setTemplateOpen(true);
                    }}
                    aria-label="Apri modelli"
                    title="Modelli"
                  >
                    <AppIcon name="star" size={21} />
                  </button>
                  <button
                    type="button"
                    onClick={() => setCategoryOpen(false)}
                    aria-label="Chiudi"
                  >
                    <AppIcon name="close" size={21} />
                  </button>
                </div>
              </div>
              <div className="category-search">
                <AppIcon name="search" size={15} />
                <input
                  enterKeyHint="search"
                  value={categoryQuery}
                  onChange={(event) => setCategoryQuery(event.target.value)}
                  placeholder="Cerca categoria..."
                />
              </div>
              <div className="category-tree">
                {visibleCategoryGroups.map(({ root, children }) => {
                  const rootStyle = categoryVisual(root);
                  const expanded =
                    Boolean(normalizedCategoryQuery) ||
                    expandedCategory === root.name;
                  return (
                    <div className="category-group" key={root.id}>
                      <button
                        type="button"
                        onClick={() => {
                          if (!children.length) {
                            setSelectedCategory(root.name);
                            setCategoryOpen(false);
                            if (!selectedAccount) setAccountOpen(true);
                          } else
                            setExpandedCategory(
                              expandedCategory === root.name ? "" : root.name,
                            );
                        }}
                      >
                        <span
                          className="real-icon"
                          style={{
                            color: rootStyle.color,
                            background: `${rootStyle.color}18`,
                          }}
                        >
                          <AppIcon name={rootStyle.icon} size={16} />
                        </span>
                        <b>{root.name}</b>
                        <i>
                          <AppIcon
                            name={
                              !children.length
                                ? "forward"
                                : expanded
                                  ? "up"
                                  : "down"
                            }
                            size={15}
                          />
                        </i>
                      </button>
                      {expanded && children.length > 0 && (
                        <div className="subcategory-list">
                          {children.map((child) => {
                            const childStyle = categoryVisual(child);
                            const voucher = mealVoucherLeaf(child.name);
                            return (
                              <button
                                type="button"
                                className="subcategory-choice"
                                key={child.id}
                                onClick={() => {
                                  setSelectedCategory(
                                    `${root.name} › ${child.name}`,
                                  );
                                  if (voucher) {
                                    setSelectedAccount(
                                      mealVoucherAccount?.name || "Buoni pasto",
                                    );
                                    setSelectedCardId(null);
                                  }
                                  setCategoryOpen(false);
                                  if (!voucher) setAccountOpen(true);
                                }}
                              >
                                <span
                                  className="sub-symbol real-icon"
                                  style={{
                                    color: childStyle.color,
                                    background: `${childStyle.color}18`,
                                  }}
                                >
                                  <AppIcon name={childStyle.icon} size={16} />
                                </span>
                                <div>
                                  <b>{child.name}</b>
                                </div>
                                <i>
                                  <AppIcon name="forward" size={14} />
                                </i>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
                {!visibleCategoryGroups.length && (
                  <div className="empty">Nessuna categoria trovata.</div>
                )}
              </div>
            </div>
          </div>
        )}
        {templateOpen && (
          <div
            className="template-picker-layer"
            onMouseDown={() => setTemplateOpen(false)}
          >
            <div
              className="template-picker-card"
              onMouseDown={(event) => event.stopPropagation()}
            >
              <div className="template-picker-title">
                <div>
                  <small>COMPILAZIONE AUTOMATICA</small>
                  <h3>Seleziona un modello</h3>
                </div>
                <button type="button" onClick={() => setTemplateOpen(false)}>
                  <AppIcon name="close" />
                </button>
              </div>
              <div className="template-picker-list">
                {templates
                  .filter((template) => template.kind === kind)
                  .map((template) => {
                    const visual = categoryVisualByName(
                      template.category,
                      categories,
                    );
                    return (
                      <button
                        type="button"
                        key={template.id}
                        onClick={() => {
                          setAmountValue(amountInput(template.amount));
                          setSelectedCategory(template.category);
                          setSelectedAccount(template.account);
                          setSelectedCardId(null);
                          setNotesValue(template.notes);
                          setTemplateOpen(false);
                          setCategoryOpen(false);
                        }}
                      >
                        <span
                          style={{
                            color: visual.color,
                            background: `${visual.color}18`,
                          }}
                        >
                          <AppIcon name={visual.icon} size={18} />
                        </span>
                        <div>
                          <b>{template.name}</b>
                          <small>
                            {template.category} · {template.account}
                          </small>
                        </div>
                        <strong>{money(template.amount)}</strong>
                      </button>
                    );
                  })}
                {!templates.some((template) => template.kind === kind) && (
                  <div className="empty">
                    Nessun modello per questa operazione.
                  </div>
                )}
              </div>
              <button
                type="button"
                className="new-template-from-transaction"
                onClick={() => {
                  const name = window.prompt("Nome del nuovo modello");
                  if (!name?.trim()) return;
                  const amount = Math.abs(parseItalianAmount(amountValue));
                  if (!amount) {
                    alert("Inserisci prima il valore della transazione.");
                    return;
                  }
                  const next = [
                    ...templates,
                    {
                      id: crypto.randomUUID(),
                      name: name.trim(),
                      kind: kind as "income" | "expense",
                      amount,
                      category: selectedCategory,
                      account: selectedAccount,
                      notes: notesValue,
                    },
                  ];
                  setTemplates(next);
                  saveTransactionTemplates(next);
                  setTemplateOpen(false);
                }}
              >
                <AppIcon name="plus" size={16} /> Salva i dati attuali come
                nuovo modello
              </button>
            </div>
          </div>
        )}
        {accountOpen && (
          <div className="account-picker-layer">
            <div className="account-picker-card">
              <h3>Seleziona conto</h3>
              {usableAccounts.map((account) => (
                <button
                  type="button"
                  key={account.id}
                  onClick={() => {
                    setSelectedAccount(account.name);
                    setSelectedCardId(null);
                    setAccountOpen(false);
                  }}
                >
                  <span>
                    <AppIcon name={account.icon} size={18} />
                  </span>
                  <b>{account.name}</b>
                  <strong>{money(account.balance)}</strong>
                </button>
              ))}
              {cards
                .filter((card) => !card.archived)
                .map((card) => {
                  const linked = usableAccounts.find(
                    (account) => account.id === card.linkedAccountId,
                  );
                  return (
                    <button
                      type="button"
                      key={card.id}
                      onClick={() => {
                        setSelectedAccount(linked?.name || "");
                        setSelectedCardId(card.id);
                        setAccountOpen(false);
                      }}
                    >
                      <span>
                        <AppIcon name="card" size={18} />
                      </span>
                      <b>{card.name}</b>
                      <strong>Carta di credito</strong>
                    </button>
                  );
                })}
              <button
                type="button"
                className="cancel-picker"
                onClick={() => setAccountOpen(false)}
              >
                Annulla
              </button>
            </div>
          </div>
        )}
        {dateOpen && (
          <div className="date-picker-layer">
            <div className="date-picker-card">
              <h3>Seleziona data</h3>
              <input
                className="native-date-input"
                type="date"
                value={selectedDateISO}
                onChange={(event) => setSelectedDateISO(event.target.value)}
              />
              <div className="date-picker-actions">
                <button type="button" onClick={() => setDateOpen(false)}>
                  Annulla
                </button>
                <button type="button" onClick={() => setDateOpen(false)}>
                  Conferma
                </button>
              </div>
            </div>
          </div>
        )}
        {amountPadTarget && (
          <div
            className="money-keypad-layer"
            onPointerDown={(event) => {
              if (event.target === event.currentTarget)
                setAmountPadTarget(null);
            }}
          >
            <div className="money-keypad">
              <div className="money-keypad-head">
                <span>
                  {amountPadTarget === "voucher"
                    ? "BUONI"
                    : amountPadTarget === "received"
                      ? destinationAccount?.currency
                      : amountCurrency}
                </span>
                <strong>
                  {amountPadTarget === "voucher"
                    ? voucherCount || "0"
                    : amountPadTarget === "received"
                      ? receivedValue || "0,00"
                      : amountValue || "0,00"}
                </strong>
                <button
                  type="button"
                  onPointerDown={(event) => {
                    event.preventDefault();
                    pressAmountKey("backspace");
                  }}
                  aria-label="Cancella ultima cifra"
                >
                  <AppIcon name="back" size={22} />
                </button>
              </div>
              <div className="money-keypad-grid">
                {["1", "2", "3", "4", "5", "6", "7", "8", "9", ",", "0"].map(
                  (key) => (
                    <button
                      type="button"
                      key={key}
                      disabled={amountPadTarget === "voucher" && key === ","}
                      onPointerDown={(event) => {
                        event.preventDefault();
                        pressAmountKey(key);
                      }}
                    >
                      {key}
                    </button>
                  ),
                )}
                <button
                  type="button"
                  className={`money-keypad-confirm ${kind}`}
                  onPointerDown={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                  }}
                  onPointerUp={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    window.setTimeout(() => setAmountPadTarget(null), 100);
                  }}
                  onClick={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                  }}
                  aria-label="Chiudi tastierino"
                >
                  <AppIcon name="check" size={28} />
                </button>
              </div>
            </div>
          </div>
        )}
      </form>
    </div>
  );
}

function TransactionDetail({
  transaction,
  close,
  account,
  duplicate,
  edit,
  remove,
  refund,
  skip,
  repeatNow,
}: {
  transaction: Transaction;
  close: () => void;
  account: () => void;
  duplicate: () => void;
  edit: () => void;
  remove: () => void;
  refund: () => void;
  skip?: () => void;
  repeatNow?: () => void;
}) {
  const [menu, setMenu] = useState(false);
  const canRefund = transaction.amount < 0 && !transaction.isRefund;
  const isPlanned = Boolean(transaction.dueDate && !transaction.confirmedAt);
  return (
    <div className="modal-backdrop">
      <article className="transaction-detail">
        <div className="transaction-detail-head">
          <button onClick={close} aria-label="Chiudi">
            <AppIcon name="back" />
          </button>
          <div>
            <small>TRANSAZIONE</small>
            <h2>
              {transaction.kind === "transfer"
                ? "Giroconto"
                : transaction.label}
            </h2>
          </div>
          <button onClick={() => setMenu((x) => !x)} aria-label="Altre azioni">
            <AppIcon name="more" />
          </button>
          {menu && (
            <div className="transaction-detail-menu">
              {isPlanned && skip && (
                <button onClick={skip}>
                  <AppIcon name="planned" size={16} /> Salta ripetizione
                </button>
              )}
              {isPlanned && repeatNow && (
                <button onClick={repeatNow}>
                  <AppIcon name="repeat" size={16} /> Ripeti ora
                </button>
              )}
              {canRefund && !isPlanned && (
                <button onClick={refund}>
                  <AppIcon name="refund" size={16} /> Rimborso
                </button>
              )}
              <button onClick={duplicate}>
                <AppIcon name="plus" size={16} /> Duplica transazione
              </button>
              <button onClick={edit}>
                <AppIcon name="edit" size={16} /> Modifica transazione
              </button>
              <button className="danger" onClick={remove}>
                <AppIcon name="trash" size={16} /> Elimina transazione
              </button>
            </div>
          )}
        </div>
        <div className={`transaction-detail-icon ${transaction.color}`}>
          <AppIcon
            name={transaction.isRefund ? "refund" : transaction.icon}
            size={26}
          />
        </div>
        <strong
          className={`transaction-detail-amount ${transaction.amount > 0 ? "positive" : ""}`}
        >
          {transaction.amount > 0 ? "+" : ""}
          {accountMoney(transaction.amount, transaction.currency)}
        </strong>
        {transaction.isRefund && (
          <span className="refund-badge">
            Rimborso collegato alla spesa originale
          </span>
        )}
        <div className="transaction-detail-data">
          <div>
            <span>Categoria</span>
            <b>
              {transaction.kind === "transfer"
                ? "Giroconto"
                : transaction.category}
            </b>
          </div>
          <div>
            <span>Conto</span>
            <b>{transaction.account}</b>
          </div>
          {transaction.kind === "transfer" && (
            <div>
              <span>Trasferimento</span>
              <b>
                {transaction.account} →{" "}
                {transaction.destinationAccountName || "Conto destinazione"}
              </b>
            </div>
          )}
          {transaction.kind === "transfer" && transaction.destinationAmount && (
            <div>
              <span>Importo ricevuto</span>
              <b>
                {accountMoney(
                  transaction.destinationAmount,
                  transaction.destinationCurrency,
                )}
              </b>
            </div>
          )}
          {transaction.kind === "transfer" && transaction.exchangeRate && (
            <div>
              <span>Cambio storico</span>
              <b>
                1 {transaction.currency} ={" "}
                {transaction.exchangeRate.toLocaleString("it-IT", {
                  maximumFractionDigits: 6,
                })}{" "}
                {transaction.destinationCurrency}
              </b>
            </div>
          )}
          {transaction.kind !== "transfer" && transaction.notes?.trim() && (
            <div>
              <span>Note</span>
              <b>{transaction.notes}</b>
            </div>
          )}
          <div>
            <span>Data</span>
            <b>{transaction.date}</b>
          </div>
          <div>
            <span>Stato</span>
            <b>
              {transaction.accounted === false
                ? "Da contabilizzare"
                : "Contabilizzata"}
            </b>
          </div>
        </div>
        {transaction.accounted === false && !isPlanned && (
          <button className="account-transaction" onClick={account}>
            <AppIcon name="check" size={17} /> Contabilizza
          </button>
        )}
        {transaction.isRefund && (
          <p className="refund-note">
            Questo movimento riduce il totale delle spese e non viene
            conteggiato tra le entrate.
          </p>
        )}
      </article>
    </div>
  );
}

export default function Home() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [active, setActive] = useState<Section>("Dashboard");
  const [mobileNav, setMobileNav] = useState(false);
  const [modal, setModal] = useState<{
    kind: ActionKind;
    preset: "normal" | "planned" | "subscription";
    defaultAccount?: string;
    cardId?: string;
    initial?: Transaction;
    editing?: boolean;
    refundSource?: Transaction;
    recurrenceEditId?: string;
  } | null>(null);
  const [financingModal, setFinancingModal] = useState<
    MoneyFinancing | "new" | null
  >(null);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [accounts, setAccounts] = useState<MoneyAccount[]>([]);
  const [primaryCurrency, setPrimaryCurrency] = useState("EUR");
  const [dashboardAccountIds, setDashboardAccountIds] = useState<string[]>(
    () => {
      if (typeof window === "undefined") return [];
      try {
        const saved = JSON.parse(
          window.localStorage.getItem(DASHBOARD_PREFERENCES_KEY) || "{}",
        ) as DashboardPreferences;
        return Array.isArray(saved.accountIds) ? saved.accountIds : [];
      } catch {
        return [];
      }
    },
  );
  const [categories, setCategories] = useState<MoneyCategory[]>([]);
  const [cards, setCards] = useState<MoneyCard[]>([]);
  const [budgets, setBudgets] = useState<MoneyBudget[]>([]);
  const [recurrences, setRecurrences] = useState<MoneyRecurrence[]>([]);
  const [financings, setFinancings] = useState<MoneyFinancing[]>([]);
  const confirmingRecurrences = useRef(new Set<string>());
  const [dataBusy, setDataBusy] = useState(true);
  const [dataError, setDataError] = useState("");
  const [isOnline, setIsOnline] = useState(true);
  const [offlinePendingCount, setOfflinePendingCount] = useState(0);
  const loadedLocalUser = useRef<string | null>(null);
  const refreshRunning = useRef(false);
  const refreshAgain = useRef<User | null>(null);
  const currentUserId = useRef<string | null>(null);
  currentUserId.current = user?.id ?? null;
  const [selectedTransaction, setSelectedTransaction] =
    useState<Transaction | null>(null);
  useEffect(() => {
    if (user) void syncTransactionTemplates();
  }, [user?.id]);
  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      window.scrollTo({ top: 0, left: 0, behavior: "instant" });
      document.documentElement.scrollTop = 0;
      document.body.scrollTop = 0;
      document
        .querySelector("main")
        ?.scrollTo({ top: 0, left: 0, behavior: "instant" });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [active]);
  const refreshSequence = useRef(0);
  const queuedRow = (payload: OfflineTransactionPayload): MoneyTransaction => ({
    id: payload.id,
    kind: payload.kind,
    accountId: payload.account_id,
    cardId: payload.card_id,
    destinationAccountId: payload.destination_account_id,
    categoryId: payload.category_id,
    recurrenceId: null,
    refundOfId: null,
    amount: payload.amount,
    voucherCount: payload.voucher_count,
    transactionDate: payload.transaction_date,
    dueDate: null,
    confirmedAt: payload.confirmed_at,
    accountedAt: payload.accounted_at,
    notes: payload.notes ?? "",
    destinationAmount: payload.destination_amount,
    exchangeRate: payload.exchange_rate,
  });
  const accountsWithQueue = (
    base: MoneyAccount[],
    queued: OfflineTransactionPayload[],
  ) =>
    queued.reduce((current, payload) => {
      if (payload.card_id) return current;
      return current.map((account) => {
        let delta = 0;
        if (payload.kind === "transfer") {
          if (account.id === payload.account_id) delta -= payload.amount;
          if (account.id === payload.destination_account_id)
            delta += payload.destination_amount ?? payload.amount;
        } else if (account.id === payload.account_id) {
          delta += payload.kind === "expense" ? -payload.amount : payload.amount;
        }
        return delta
          ? {
              ...account,
              balance: account.balance + delta,
              voucherCount: account.type === "meal_vouchers" ? remainingVouchers(account.balance + delta, account.voucherUnitValue) : account.voucherCount,
            }
          : account;
      });
    }, base.map(account => account.type === "meal_vouchers" ? { ...account, voucherCount: remainingVouchers(account.balance, account.voucherUnitValue) } : account));
  const applySnapshot = async (
    data: MoneyDataSnapshot,
    activeUser: User,
    includeQueue = true,
  ) => {
    const queue = includeQueue
      ? await listOfflineTransactions(activeUser.id)
      : [];
    if (currentUserId.current !== activeUser.id) return;
    const existingIds = new Set(data.transactions.map((item) => item.id));
    const queuedPayloads = queue.filter((item) => !existingIds.has(item.id)).map((item) => item.payload);
    const orderedAccounts = accountsWithQueue(data.accounts, queuedPayloads);
    setAccounts(orderedAccounts);
    setPrimaryCurrency(data.primaryCurrency);
    window.localStorage.setItem(PRIMARY_CURRENCY_KEY, data.primaryCurrency);
    setCategories(data.categories);
    setCards(data.cards);
    setBudgets(data.budgets);
    setRecurrences(data.recurrences);
    setFinancings(data.financings);
    setTransactions([
      ...queuedPayloads.map((payload) => ({
        ...transactionFromDatabase(
          queuedRow(payload),
          orderedAccounts,
          data.categories,
          data.cards,
        ),
        offlinePending: true,
      })),
      ...data.transactions.map((row) =>
        transactionFromDatabase(
          row,
          orderedAccounts,
          data.categories,
          data.cards,
        ),
      ),
    ]);
    setOfflinePendingCount(queue.length);
  };
  const flushOfflineQueue = async (activeUser: User) => {
    const queue = await listOfflineTransactions(activeUser.id);
    const uploaded: string[] = [];
    for (const item of queue) {
      const { error } = await withDeadline(getSupabaseBrowserClient()
        .from("transactions")
        .upsert(item.payload, { onConflict: "id", ignoreDuplicates: true }));
      if (error) throw error;
      uploaded.push(item.id);
    }
    // Keep the durable queue until a fresh server snapshot has been saved.
    return uploaded;
  };
  const accrueDailyInterest = async (
    data: Awaited<ReturnType<typeof loadMoneyData>>,
    activeUser: User,
  ) => {
    const deposits = data.accounts.filter(
      (account) =>
        !account.archived &&
        !account.isContainer &&
        account.accountRole === "deposit" &&
        account.annualInterestRate > 0,
    );
    if (!deposits.length) return false;
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    const cutoff = toIsoDate(yesterday);
    let changed = false;
    for (const account of deposits) {
      const last = account.interestLastAccrualDate || cutoff;
      const cursor = new Date(`${last}T12:00:00`);
      cursor.setDate(cursor.getDate() + 1);
      let generated = 0;
      let remainder = Math.max(
        0,
        Math.min(0.0099999999, account.interestRemainder || 0),
      );
      while (toIsoDate(cursor) <= cutoff) {
        const date = toIsoDate(cursor);
        const balanceAtDate =
          account.openingBalance +
          data.transactions
            .filter(
              (transaction) =>
                (!transaction.cardId ||
                  transaction.kind === "card_repayment") &&
                (transaction.accountId === account.id ||
                  transaction.destinationAccountId === account.id) &&
                (!transaction.dueDate || transaction.confirmedAt) &&
                transaction.transactionDate <= date,
            )
            .reduce((sum, transaction) => {
              if (transaction.kind === "transfer")
                return transaction.accountId === account.id
                  ? sum - transaction.amount
                  : sum + (transaction.destinationAmount ?? transaction.amount);
              if (transaction.accountId !== account.id) return sum;
              return (
                sum +
                (transaction.kind === "expense" ||
                transaction.kind === "card_repayment"
                  ? -transaction.amount
                  : transaction.amount)
              );
            }, 0) +
          generated;
        const exactDailyInterest =
          (Math.max(0, balanceAtDate) * account.annualInterestRate) / 100 / 365;
        const accumulated = exactDailyInterest + remainder;
        const interest = Math.floor((accumulated + 1e-10) * 100) / 100;
        remainder = Math.max(0, accumulated - interest);
        if (interest > 0) {
          const interestCategory = data.categories.find(
            (category) =>
              category.kind === "income" &&
              category.name.toLocaleLowerCase("it-IT") === "interessi maturati",
          );
          const { error } = await getSupabaseBrowserClient()
            .from("transactions")
            .insert({
              user_id: activeUser.id,
              kind: "income",
              account_id: account.id,
              category_id: interestCategory?.id ?? null,
              amount: interest,
              transaction_date: date,
              confirmed_at: new Date().toISOString(),
              accounted_at: new Date().toISOString(),
              notes: "Interesse giornaliero automatico",
            });
          if (!error) {
            generated += interest;
            changed = true;
          } else if (error.code !== "23505") throw error;
        }
        cursor.setDate(cursor.getDate() + 1);
      }
      if (!account.interestLastAccrualDate || last < cutoff) {
        const { error } = await getSupabaseBrowserClient()
          .from("accounts")
          .update({
            interest_last_accrual_date: cutoff,
            interest_remainder: remainder,
          })
          .eq("id", account.id);
        if (error) throw error;
        changed = true;
      }
    }
    return changed;
  };
  const refreshData = async (activeUser = user) => {
    if (!activeUser) return;
    if (refreshRunning.current) {
      refreshAgain.current = activeUser;
      return;
    }
    refreshRunning.current = true;
    const sequence = ++refreshSequence.current;
    try {
      // Show the saved data before contacting the network, even if onLine is true.
      if (loadedLocalUser.current !== activeUser.id) {
        const cached = await loadOfflineSnapshot(activeUser.id).catch(() => null);
        if (currentUserId.current !== activeUser.id) return;
        if (cached) {
          await applySnapshot(cached.data, activeUser);
          loadedLocalUser.current = activeUser.id;
          setDataBusy(false);
        }
      }
      if (!navigator.onLine) {
        const cached = await loadOfflineSnapshot(activeUser.id);
        if (!cached)
          throw new Error(
            "serve una prima apertura con Internet per salvare i dati sul dispositivo",
          );
        if (sequence !== refreshSequence.current) return;
        await applySnapshot(cached.data, activeUser);
        setIsOnline(false);
        setDataError("");
        return;
      }
      const uploaded = await flushOfflineQueue(activeUser);
      let data = await withDeadline(loadMoneyData(getSupabaseBrowserClient(), activeUser.id));
      if (await withDeadline(accrueDailyInterest(data, activeUser)))
        data = await withDeadline(loadMoneyData(getSupabaseBrowserClient(), activeUser.id));

      // Saving a transaction triggers both the explicit refresh below and a
      // Supabase realtime event. Never let an older/slower refresh overwrite a
      // newer snapshot, otherwise balances can temporarily revert or jump.
      if (sequence !== refreshSequence.current || currentUserId.current !== activeUser.id) return;
      await saveOfflineSnapshot(activeUser.id, data);
      for (const id of uploaded) await removeOfflineTransaction(id);
      await applySnapshot(data, activeUser);
      loadedLocalUser.current = activeUser.id;
      setIsOnline(true);
      setDataError("");
    } catch (error) {
      if (sequence !== refreshSequence.current || currentUserId.current !== activeUser.id) return;
      console.error(error);
      setIsOnline(false);
      const cached = await loadOfflineSnapshot(activeUser.id).catch(() => null);
      if (cached) {
        await applySnapshot(cached.data, activeUser);
        setDataError(
          "Connessione assente: stai usando i dati salvati sul dispositivo.",
        );
        return;
      }
      const message =
        typeof error === "object" && error && "message" in error
          ? String(error.message)
          : "Errore sconosciuto";
      setDataError(`Sincronizzazione non completata: ${message}`);
    } finally {
      refreshRunning.current = false;
      if (sequence === refreshSequence.current && currentUserId.current === activeUser.id) setDataBusy(false);
      if (refreshAgain.current) {
        const nextUser = refreshAgain.current;
        refreshAgain.current = null;
        if (currentUserId.current === nextUser.id) void refreshData(nextUser);
      }
    }
  };
  const saveTransaction = async (transaction: Transaction) => {
    if (!user) return;
    if (modal?.editing && transactions.find((item) => item.id === transaction.id)?.offlinePending) {
      setDataError("Attendi la sincronizzazione del movimento prima di modificarlo.");
      return;
    }
    if (
      !isOnline &&
      (modal?.editing ||
        transaction.planned ||
        transaction.isRefund ||
        Boolean(transaction.recurrenceId))
    ) {
      setDataError(
        "Offline puoi aggiungere soltanto una nuova entrata, uscita o giroconto semplice.",
      );
      return;
    }
    const supabase = getSupabaseBrowserClient();
    const account = accounts.find((item) => item.name === transaction.account);
    const destinationAccount = accounts.find(
      (item) =>
        item.name === transaction.destinationAccountId ||
        item.id === transaction.destinationAccountId,
    );
    const leafName = transaction.category
      .replace("Rimborso · ", "")
      .split("›")
      .at(-1)
      ?.trim();
    const category = categories.find(
      (item) =>
        item.name === leafName &&
        item.kind ===
          (transaction.amount < 0
            ? "expense"
            : transaction.isRefund
              ? "expense"
              : "income"),
    );
    if (!account) {
      setDataError("Seleziona un conto valido prima di salvare.");
      return;
    }
    if (transaction.amount < 0 && !transaction.planned && category) {
      const transactionDate = transaction.dateISO ?? toIsoDate(new Date());
      const budget = budgets.find(
        (item) =>
          (item.categoryId === category.id ||
            item.categoryId === category.parentId) &&
          budgetIsApplicable(item, transactionDate),
      );
      if (budget) {
        const budgetCategoryIds = new Set([
          budget.categoryId,
          ...categories
            .filter((child) => child.parentId === budget.categoryId)
            .map((child) => child.id),
        ]);
        const bounds = budgetBounds(budget, transactionDate);
        const alreadySpent = netBudgetSpend(
          transactions.filter((item) => item.id !== transaction.id),
          budgetCategoryIds,
          bounds.start,
          bounds.end,
        );
        const projected = alreadySpent + Math.abs(transaction.amount);
        if (projected >= budget.amount) {
          const exceeded = projected > budget.amount;
          const message = `Hai ${exceeded ? "superato" : "raggiunto"} il budget “${transaction.category}” (${accountMoney(projected, primaryCurrency)} su ${accountMoney(budget.amount, primaryCurrency)}). Continuare?`;
          if (!window.confirm(message)) return;
          if (
            window.localStorage.getItem(BUDGET_NOTIFICATIONS_KEY) !== "false" &&
            "Notification" in window
          ) {
            if (Notification.permission === "granted")
              new Notification("Budget raggiunto", {
                body: message.replace(" Continuare?", ""),
              });
            else if (Notification.permission === "default")
              void Notification.requestPermission().then((permission) => {
                if (permission === "granted")
                  new Notification("Budget raggiunto", {
                    body: message.replace(" Continuare?", ""),
                  });
              });
          }
        }
      }
    }
    let recurrenceId: string | null = transaction.recurrenceId ?? null;
    if (modal?.recurrenceEditId) {
      const { error } = await supabase
        .from("recurrences")
        .update({
          account_id: account.id,
          card_id: transaction.cardId ?? null,
          destination_account_id:
            transaction.kind === "transfer"
              ? (destinationAccount?.id ?? null)
              : null,
          category_id:
            transaction.kind === "transfer" ? null : (category?.id ?? null),
          kind:
            transaction.kind === "transfer"
              ? "transfer"
              : transaction.amount < 0
                ? "expense"
                : "income",
          amount: Math.abs(transaction.amount),
          frequency: transaction.frequency ?? "monthly",
          interval_count: transaction.intervalCount ?? 1,
          occurrence_limit: transaction.occurrenceLimit ?? null,
          next_date: transaction.dateISO ?? toIsoDate(new Date()),
          automatic_accounting: transaction.automaticAccounting ?? false,
          is_subscription: transaction.subscription ?? false,
          notes: transaction.notes?.trim() || transaction.label,
        })
        .eq("id", modal.recurrenceEditId);
      if (error) {
        setDataError(error.message);
        return;
      }
      setModal(null);
      await refreshData(user);
      return;
    }
    if (transaction.planned && !recurrenceId) {
      const { data: recurrence, error } = await supabase
        .from("recurrences")
        .insert({
          user_id: user.id,
          account_id: account.id,
          card_id: transaction.cardId ?? null,
          destination_account_id:
            transaction.kind === "transfer" ? destinationAccount?.id : null,
          category_id: category?.id ?? null,
          kind:
            transaction.kind === "transfer"
              ? "transfer"
              : transaction.amount < 0
                ? "expense"
                : "income",
          amount: Math.abs(transaction.amount),
          frequency: transaction.frequency ?? "monthly",
          interval_count: transaction.intervalCount ?? 1,
          occurrence_limit: transaction.occurrenceLimit ?? null,
          next_date: transaction.dateISO ?? toIsoDate(new Date()),
          automatic_accounting: transaction.automaticAccounting ?? false,
          is_subscription: transaction.subscription ?? false,
          notes: transaction.notes?.trim() || transaction.label,
        })
        .select("id")
        .single();
      if (error) {
        setDataError(error.message);
        return;
      }
      recurrenceId = recurrence?.id ?? null;
    }
    const keepsOriginalInstallmentLink = Boolean(
      modal?.editing &&
      transaction.recurrenceId &&
      transaction.dueDate &&
      transaction.confirmedAt,
    );
    const payload = {
      id: transaction.id,
      user_id: user.id,
      kind: transaction.isRefund
        ? "refund"
        : transaction.kind === "transfer"
          ? "transfer"
          : transaction.amount < 0
            ? "expense"
            : "income",
      account_id: account.id,
      card_id: transaction.cardId ?? null,
      destination_account_id:
        transaction.kind === "transfer"
          ? (destinationAccount?.id ?? null)
          : null,
      category_id: category?.id ?? null,
      recurrence_id: recurrenceId,
      refund_of_id: transaction.isRefund
        ? (transaction.refundOf ?? null)
        : null,
      transfer_group_id:
        transaction.kind === "transfer" ? crypto.randomUUID() : null,
      amount: Math.abs(transaction.amount),
      destination_amount:
        transaction.kind === "transfer"
          ? transaction.destinationAmount || Math.abs(transaction.amount)
          : null,
      exchange_rate:
        transaction.kind === "transfer" ? transaction.exchangeRate || 1 : null,
      voucher_count: transaction.voucherCount ?? null,
      transaction_date: transaction.dateISO ?? toIsoDate(new Date()),
      due_date: transaction.planned
        ? (transaction.dateISO ?? toIsoDate(new Date()))
        : keepsOriginalInstallmentLink
          ? transaction.dueDate
          : null,
      confirmed_at: transaction.planned
        ? null
        : keepsOriginalInstallmentLink
          ? transaction.confirmedAt
          : new Date().toISOString(),
      accounted_at: transaction.accounted ? new Date().toISOString() : null,
      notes: transaction.notes?.trim() || null,
    };
    const optimisticVisual = category ? categoryVisual(category) : null;
    const queueLocally = !modal?.editing && !transaction.planned &&
      !transaction.isRefund && !recurrenceId;
    if (queueLocally) {
      try {
        await enqueueOfflineTransaction({
          id: transaction.id, userId: user.id,
          createdAt: new Date().toISOString(),
          payload: payload as OfflineTransactionPayload,
        });
      } catch {
        setDataError("Impossibile salvare sul dispositivo. Il movimento non è stato salvato: riprova senza chiudere la schermata.");
        return;
      }
    }
    const optimisticTransaction: Transaction = {
      ...transaction,
      accountId: account.id,
      categoryId: category?.id ?? null,
      icon: category ? categoryVisual(category).icon : transaction.icon,
      categoryColor: optimisticVisual?.color ?? transaction.categoryColor,
      dateISO: transaction.dateISO ?? toIsoDate(new Date()),
      date: formatItalianDate(transaction.dateISO ?? toIsoDate(new Date())),
      confirmedAt: transaction.planned
        ? null
        : keepsOriginalInstallmentLink
          ? transaction.confirmedAt
          : new Date().toISOString(),
      dueDate: transaction.planned
        ? (transaction.dateISO ?? toIsoDate(new Date()))
        : keepsOriginalInstallmentLink
          ? transaction.dueDate
          : null,
      accounted: Boolean(transaction.accounted),
      offlinePending: queueLocally,
    };
    setTransactions((current) =>
      modal?.editing
        ? current.map((item) =>
            item.id === transaction.id ? optimisticTransaction : item,
          )
        : [optimisticTransaction, ...current],
    );
    setModal(null);
    if (queueLocally) {
      const offlinePayload = payload as OfflineTransactionPayload;
      setOfflinePendingCount((count) => count + 1);
      setAccounts((current) => accountsWithQueue(current, [offlinePayload]));
      setDataError("");
      if (navigator.onLine) void refreshData(user);
      return;
    }
    const result = modal?.editing
      ? await supabase
          .from("transactions")
          .update(payload)
          .eq("id", transaction.id)
      : await supabase.from("transactions").insert(payload);
    if (result.error) {
      setDataError(result.error.message);
      await refreshData(user);
      return;
    }
    await refreshData(user);
  };
  const saveFinancing = async (
    draft: FinancingDraft,
    existing?: MoneyFinancing,
  ) => {
    if (!user) return;
    if (!isOnline) {
      setDataError("La gestione dei finanziamenti richiede una connessione Internet.");
      return;
    }
    const supabase = getSupabaseBrowserClient();
    const regular =
      draft.installmentSchedule[1]?.amount ??
      draft.installmentSchedule[0]?.amount ??
      Math.floor((draft.totalRepayment / draft.installmentCount) * 100) / 100;
    const finalAmount = draft.installmentSchedule.at(-1)?.amount ?? regular;
    if (existing) {
      const { error: recurrenceError } = await supabase
        .from("recurrences")
        .update({
          account_id: draft.accountId,
          card_id: draft.cardId,
          category_id: draft.categoryId,
          amount:
            draft.installmentSchedule[
              Math.min(
                existing.installmentSchedule.length,
                draft.installmentSchedule.length,
              ) - 1
            ]?.amount ?? regular,
          occurrence_limit: draft.installmentCount,
          next_date:
            draft.installmentSchedule.find(
              (_, index) =>
                index >=
                recurrences.find((item) => item.id === existing.recurrenceId)
                  ?.occurrenceCount!,
            )?.date ?? draft.firstDueDate,
          automatic_accounting: draft.automaticAccounting,
          notes: draft.name,
        })
        .eq("id", existing.recurrenceId);
      if (recurrenceError) throw recurrenceError;
      const { error: financeError } = await supabase
        .from("financings")
        .update({
          name: draft.name,
          lender: draft.lender || null,
          purchase_amount: draft.purchaseAmount,
          financed_amount: draft.financedAmount,
          total_repayment: draft.totalRepayment,
          installment_count: draft.installmentCount,
          regular_installment_amount: regular,
          final_installment_amount: finalAmount,
          first_due_date: draft.firstDueDate,
          installment_schedule: draft.installmentSchedule,
          notes: draft.notes || null,
        })
        .eq("id", existing.id);
      if (financeError) throw financeError;
      await refreshData(user);
      return;
    }
    const { data: recurrence, error: recurrenceError } = await supabase
      .from("recurrences")
      .insert({
        user_id: user.id,
        account_id: draft.accountId,
        card_id: draft.cardId,
        category_id: draft.categoryId,
        kind: "expense",
        amount: regular,
        frequency: "monthly",
        interval_count: 1,
        occurrence_limit: draft.installmentCount,
        occurrence_count: 0,
        next_date: draft.firstDueDate,
        automatic_accounting: draft.automaticAccounting,
        is_subscription: false,
        active: true,
        notes: draft.name,
      })
      .select("id")
      .single();
    if (recurrenceError) throw recurrenceError;
    const { error: financingError } = await supabase.from("financings").insert({
      user_id: user.id,
      recurrence_id: recurrence.id,
      name: draft.name,
      lender: draft.lender || null,
      purchase_amount: draft.purchaseAmount,
      financed_amount: draft.financedAmount,
      total_repayment: draft.totalRepayment,
      installment_count: draft.installmentCount,
      regular_installment_amount: regular,
      final_installment_amount: finalAmount,
      first_due_date: draft.firstDueDate,
      status: "active",
      notes: draft.notes || null,
      installment_schedule: draft.installmentSchedule,
    });
    if (financingError) {
      await supabase.from("recurrences").delete().eq("id", recurrence.id);
      throw financingError;
    }
    await refreshData(user);
  };
  const moveAccount = async (accountId: string, direction: -1 | 1) => {
    const active = accounts.filter((account) => !account.archived);
    const index = active.findIndex((account) => account.id === accountId);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= active.length) return;
    [active[index], active[target]] = [active[target], active[index]];
    setAccounts((current) => [
      ...active,
      ...current.filter((account) => account.archived),
    ]);
    const results = await Promise.all(
      active.map((account, position) =>
        getSupabaseBrowserClient()
          .from("accounts")
          .update({ sort_order: position })
          .eq("id", account.id),
      ),
    );
    const error = results.find((result) => result.error)?.error;
    if (error) {
      setDataError(error.message);
      await refreshData(user);
      return;
    }
    await refreshData(user);
  };
  const openRecurrenceEditor = (
    recurrence: MoneyRecurrence,
    duplicate = false,
  ) => {
    const category = categories.find(
      (item) => item.id === recurrence.categoryId,
    );
    const parent = category?.parentId
      ? categories.find((item) => item.id === category.parentId)
      : null;
    const categoryLabel = category
      ? parent
        ? `${parent.name} › ${category.name}`
        : category.name
      : recurrence.kind === "transfer"
        ? "Trasferimento tra conti"
        : "Senza categoria";
    const account = accounts.find((item) => item.id === recurrence.accountId);
    const destination = accounts.find(
      (item) => item.id === recurrence.destinationAccountId,
    );
    const card = cards.find((item) => item.id === recurrence.cardId);
    const voucherValue =
      accounts.find((item) => item.type === "meal_vouchers")
        ?.voucherUnitValue || 8;
    const isVoucher = category?.name === "Buoni pasto";
    const initial: Transaction = {
      id: duplicate ? crypto.randomUUID() : recurrence.id,
      label:
        recurrence.notes ||
        category?.name ||
        (recurrence.kind === "transfer" ? "Giroconto" : "Pianificata"),
      category: categoryLabel,
      account: account?.name || "",
      notes: recurrence.notes,
      destinationAccountId: destination?.name || null,
      destinationAccountName: destination?.name || null,
      date: formatItalianDate(recurrence.nextDate),
      dateISO: recurrence.nextDate,
      amount:
        recurrence.kind === "expense"
          ? -Math.abs(recurrence.amount)
          : Math.abs(recurrence.amount),
      icon: category?.icon || recurrence.kind,
      color: category?.color || "#7c65b5",
      accounted: false,
      accountId: recurrence.accountId ?? undefined,
      cardId: card?.id ?? null,
      categoryId: recurrence.categoryId,
      recurrenceId: duplicate ? null : recurrence.id,
      kind: recurrence.kind,
      voucherCount: isVoucher
        ? Math.max(1, Math.round(recurrence.amount / voucherValue))
        : null,
      planned: true,
      subscription: recurrence.isSubscription,
      automaticAccounting: recurrence.automaticAccounting,
      frequency: recurrence.frequency,
      intervalCount: recurrence.intervalCount,
      occurrenceLimit: recurrence.occurrenceLimit,
    };
    setModal({
      kind: recurrence.kind,
      preset: recurrence.isSubscription ? "subscription" : "planned",
      defaultAccount: account?.name,
      cardId: card?.id,
      initial,
      editing: !duplicate,
      recurrenceEditId: duplicate ? undefined : recurrence.id,
    });
  };
  const accountTransaction = async () => {
    if (transactions.find((item) => item.id === selectedTransaction?.id)?.offlinePending) {
      setDataError("Attendi la sincronizzazione del movimento prima di contabilizzarlo.");
      return;
    }
    if (!isOnline) {
      setDataError("Per contabilizzare una transazione serve Internet.");
      return;
    }
    if (!selectedTransaction) return;
    const transactionId = selectedTransaction.id;
    setTransactions((current) =>
      current.map((item) =>
        item.id === transactionId ? { ...item, accounted: true } : item,
      ),
    );
    setSelectedTransaction(null);
    const { error } = await getSupabaseBrowserClient()
      .from("transactions")
      .update({ accounted_at: new Date().toISOString() })
      .eq("id", selectedTransaction.id);
    if (error) {
      setDataError(error.message);
      await refreshData();
      return;
    }
    await refreshData();
  };
  const beginRefund = () => {
    if (transactions.find((item) => item.id === selectedTransaction?.id)?.offlinePending) {
      setDataError("Attendi la sincronizzazione del movimento prima di rimborsarlo.");
      return;
    }
    if (!isOnline) {
      setDataError("Per creare un rimborso serve Internet.");
      return;
    }
    if (!selectedTransaction) return;
    const original = selectedTransaction;
    setSelectedTransaction(null);
    const today = toIsoDate(new Date());
    setModal({
      kind: "income",
      preset: "normal",
      defaultAccount: original.account,
      initial: {
        ...original,
        id: crypto.randomUUID(),
        amount: Math.abs(original.amount),
        dateISO: today,
        date: formatItalianDate(today),
        accounted: false,
      },
      refundSource: original,
    });
  };
  useEffect(() => {
    const supabase = getSupabaseBrowserClient();
    let active = true;
    const localUser = getLocallyStoredUser();
    if (localUser) {
      setUser(localUser);
      setAuthReady(true);
    }
    withDeadline(supabase.auth.getSession()).then(({ data, error }) => {
      if (!active) return;
      if (error) throw error;
      setUser(data.session?.user ?? null);
      setAuthReady(true);
    }).catch(() => {
      if (!active) return;
      setAuthReady(true);
      setIsOnline(false);
    });
    const { data: listener } = supabase.auth.onAuthStateChange(
      (_event, session) => {
        setUser(session?.user ?? null);
        setAuthReady(true);
      },
    );
    return () => { active = false; listener.subscription.unsubscribe(); };
  }, []);

  useEffect(() => {
    const updateConnection = () => setIsOnline(navigator.onLine);
    updateConnection();
    window.addEventListener("online", updateConnection);
    window.addEventListener("offline", updateConnection);
    if ("serviceWorker" in navigator)
      void navigator.serviceWorker.register(assetPath("/sw.js")).catch(console.error);
    return () => {
      window.removeEventListener("online", updateConnection);
      window.removeEventListener("offline", updateConnection);
    };
  }, []);

  useEffect(() => {
    if (!user) return;
    if (loadedLocalUser.current !== user.id) setDataBusy(true);
    void refreshData(user);
    if (!isOnline) return;
    const supabase = getSupabaseBrowserClient();
    const channel = supabase
      .channel(`money-elite-${user.id}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "accounts",
          filter: `user_id=eq.${user.id}`,
        },
        () => void refreshData(user),
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "transactions",
          filter: `user_id=eq.${user.id}`,
        },
        () => void refreshData(user),
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "recurrences",
          filter: `user_id=eq.${user.id}`,
        },
        () => void refreshData(user),
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "financings",
          filter: `user_id=eq.${user.id}`,
        },
        () => void refreshData(user),
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "budgets",
          filter: `user_id=eq.${user.id}`,
        },
        () => void refreshData(user),
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "transaction_templates",
          filter: `user_id=eq.${user.id}`,
        },
        () => void syncTransactionTemplates(),
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, isOnline]);

  useEffect(() => {
    if (!user) return;
    const retry = () => {
      if (navigator.onLine && document.visibilityState === "visible") void refreshData(user);
    };
    const timer = window.setInterval(retry, 30000);
    window.addEventListener("focus", retry);
    document.addEventListener("visibilitychange", retry);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", retry);
      document.removeEventListener("visibilitychange", retry);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  const signOut = async () => {
    await getSupabaseBrowserClient().auth.signOut();
    setUser(null);
  };

  const saveAccount = async (draft: AccountDraft, account?: MoneyAccount) => {
    if (!user) return;
    const payload = {
      user_id: user.id,
      name: draft.name,
      type: draft.type,
      opening_balance: draft.openingBalance,
      verify_accounting: draft.verifyAccounting,
      voucher_unit_value:
        draft.type === "meal_vouchers" ? draft.voucherUnitValue : null,
      notes: draft.notes || null,
      icon: draft.icon,
      currency: draft.currency,
      exchange_rate: draft.type === "meal_vouchers" ? 1 : draft.exchangeRate,
      is_container: draft.isContainer,
      parent_account_id: draft.parentAccountId,
      account_role: draft.accountRole,
      annual_interest_rate: draft.annualInterestRate,
      interest_last_accrual_date:
        account?.interestLastAccrualDate ??
        (draft.accountRole === "deposit"
          ? toIsoDate(new Date(Date.now() - 86400000))
          : null),
      sort_order:
        account?.sortOrder ??
        Math.max(-1, ...accounts.map((item) => item.sortOrder || 0)) + 1,
      color: draft.type === "meal_vouchers" ? "#7051bf" : "#4f9d82",
    };
    const result = account
      ? await getSupabaseBrowserClient()
          .from("accounts")
          .update(payload)
          .eq("id", account.id)
      : await getSupabaseBrowserClient().from("accounts").insert(payload);
    if (result.error) {
      setDataError(result.error.message);
      return;
    }
    await refreshData(user);
  };
  const changePrimaryCurrency = async (currency: string) => {
    if (!user) return;
    const { error } = await getSupabaseBrowserClient()
      .from("profiles")
      .update({ currency })
      .eq("id", user.id);
    if (error) {
      setDataError(error.message);
      return;
    }
    setPrimaryCurrency(currency);
    window.localStorage.setItem(PRIMARY_CURRENCY_KEY, currency);
    await refreshData(user);
  };
  const toggleAccount = async (account: MoneyAccount) => {
    const { error } = await getSupabaseBrowserClient()
      .from("accounts")
      .update({ hidden_from_totals: !account.hidden })
      .eq("id", account.id);
    if (error) {
      setDataError(error.message);
      return;
    }
    await refreshData();
  };
  const archiveAccount = async (account: MoneyAccount) => {
    if (
      account.isContainer &&
      accounts.some(
        (item) => item.parentAccountId === account.id && !item.archived,
      )
    ) {
      setDataError(
        "Prima di archiviare un contenitore, sposta o archivia tutti i conti che contiene.",
      );
      return;
    }
    if (
      !window.confirm(
        `Archiviare il conto “${account.name}”? Le transazioni resteranno nei bilanci e non sarà più possibile aggiungerne di nuove.`,
      )
    )
      return;
    const { error } = await getSupabaseBrowserClient()
      .from("accounts")
      .update({ archived_at: new Date().toISOString() })
      .eq("id", account.id);
    if (error) {
      setDataError(error.message);
      return;
    }
    await refreshData();
  };
  const deleteAccount = async (account: MoneyAccount) => {
    if (
      account.isContainer &&
      accounts.some((item) => item.parentAccountId === account.id)
    ) {
      setDataError(
        "Il contenitore non può essere eliminato finché contiene dei conti.",
      );
      return;
    }
    if (account.archived) {
      setDataError(
        "Un conto archiviato resta disponibile in sola consultazione e non può essere eliminato.",
      );
      return;
    }
    if (
      !window.confirm(
        `Eliminare definitivamente “${account.name}” e tutte le transazioni associate? Questa operazione non può essere annullata.`,
      )
    )
      return;
    const supabase = getSupabaseBrowserClient();
    const recurrenceResult = await supabase
      .from("recurrences")
      .delete()
      .or(
        `account_id.eq.${account.id},destination_account_id.eq.${account.id}`,
      );
    if (recurrenceResult.error) {
      setDataError(recurrenceResult.error.message);
      return;
    }
    const transactionResult = await supabase
      .from("transactions")
      .delete()
      .or(
        `account_id.eq.${account.id},destination_account_id.eq.${account.id}`,
      );
    if (transactionResult.error) {
      setDataError(transactionResult.error.message);
      return;
    }
    const { error } = await supabase
      .from("accounts")
      .delete()
      .eq("id", account.id);
    if (error) {
      setDataError(error.message);
      return;
    }
    await refreshData();
  };
  const removeTransaction = async (transaction: Transaction) => {
    if (transactions.find((item) => item.id === transaction.id)?.offlinePending) {
      setDataError("Attendi la sincronizzazione del movimento prima di eliminarlo.");
      return;
    }
    if (!isOnline) {
      setDataError("Per eliminare una transazione serve Internet.");
      return;
    }
    if (!window.confirm("Eliminare definitivamente questa transazione?"))
      return;
    const { error } = await getSupabaseBrowserClient()
      .from("transactions")
      .delete()
      .eq("id", transaction.id);
    if (error) {
      setDataError(error.message);
      return;
    }
    setSelectedTransaction(null);
    await refreshData();
  };
  const confirmPlannedTransaction = async (transaction: Transaction) => {
    if (!isOnline) {
      setDataError(
        "Per confermare una transazione pianificata serve una connessione Internet.",
      );
      return;
    }
    const supabase = getSupabaseBrowserClient();
    const recurrence = recurrences.find(
      (item) => item.id === transaction.recurrenceId,
    );
    if (!user || !recurrence || !transaction.accountId) return;
    const financing = financings.find(
      (item) => item.recurrenceId === recurrence.id,
    );
    const installmentAmount =
      financing?.installmentSchedule[recurrence.occurrenceCount]?.amount ??
      recurrence.amount;
    const confirmationKey = `${recurrence.id}:${recurrence.nextDate}`;
    if (confirmingRecurrences.current.has(confirmationKey)) return;
    confirmingRecurrences.current.add(confirmationKey);
    setDataError("");
    const today = toIsoDate(new Date());
    const optimisticNextDate =
      financing?.installmentSchedule[recurrence.occurrenceCount + 1]?.date ??
      nextRecurrenceDate(recurrence);
    const optimisticCount = recurrence.occurrenceCount + 1;
    setRecurrences((current) =>
      current.map((item) =>
        item.id === recurrence.id
          ? {
              ...item,
              nextDate: optimisticNextDate,
              occurrenceCount: optimisticCount,
            }
          : item,
      ),
    );
    setTransactions((current) => [
      {
        ...transaction,
        id: transaction.recurrencePlaceholder
          ? `optimistic:${confirmationKey}`
          : transaction.id,
        dateISO: today,
        date: formatItalianDate(today),
        confirmedAt: new Date().toISOString(),
        accounted: recurrence.automaticAccounting,
        dueDate: recurrence.nextDate,
        recurrencePlaceholder: false,
      },
      ...current.filter((item) => item.id !== transaction.id),
    ]);
    try {
      const { data: existing, error: lookupError } = await supabase
        .from("transactions")
        .select("id")
        .eq("recurrence_id", recurrence.id)
        .eq("due_date", recurrence.nextDate)
        .is("confirmed_at", null)
        .order("created_at", { ascending: true })
        .limit(1)
        .maybeSingle();
      if (lookupError) throw lookupError;
      let transactionId =
        existing?.id ??
        (transaction.recurrencePlaceholder ? null : transaction.id);
      if (!transactionId) {
        const { data: created, error: insertError } = await supabase
          .from("transactions")
          .insert({
            user_id: user.id,
            kind: recurrence.kind,
            account_id: recurrence.accountId,
            destination_account_id:
              recurrence.kind === "transfer"
                ? recurrence.destinationAccountId
                : null,
            card_id: recurrence.cardId,
            category_id:
              recurrence.kind === "transfer" ? null : recurrence.categoryId,
            recurrence_id: recurrence.id,
            transfer_group_id:
              recurrence.kind === "transfer" ? crypto.randomUUID() : null,
            amount: Math.abs(installmentAmount),
            transaction_date: today,
            due_date: recurrence.nextDate,
            confirmed_at: null,
            accounted_at: null,
            notes: recurrence.notes?.trim() || null,
          })
          .select("id")
          .single();
        if (insertError) throw insertError;
        transactionId = created.id;
      }
      const now = new Date().toISOString();
      const updates: {
        transaction_date: string;
        confirmed_at: string;
        amount: number;
        accounted_at?: string;
      } = {
        transaction_date: today,
        confirmed_at: now,
        amount: Math.abs(installmentAmount),
      };
      if (recurrence.automaticAccounting) updates.accounted_at = now;
      const { error: confirmError } = await supabase
        .from("transactions")
        .update(updates)
        .eq("id", transactionId)
        .is("confirmed_at", null);
      if (confirmError) throw confirmError;
      const occurrenceCount = recurrence.occurrenceCount + 1;
      const nextDate =
        financing?.installmentSchedule[occurrenceCount]?.date ??
        nextRecurrenceDate(recurrence);
      const completedByLimit =
        recurrence.occurrenceLimit !== null &&
        occurrenceCount >= recurrence.occurrenceLimit;
      const completedByEndDate = Boolean(
        recurrence.endDate && nextDate > recurrence.endDate,
      );
      const { error: recurrenceError } = await supabase
        .from("recurrences")
        .update({
          occurrence_count: occurrenceCount,
          next_date: nextDate,
          active: !(completedByLimit || completedByEndDate),
        })
        .eq("id", recurrence.id)
        .eq("next_date", recurrence.nextDate);
      if (recurrenceError) throw recurrenceError;
      if (financing && completedByLimit) {
        const { error: financingError } = await supabase
          .from("financings")
          .update({ status: "completed" })
          .eq("id", financing.id);
        if (financingError) throw financingError;
      }
      await refreshData(user);
    } catch (error) {
      setDataError(
        error instanceof Error
          ? error.message
          : "Impossibile confermare la transazione pianificata.",
      );
      await refreshData(user);
    } finally {
      confirmingRecurrences.current.delete(confirmationKey);
    }
  };
  const skipPlannedTransaction = async (transaction: Transaction) => {
    if (!transaction.dueDate) return;
    const nextDate = addOneMonth(transaction.dueDate);
    if (
      !window.confirm(
        `Saltare la prossima ripetizione del ${formatItalianDate(transaction.dueDate)}? La nuova scadenza sarà ${formatItalianDate(nextDate)}.`,
      )
    )
      return;
    const supabase = getSupabaseBrowserClient();
    const { error } = await supabase
      .from("transactions")
      .update({ transaction_date: nextDate, due_date: nextDate })
      .eq("id", transaction.id);
    if (error) {
      setDataError(error.message);
      return;
    }
    if (transaction.recurrenceId)
      await supabase
        .from("recurrences")
        .update({ next_date: nextDate })
        .eq("id", transaction.recurrenceId);
    setSelectedTransaction(null);
    await refreshData();
  };
  const repeatPlannedNow = async (transaction: Transaction) => {
    if (!user || !transaction.dueDate || !transaction.accountId) return;
    const today = toIsoDate(new Date());
    if (
      !window.confirm(
        `Inviare ora questa transazione in attesa di conferma? La scadenza originaria resterà ${formatItalianDate(transaction.dueDate)}.`,
      )
    )
      return;
    const supabase = getSupabaseBrowserClient();
    const { error } = await supabase
      .from("transactions")
      .update({
        transaction_date: today,
        confirmed_at: null,
        accounted_at: null,
      })
      .eq("id", transaction.id);
    if (error) {
      setDataError(error.message);
      return;
    }
    setSelectedTransaction(null);
    await refreshData();
  };

  useEffect(() => {
    if (!accounts.length || dashboardAccountIds.length) return;
    const defaults = accounts
      .filter(
        (account) =>
          !account.archived && !account.hidden && !account.isContainer,
      )
      .slice(0, 4)
      .map((account) => account.id);
    if (!defaults.length) return;
    setDashboardAccountIds(defaults);
    window.localStorage.setItem(
      DASHBOARD_PREFERENCES_KEY,
      JSON.stringify({ accountIds: defaults } satisfies DashboardPreferences),
    );
  }, [accounts, dashboardAccountIds.length]);

  const updateDashboardAccounts = (ids: string[]) => {
    setDashboardAccountIds(ids);
    window.localStorage.setItem(
      DASHBOARD_PREFERENCES_KEY,
      JSON.stringify({ accountIds: ids } satisfies DashboardPreferences),
    );
  };

  const choose = (s: Section) => {
    setActive(s);
    setMobileNav(false);
  };
  if (!authReady) {
    return (
      <main className="auth-loading">
        <img src={assetPath("/money-elite-icon.png")} alt="Money Elite" />
        <span>Caricamento sicuro…</span>
      </main>
    );
  }
  if (!user) return <LoginScreen onSignedIn={setUser} />;
  if (dataBusy)
    return (
      <main className="auth-loading">
        <img src={assetPath("/money-elite-icon.png")} alt="Money Elite" />
        <span>Sincronizzazione dati…</span>
      </main>
    );

  return (
    <div className="app-shell">
      <div
        className={mobileNav ? "mobile-overlay show" : "mobile-overlay"}
        onClick={() => setMobileNav(false)}
      />
      <div className={mobileNav ? "sidebar-wrap open" : "sidebar-wrap"}>
        <Sidebar
          active={active}
          setActive={choose}
          email={user.email ?? ""}
          signOut={signOut}
        />
      </div>
      <main>
        <button className="mobile-menu" onClick={() => setMobileNav(true)}>
          ☰
        </button>
        <Header active={active} />
        <div className="page-content">
          {(!isOnline || offlinePendingCount > 0) && (
            <div className={`offline-status ${isOnline ? "syncing" : ""}`}>
              <b>{isOnline ? "Sincronizzazione in corso" : "Modalità offline"}</b>
              <span>
                {offlinePendingCount > 0
                  ? `${offlinePendingCount} ${offlinePendingCount === 1 ? "operazione da sincronizzare" : "operazioni da sincronizzare"}.`
                  : "Puoi aggiungere entrate, uscite e giroconti semplici."}
              </span>
            </div>
          )}
          {dataError && (
            <div className="data-error" role="alert">
              {dataError}
              <button onClick={() => void refreshData()}>Riprova</button>
            </div>
          )}
          {active === "Dashboard" ? (
            <Dashboard
              transactions={transactions}
              accounts={accounts}
              cards={cards}
              budgets={budgets}
              categories={categories}
              recurrences={recurrences}
              primaryCurrency={primaryCurrency}
              dashboardAccountIds={dashboardAccountIds}
              setActive={setActive}
              confirmTransaction={confirmPlannedTransaction}
              openTransaction={setSelectedTransaction}
            />
          ) : active === "Transazioni" ? (
            <TransactionsSection
              transactions={transactions.filter(
                (transaction) =>
                  (!transaction.dueDate || Boolean(transaction.confirmedAt)) &&
                  (!transaction.cardId ||
                    transaction.kind === "card_repayment"),
              )}
              openTransaction={setSelectedTransaction}
            />
          ) : active === "Non contabilizzate" ? (
            <UnaccountedTransactionsSection
              transactions={transactions.filter(
                (transaction) =>
                  (!transaction.dueDate || Boolean(transaction.confirmedAt)) &&
                  (!transaction.cardId ||
                    transaction.kind === "card_repayment"),
              )}
              openTransaction={setSelectedTransaction}
            />
          ) : (
            <GenericSection
              section={active}
              accounts={accounts}
              cards={cards}
              budgets={budgets}
              recurrences={recurrences}
              financings={financings}
              categories={categories}
              transactions={transactions}
              primaryCurrency={primaryCurrency}
              onChangePrimaryCurrency={changePrimaryCurrency}
              dashboardAccountIds={dashboardAccountIds}
              onChangeDashboardAccounts={updateDashboardAccounts}
              onSaveAccount={saveAccount}
              onToggleAccount={toggleAccount}
              onArchiveAccount={archiveAccount}
              onDeleteAccount={deleteAccount}
              onMoveAccount={moveAccount}
              openTransaction={setSelectedTransaction}
              editRecurrence={openRecurrenceEditor}
              duplicateRecurrence={(recurrence) =>
                openRecurrenceEditor(recurrence, true)
              }
              refresh={() => refreshData(user)}
              onNewFinancing={() => setFinancingModal("new")}
              onEditFinancing={(item) => setFinancingModal(item)}
              onAdd={(kind, defaultAccount, cardId) =>
                setModal({ kind, preset: "normal", defaultAccount, cardId })
              }
            />
          )}
        </div>
      </main>
      {(["Dashboard", "Transazioni", "Pianificate"] as Section[]).includes(
        active,
      ) && (
        <QuickActions
          plannedLabels={active === "Pianificate"}
          allowTransfer={active !== "Transazioni"}
          openAction={(kind) =>
            setModal({
              kind,
              preset: active === "Pianificate" ? "planned" : "normal",
            })
          }
        />
      )}
      {active === "Abbonamenti" && (
        <button
          className="quick-main quick-standalone"
          onClick={() => setModal({ kind: "expense", preset: "subscription" })}
        >
          +
        </button>
      )}
      {active === "Finanziamenti" && (
        <button
          className="quick-main quick-standalone"
          onClick={() => setFinancingModal("new")}
        >
          +
        </button>
      )}
      {selectedTransaction && (
        <TransactionDetail
          transaction={selectedTransaction}
          close={() => setSelectedTransaction(null)}
          account={accountTransaction}
          refund={beginRefund}
          skip={
            selectedTransaction.recurrenceId &&
            financings.some(
              (item) => item.recurrenceId === selectedTransaction.recurrenceId,
            )
              ? undefined
              : () => void skipPlannedTransaction(selectedTransaction)
          }
          repeatNow={() => void repeatPlannedNow(selectedTransaction)}
          duplicate={() => {
            const t = selectedTransaction;
            setSelectedTransaction(null);
            setModal({
              kind:
                t.kind === "transfer"
                  ? "transfer"
                  : t.amount < 0
                    ? "expense"
                    : "income",
              preset: "normal",
              defaultAccount: t.account,
              initial: { ...t, id: crypto.randomUUID() },
            });
          }}
          edit={() => {
            const t = selectedTransaction;
            setSelectedTransaction(null);
            const stillPending = Boolean(t.dueDate && !t.confirmedAt);
            setModal({
              kind:
                t.kind === "transfer"
                  ? "transfer"
                  : t.amount < 0
                    ? "expense"
                    : "income",
              preset: stillPending ? "planned" : "normal",
              defaultAccount: t.account,
              initial: { ...t, planned: stillPending },
              editing: true,
            });
          }}
          remove={() => void removeTransaction(selectedTransaction)}
        />
      )}
      {modal && (
        <TransactionModal
          kind={modal.kind}
          preset={modal.preset}
          defaultAccount={modal.defaultAccount}
          cardId={modal.cardId}
          initial={modal.initial}
          editing={modal.editing}
          refundSource={modal.refundSource}
          accounts={accounts}
          cards={cards}
          categories={categories}
          close={() => setModal(null)}
          add={saveTransaction}
        />
      )}
      {financingModal && (
        <FinancingModal
          accounts={accounts}
          cards={cards}
          categories={categories}
          transactions={transactions}
          financing={financingModal === "new" ? undefined : financingModal}
          recurrence={
            financingModal === "new"
              ? undefined
              : recurrences.find(
                  (item) => item.id === financingModal.recurrenceId,
                )
          }
          close={() => setFinancingModal(null)}
          save={saveFinancing}
        />
      )}
    </div>
  );
}
