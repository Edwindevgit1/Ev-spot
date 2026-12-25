/** Whether it can be the id of a record: 24 hex characters, or an ObjectId. */
export const isId = (v: unknown): boolean => (typeof v === "string" ? /^[a-f0-9]{24}$/i.test(v) : (v as { _bsontype?: string } | null)?._bsontype === "ObjectId");
