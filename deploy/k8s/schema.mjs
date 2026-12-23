// Would the cluster take these files? Checks each of Istio's kinds against Istio's own definitions, as the Kubernetes API server
// does: the fields and their types, and the rules that come with them (x-kubernetes-validations, written in CEL), such as "a
// timeout is at least 1ms". No cluster needed:  npm run check:mesh
// The definitions are downloaded once, for the version in ISTIO_VERSION, and kept in node_modules/.cache.
import { createHash } from "node:crypto";
import { existsSync, globSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { celFunc, celMethod, CelScalar, run } from "@bufbuild/cel";
import { strings } from "@bufbuild/cel/ext";
import Ajv from "ajv";
import { parseAllDocuments } from "yaml";

const ISTIO_VERSION = "1.32.2";
const SHA256 = "c65d3908ee5eefea7cb5f3baad2622455fd7b483e920ee428500b44da73f2601";
const ROOT = fileURLToPath(new URL("../../", import.meta.url));

async function definitions() {
  const folder = `${ROOT}node_modules/.cache/evspot`;
  const file = `${folder}/istio-crds-${ISTIO_VERSION}.yaml`;
  let text = existsSync(file) ? readFileSync(file, "utf8") : "";
  const intact = () => createHash("sha256").update(text).digest("hex") === SHA256;
  if (!intact()) {
    const url = `https://raw.githubusercontent.com/istio/istio/${ISTIO_VERSION}/manifests/charts/base/files/crd-all.gen.yaml`;
    const answer = await fetch(url, { signal: AbortSignal.timeout(60_000) });
    if (!answer.ok) throw new Error(`${url}: ${answer.status}`);
    text = await answer.text();
    if (!intact()) throw new Error(`${url} is not the file it was`);
    mkdirSync(folder, { recursive: true });
    writeFileSync(file, text);
  }
  const kinds = new Map();
  for (const { spec } of parseAllDocuments(text).map((d) => d.toJS())) if (spec) for (const v of spec.versions) kinds.set(`${spec.group}/${v.name} ${spec.names.kind}`, v.schema.openAPIV3Schema);
  return kinds;
}

/** The structure for ajv. An unknown field is an error: Kubernetes would drop it without a word. */
function structure(schema) {
  if (Array.isArray(schema)) return schema.map(structure);
  if (!schema || typeof schema !== "object") return schema;
  if (schema["x-kubernetes-int-or-string"]) return {};
  const out = {};
  for (const [key, value] of Object.entries(schema)) {
    if (key.startsWith("x-kubernetes-")) continue;
    out[key] = key === "properties" ? Object.fromEntries(Object.entries(value).map(([name, s]) => [name, structure(s)])) : structure(value);
  }
  if (schema.properties && schema.type === "object" && !schema["x-kubernetes-preserve-unknown-fields"] && schema.additionalProperties === undefined) out.additionalProperties = false;
  return out;
}

const RESERVED = new Set("true false null in as break const continue else for function if import let loop package namespace return var void while".split(" "));
/** How a rule writes a field's name. */
const fieldName = (name) => (RESERVED.has(name) ? `__${name}__` : name.replaceAll("__", "__underscores__").replaceAll(".", "__dot__").replaceAll("-", "__dash__").replaceAll("/", "__slash__"));

/** A value as the rules see it: whole numbers are integers, and what was left out has its default. */
function valueOf(value, schema = {}) {
  if (Array.isArray(value)) return value.map((v) => valueOf(v, schema.items));
  if (value && typeof value === "object") {
    const map = new Map();
    for (const [name, s] of Object.entries(schema.properties ?? {})) if (value[name] === undefined && s.default !== undefined) map.set(fieldName(name), valueOf(s.default, s));
    for (const [name, v] of Object.entries(value)) {
      const known = schema.properties?.[name];
      map.set(known ? fieldName(name) : name, valueOf(v, known ?? (typeof schema.additionalProperties === "object" ? schema.additionalProperties : undefined)));
    }
    return map;
  }
  return typeof value === "number" && schema.type !== "number" && Number.isInteger(value) ? BigInt(value) : value;
}

// Kubernetes' own additions to CEL, as far as Istio's rules use them.
const funcs = [
  ...strings,
  celFunc("url", [CelScalar.STRING], CelScalar.STRING, (text) => new URL(text).href),
  celMethod("getScheme", CelScalar.STRING, [], CelScalar.STRING, function () {
    return new URL(this).protocol.slice(0, -1);
  }),
];

let rules = 0;
function* broken(value, schema, at) {
  if (value === undefined || value === null || !schema) return;
  for (const { rule, message } of schema["x-kubernetes-validations"] ?? []) {
    // About a change of an object that is there already.
    if (/\boldSelf\b/.test(rule)) continue;
    rules++;
    let holds;
    try {
      holds = run(rule, { self: valueOf(value, schema) }, { funcs });
    } catch (e) {
      holds = e;
    }
    // A rule that fails to give an answer counts as broken, here as in Kubernetes.
    if (holds !== true) yield `${at}: ${message ?? rule}${typeof value === "object" ? "" : ` (it is ${JSON.stringify(value)})`}${holds === false ? "" : ` [${holds?.message ?? holds}]`}`;
  }
  if (Array.isArray(value)) for (const [i, v] of value.entries()) yield* broken(v, schema.items, `${at}[${i}]`);
  else if (typeof value === "object") {
    // Istio's own webhook says this one, not the definitions.
    if (/\bport$/i.test(at) && value.number !== undefined && !(value.number >= 1 && value.number <= 65535)) yield `${at}.number: ${value.number} is not a port`;
    for (const [name, v] of Object.entries(value))
      yield* broken(v, schema.properties?.[name] ?? (typeof schema.additionalProperties === "object" ? schema.additionalProperties : undefined), at ? `${at}.${name}` : name);
  }
}

const kinds = await definitions();
const ajv = new Ajv({ strict: false, allErrors: true, validateFormats: false, logger: false });
const compiled = new Map();
/** What the API server would say against an object. */
export function objections(object) {
  const kind = `${object.apiVersion} ${object.kind}`;
  const schema = kinds.get(kind);
  if (!schema) return [`Istio ${ISTIO_VERSION} has no ${kind}`];
  if (!compiled.has(kind)) {
    const s = structure(schema);
    compiled.set(kind, ajv.compile({ ...s, properties: { ...s.properties, apiVersion: {}, kind: {}, metadata: {} } }));
  }
  const fits = compiled.get(kind);
  if (!fits(object)) return fits.errors.map((e) => `${e.instancePath.slice(1).replaceAll("/", ".")}: ${e.message}${e.params.additionalProperty ? ` (${e.params.additionalProperty})` : ""}`);
  return [...broken(object, schema, "")];
}

const objectsIn = (file) => parseAllDocuments(readFileSync(ROOT + file, "utf8")).map((d) => d.toJS());
const isIstios = (o) => /\.istio\.io\//.test(o?.apiVersion ?? "") && o.kind !== "IstioOperator";

function main() {
  const objects = globSync("deploy/k8s/**/*.yaml", { cwd: ROOT }).flatMap((file) =>
    objectsIn(file)
      .filter(isIstios)
      .map((object) => ({ file, object })),
  );
  // An overlay's changes to one of them, applied to it.
  for (const file of globSync("deploy/k8s/overlays/*/kustomization.yaml", { cwd: ROOT }))
    for (const { target, patch } of objectsIn(file)[0].patches ?? []) {
      const found = target && objects.find((o) => o.object.kind === target.kind && o.object.metadata.name === target.name);
      if (!found) continue;
      const object = structuredClone(found.object);
      for (const { op, path, value } of parseAllDocuments(patch)[0].toJS()) {
        if (op !== "replace") throw new Error(`${file}: this check does not know "${op}"`);
        const keys = path.split("/").slice(1);
        const last = keys.pop();
        keys.reduce((o, k) => o[k], object)[last] = value;
      }
      objects.push({ file, object });
    }

  const errors = objects.flatMap(({ file, object }) => objections(object).map((o) => `- ${file}, ${object.kind} ${object.metadata.name}: ${o}`));
  const used = /ISTIO_VERSION: (\S+)/.exec(readFileSync(`${ROOT}.github/workflows/ci.yml`, "utf8"))?.[1];
  if (used !== ISTIO_VERSION) errors.push(`- CI installs Istio ${used}, and this check knows ${ISTIO_VERSION}`);
  if (objects.length < 50) errors.push(`- found only ${objects.length} objects`);
  if (errors.length) {
    console.error(`A cluster would refuse these files:\n${errors.join("\n")}`);
    process.exit(1);
  }
  console.log(`Istio ${ISTIO_VERSION} takes all ${objects.length} of its objects: ${rules} rules tried.`);
}
if (process.argv[1] === fileURLToPath(import.meta.url)) main();
