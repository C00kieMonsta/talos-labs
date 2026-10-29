import { measureEmailInput } from "@talos/core";
import type { MailMessageBody } from "./email-mailbox";

const HTML_LINK_LIMIT = 40;
const REVIEW_TEXT_MAX_BYTES = 32 * 1024;
const VISIBLE_TEXT_BUDGET = 20 * 1024;
const LINK_TEXT_BUDGET = REVIEW_TEXT_MAX_BYTES - VISIBLE_TEXT_BUDGET - 1;

function appendWithin(parts: string[], value: string, maxBytes: number): { used: number; truncated: boolean } {
  let used = 0;
  let accepted = "";
  let truncated = false;
  for (const character of value) {
    const point = character.codePointAt(0) ?? 0;
    const size = point <= 0x7f ? 1 : point <= 0x7ff ? 2 : point <= 0xffff ? 3 : 4;
    if (used + size > maxBytes) { truncated = true; break; }
    accepted += character;
    used += size;
  }
  parts.push(accepted);
  return { used, truncated };
}

function visibleHtmlText(fragment: DocumentFragment): { text: string; truncated: boolean } {
  const pieces: string[] = [];
  let used = 0;
  let truncated = false;
  const blocks = new Set(["ADDRESS", "ARTICLE", "ASIDE", "BLOCKQUOTE", "DD", "DIV", "DL", "DT", "FIELDSET", "FIGCAPTION", "FIGURE", "FOOTER", "FORM", "H1", "H2", "H3", "H4", "H5", "H6", "HEADER", "HR", "LI", "MAIN", "NAV", "OL", "P", "PRE", "SECTION", "TABLE", "TR", "UL"]);
  const walker = document.createTreeWalker(fragment, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();
  while (node) {
    if (node.nodeType === Node.ELEMENT_NODE) {
      const element = node as Element;
      if (element.tagName === "BR" || blocks.has(element.tagName)) {
        const result = appendWithin(pieces, "\n", VISIBLE_TEXT_BUDGET - used);
        used += result.used;
        truncated ||= result.truncated;
      }
    } else if (node.nodeType === Node.TEXT_NODE) {
      const result = appendWithin(pieces, node.nodeValue ?? "", VISIBLE_TEXT_BUDGET - used);
      used += result.used;
      truncated ||= result.truncated;
    }
    node = walker.nextNode();
  }
  return { text: pieces.join("").replace(/[ \t]*\n[ \t]*/g, "\n").replace(/\n{3,}/g, "\n\n"), truncated };
}

/** Converts bounded message content to review text without attaching parsed mail to the page. */
export function prepareMessageForLocalReview(message: MailMessageBody): MailMessageBody {
  let content = message.body;
  let bodyTruncated = message.bodyTruncated;
  let bodyIsHtml = message.bodyIsHtml;
  if (message.bodyIsHtml && typeof document !== "undefined") {
    const sourceMeasure = measureEmailInput(message.body);
    if (!sourceMeasure.exceeded) {
      const template = document.createElement("template");
      template.innerHTML = message.body;
      const fragment = template.content;
      fragment.querySelectorAll("head,script,style,noscript,template").forEach((node) => node.remove());
      const visible = visibleHtmlText(fragment);
      const visibleText = visible.text;
      bodyTruncated ||= visible.truncated;
      const anchors = Array.from(fragment.querySelectorAll("a[href]"));
      bodyTruncated ||= anchors.length > HTML_LINK_LIMIT;
      bodyIsHtml = false;
      const targetParts: string[] = [];
      let targetBytes = 0;
      for (const anchor of anchors.slice(0, HTML_LINK_LIMIT)) {
        const label = Array.from(anchor.textContent ?? "").slice(0, 300).join("");
        const target = Array.from(anchor.getAttribute("href") ?? "").slice(0, 2_048).join("");
        if (!target) continue;
        const pair = `Link label: ${label}\nLink target: ${target}\n`;
        const result = appendWithin(targetParts, pair, LINK_TEXT_BUDGET - targetBytes);
        targetBytes += result.used;
        bodyTruncated ||= result.truncated;
        if (result.truncated) break;
      }
      content = `${visibleText}\n${targetParts.join("")}`;
    }
  }
  const finalParts: string[] = [];
  const finalContent = appendWithin(finalParts, content, REVIEW_TEXT_MAX_BYTES);
  bodyTruncated ||= finalContent.truncated;
  return {
    ...message,
    body: finalParts.join(""),
    bodyTruncated,
    bodyIsHtml,
  };
}
