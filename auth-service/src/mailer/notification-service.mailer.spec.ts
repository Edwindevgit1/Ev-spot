/* Unit tests for sending email through the notification service. `fetch` is replaced, so nothing reaches the network. */
import { ConfigService } from "@nestjs/config";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NotificationServiceMailer } from "./notification-service.mailer";

afterEach(() => vi.unstubAllGlobals());

const mailer = new NotificationServiceMailer(new ConfigService({ clients: { notificationServiceUrl: "http://notification.test", internalServiceKey: "the-service-key" } }));
const message = { to: "asha@example.test", subject: "Your EV Spot code: 123456", text: "code is: 123456", html: "<p>123456</p>" };

describe("NotificationServiceMailer", () => {
  it("sends the whole email with the service key", async () => {
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => new Response("{}"));
    vi.stubGlobal("fetch", fetchMock);
    await mailer.send(message);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("http://notification.test/internal/emails");
    expect(init).toMatchObject({ method: "POST", body: JSON.stringify(message), headers: { "x-evspot-service-key": "the-service-key" } });
  });

  it("throws when the email was not sent, so the caller can log or report it", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 502 })),
    );
    await expect(mailer.send(message)).rejects.toThrow("did not send");
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("down")));
    await expect(mailer.send(message)).rejects.toThrow("down");
  });
});
