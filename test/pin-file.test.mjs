import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { loadPin } from "../experimental/apple-profile.mjs";

const pinPath = new URL("../profile/core-pin.json", import.meta.url);
const schemaPath = join(resolve(process.env.SWT_CORE_DIR ?? "../SoftwareTestingStandards"), "schemas/release-evidence.core.0.1.0.schema.json");

test("criterion 1: a missing pin file fails the check instead of throwing", () => {
  const dir = mkdtempSync(join(tmpdir(), "apl-pinfile-"));
  const r = loadPin(join(dir, "absent.json"), schemaPath);
  assert.equal(r.ok, false);
  assert.match(r.errors[0], /pin file is missing/);
});
test("criterion 1: an unparseable pin file fails the check", () => {
  const dir = mkdtempSync(join(tmpdir(), "apl-pinfile-"));
  const p = join(dir, "bad.json"); writeFileSync(p, "{not json");
  const r = loadPin(p, schemaPath);
  assert.equal(r.ok, false);
  assert.match(r.errors[0], /pin file is malformed/);
});
test("criterion 1: the committed pin file verifies against the pinned core schema", () => {
  assert.equal(loadPin(pinPath, schemaPath).ok, true);
});
test("criterion 1: a pin missing required fields or pointing at another path fails", () => {
  const dir = mkdtempSync(join(tmpdir(), "apl-pinfile-"));
  const good = JSON.parse(readFileSync(pinPath, "utf8"));
  const cases = {
    "hash only": { schemaSha256LfNormalised: good.schemaSha256LfNormalised },
    "no sourceCommit": { ...good, sourceCommit: undefined },
    "short sourceCommit": { ...good, sourceCommit: "67f0783" },
    "no coreVersion": { ...good, coreVersion: undefined },
    "other schemaPath": { ...good, schemaPath: "schemas/other.schema.json" },
    "empty object": {},
    "array": [],
  };
  for (const [name, pin] of Object.entries(cases)) {
    const p = join(dir, name.replace(/ /g, "_") + ".json"); writeFileSync(p, JSON.stringify(pin));
    assert.equal(loadPin(p, schemaPath).ok, false, name);
  }
});

import { execFileSync } from "node:child_process";
import { verifyCoreCheckout } from "../experimental/apple-profile.mjs";
const pinObj = () => JSON.parse(readFileSync(pinPath, "utf8"));
test("criterion 1: the core checkout must be at the pinned commit with a clean evaluator", () => {
  const coreDir = resolve(process.env.SWT_CORE_DIR ?? "../SoftwareTestingStandards");
  assert.equal(verifyCoreCheckout(coreDir, pinObj()).ok, true);
  assert.equal(verifyCoreCheckout(join(mkdtempSync(join(tmpdir(), "apl-nogit-")), "x"), pinObj()).ok, false);
  const d = mkdtempSync(join(tmpdir(), "apl-fakecore-"));
  const g = (...a) => execFileSync("git", a, { cwd: d, stdio: "pipe" });
  g("init", "-q"); g("config", "user.email", "t@example.invalid"); g("config", "user.name", "t");
  writeFileSync(join(d, "f.txt"), "x"); g("add", "."); g("commit", "-qm", "x");
  const r = verifyCoreCheckout(d, pinObj());
  assert.equal(r.ok, false);
  assert.match(r.errors[0], /pinned commit/);
});
