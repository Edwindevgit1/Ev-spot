import mongoose, { Types } from "mongoose";
import { Conversation, type IConversation, type IConversationState } from "../models/conversation.model.js";
import { notExpired } from "../models/retention.js";

const oid = (id: string): Types.ObjectId | null => (mongoose.isValidObjectId(id) && /^[a-f0-9]{24}$/i.test(id) ? new Types.ObjectId(id) : null);

/**
 * Conversations, always for one verified driver. Every method takes the driver id first and puts it in the query, so a
 * driver can never read, lock, change or delete another driver's conversation: those simply look absent.
 */
export class ConversationRepository {
  async create(driverId: string, now: Date, expiresAt: Date): Promise<IConversation> {
    return await Conversation.create({ driverId: new Types.ObjectId(driverId), lastMessageAt: now, expiresAt, state: { lastResults: [] } });
  }

  async findOwned(driverId: string, id: string, now = new Date()): Promise<IConversation | null> {
    const _id = oid(id);
    if (!_id) return null;
    return await Conversation.findOne({ _id, driverId: new Types.ObjectId(driverId), ...notExpired(now) });
  }

  async listOwned(driverId: string, limit: number, now = new Date()): Promise<IConversation[]> {
    return await Conversation.find({ driverId: new Types.ObjectId(driverId), ...notExpired(now) }, { turnLock: 0 })
      .sort({ lastMessageAt: -1 })
      .limit(limit);
  }

  async countActive(driverId: string, now = new Date()): Promise<number> {
    return await Conversation.countDocuments({ driverId: new Types.ObjectId(driverId), status: "active", ...notExpired(now) });
  }

  /**
   * Takes the turn lock, atomically: only when the conversation is the driver's, active, not expired, and nobody holds a
   * live lock. Of any number of requests arriving together, exactly one gets it; a lock left by a crashed request
   * expires at `until`. Null when it could not be taken.
   */
  async acquireTurnLock(driverId: string, id: string, requestId: string, until: Date, now = new Date()): Promise<IConversation | null> {
    const _id = oid(id);
    if (!_id) return null;
    return await Conversation.findOneAndUpdate(
      { _id, driverId: new Types.ObjectId(driverId), status: "active", ...notExpired(now), $or: [{ turnLock: { $exists: false } }, { turnLock: null }, { "turnLock.until": { $lte: now } }] },
      { $set: { turnLock: { requestId, until } } },
      { returnDocument: "after" },
    );
  }

  /** Releases the lock only if this request still holds it. */
  async releaseTurnLock(driverId: string, id: string, requestId: string): Promise<void> {
    const _id = oid(id);
    if (!_id) return;
    await Conversation.updateOne({ _id, driverId: new Types.ObjectId(driverId), "turnLock.requestId": requestId }, { $unset: { turnLock: 1 } });
  }

  /**
   * Records a finished turn and releases the lock in one step, only if this request still holds the lock. Null when it
   * no longer does (its turn ran past the lock), so a late turn can never overwrite a newer one.
   */
  async completeTurn(
    driverId: string,
    id: string,
    requestId: string,
    change: { state: IConversationState; addedMessages: number; lastMessageAt: Date; expiresAt: Date; title?: string; closeAtMessages: number },
  ): Promise<IConversation | null> {
    const _id = oid(id);
    if (!_id) return null;
    const updated = await Conversation.findOneAndUpdate(
      { _id, driverId: new Types.ObjectId(driverId), "turnLock.requestId": requestId },
      {
        $set: { state: change.state, lastMessageAt: change.lastMessageAt, expiresAt: change.expiresAt, ...(change.title ? { title: change.title } : {}) },
        $inc: { messageCount: change.addedMessages },
        $unset: { turnLock: 1 },
      },
      { returnDocument: "after" },
    );
    if (updated && updated.messageCount >= change.closeAtMessages && updated.status === "active") {
      await Conversation.updateOne({ _id, driverId: new Types.ObjectId(driverId) }, { $set: { status: "closed" } });
      updated.status = "closed";
    }
    return updated;
  }

  /** Sets the map-selected station. Refused (null) while a turn holds the lock, so it cannot change a turn's references mid-way. */
  async setSelectedStation(driverId: string, id: string, station: { stationId: string; name: string }, now = new Date()): Promise<IConversation | null> {
    const _id = oid(id);
    if (!_id) return null;
    return await Conversation.findOneAndUpdate(
      { _id, driverId: new Types.ObjectId(driverId), ...notExpired(now), $or: [{ turnLock: { $exists: false } }, { turnLock: null }, { "turnLock.until": { $lte: now } }] },
      { $set: { "state.selectedStation": { stationId: new Types.ObjectId(station.stationId), name: station.name, selectedAt: now } } },
      { returnDocument: "after" },
    );
  }

  /** Clears the selected station. Only the request holding the turn lock may, so it cannot undo a newer turn's choice. */
  async clearSelectedStation(driverId: string, id: string, requestId: string): Promise<boolean> {
    const _id = oid(id);
    if (!_id) return false;
    const res = await Conversation.updateOne({ _id, driverId: new Types.ObjectId(driverId), "turnLock.requestId": requestId }, { $unset: { "state.selectedStation": 1 } });
    return res.matchedCount === 1;
  }

  async deleteOwned(driverId: string, id: string): Promise<boolean> {
    const _id = oid(id);
    if (!_id) return false;
    return (await Conversation.deleteOne({ _id, driverId: new Types.ObjectId(driverId) })).deletedCount === 1;
  }
}
