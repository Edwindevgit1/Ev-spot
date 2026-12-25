/*
 * Runs crash-server.ts in a plain Node process. The app needs what TypeScript writes about the types of constructor
 * parameters (emitDecoratorMetadata), which tsx leaves out, so the files are compiled by TypeScript itself. What it made of a
 * file is kept beside node_modules, because the tests start this many times.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import process from "node:process";
import { fileURLToPath, URL } from "node:url";
import ts from "typescript";

const require = createRequire(import.meta.url);
const HERE = fileURLToPath(new URL(".", import.meta.url));
const { compilerOptions } = ts.readConfigFile(join(HERE, "../../tsconfig.json"), (path) => readFileSync(path, "utf8")).config;
const { options } = ts.convertCompilerOptionsFromJson({ ...compilerOptions, module: "commonjs", moduleResolution: undefined, noEmit: false, inlineSourceMap: true }, HERE);
const CACHE = join(HERE, "../../node_modules/.cache/evspot-crash-server");
mkdirSync(CACHE, { recursive: true });

require.extensions[".ts"] = (module, fileName) => {
  const source = readFileSync(fileName, "utf8");
  const kept = join(CACHE, `${createHash("sha256").update(ts.version).update(JSON.stringify(options)).update(fileName).update(source).digest("hex")}.js`);
  let code = existsSync(kept) ? readFileSync(kept, "utf8") : undefined;
  if (code === undefined) {
    code = ts.transpileModule(source, { compilerOptions: options, fileName }).outputText;
    // Put in place whole: several of these start side by side, and are killed at any moment.
    const own = `${kept}.${process.pid}`;
    writeFileSync(own, code);
    renameSync(own, kept);
  }
  module._compile(code, fileName);
};
require("./crash-server.ts");
