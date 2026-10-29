import { invoke, isTauri } from "@tauri-apps/api/core";

export type EmailGuidanceSource = "apple" | "ftc";

const GUIDANCE_URLS: Readonly<Record<EmailGuidanceSource, string>> = {
  apple: "https://support.apple.com/en-us/102568",
  ftc: "https://consumer.ftc.gov/consumer-alerts/2025/04/protect-yourself-phishing-scams",
};

/** Open only the fixed guidance links supplied with the email review. */
export async function openEmailGuidance(source: EmailGuidanceSource): Promise<void> {
  if (!Object.prototype.hasOwnProperty.call(GUIDANCE_URLS, source)) {
    throw new Error("invalid_input");
  }
  if (isTauri()) {
    await invoke("email_review_open_guidance", { source });
    return;
  }
  window.open(GUIDANCE_URLS[source], "_blank", "noopener,noreferrer");
}
