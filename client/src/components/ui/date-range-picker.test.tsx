import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { DateRangePicker } from "./date-range-picker";

function Picker() {
  const [range, setRange] = useState({ from: "2027-01-10", to: "2027-01-10" });
  return (
    <>
      <DateRangePicker label="Booking dates" from={range.from} to={range.to} onChange={(from, to) => setRange({ from, to })} />
      <output>{`${range.from}|${range.to}`}</output>
    </>
  );
}

describe("DateRangePicker", () => {
  it("picks a first and a last day, and clears them", () => {
    render(<Picker />);
    fireEvent.click(screen.getByRole("button", { name: /^Booking dates/ }));
    fireEvent.click(screen.getByRole("button", { name: /12 January,? 2027/ }));
    expect(screen.getByRole("status")).toHaveTextContent("2027-01-12|");
    fireEvent.click(screen.getByRole("button", { name: /15 January,? 2027/ }));
    expect(screen.getByRole("status")).toHaveTextContent("2027-01-12|2027-01-15");

    fireEvent.click(screen.getByRole("button", { name: "Clear booking dates" }));
    expect(screen.getByRole("status")).toHaveTextContent(/^\|$/);
  });
});
