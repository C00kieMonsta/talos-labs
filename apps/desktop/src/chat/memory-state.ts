import type { ChatMessage, ChatState } from "./state";

export const MAX_MEMORY_ANSWERS = 3;

/** Keep a small set of complete recall exchanges. Other chat and active questions stay intact. */
export function boundSecurityMemory(state: ChatState): ChatState {
  const answers = state.messages.filter(message => message.kind === "app" && message.label === "memory");
  const keptAnswers = answers.slice(-MAX_MEMORY_ANSWERS);
  const keptAnswerIds = new Set(keptAnswers.map(message => message.id));
  const keptRequestIds = new Set(keptAnswers.flatMap(message => message.kind === "app" && message.memory?.requestId !== undefined ? [message.memory.requestId] : []));
  const answeredRequestIds = new Set(answers.flatMap(message => message.kind === "app" && message.memory?.requestId !== undefined ? [message.memory.requestId] : []));
  const pendingQuestions = state.messages.filter((message): message is Extract<ChatMessage, { kind: "person" }> => message.kind === "person"
    && message.memoryRequestId !== undefined
    && !answeredRequestIds.has(message.memoryRequestId));
  const latestPendingId = pendingQuestions.at(-1)?.memoryRequestId;
  const messages = state.messages.filter(message => {
    if (message.kind === "app" && message.label === "memory") return keptAnswerIds.has(message.id);
    if (message.kind === "person" && message.memoryRequestId !== undefined) {
      return keptRequestIds.has(message.memoryRequestId) || message.memoryRequestId === latestPendingId;
    }
    return true;
  });
  return messages.length === state.messages.length ? state : { ...state, messages };
}

/** Clear and adapter changes retire evidence in the view and the in-memory transcript cache. */
export function retireSecurityMemory(state: ChatState, version: number): ChatState {
  const messages = state.messages.filter(message => {
    if (message.kind === "app" && message.label === "memory") return message.memory?.version === version;
    if (message.kind === "person" && message.memoryRequestId !== undefined) return message.memoryVersion === version;
    return true;
  });
  return messages.length === state.messages.length ? state : { ...state, messages };
}
