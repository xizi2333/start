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

export interface ReminderSettings {
  adminEmail: string | null;
  deliveryConfigured: boolean;
  storageReady: boolean;
  lastDelivery?: { sentAt: number; reminderCount: number } | null;
}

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
