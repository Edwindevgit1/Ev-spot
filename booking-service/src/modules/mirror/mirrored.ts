/*
 * The EV Spot server keeps a read-only copy of every booking and walk-in (for the admin's dashboard and the money report).
 * This marks a record as changed in the same write that changes it, so MirrorSync can send it, and nothing is missed if
 * the process stops in between.
 */
import type { Schema, UpdateQuery } from "mongoose";

export function mirrored(schema: Schema): void {
  schema.add({ mirrorVersion: { type: Number, select: false }, mirrorPending: { type: Boolean, select: false } });
  // Only records still waiting to be sent are in this index.
  schema.index({ mirrorPending: 1 }, { partialFilterExpression: { mirrorPending: true } });

  schema.pre("save", function () {
    if (!this.isNew && !this.isModified()) return;
    this.set("mirrorPending", true);
    // MirrorSync clears the mark in the database only, so this document may still hold `true`: without this, nothing
    // would be written for it, and a second save of the same document would never reach the server.
    this.markModified("mirrorPending");
    if (this.isNew) this.set("mirrorVersion", 1);
    else this.$inc("mirrorVersion", 1);
  });

  schema.pre(["updateOne", "updateMany", "findOneAndUpdate"], function () {
    const update = this.getUpdate() as UpdateQuery<unknown> | Record<string, unknown>[] | null;
    if (!update) return;
    if (Array.isArray(update)) {
      update.push({ $set: { mirrorPending: true, mirrorVersion: { $add: [{ $ifNull: ["$mirrorVersion", 0] }, 1] } } });
      return;
    }
    this.setUpdate({ ...update, $set: { ...update.$set, mirrorPending: true }, $inc: { ...update.$inc, mirrorVersion: 1 } });
  });
}
