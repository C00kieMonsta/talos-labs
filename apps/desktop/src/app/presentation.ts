import type { AppSettings } from "../settings";

/** Technical evidence is optional unless the person chose an expert profile or Developer mode. */
export function showTechnicalDetails(settings: Pick<AppSettings, "profile" | "developer">): boolean {
  return settings.profile.technical === "high" || settings.developer.enabled;
}
