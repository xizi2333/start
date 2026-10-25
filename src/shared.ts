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
