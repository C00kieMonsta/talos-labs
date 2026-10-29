// The static output shapes, chosen by task. Field names match core's validators.

import FoundationModels

@Generable
struct ExplanationOut {
  var ruleId: String
  @Guide(description: "Why this matters for this reader. Plain words. No commands.")
  var whyItMattersForYou: String
  var whatCouldHappen: String
  @Guide(.anyOf(["today", "this_week", "when_convenient"]))
  var urgency: String
}

@Generable
struct ReasonOut {
  var ruleId: String
  var reason: String
}

@Generable
struct PrioritisationOut {
  @Guide(.maximumCount(12))
  var order: [String]
  @Guide(.maximumCount(10))
  var reasons: [ReasonOut]
  @Guide(.maximumCount(3))
  var startWith: [String]
}

@Generable
struct AnswerOut {
  var answer: String
  @Guide(.maximumCount(10))
  var relatedRuleIds: [String]
  var outsideScope: Bool
}

@Generable
struct ProbeOut {
  var probeId: String
  var reason: String
}

@Generable
struct ActionOut {
  var actionId: String
  var sentence: String
}

// The check-up brief on this Mac: the summary only. No stepLines field, so the 3B model cannot fill one
// (docs/DESIGN-AI-PRESENCE.md, moment 2); core treats the missing list as empty. No partials.
@Generable
struct CheckupOnDeviceOutput {
  @Guide(description: "Two short sentences, at most 300 characters, written to the reader as you. Plain words. No commands, no paths, no file names. Never as the app, never safe, protected or done.")
  var summary: String
}

@Generable
struct EmailReviewEvidenceOut {
  @Guide(.anyOf(["subject", "sender", "dateReceived", "body"]))
  var field: String
  @Guide(description: "An exact short quote copied from the named message field. Never invent or rewrite a quote.")
  var quote: String
}

@Generable
struct EmailReviewOnDeviceOutput {
  @Guide(.anyOf(["needs_review", "no_specific_concern", "insufficient_evidence"]))
  var status: String
  @Guide(description: "One short, uncertain explanation. Never call a message safe, malicious or confirmed phishing.")
  var summary: String
  @Guide(.maximumCount(3))
  var evidence: [EmailReviewEvidenceOut]
}

@Generable
struct SecurityBriefingOnDeviceOutput {
  @Guide(description: "One or two short plain sentences based only on the provided aggregate observations. No numbers, links, markdown, instructions, identity claims or reassurance.")
  var summary: String
  @Guide(description: "At most four source ids copied exactly from the input: settings, files, software, watch.")
  @Guide(.maximumCount(4))
  var sources: [String]
}

// The watch verdict: a rating, the ids it rests on, and ids to re-read or suggest. No partials.
@Generable
struct WatchVerdictOut {
  @Guide(.anyOf(["calm", "keep_an_eye", "act_now"]))
  var rating: String
  @Guide(description: "One sentence of at most 120 characters, no commands, no paths, no ports, never as the app, never safe or protected.")
  var ratingReason: String
  @Guide(.maximumCount(6))
  var basedOn: [String]
  @Guide(.maximumCount(3))
  var probes: [ProbeOut]
  @Guide(.maximumCount(3))
  var actions: [ActionOut]
}
