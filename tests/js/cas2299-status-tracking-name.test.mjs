// CAS-2299: no user-facing string says the retired screen name "Where & when"; the Premium reason names Status tracking.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = readFileSync(new URL("../../app_template.html", import.meta.url), "utf8");

test("CAS-2299: Premium reason and button name Status tracking", () => {
  assert.match(src, /switched off in Status tracking\. It will show once it moves on to Standard Rent\./);
  assert.match(src, /label:"Open Status tracking", primary:true, action:"openWhereWhen\(\)"/);
});

test("CAS-2299: no user-facing string says Where & when (comments excluded)", () => {
  const code = src.replace(/<!--[\s\S]*?-->/g, "").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/[ \t]\/\/ .*$/gm, "");
  assert.doesNotMatch(code, /Where (&amp;|&) when/);
});
