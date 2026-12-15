import { describe, expect, it, vi } from "vitest";
import { beijingDateKey, sendScheduledReminderEmail, type DueEmailReminder, type ReminderEmailEnv } from "../src/email-reminders";
import type { DueSubscriptionReminder } from "../src/subscription-reminders";

function database(dueReminders: DueEmailReminder[], dueSubscriptions: (DueSubscriptionReminder & { isActive?: boolean })[] = [], storedEmails = "admin@example.com", preferences = {}) {
  const sentDates = new Set<string>();
  const notifiedSubscriptionExpiry = new Map<number, string>();
  const queries: string[] = [];
  const db = {
    prepare(query: string) {
      queries.push(query);
      let values: unknown[] = [];
      const statement = {
        bind(...bound: unknown[]) {
          values = bound;
          return statement;
        },
        async first() {
          if (query.includes("FROM reminder_settings")) return { admin_email: storedEmails, recipient_preferences: JSON.stringify(preferences) };
          if (query.includes("FROM reminder_email_deliveries")) return sentDates.has(String(values[0])) ? { delivery_date: values[0] } : null;
          return null;
        },
        async all() {
          if (query.includes("FROM entries")) {
            return {
              results: dueReminders.map((reminder) => ({ id: reminder.id, title: reminder.title, url: reminder.url, next_reminder_at: reminder.nextReminderAt })),
              meta: {},
            };
          }
          if (query.includes("FROM subscriptions")) {
            return {
              results: dueSubscriptions.filter((reminder) => reminder.isActive !== false).map((reminder) => ({
                id: reminder.id,
                name: reminder.name,
                expires_on: reminder.expiresOn,
                remind_before_days: reminder.remindBeforeDays,
                url: reminder.url,
                note: reminder.note,
                last_notified_expiry_on: notifiedSubscriptionExpiry.get(reminder.id) ?? null,
              })),
              meta: {},
            };
          }
          return { results: [], meta: {} };
        },
        async run() {
          if (query.includes("INSERT OR IGNORE INTO reminder_email_deliveries")) sentDates.add(String(values[0]));
          if (query.includes("UPDATE subscriptions")) notifiedSubscriptionExpiry.set(Number(values[2]), String(values[0]));
          return { results: [], meta: {} };
        },
      };
      return statement;
    },
    async batch(statements: any[]) {
      return Promise.all(statements.map((statement) => statement.run()));
    },
  } as unknown as D1Database;
  return { db, queries };
}

function environment(db: D1Database): ReminderEmailEnv {
  return { DB: db, RESEND_API_KEY: "re_test", RESEND_FROM_EMAIL: "reminders@example.com" };
}

describe("签到邮件提醒", () => {
  it("按北京时间生成每日发送日期", () => {
    expect(beijingDateKey(Date.UTC(2026, 7, 27, 12))).toBe("2026-08-27");
  });

  it("每天汇总全部历史逾期项目，同一天不会重复发送", async () => {
    const dueReminders: DueEmailReminder[] = [
      { id: 1, title: "昨天遗漏的私密站点", url: "https://private.example.com/", nextReminderAt: 1_000 },
      { id: 2, title: "今天到期的站点", url: "https://public.example.com/", nextReminderAt: 2_000 },
    ];
    const { db, queries } = database(dueReminders);
    const requests: RequestInit[] = [];
    const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      requests.push(init ?? {});
      return new Response(JSON.stringify({ id: "email_123" }), { status: 200, headers: { "content-type": "application/json" } });
    });
    const firstTime = Date.UTC(2026, 7, 27, 12);

    const first = await sendScheduledReminderEmail(environment(db), firstTime, fetcher);
    const duplicate = await sendScheduledReminderEmail(environment(db), firstTime, fetcher);
    const nextDay = await sendScheduledReminderEmail(environment(db), firstTime + 86_400_000, fetcher);

    expect(first).toMatchObject({ status: "sent", reminderCount: 2 });
    expect(duplicate).toMatchObject({ status: "skipped", reason: "already-sent" });
    expect(nextDay).toMatchObject({ status: "sent", reminderCount: 2 });
    expect(fetcher).toHaveBeenCalledTimes(2);
    const [payload] = JSON.parse(String(requests[0].body));
    expect(payload.to).toEqual(["admin@example.com"]);
    expect(payload.html).toContain("昨天遗漏的私密站点");
    expect(payload.html).toContain("https://private.example.com/");
    expect(new Headers(requests[0].headers).get("idempotency-key")).toBe("navigation-check-in-2026-08-27");
    const reminderQuery = queries.find((query) => query.includes("FROM entries"));
    expect(reminderQuery).toContain("next_reminder_at <= ?");
    expect(reminderQuery).not.toContain("visibility");
  });

  it("全部完成签到后不会调用 Resend", async () => {
    const { db } = database([]);
    const fetcher = vi.fn(async () => new Response("{}", { status: 200 }));
    const result = await sendScheduledReminderEmail(environment(db), Date.UTC(2026, 7, 27, 12), fetcher);

    expect(result).toMatchObject({ status: "skipped", reason: "no-overdue-reminders" });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("按收件人拆分签到和订阅内容，跳过未订阅当天提醒的邮箱", async () => {
    const reminders = [{ id: 1, title: "签到项目示例", url: "https://check.example.com/", nextReminderAt: 1 }];
    const subscriptions = [{ id: 2, name: "订阅示例", expiresOn: "2026-08-27", remindBeforeDays: 0, url: null, note: null }];
    const recipients = ["check@example.com", "sub@example.com", "all@example.com", "none@example.com"];
    const { db } = database(reminders, subscriptions, recipients.join("\n"), {
      [recipients[0]]: ["checkIn"], [recipients[1]]: ["subscription"], [recipients[3]]: [],
    });
    const fetcher = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => Response.json({ data: [{ id: "email-1" }] }));

    const result = await sendScheduledReminderEmail(environment(db), Date.UTC(2026, 7, 27, 12), fetcher);
    expect(result).toMatchObject({ status: "sent", reminderCount: 2, subscriptionReminderCount: 1, messageId: "email-1" });
    expect(fetcher).toHaveBeenCalledTimes(1);
    const [url, init] = fetcher.mock.calls[0];
    expect(url).toBe("https://api.resend.com/emails/batch");
    const [check, sub, all] = JSON.parse(String(init?.body));
    expect([check.to, sub.to, all.to]).toEqual(recipients.slice(0, 3).map((email) => [email]));
    expect(check.text).toContain("签到项目示例");
    expect(check.text).not.toContain("订阅示例");
    expect(sub.text).toContain("订阅示例");
    expect(sub.text).not.toContain("签到项目示例");
    expect(all.text).toContain("签到项目示例");
    expect(all.text).toContain("订阅示例");
  });

  it("从提醒日到逾期每天发送，续期、停用或删除后停止当前提醒", async () => {
    const subscription = { id: 7, name: "云服务会员", expiresOn: "2026-09-03", remindBeforeDays: 7, url: "https://example.com/account", note: "记得续费", isActive: true };
    const subscriptions = [subscription];
    const recipients = ["admin@example.com", "second@example.com"];
    const { db } = database([], subscriptions, recipients.join("\n"));
    const requests: RequestInit[] = [];
    const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      requests.push(init ?? {});
      return new Response(JSON.stringify({ id: "email_subscription_123" }), { status: 200, headers: { "content-type": "application/json" } });
    });
    const firstTime = Date.UTC(2026, 7, 27, 12);

    const first = await sendScheduledReminderEmail(environment(db), firstTime, fetcher);
    const sameDay = await sendScheduledReminderEmail(environment(db), firstTime, fetcher);
    const nextDay = await sendScheduledReminderEmail(environment(db), Date.UTC(2026, 7, 28, 12), fetcher);
    const overdue = await sendScheduledReminderEmail(environment(db), Date.UTC(2026, 8, 4, 12), fetcher);

    expect(first).toMatchObject({ status: "sent", reminderCount: 1, subscriptionReminderCount: 1 });
    expect(sameDay).toMatchObject({ status: "skipped", reason: "already-sent" });
    expect(nextDay).toMatchObject({ status: "sent", subscriptionReminderCount: 1 });
    expect(overdue).toMatchObject({ status: "sent", subscriptionReminderCount: 1 });

    subscription.expiresOn = "2026-10-03";
    expect(await sendScheduledReminderEmail(environment(db), Date.UTC(2026, 8, 5, 12), fetcher)).toMatchObject({ status: "skipped", reason: "no-overdue-reminders" });
    expect(await sendScheduledReminderEmail(environment(db), Date.UTC(2026, 8, 26, 12), fetcher)).toMatchObject({ status: "sent", subscriptionReminderCount: 1 });
    subscription.isActive = false;
    expect(await sendScheduledReminderEmail(environment(db), Date.UTC(2026, 8, 27, 12), fetcher)).toMatchObject({ status: "skipped", reason: "no-overdue-reminders" });
    subscription.isActive = true;
    subscriptions.pop();
    expect(await sendScheduledReminderEmail(environment(db), Date.UTC(2026, 8, 28, 12), fetcher)).toMatchObject({ status: "skipped", reason: "no-overdue-reminders" });
    expect(fetcher).toHaveBeenCalledTimes(4);
    const [payload] = JSON.parse(String(requests[0].body));
    expect(payload.to).toEqual(recipients);
    expect(payload.subject).toContain("订阅到期提醒");
    expect(payload.html).toContain("云服务会员");
    expect(payload.html).toContain("2026-09-03");
  });
});
