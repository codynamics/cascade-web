// CAS-1865: the sign-up code field (#membCode) and the sign-in dialog's (#authCode) placeholder/maxlength both come
// from CASCADE_CONFIG.OTP_LENGTH, which is per environment (staging 6, production 6).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const read = (rel) => fs.readFileSync(new URL("../../" + rel, import.meta.url), "utf8");
const cfg = (hostname) => { const window = {}; vm.runInNewContext(read("config.js"), { window, location: { hostname } }); return window.CASCADE_CONFIG; };
const tpl = read("app_template.html");

// Run the app's own membOtpAttrs/membOtpLength and the #authCode init against a given config.
function run(config) {
  const src = tpl.slice(tpl.indexOf("function membOtpLength()"), tpl.indexOf("// CAS-1316: .membh's text"));
  const authCode = { placeholder: "123456", maxLength: -1 };
  const ctx = { window: { CASCADE_CONFIG: config }, document: { getElementById: (id) => (id === "authCode" ? authCode : null) } };
  vm.runInNewContext(src + "\nthis.attrs = membOtpAttrs();", ctx);
  return { attrs: ctx.attrs, authCode };
}

for (const [host, n] of [["cascade-web-3x1.pages.dev", 6], ["cascademovies.com", 6]]) {
  test(`${host}: sign-up and sign-in code fields both show ${n} digits`, () => {
    const c = cfg(host);
    assert.equal(c.OTP_LENGTH, n);
    const { attrs, authCode } = run(c);
    const digits = "1234567890".slice(0, n);
    assert.ok(attrs.includes(`placeholder="${digits}"`) && attrs.includes(`maxlength="${n}"`), attrs);
    assert.equal(authCode.placeholder, digits);
    assert.equal(authCode.maxLength, n);
  });
}
test("the sign-in code field carries no length of its own", () => {
  assert.ok(!/id="authCode"[^>]*maxlength/.test(tpl));
});
