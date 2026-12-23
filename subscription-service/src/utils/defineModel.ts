/*
 * Next.js bundles the startup code and the routes apart, so one process runs a model file more than once, and mongoose
 * refuses to compile a name twice. A later run gets the model already made, but only when it declares the same one: two
 * different schemas under one name is a mistake, and still fails.
 */
import mongoose from "mongoose";

/** What makes two declarations the same: the collection, the indexes, and every field with its rules. */
function declaration(schema: mongoose.Schema): unknown {
  // Compiling a model adds the version field to its schema, so it is left out on both sides.
  const versionKey = schema.get("versionKey");
  return {
    collection: schema.get("collection"),
    indexes: schema.indexes(),
    fields: Object.keys(schema.paths)
      .filter((path) => path !== versionKey)
      .sort()
      .map((path) => {
        const type = schema.paths[path] as mongoose.SchemaType & { schema?: mongoose.Schema; options: Record<string, unknown> };
        const { required, enum: values, ref, min, max, maxlength } = type.options;
        return [path, type.instance, required, values, ref, min, max, maxlength, type.schema && declaration(type.schema)];
      }),
  };
}

export function defineModel<T>(name: string, schema: mongoose.Schema): mongoose.Model<T> {
  const existing = mongoose.models[name] as mongoose.Model<T> | undefined;
  if (!existing) return mongoose.model(name, schema) as unknown as mongoose.Model<T>;
  if (JSON.stringify(declaration(existing.schema)) !== JSON.stringify(declaration(schema))) {
    throw new mongoose.Error.OverwriteModelError(name);
  }
  return existing;
}
