import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";
import type { PaymentInfo } from "../../../types/sessionStatus.types";
import { ChargingInfoPanel, DriverPayment, type DriverPaymentProps } from "./DriverPayment";

const payment = (o: Partial<PaymentInfo> = {}): PaymentInfo => ({ status: "unpaid", amountDuePaise: 12_000, amountPaidPaise: 0, revision: 1, amountBasis: "owner_entered", ...o });
const show = (o: Partial<DriverPaymentProps> = {}) => {
  const onPay = vi.fn();
  render(
    <MemoryRouter>
      <DriverPayment sessionStatus="awaiting_payment" payment={payment()} balancePaise={50_000} paying={false} locked={false} onPay={onPay} {...o} />
    </MemoryRouter>,
  );
  return onPay;
};

describe("DriverPayment", () => {
  it("unpaid: shows the amount and a Pay button that sends the displayed amount", () => {
    const onPay = show();
    expect(screen.getByText(/Pay ₹120.00 to complete your session/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Pay ₹120.00 from wallet/ }));
    expect(onPay).toHaveBeenCalledWith(12_000);
  });
  it.each([
    ["processing", { status: "processing" }, /processing/i],
    ["paid", { status: "paid", amountDuePaise: 0, amountPaidPaise: 12_000 }, /Energy payment: paid/i],
    ["written off", { status: "written_off", amountDuePaise: 0, amountWrittenOffPaise: 12_000 }, /closed by EV Spot support/i],
    ["not due", { status: "not_due", amountDuePaise: 0 }, /not due yet/i],
    ["unknown", { status: "mystery" }, /could not be shown/i],
  ])("%s: no Pay button", (_n, p, text) => {
    show({ payment: payment(p as Partial<PaymentInfo>), sessionStatus: "awaiting_payment" });
    expect(screen.getByText(text)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Pay/ })).toBeNull();
  });
  it("paid shows the amount paid; written off shows the amount written off and that the driver was not charged", () => {
    show({ payment: payment({ status: "paid", amountPaidPaise: 12_000, amountDuePaise: 0 }) });
    expect(screen.getByText(/₹120.00 paid/)).toBeTruthy();
  });
  it("written off: states the amount and that nothing was charged", () => {
    show({ payment: payment({ status: "written_off", amountDuePaise: 0, amountWrittenOffPaise: 9_000 }), sessionStatus: "written_off" });
    expect(screen.getByText(/₹90.00 was written off/)).toBeTruthy();
    expect(screen.getByText(/You were not charged for the energy/)).toBeTruthy();
  });
  it("a short wallet: says so, links to the wallet, and does not allow Pay", () => {
    show({ balancePaise: 5_000 });
    expect(screen.getByRole("link", { name: "Add money" }).getAttribute("href")).toMatch(/wallet/);
    expect((screen.getByRole("button", { name: /Pay ₹120.00/ }) as HTMLButtonElement).disabled).toBe(true);
  });
  it("the server said funds are short: the wallet link shows even before the balance is known", () => {
    show({ balancePaise: null, insufficient: true });
    expect(screen.getByRole("link", { name: "Add money" })).toBeTruthy();
  });
  it("another payment in progress disables Pay", () => {
    show({ locked: true });
    expect((screen.getByRole("button", { name: /Pay ₹120.00/ }) as HTMLButtonElement).disabled).toBe(true);
  });
  it("after a change, says the amount changed and that nothing was taken", () => {
    show({ payment: payment({ amountDuePaise: 14_400, revision: 2 }), changedFromPaise: 12_000 });
    expect(screen.getByRole("status").textContent).toMatch(/changed from ₹120.00 to ₹144.00. Nothing was taken/);
  });
  it("shows nothing for a session with no payment to show", () => {
    show({ payment: undefined, sessionStatus: "completed" });
    expect(screen.queryByTestId("driver-payment")).toBeNull();
  });
});

describe("ChargingInfoPanel", () => {
  const text = () => document.body.textContent ?? "";
  it("says charging has not started", () => {
    render(<ChargingInfoPanel charging={{ state: "not_started" }} />);
    expect(screen.getByText("Charging has not started")).toBeTruthy();
  });
  it("walk-in: levels, estimate and the station label; booking: the booking-request label", () => {
    const { unmount } = render(
      <ChargingInfoPanel
        charging={{ state: "charging", startedAt: "2026-12-10T04:10:00.000Z", estimate: { startSocPercent: 20, targetSocPercent: 80, energyKwh: 30, source: "station_reported_estimate" } }}
      />,
    );
    expect(screen.getByTestId("estimate-source").textContent).toBe("Reported by the station; entered by the owner.");
    expect(text()).toMatch(/Start 20%, target 80%/);
    unmount();
    render(<ChargingInfoPanel charging={{ state: "charging", estimate: { energyKwh: 30, source: "booking_request_estimate" } }} />);
    expect(screen.getByTestId("estimate-source").textContent).toBe("From your booking request.");
  });
  it("finished: delivered energy as entered by the owner, separate from the estimate", () => {
    render(
      <ChargingInfoPanel
        charging={{
          state: "finished",
          finishedAt: "2026-12-10T05:00:00.000Z",
          estimate: { energyKwh: 30, source: "station_reported_estimate" },
          delivered: { energyKwh: 10, source: "owner_entered" },
        }}
      />,
    );
    expect(text()).toMatch(/Energy delivered: 10 kWh/);
    expect(text()).toMatch(/Estimated energy needed: 30 kWh/);
    expect(text()).toMatch(/Entered by the owner/);
    expect(text()).toMatch(/Finished/);
  });
  it("never shows live telemetry, progress or time left, and says there is no live data", () => {
    render(<ChargingInfoPanel charging={{ state: "charging", estimate: { startSocPercent: 20, targetSocPercent: 80, energyKwh: 30, source: "station_reported_estimate" } }} />);
    expect(text()).not.toMatch(/remaining|time left|ETA|current power|kW\b|% charged|progress/i);
    expect(document.querySelector("progress,[role=progressbar]")).toBeNull();
    expect(text()).toMatch(/no live charger data/i);
  });
  it("shows nothing when there is no charging info or it does not apply", () => {
    const { container, rerender } = render(<ChargingInfoPanel />);
    expect(container.innerHTML).toBe("");
    rerender(<ChargingInfoPanel charging={{ state: "not_applicable" }} />);
    expect(container.innerHTML).toBe("");
  });
  it("an unknown state says the status is unavailable", () => {
    render(<ChargingInfoPanel charging={{ state: "warp" }} />);
    expect(screen.getByText("Charging status unavailable")).toBeTruthy();
  });
});
