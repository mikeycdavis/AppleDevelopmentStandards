// DRAFT Apple release-evidence profile (APL-B07). The profile schema is NOT frozen; field names here are draft.
// It pins SoftwareTestingStandards core 0.1.0 (profile/core-pin.json), copies no core schema, and never executes a tool
// or touches an account or key: it reads supplied output only. Per the frozen criteria, for v1 criteria 3 and 5 are
// validated by fixture evidence only; real tool-output validation is outstanding and tracked separately.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

export const NS = "apple";
const HEX64 = /^[0-9A-Fa-f]{64}$/;
const DATE = /^\d{4}-\d{2}-\d{2}(T[\d:.]+Z)?$/;
// Date.parse normalises 2027-02-29 to 2027-03-01; check the calendar components round-trip instead.
const realCalendarDate = (v) => { const [y, m, d] = v.slice(0, 10).split("-").map(Number); const t = new Date(Date.UTC(y, m - 1, d)); return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d; };
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

// Criterion 1: the pinned core schema must exist and match the pinned sha256 (LF-normalised). Never absent-is-ok.
export function verifyPin(pin, schemaPath) {
  const errors = [];
  if (!isObj(pin)) return { ok: false, errors: ["pin file is malformed"] };
  const need = { coreVersion: /^\d+\.\d+\.\d+$/, sourceRepository: /^[\w.-]+\/[\w.-]+$/, sourceCommit: /^[0-9a-f]{40}$/, schemaPath: /^\S+$/, schemaSha256LfNormalised: /^[0-9a-f]{64}$/ };
  for (const [k, re] of Object.entries(need)) if (typeof pin[k] !== "string" || !re.test(pin[k])) errors.push("pin field missing or invalid: " + k);
  if (errors.length) return { ok: false, errors };
  let text;
  try { text = readFileSync(schemaPath, "utf8"); } catch { return { ok: false, errors: ["pinned core schema file is missing: " + schemaPath] }; }
  const sha = createHash("sha256").update(text.replace(/\r\n/g, "\n")).digest("hex");
  if (sha !== pin.schemaSha256LfNormalised) errors.push("core schema hash differs from the pin: " + sha);
  return { ok: errors.length === 0, errors };
}

// Criterion 3: parsers read supplied output {tool, exitCode, output}. Unrecognised output is not-evaluated, never ok.
export function parseIngested(e) {
  if (!isObj(e) || typeof e.output !== "string" || !Number.isInteger(e.exitCode)) return { status: "not-evaluated", why: "ingested entry needs tool, integer exitCode and string output" };
  const out = e.output;
  if (e.tool === "codesign") {
    if (e.exitCode !== 0 || /not signed at all|invalid signature|a sealed resource is missing or invalid|code object is not signed|not valid on disk|invalid on disk|does not satisfy|failed to satisfy|no resources but|resource (added|modified|deleted)|file (added|modified|deleted)/i.test(out)) return { status: "failed" };
    return /valid on disk|satisfies its Designated Requirement/i.test(out) ? { status: "ok" } : { status: "not-evaluated", why: "codesign output not recognised" };
  }
  if (e.tool === "xcodebuild-archive") {
    if (/\*\* ARCHIVE FAILED \*\*/.test(out) || e.exitCode !== 0) return { status: "failed" };
    return /\*\* ARCHIVE SUCCEEDED \*\*/.test(out) ? { status: "ok" } : { status: "not-evaluated", why: "xcodebuild output not recognised" };
  }
  if (e.tool === "notarytool") {
    const m = [...out.matchAll(/status:\s*(\w[\w ]*)/gi)].pop(); // the final status wins
    const s = m && m[1].trim().toLowerCase();
    if (s === "accepted" && e.exitCode === 0) return { status: "ok" };
    if (s === "invalid" || s === "rejected" || e.exitCode !== 0) return { status: "failed" };
    return { status: "not-evaluated", why: "notarization status is not final or not recognised" };
  }
  return { status: "not-evaluated", why: "unknown tool " + String(e.tool) };
}

const SIGNING = { mode: ["automatic", "manual"] };
const KEYS = { [NS]: ["coreVersion", "codeSigning", "storeDistribution", "ingested"], codeSigning: ["mode", "certificateFingerprint", "certificateNotAfter", "provisioningProfileTeamId", "provisioningProfileNotAfter"], storeDistribution: ["testFlightBuild", "appStoreVersion"], entry: ["tool", "exitCode", "output", "claimedStatus"] };
const unknownKeys = (o, allowed, path, errors) => { for (const k of Object.keys(o)) if (!allowed.includes(k)) errors.push("unknown " + path + " field: " + k); };

// Evaluates only the Apple namespace. Core rules are judged by the pinned core evaluator (see evaluateProfile).
export function evaluateNamespace(record, now) {
  const errors = [], notEvaluated = [];
  const p = record[NS];
  if (p === undefined) return { errors, notEvaluated: ["apple profile absent"] };
  if (!isObj(p)) return { errors: ["apple must be an object"], notEvaluated };
  unknownKeys(p, KEYS[NS], "apple", errors);
  if (p.coreVersion !== "0.1.0") errors.push("apple.coreVersion must equal the pinned core version 0.1.0");
  const s = p.codeSigning;
  if (s === undefined) notEvaluated.push("apple.codeSigning absent");
  else if (!isObj(s)) errors.push("apple.codeSigning must be an object");
  else {
    unknownKeys(s, KEYS.codeSigning, "apple.codeSigning", errors);
    if (!SIGNING.mode.includes(s.mode)) errors.push("apple.codeSigning.mode must be automatic or manual");
    if (s.provisioningProfileTeamId !== undefined && !(typeof s.provisioningProfileTeamId === "string" && s.provisioningProfileTeamId.trim())) errors.push("apple.codeSigning.provisioningProfileTeamId must be a non-blank string");
    if (s.certificateFingerprint !== undefined && !(typeof s.certificateFingerprint === "string" && HEX64.test(s.certificateFingerprint))) errors.push("apple.codeSigning.certificateFingerprint must be a sha256 hex fingerprint");
    for (const f of ["certificateNotAfter", "provisioningProfileNotAfter"]) {
      if (s[f] === undefined) { notEvaluated.push("apple.codeSigning." + f + " absent"); continue; }
      if (typeof s[f] !== "string" || !DATE.test(s[f]) || Number.isNaN(Date.parse(s[f])) || !realCalendarDate(s[f])) { errors.push("apple.codeSigning." + f + " must be an ISO date"); continue; }
      if (!(now instanceof Date) || !Number.isFinite(now.getTime())) notEvaluated.push("apple.codeSigning." + f + " expiry not evaluated: no clock supplied");
      else if (Date.parse(s[f]) <= now.getTime()) errors.push("apple.codeSigning." + f + " is expired");
    }
  }
  if (p.storeDistribution !== undefined) { if (!isObj(p.storeDistribution)) errors.push("apple.storeDistribution must be an object"); else { unknownKeys(p.storeDistribution, KEYS.storeDistribution, "apple.storeDistribution", errors); for (const k of KEYS.storeDistribution) if (p.storeDistribution[k] !== undefined && (typeof p.storeDistribution[k] !== "string" || !p.storeDistribution[k].trim())) errors.push("apple.storeDistribution." + k + " must be a non-blank string"); } }
  if (p.ingested === undefined) notEvaluated.push("apple.ingested absent");
  else if (!Array.isArray(p.ingested)) errors.push("apple.ingested must be an array");
  else if (p.ingested.length === 0) notEvaluated.push("apple.ingested is empty: no tool output supplied");
  else for (const [i, e] of p.ingested.entries()) {
    if (isObj(e)) unknownKeys(e, KEYS.entry, "apple.ingested[" + i + "]", errors);
    const r = parseIngested(e);
    if (r.status === "failed") errors.push("apple.ingested[" + i + "] reports a failed " + e.tool + " result");
    else if (r.status === "not-evaluated") notEvaluated.push("apple.ingested[" + i + "]: " + r.why);
    if (isObj(e) && e.claimedStatus !== undefined && e.claimedStatus !== r.status) errors.push("apple.ingested[" + i + "] claimedStatus contradicts the parsed output");
  }
  return { errors, notEvaluated };
}

// Criterion 5: the core verdict comes from the pinned core evaluator (injected, never reimplemented here). The profile
// can only make the outcome stricter; a core reject or not-evaluated is never upgraded.
export function evaluateProfile(record, coreEvaluate, now) {
  const core = coreEvaluate(record);
  if (!isObj(core) || !Array.isArray(core.errors) || !Array.isArray(core.notEvaluated)) return { verdict: "not-evaluated", errors: [], notEvaluated: ["core evaluator returned a malformed result"] };
  if (core.verdict === "reject") return core; // never read a record the core refused (it may be hostile, e.g. accessors)
  const own = evaluateNamespace(record && typeof record === "object" ? record : {}, now);
  const errors = [...core.errors, ...own.errors.map((e) => "apple: " + e)];
  const notEvaluated = [...core.notEvaluated, ...own.notEvaluated.map((e) => "apple: " + e)];
  const verdict = errors.length ? "reject" : notEvaluated.length || core.verdict !== "pass" ? "not-evaluated" : "pass";
  return { verdict, errors, notEvaluated };
}

// Criterion 1: load the pin file itself. A missing or unparseable pin file is a failure, never a pass and never a throw.
export function loadPin(pinPath, schemaPath) {
  let pin;
  try { pin = JSON.parse(readFileSync(pinPath, "utf8")); }
  catch (e) { return { ok: false, errors: [e && e.code === "ENOENT" ? "pin file is missing: " + String(pinPath) : "pin file is malformed: " + String(pinPath)] }; }
  if (isObj(pin) && typeof pin.schemaPath === "string" && !String(schemaPath).replace(/\\/g, "/").endsWith(pin.schemaPath)) return { ok: false, errors: ["pin schemaPath does not match the schema file checked: " + pin.schemaPath] };
  return verifyPin(pin, schemaPath);
}

// Criterion 1: the schema hash does not pin evaluator behaviour. The core checkout must be at the pinned commit with an unmodified evaluator and schemas.
export function verifyCoreCheckout(coreDir, pin) {
  const git = (...a) => execFileSync("git", ["-C", String(coreDir), ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  try {
    const head = git("rev-parse", "HEAD");
    if (!isObj(pin) || head !== pin.sourceCommit) return { ok: false, errors: ["core checkout is not at the pinned commit: " + head] };
    const dirty = git("status", "--porcelain", "--", "experimental", "schemas");
    if (dirty) return { ok: false, errors: ["core evaluator or schemas differ from the pinned commit"] };
    return { ok: true, errors: [] };
  } catch { return { ok: false, errors: ["core checkout could not be verified as a git checkout: " + String(coreDir)] }; }
}
