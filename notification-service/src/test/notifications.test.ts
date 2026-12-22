/* Integration tests for a person's notifications: listing, the unread count, marking as read. */
import request from "supertest";
import { describe, expect, it } from "vitest";
import { setupIntegration } from "./integration";

const { app, users, signedIn, internal } = await setupIntegration("evspot_notification_list_test");
const { Notification } = await import("@/models/notification/notification.model");

let n = 0;
const notify = (userId: string, title: string, createdAt?: Date) =>
  internal("/internal/notifications", { key: `k${++n}`, userId, title, body: "b", ...(createdAt ? { createdAt: createdAt.toISOString() } : {}) });

describe("notifications", () => {
  it("need a session", async () => {
    expect((await request(app).get("/user/notifications")).status).toBe(401);
  });

  it("are listed newest first with an unread count, and can be marked read one at a time or all at once", async () => {
    const { id, agent } = signedIn();
    await notify(id, "First", new Date(Date.now() - 5000));
    await notify(id, "Second");

    const list = await agent.get("/user/notifications");
    expect(list.body.data.notifications.map((x: { title: string }) => x.title)).toEqual(["Second", "First"]);
    expect(list.body.data.unreadCount).toBe(2);

    expect((await agent.patch(`/user/notifications/${list.body.data.notifications[0].id}/read`)).status).toBe(200);
    expect((await agent.get("/user/notifications")).body.data.unreadCount).toBe(1);
    expect((await agent.patch("/user/notifications/read-all")).status).toBe(200);
    expect((await agent.get("/user/notifications")).body.data.unreadCount).toBe(0);
  });

  it("cannot be read or touched by anyone else", async () => {
    const owner = signedIn();
    const other = signedIn();
    await notify(owner.id, "Mine");
    const mine = await Notification.findOne({ userId: owner.id });
    expect((await other.agent.patch(`/user/notifications/${mine!.id}/read`)).status).toBe(404);
    expect((await other.agent.get("/user/notifications")).body.data.notifications).toEqual([]);
    expect((await other.agent.patch("/user/notifications/not-an-id/read")).status).toBe(404);
    expect((await Notification.findById(mine!.id))?.readAt).toBeUndefined();
  });

  it("are refused to a blocked account, and to one the user service does not know", async () => {
    const { agent } = signedIn({ blocked: true });
    expect((await agent.get("/user/notifications")).body.code).toBe("ACCOUNT_BLOCKED");
    const gone = signedIn();
    users.accounts.delete(gone.id);
    expect((await gone.agent.get("/user/notifications")).status).toBe(401);
  });

  it("answer 503 while the user service is down", async () => {
    const { agent } = signedIn();
    users.down = true;
    try {
      const res = await agent.get("/user/notifications");
      expect([res.status, res.body.code]).toEqual([503, "UPSTREAM_UNAVAILABLE"]);
    } finally {
      users.down = false;
    }
  });
});
