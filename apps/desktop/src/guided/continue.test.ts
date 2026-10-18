import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CONTINUE_KEY, parseContinue, readContinue, writeContinue } from "./continue";

beforeEach(() => localStorage.clear());
afterEach(() => localStorage.clear());

describe("talos.continue", () => {
  it("accepts the v0.2 bare string, both JSON kinds, and the old guided kind as home", () => {
    expect(parseContinue("fda")).toEqual({ kind: "fda" });
    expect(parseContinue('{"kind":"fda"}')).toEqual({ kind: "fda" });
    expect(parseContinue('{"kind":"home"}')).toEqual({ kind: "home" });
    expect(parseContinue('{"kind":"guided"}')).toEqual({ kind: "home" });
    expect(parseContinue(null)).toBeNull();
    expect(parseContinue("nonsense")).toBeNull();
    expect(parseContinue('{"kind":"other"}')).toBeNull();
    expect(parseContinue("[1]")).toBeNull();
  });

  it("reads and clears the note", () => {
    writeContinue({ kind: "home" });
    expect(localStorage.getItem(CONTINUE_KEY)).toBe('{"kind":"home"}');
    expect(readContinue()).toEqual({ kind: "home" });
    expect(localStorage.getItem(CONTINUE_KEY)).toBeNull();
    expect(readContinue()).toBeNull();
  });
});
