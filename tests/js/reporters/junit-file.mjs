// CAS-2224: a node:test reporter that writes JUnit XML with a `file` attribute on every <testcase>.
// Node's built-in junit reporter writes classname="test" and no file, so ci/qa_report.py could not match an
// engine test to the QA case that refs its file. Use: --test-reporter=./tests/js/reporters/junit-file.mjs
import path from "node:path";

const esc = (s) => String(s ?? "").replace(/[<>&"'\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,
  (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" }[c] || ""));

const rel = (f) => (f ? path.relative(process.cwd(), f).split(path.sep).join("/") : "");

export default async function* junitFile(source) {
  const cases = [];
  for await (const { type, data } of source) {
    if (type !== "test:pass" && type !== "test:fail") continue;
    const isSuite = data.details && data.details.type === "suite";
    if (isSuite && type === "test:pass") continue; // a passing describe() adds nothing beyond its tests
    const file = rel(data.file);
    if (!file) continue;
    const err = data.details && data.details.error;
    cases.push({
      file,
      name: data.name,
      state: type === "test:fail" ? "fail" : (data.skip !== undefined || data.todo !== undefined) ? "skip" : "pass",
      message: err ? String(err.message || err) : "",
    });
  }
  const fails = cases.filter((c) => c.state === "fail").length;
  const skips = cases.filter((c) => c.state === "skip").length;
  let xml = '<?xml version="1.0" encoding="utf-8"?>\n';
  xml += `<testsuites name="node test" tests="${cases.length}" failures="${fails}" skipped="${skips}">\n`;
  xml += `<testsuite name="node test" tests="${cases.length}" failures="${fails}" skipped="${skips}">\n`;
  for (const c of cases) {
    xml += `<testcase name="${esc(c.name)}" classname="${esc(c.file)}" file="${esc(c.file)}">`;
    if (c.state === "fail") xml += `<failure message="${esc(c.message.slice(0, 500))}"/>`;
    else if (c.state === "skip") xml += "<skipped/>";
    xml += "</testcase>\n";
  }
  xml += "</testsuite>\n</testsuites>\n";
  yield xml;
}
