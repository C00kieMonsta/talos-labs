import type { AiAvailability, ExplainerFailure } from "@talos/core";
import type { ExplainerProvider } from "../settings";

export interface AiStatus { readonly text: string; readonly action: "connect" | "apple" | "local" | "retry" | "enable" | null; readonly label: string }
export function aiStatus(provider: ExplainerProvider, availability: AiAvailability | null, enabled = true, failure: ExplainerFailure | null = null): AiStatus {
  const status = (text: string, action: AiStatus["action"] = null, label = ""): AiStatus => ({ text, action, label });
  if (!enabled || availability === "off") return status("AI is off. Guided review is available.", "enable", "Turn on AI");
  switch (availability) {
    case null: return status("Checking your AI connection…");
    case "model_not_ready": return status(provider === "apple" ? "Apple Intelligence’s model is not ready." : "The local model is not ready.", provider === "apple" ? "apple" : "local", provider === "apple" ? "Open Apple settings" : "Set up local AI");
    case "apple_intelligence_not_enabled": return status("Apple Intelligence is turned off in macOS.", "apple", "Open Apple settings");
    case "device_not_eligible": return status("This Mac cannot run Apple Intelligence.", "connect", "Choose another AI");
    case "helper_unavailable": return status(provider === "local" ? "The local model could not start." : "Talos could not start its AI helper.", provider === "local" ? "local" : "retry", provider === "local" ? "Check local model" : "Check again");
    case "not_connected": return provider === "local_admin" ? status("Local Admin is not running or has no local model selected.", "connect", "Connect Local Admin") : provider === "local_server" ? status("Talos cannot use your model. Check the server address, model and key.", "connect", "Connect your model") : status("Your AI is not connected.", "connect", "Connect AI");
    case "needs_sign_in": return status("Your AI session has expired.", "connect", "Sign in again");
    case "connecting": return status("Connecting to your AI…");
    case "limit_reached": return status("Your AI provider's usage limit was reached.", "connect", "Change AI");
    case "plan_not_eligible": return status("Your provider plan does not include this connection.", "connect", "Change AI");
    case "not_offered": return status("This AI connection is unavailable in this build.", "connect", "Choose another AI");
    case "provider_unavailable": return status("Your AI provider could not be reached.", "retry", "Check connection");
    case "available": break;
  }
  if (failure === "timeout") return status("Your AI took too long to answer.", "retry", "Try again");
  if (failure === "network" || failure === "provider_unavailable") return status("The connection to your AI failed.", "retry", "Try again");
  if (failure === "unavailable") return status("Your AI model is not ready to answer.", "retry", "Check again");
  if (failure === "rejected_output") return status("The AI reply failed Talos's validation.", "retry", "Try again");
  if (failure === "refused") return status("Your AI declined this request. Guided review is available.");
  if (failure === "unknown") return status("The AI service returned an unexpected error.", "retry", "Try again");
  if (failure === "too_long") return status("This request exceeds the model's context limit. Try a shorter question.");
  if (failure === "busy") return status("Your AI is finishing another request.");
  return status("Ready to help");
}
