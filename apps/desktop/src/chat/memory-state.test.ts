import { expect, it } from "vitest";
import { initialChatState, type ChatMessage } from "./state";
import { reduce } from "./reduce";
import { MAX_MEMORY_ANSWERS, retireSecurityMemory } from "./memory-state";

it("keeps only the latest complete recall exchanges and preserves other chat", () => {
  let state = reduce(initialChatState("chatgpt"), { type: "chip_pressed", at: 0, text: "A separate local question" });
  for (let index = 0; index < 12; index += 1) {
    const requestId = `test-${index}`;
    state = reduce(state, { type: "chip_pressed", at: index + 1, text: `Query ${index}`, memoryRequestId: requestId, memoryVersion: 1 });
    state = reduce(state, { type: "app_answered", at: index + 2, answer: { headline: "Saved evidence", body: `Result ${index}`, label: "memory", memory: { requestId, version: 1, query: {}, items: [], total: 0, gaps: [] } } });
  }
  expect(state.messages.filter(message => message.kind === "app" && message.label === "memory")).toHaveLength(MAX_MEMORY_ANSWERS);
  expect(state.messages.filter(message => message.kind === "person" && message.memoryRequestId !== undefined)).toHaveLength(MAX_MEMORY_ANSWERS);
  expect(state.messages[0]).toMatchObject({ text: "A separate local question" });
  expect(JSON.stringify(state.messages)).not.toContain("Result 0");
  expect(JSON.stringify(state.messages)).toContain("Result 11");
  const cleared = retireSecurityMemory(state, 2);
  expect(cleared.messages).toHaveLength(1);
});

it("places a delayed recall reply beside its own question", () => {
  let state = reduce(initialChatState("chatgpt"), { type: "chip_pressed", at: 1, text: "What changed today?", memoryRequestId: "slow", memoryVersion: 1 });
  state = reduce(state, { type: "chip_pressed", at: 2, text: "Another question" });
  state = reduce(state, { type: "app_answered", at: 3, answer: { headline: "Saved evidence", body: "Dated result", label: "memory", memory: { requestId: "slow", version: 1, query: {}, items: [], total: 0, gaps: [] } } });
  expect(state.messages.map(message => message.kind)).toEqual(["person", "app", "person"]);
  expect(state.messages[1]).toMatchObject({ headline: "Saved evidence" });
  expect(state.messages[2]).toMatchObject({ text: "Another question" });
});

it("keeps only the newest unanswered recall question after owner changes", () => {
  let state = reduce(initialChatState("chatgpt"), { type: "chip_pressed", at: 0, text: "A normal question" });
  for (let index = 0; index < 8; index += 1) {
    state = reduce(state, { type: "chip_pressed", at: index + 1, text: `Retired recall ${index}`, memoryRequestId: `retired-${index}`, memoryVersion: 1 });
  }
  const recallQuestions = state.messages.filter((message): message is Extract<ChatMessage, { kind: "person" }> => message.kind === "person" && message.memoryRequestId !== undefined);
  expect(recallQuestions).toHaveLength(1);
  expect(recallQuestions[0]).toMatchObject({ text: "Retired recall 7", memoryRequestId: "retired-7" });
  expect(state.messages[0]).toMatchObject({ text: "A normal question" });
});

it("keeps three completed exchanges and one newest pending question", () => {
  let state = initialChatState("chatgpt");
  for (let index = 0; index < 4; index += 1) {
    const requestId = `complete-${index}`;
    state = reduce(state, { type: "chip_pressed", at: index * 2, text: `Question ${index}`, memoryRequestId: requestId, memoryVersion: 1 });
    state = reduce(state, { type: "app_answered", at: index * 2 + 1, answer: { headline: "Saved evidence", body: `Answer ${index}`, label: "memory", memory: { requestId, version: 1, query: {}, items: [], total: 0, gaps: [] } } });
  }
  state = reduce(state, { type: "chip_pressed", at: 9, text: "Old pending", memoryRequestId: "pending-old", memoryVersion: 1 });
  state = reduce(state, { type: "chip_pressed", at: 10, text: "Current pending", memoryRequestId: "pending-current", memoryVersion: 1 });
  const answers = state.messages.filter(message => message.kind === "app" && message.label === "memory");
  const questions = state.messages.filter((message): message is Extract<ChatMessage, { kind: "person" }> => message.kind === "person" && message.memoryRequestId !== undefined);
  expect(answers).toHaveLength(3);
  expect(questions.map(message => message.memoryRequestId)).toEqual(["complete-1", "complete-2", "complete-3", "pending-current"]);
});
