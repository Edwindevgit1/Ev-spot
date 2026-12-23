import { afterEach, describe, expect, it, vi } from "vitest";
import { activeCarOf, readSelectedCarId, saveSelectedCarId, SELECTED_CAR_KEY } from "./selectedCar";

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

describe("selected car", () => {
  it("is kept under the same localStorage key the map has always used", () => {
    expect(SELECTED_CAR_KEY).toBe("ev_selected_car");
    saveSelectedCarId("car-2");
    expect(localStorage.getItem("ev_selected_car")).toBe("car-2");
    expect(readSelectedCarId()).toBe("car-2");
  });

  it("reads nothing, and does not throw, when storage is blocked", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(readSelectedCarId()).toBeNull();
    expect(() => saveSelectedCarId("car-1")).not.toThrow();
  });

  it("the car in use is the saved one if it still exists, otherwise the first", () => {
    const cars = [{ id: "car-1" }, { id: "car-2" }];
    expect(activeCarOf(cars, "car-2")).toEqual({ id: "car-2" });
    expect(activeCarOf(cars, "deleted-car")).toEqual({ id: "car-1" });
    expect(activeCarOf(cars, null)).toEqual({ id: "car-1" });
    expect(activeCarOf([], "car-1")).toBeNull();
    expect(activeCarOf(null, "car-1")).toBeNull();
  });
});
