import { describe, expect, it, vi } from "vitest";
import { BookingsService } from "./bookings.service";

const id = (s: string) => ({ toString: () => s });
const booking = (n: string, stationId: string) => ({
  _id: id(n),
  userId: id("driver"),
  stationId: id(stationId),
  stationName: "Hub",
  amountPaise: 3000,
  startsAt: new Date("2027-01-02T05:30:00.000Z"),
});

const setup = (bookings: unknown[], walkIns: unknown[] = []) => {
  const bookingRepository = { findUpcoming: vi.fn(async () => bookings) };
  const walkInRepository = { findWaiting: vi.fn(async () => walkIns), transition: vi.fn(async () => walkIns[0] ?? null) };
  const stationClient = {
    findApprovedById: vi.fn(async () => ({ _id: id("off"), status: "offline" })),
    findApprovedByIds: vi.fn(async () => [
      { _id: id("off"), status: "offline" },
      { _id: id("on"), status: "available" },
    ]),
  };
  const notificationsService = { notify: vi.fn() };
  const service = new BookingsService(
    bookingRepository as never,
    {} as never,
    {} as never,
    stationClient as never,
    notificationsService as never,
    undefined,
    undefined,
    undefined,
    walkInRepository as never,
  );
  const close = vi.spyOn(service, "close").mockImplementation(async (b) => b);
  return { service, close, walkInRepository, notificationsService };
};

describe("a station set offline", () => {
  it("refuses a quote and a slot list", async () => {
    const { service } = setup([]);
    await expect(service.quote("driver", "off", "car", { current: 20, target: 80 })).rejects.toMatchObject({ message: "This station is offline." });
    await expect(service.availableSlots("driver", "off", "car", "today")).rejects.toMatchObject({ message: "This station is offline." });
  });

  it("cancels its bookings with a full refund and leaves other stations' alone, including one not answered for", async () => {
    const { service, close, notificationsService } = setup([booking("a", "off"), booking("b", "on"), booking("c", "unknown")]);
    await service.cancelForOfflineStations();
    expect(close).toHaveBeenCalledTimes(1);
    expect(close.mock.calls[0]![1]).toMatchObject({ status: "cancelled", from: ["pending", "confirmed"], refundPaise: 3000 });
    expect(notificationsService.notify).toHaveBeenCalledTimes(1);
  });

  it("cancels a waiting walk-in there", async () => {
    const { service, walkInRepository, notificationsService } = setup([], [{ _id: id("w"), userId: id("driver"), stationId: id("off"), stationName: "Hub" }]);
    await service.cancelForOfflineStations();
    expect(walkInRepository.transition).toHaveBeenCalledWith(expect.anything(), ["requested", "accepted"], expect.objectContaining({ status: "cancelled", active: false }));
    expect(notificationsService.notify).toHaveBeenCalledTimes(1);
  });

  it("goes on past a booking that cannot be closed", async () => {
    const { service, close } = setup([booking("a", "off"), booking("b", "off")]);
    close.mockRejectedValueOnce(new Error("wallet down"));
    const failed = vi.fn();
    await service.cancelForOfflineStations(failed);
    expect(close).toHaveBeenCalledTimes(2);
    expect(failed).toHaveBeenCalledWith(expect.objectContaining({ id: "a", obligation: "offline_cancel" }));
  });
});
