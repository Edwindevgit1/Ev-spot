import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useGeolocation } from "./useGeolocation";

describe("useGeolocation", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("forgets the last position when location access is turned off", () => {
    let found: PositionCallback = () => {};
    let failed: PositionErrorCallback = () => {};
    vi.stubGlobal("navigator", {
      geolocation: {
        watchPosition: (ok: PositionCallback, no: PositionErrorCallback) => {
          found = ok;
          failed = no;
          return 1;
        },
        clearWatch: () => {},
      },
    });
    const { result, unmount } = renderHook(() => useGeolocation());
    act(() => found({ coords: { latitude: 10, longitude: 76, accuracy: 5 } } as GeolocationPosition));
    expect(result.current.current?.position).toEqual([10, 76]);

    act(() => failed({ code: 1, PERMISSION_DENIED: 1 } as GeolocationPositionError));
    expect(result.current).toMatchObject({ status: "denied", current: null });
    unmount();
  });
});
