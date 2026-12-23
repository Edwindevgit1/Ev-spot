import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { AxiosError } from "axios";
import { describe, expect, it, vi } from "vitest";
import type { EnergyCorrectionInfo } from "../types/payment.types";
import { EnergyCorrection, type EnergyCorrectionProps } from "./EnergyCorrection";

const { notifyMock } = vi.hoisted(() => ({ notifyMock: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock("../../../lib/notify", () => ({ notify: notifyMock }));

const info = (o: Partial<EnergyCorrectionInfo> = {}): EnergyCorrectionInfo => ({ canCorrect: true, used: 0, max: 3, currentKwh: 10, currentPaise: 12_000, history: [], ...o });
const apiError = (status: number, message: string) => new AxiosError(message, "ERR_BAD_REQUEST", undefined, undefined, { status, data: { message } } as never);
const PREVIEW = { currentKwh: 10, currentPaise: 12_000, proposedKwh: 12, proposedPaise: 14_400 };

const setup = (i: EnergyCorrectionInfo | undefined = info(), o: { preview?: EnergyCorrectionProps["preview"]; submit?: EnergyCorrectionProps["submit"] } = {}) => {
  const preview = o.preview ?? vi.fn<EnergyCorrectionProps["preview"]>().mockResolvedValue(PREVIEW);
  const submit = o.submit ?? vi.fn<EnergyCorrectionProps["submit"]>().mockResolvedValue(undefined);
  render(<EnergyCorrection info={i} preview={preview} submit={submit} />);
  return { preview, submit };
};
const open = () => fireEvent.click(screen.getByRole("button", { name: "Correct energy" }));
const typeKwh = (v: string) => fireEvent.change(screen.getByLabelText("Energy delivered in kWh"), { target: { value: v } });
const typeReason = (v: string) => fireEvent.change(screen.getByLabelText("Reason for the correction"), { target: { value: v } });
const confirmBtn = () => screen.getAllByRole("button", { name: "Correct energy" }).at(-1) as HTMLButtonElement;

describe("owner energy correction: visibility", () => {
  it("shows nothing when the server sent no correction info", () => {
    const { container } = render(<EnergyCorrection preview={vi.fn()} submit={vi.fn()} />);
    expect(container.innerHTML).toBe("");
  });
  it("offers the action only where the server says it is allowed", () => {
    setup(info({ canCorrect: true }));
    expect(screen.getByRole("button", { name: "Correct energy" })).toBeTruthy();
  });
  it.each([
    ["not_awaiting_payment", /only be corrected while the driver still has to pay/],
    ["payment_in_progress", /being processed/],
    ["limit_reached", /most times allowed/],
  ])("%s: no action, and the reason is given", (reason, text) => {
    setup(info({ canCorrect: false, blockedReason: reason, used: reason === "limit_reached" ? 3 : 0 }));
    expect(screen.queryByRole("button", { name: "Correct energy" })).toBeNull();
    expect(screen.getByTestId("correction-blocked").textContent).toMatch(text);
  });
  it("shows how many corrections were used and the current energy and amount", () => {
    setup(info({ used: 2 }));
    expect(screen.getByText(/Corrected 2 of 3 times/)).toBeTruthy();
    expect(screen.getByText(/Now 10 kWh, ₹120.00 due/)).toBeTruthy();
  });
});

describe("owner energy correction: the form", () => {
  it("shows the server's current and proposed amounts before anything is sent, and prices nothing itself", async () => {
    const { preview, submit } = setup();
    open();
    typeKwh("12");
    fireEvent.click(screen.getByRole("button", { name: "Show new amount" }));
    const shown = await screen.findByTestId("correction-preview");
    expect(preview).toHaveBeenCalledWith(12);
    expect(shown.textContent).toMatch(/Now 10 kWh = ₹120.00/);
    expect(shown.textContent).toMatch(/After the correction: 12 kWh = ₹144.00/);
    expect(submit).not.toHaveBeenCalled();
  });
  it("works downward too", async () => {
    setup(info(), { preview: vi.fn().mockResolvedValue({ currentKwh: 10, currentPaise: 12_000, proposedKwh: 5, proposedPaise: 6_000 }) });
    open();
    typeKwh("5");
    fireEvent.click(screen.getByRole("button", { name: "Show new amount" }));
    expect((await screen.findByTestId("correction-preview")).textContent).toMatch(/5 kWh = ₹60.00/);
  });
  it("cannot be sent until the amount is shown and a reason of at least 3 characters is given", async () => {
    const { submit } = setup();
    open();
    expect(confirmBtn().disabled).toBe(true);
    typeKwh("12");
    typeReason("Meter read wrongly");
    expect(confirmBtn().disabled).toBe(true); // the new amount has not been shown yet
    fireEvent.click(screen.getByRole("button", { name: "Show new amount" }));
    await screen.findByTestId("correction-preview");
    expect(confirmBtn().disabled).toBe(false);
    typeReason("ab");
    expect(confirmBtn().disabled).toBe(true);
    expect(screen.getByText(/at least 3 characters/, { selector: "p" })).toBeTruthy();
    expect(submit).not.toHaveBeenCalled();
  });
  it("rejects a zero, negative, or non-numeric energy before asking the server", () => {
    const { preview } = setup();
    open();
    for (const bad of ["", "0", "-4", "abc"]) {
      typeKwh(bad);
      expect((screen.getByRole("button", { name: "Show new amount" }) as HTMLButtonElement).disabled).toBe(true);
    }
    expect(preview).not.toHaveBeenCalled();
  });
  it("changing the energy after pricing hides the stale amount and blocks sending", async () => {
    setup();
    open();
    typeKwh("12");
    typeReason("Meter read wrongly");
    fireEvent.click(screen.getByRole("button", { name: "Show new amount" }));
    await screen.findByTestId("correction-preview");
    typeKwh("13");
    expect(screen.queryByTestId("correction-preview")).toBeNull();
    expect(confirmBtn().disabled).toBe(true);
  });
  it("shows the server's error when pricing is refused (unchanged, too much, limit)", async () => {
    setup(info(), { preview: vi.fn().mockRejectedValue(apiError(400, "That is the energy already recorded. Enter a different amount.")) });
    open();
    typeKwh("10");
    fireEvent.click(screen.getByRole("button", { name: "Show new amount" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/already recorded/);
    expect(screen.queryByTestId("correction-preview")).toBeNull();
  });
  it("sends the energy and the trimmed reason, then confirms only after the server has applied it", async () => {
    let done!: () => void;
    const submit = vi.fn().mockReturnValue(new Promise<void>((r) => (done = r)));
    setup(info(), { submit });
    open();
    typeKwh("12");
    typeReason("  Meter read wrongly  ");
    fireEvent.click(screen.getByRole("button", { name: "Show new amount" }));
    await screen.findByTestId("correction-preview");
    fireEvent.click(confirmBtn());
    expect(submit).toHaveBeenCalledWith(12, "Meter read wrongly");
    expect(notifyMock.success).not.toHaveBeenCalled();
    done();
    await waitFor(() => expect(notifyMock.success).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByLabelText("Energy delivered in kWh")).toBeNull());
  });
  it("double clicks send once", async () => {
    const submit = vi.fn().mockReturnValue(new Promise(() => undefined));
    setup(info(), { submit });
    open();
    typeKwh("12");
    typeReason("Meter read wrongly");
    fireEvent.click(screen.getByRole("button", { name: "Show new amount" }));
    await screen.findByTestId("correction-preview");
    fireEvent.click(confirmBtn());
    fireEvent.click(confirmBtn());
    expect(submit).toHaveBeenCalledTimes(1);
  });
  it("a server refusal on send (a payment began meanwhile) is shown, nothing is claimed as done, and the form stays open", async () => {
    const submit = vi.fn().mockRejectedValue(apiError(409, "A payment is being processed for this session. Try again in a moment."));
    setup(info(), { submit });
    open();
    typeKwh("12");
    typeReason("Meter read wrongly");
    fireEvent.click(screen.getByRole("button", { name: "Show new amount" }));
    await screen.findByTestId("correction-preview");
    fireEvent.click(confirmBtn());
    expect((await screen.findByRole("alert")).textContent).toMatch(/being processed/);
    expect(notifyMock.success).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Energy delivered in kWh")).toBeTruthy();
  });
});

describe("owner energy correction: a stale page", () => {
  const sendOnce = async (error: unknown) => {
    const onStale = vi.fn();
    render(<EnergyCorrection info={info()} preview={vi.fn().mockResolvedValue(PREVIEW)} submit={vi.fn().mockRejectedValue(error)} onStale={onStale} />);
    open();
    typeKwh("12");
    typeReason("Meter read wrongly");
    fireEvent.click(screen.getByRole("button", { name: "Show new amount" }));
    await screen.findByTestId("correction-preview");
    fireEvent.click(confirmBtn());
    await screen.findByRole("alert");
    return onStale;
  };

  it("a conflict asks the page to read the session again", async () => {
    expect(await sendOnce(apiError(409, "This session is not awaiting payment."))).toHaveBeenCalledTimes(1);
  });
  it("another refusal does not", async () => {
    expect(await sendOnce(apiError(400, "Enter a valid energy."))).not.toHaveBeenCalled();
  });
});

describe("owner energy correction: history", () => {
  it("lists each entry with who, when, the reason, the energy and the amounts", () => {
    setup(
      info({
        used: 1,
        history: [
          { at: "2026-12-10T05:00:00.000Z", by: "owner", action: "energy_corrected", reason: "Meter read wrongly", kwhBefore: 10, kwhAfter: 12, paiseBefore: 12_000, paiseAfter: 14_400 },
          { at: "2026-12-10T06:00:00.000Z", by: "support", action: "written_off", paiseBefore: 14_400, paiseAfter: 0 },
        ],
      }),
    );
    const list = screen.getByRole("list", { name: "Correction history" });
    expect(list.textContent).toMatch(/You corrected the energy/);
    expect(list.textContent).toMatch(/10 → 12 kWh/);
    expect(list.textContent).toMatch(/₹120.00 → ₹144.00/);
    expect(list.textContent).toMatch(/Reason: Meter read wrongly/);
    expect(list.textContent).toMatch(/EV Spot support closed this payment without charging the driver/);
    expect(within(list).getAllByRole("listitem")[1]!.textContent).not.toMatch(/Reason/);
  });
});
