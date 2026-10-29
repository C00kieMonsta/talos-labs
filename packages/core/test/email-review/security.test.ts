import { describe, expect, it } from "vitest";
import { assessEmail } from "../../src/email-review/index.js";

describe("email review adversarial input", () => {
  it("does not mistake ordinary message headers for link protocols", () => {
    const result = assessEmail("Subject:Hello\nFrom:alice@example.com\nTo:bob@example.com\n\nPlease review the attached agenda.");
    expect(result.indicators.map(({ code }) => code)).not.toContain("unsupported_link_protocol");
  });

  it("does not let a repeated Markdown target hide a conflicting visible label", () => {
    const result = assessEmail("[https://attacker.example](https://attacker.example/a) [https://bank.example](https://attacker.example/a)");
    expect(result.indicators.map(({ code }) => code)).toContain("visible_target_mismatch");
  });

  it.each(["2130706433", "0x7f000001"])("recognizes browser-normalized IPv4 host %s", (host) => {
    const result = assessEmail(`https://${host}/login`);
    expect(result.indicators.map(({ code }) => code)).toContain("literal_ip_host");
  });

  it.each(["www.xn--e1afmkfd.example", "www.раураl.example"])("flags IDN hosts in scheme-less URL %s", (url) => {
    const result = assessEmail(`Visit ${url}/login`);
    expect(result.indicators.map(({ code }) => code)).toContain("encoded_or_idn_host");
  });

  it("redacts path, query and fragment values from evidence", () => {
    const result = assessEmail("Open http://mail.example/reset/secret-reset-token?access_token=secret#fragment now");
    const evidence = result.indicators.map(({ evidence }) => evidence).join(" ");
    expect(evidence).toContain("[path omitted]");
    expect(evidence).not.toContain("secret-reset-token");
    expect(evidence).not.toContain("access_token=secret");
    expect(evidence).not.toContain("fragment");
  });

  it.each([
    ["Urgent action", "This is urgent."],
    ["credential request", "Please enter your password."],
    ["payment request", "Please pay this invoice."],
    ["command instructions", "Paste this into Terminal."],
    ["security setting request", "Please disable Gatekeeper."],
  ])("redacts long URL secrets when evidence is cropped around %s", (_label, phrase) => {
    const result = assessEmail(`http://user:pass@host.example/${"private-segment/".repeat(10)}?token=CANARY ${phrase}`);
    const indicator = result.indicators.find(({ evidence }) => evidence.includes(phrase.split(" ")[0] ?? ""));
    expect(indicator).toBeDefined();
    expect(indicator?.evidence).toContain("host.example");
    expect(indicator?.evidence).not.toContain("CANARY");
    expect(indicator?.evidence).not.toContain("user:pass");
    expect(indicator?.evidence.length).toBeLessThanOrEqual(180);
  });
});
