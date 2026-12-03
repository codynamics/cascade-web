// CAS-1919: restoreMigrations() puts supabase/migrations back after an interrupted startStack().
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { restoreMigrations } from "../../scripts/lib/local-supabase.mjs";

function tmp(){ return fs.mkdtempSync(path.join(os.tmpdir(), "cas1919-")); }

test("stale .bak with an empty stub: original folder is restored", () => {
  const root = tmp(), dir = path.join(root, "migrations"), bak = path.join(root, "migrations.bak");
  fs.mkdirSync(bak); fs.writeFileSync(path.join(bak, "0001.sql"), "x"); fs.mkdirSync(dir);
  assert.equal(restoreMigrations(dir, bak), true);
  assert.ok(fs.existsSync(path.join(dir, "0001.sql")));
  assert.ok(!fs.existsSync(bak));
});

test("stale .bak with no migrations folder: restored", () => {
  const root = tmp(), dir = path.join(root, "migrations"), bak = path.join(root, "migrations.bak");
  fs.mkdirSync(bak); fs.writeFileSync(path.join(bak, "0001.sql"), "x");
  assert.equal(restoreMigrations(dir, bak), true);
  assert.ok(fs.existsSync(path.join(dir, "0001.sql")));
});

test("non-empty migrations folder: neither folder is touched", () => {
  const root = tmp(), dir = path.join(root, "migrations"), bak = path.join(root, "migrations.bak");
  fs.mkdirSync(bak); fs.mkdirSync(dir); fs.writeFileSync(path.join(dir, "a.sql"), "y");
  assert.equal(restoreMigrations(dir, bak), false);
  assert.ok(fs.existsSync(bak)); assert.ok(fs.existsSync(path.join(dir, "a.sql")));
});

test("no .bak: no-op", () => {
  const root = tmp();
  assert.equal(restoreMigrations(path.join(root, "m"), path.join(root, "m.bak")), false);
});
