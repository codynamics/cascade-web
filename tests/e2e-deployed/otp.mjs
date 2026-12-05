// CAS-1868: the one place both deployed specs learn the sign-in code length. It is read from the app's own
// config.js (CASCADE_CONFIG.OTP_LENGTH, CAS-1752) so the specs cannot drift from the app. Exact length, digits only.
import { readFileSync } from "node:fs";

const src = readFileSync(new URL("../../config.js", import.meta.url), "utf8");
// CAS-1865: OTP_LENGTH is per environment; the deployed specs run against staging.
const m = /staging\s*:\s*\{\s*OTP_LENGTH\s*:\s*(\d+)/.exec(src);
if(!m) throw new Error("config.js has no CASCADE_CONFIG.OTP_LENGTH");
export const OTP_LENGTH = parseInt(m[1], 10);
/** Matches a sign-in code of exactly OTP_LENGTH digits (not part of a longer digit run); group 1 is the code. */
export const OTP_RE = new RegExp(String.raw`(?<!\d)(\d{${OTP_LENGTH}})(?!\d)`);
