import mongoose from "mongoose";
import { describe, expect, it, vi } from "vitest";
import { defineModel } from "./defineModel";

const declare = (extra: mongoose.SchemaDefinition = {}, unique = true) => {
  const schema = new mongoose.Schema({ code: { type: String, required: true }, parts: [new mongoose.Schema({ n: Number })], ...extra }, { timestamps: true });
  schema.index({ code: 1 }, { unique });
  return schema;
};

describe("defineModel", () => {
  it("gives a second run of the same declaration the model already made", () => {
    const first = defineModel("ProbeSame", declare());
    expect(defineModel("ProbeSame", declare())).toBe(first);
  });

  it.each([
    ["another field", declare({ other: Number })],
    ["another rule on a field", declare({ code: { type: String } })],
    ["another type for a field", declare({ code: { type: Number, required: true } })],
    ["another index", declare({}, false)],
    ["another nested field", declare({ parts: [new mongoose.Schema({ n: String })] })],
  ])("still refuses a different model under the same name: %s", (_difference, schema) => {
    defineModel("ProbeDifferent", declare());
    expect(() => defineModel("ProbeDifferent", schema)).toThrow(mongoose.Error.OverwriteModelError);
  });

  it("lets every model file of this service run twice, as a production build runs them", async () => {
    const load = async () => [
      (await import("../../modules/booking/models/booking.model")).Booking,
      (await import("../../modules/booking/models/bookingRequest.model")).BookingRequest,
      (await import("../../modules/walkin/models/walkIn.model")).WalkIn,
      (await import("../../modules/notification/notificationOutbox.model")).NotificationOutbox,
    ];
    const first = await load();
    vi.resetModules();
    const second = await load();
    second.forEach((model, i) => expect(model).toBe(first[i]));
  });
});
