import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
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
