// Virral hub runs in English: the hub is English only and has no dictionary for this app's words. The
// Vietnamese the server writes (titles, progress steps, notices, errors) and the fixed Vietnamese headings
// and labels in a result's Markdown go through the same dictionary the English interface uses
// (client/src/lib/i18n.js + i18n-en.js). The AI already writes the rest in English (input.uiLang "en").

import { translate, useDictionary } from "../client/src/lib/i18n.js";
import * as dict from "../client/src/lib/i18n-en.js";

useDictionary(dict);

/** Vietnamese letters: what's left after the dictionary is still Vietnamese. */
const VIETNAMESE = /[àáãăâđèéêìíĩòóõôơùúũưýạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]/i;
export const isVietnamese = (text) => VIETNAMESE.test(String(text ?? ""));

/** English for one line of text, or the text as it was. */
export const en = (text) => (typeof text === "string" && text ? translate(text) ?? text : text);

/** English, or `fallback` when the dictionary had nothing for this Vietnamese text. */
export const enOr = (text, fallback) => {
  if (typeof text !== "string" || !text) return text;
  const out = en(text);
  return isVietnamese(out) ? fallback : out;
};

/**
 * A result's Markdown with its headings, bold labels, list labels and table cells in English. Structure is
 * kept as it is ("## " for each option, "---" before the notes), so the hub can split it the same way.
 */
export function englishResult(md) {
  if (typeof md !== "string" || !isVietnamese(md)) return md;
  return md
    .split("\n")
    .map((line) => {
      if (!isVietnamese(line)) return line;
      const heading = line.match(/^(#{1,6})\s+(.*)$/);
      if (heading) return `${heading[1]} ${en(heading[2])}`;
      if (/^\s*\|.*\|\s*$/.test(line)) return line.replace(/[^|]+/g, (cell) => (cell.trim() ? cell.replace(cell.trim(), en(cell.trim())) : cell));
      const bold = line.match(/^(\s*(?:[-*+]\s+)?)\*\*([^*]+?)\*\*(.*)$/s);
      if (bold) return `${bold[1]}**${en(bold[2])}**${bold[3]}`;
      const item = line.match(/^(\s*(?:[-*+]|\d+\.)\s+)(.*)$/s);
      if (item) return `${item[1]}${en(item[2])}`;
      return en(line);
    })
    .join("\n");
}

/** The parts of a run the hub shows, in English. */
export function englishJob(job) {
  if (!job || typeof job !== "object") return job;
  const out = { ...job };
  if (typeof out.title === "string") out.title = en(out.title);
  if (typeof out.phase === "string") out.phase = enOr(out.phase, "Working…");
  if (Array.isArray(out.phases)) out.phases = out.phases.map((p) => ({ ...p, text: enOr(p?.text, "Working…") }));
  if (typeof out.notice === "string") out.notice = enOr(out.notice, "");
  if (typeof out.error === "string") out.error = enOr(out.error, "This run couldn’t finish. Please try again.");
  if (typeof out.result === "string") out.result = englishResult(out.result);
  return out;
}

/** An error message for a hub request: English, else a plain line for its status. */
export function englishError(status, message) {
  const fallback = { 400: "Please check what you entered and try again.", 404: "Not found.", 409: "This can’t be done right now.", 413: "What you sent is too large.", 429: "Too many runs at once. Wait for one to finish, then try again." }[status] ?? "Something went wrong. Please try again.";
  return enOr(message, fallback);
}
