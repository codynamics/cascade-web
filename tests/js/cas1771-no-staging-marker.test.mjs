// CAS-1771: the edge-function sign-in email, actually rendered, carries no staging marker.
import test from "node:test";
import assert from "node:assert/strict";
import { renderCodeEmail } from "../../supabase/functions/_shared/code_watch.ts";

test("send-code-email renders no staging marker in subject or body", () => {
  const { subject, html } = renderCodeEmail("48215903");
  assert.doesNotMatch(subject, /staging/i);
  assert.doesNotMatch(html, /staging/i);
});
