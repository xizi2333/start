export type Visibility = "public" | "private";
export type ReminderMode = "calendar" | "elapsed";

export interface Category {
  id: number;
  name: string;
  sortOrder: number;
  visibility: Visibility;
}

export interface Subcategory {
  id: number;
  categoryId: number;
  name: string;
  sortOrder: number;
}

export interface Entry {
  id: number;
  categoryId: number;
  subcategory: string | null;
  title: string;
  url: string;
  icon: string;
  note: string | null;
  privateNote?: string | null;
  tags?: string[];
  visibility: Visibility;
  sortOrder: number;
  reminderIntervalDays: number | null;
  reminderMode: ReminderMode;
  nextReminderAt: number | null;
  lastCheckedAt: number | null;
}

export interface NavigationPayload {
  categories: Category[];
  subcategories: Subcategory[];
  entries: Entry[];
}

export const ASSISTANT_QUESTION_LIMIT = 1000;
export const ASSISTANT_HISTORY_LIMIT = 2;
export const ASSISTANT_HISTORY_ANSWER_LIMIT = 2400;

export interface AssistantTurn {
  question: string;
  answer: string;
}

export interface AssistantRequest {
  question: string;
  history: AssistantTurn[];
}

export interface AssistantReply {
  answer: string;
  sites: Array<{ id: number; title: string; url: string; category: string }>;
}

export interface EntryChanges {
  entries: Entry[];
  subcategories: Subcategory[];
}

export interface Reminder extends Entry {
  categoryName: string;
  overdue: boolean;
}

export const MAX_REMINDER_EMAILS = 5;
export const REMINDER_EMAIL_TYPES = {
  checkIn: "签到",
  subscription: "订阅到期",
  vpsRestock: "VPS 补货",
  vpsPrice: "VPS 涨价",
} as const;
export type ReminderEmailType = keyof typeof REMINDER_EMAIL_TYPES;
export const ALL_REMINDER_EMAIL_TYPES = Object.keys(REMINDER_EMAIL_TYPES) as ReminderEmailType[];

export interface ReminderRecipient {
  email: string;
  types: ReminderEmailType[];
}

export interface ReminderSettings {
  adminEmail: string | null;
  adminEmails: string[];
  recipients: ReminderRecipient[];
  deliveryConfigured: boolean;
  storageReady: boolean;
  lastDelivery?: { sentAt: number; reminderCount: number } | null;
}

export type VpsStockStatus = "in_stock" | "sold_out" | "preorder" | "unknown";

export interface VpsPrice {
  amount: number;
  currency: string;
  cycle: string;
}

export interface VpsProduct {
  id: string;
  merchant: string;
  name: string;
  url: string | null;
  status: VpsStockStatus;
  price: VpsPrice | null;
  checkedAt: number | null;
}

export interface VpsWatch extends VpsProduct {
  active: boolean;
  priceAlert: boolean;
  priceError: string | null;
  stockCheckedAt: number | null;
  delivery: { status: "pending" | "sent" | "failed"; at: number; error: string | null } | null;
}

export interface VpsStockOverview {
  watches: VpsWatch[];
  storageReady: boolean;
  emailReady: boolean;
  lastEventCheck: number | null;
  eventError: string | null;
}

export const VPS_PRICE_CYCLES: Readonly<Record<string, string>> = {
  hour: "小时", month: "月", quarter: "季", semiannual: "半年", year: "年",
  biennial: "两年", triennial: "三年", onetime: "一次性",
};

export const VPS_SEARCH_CYCLES: readonly string[] = ["month", "quarter", "semiannual", "year"];

export interface Subscription {
  id: number;
  name: string;
  expiresOn: string;
  remindBeforeDays: number;
  url: string | null;
  note: string | null;
  isActive: boolean;
  lastNotifiedExpiryOn: string | null;
}

export interface SubscriptionListPayload {
  subscriptions: Subscription[];
  storageReady: boolean;
}

export interface VisitorFeedback {
  id: number;
  message: string;
  siteTitle: string | null;
  siteUrl: string | null;
  createdAt: number;
}

export interface FeedbackInbox {
  items: VisitorFeedback[];
  total: number;
}
