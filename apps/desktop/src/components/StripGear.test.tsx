// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { StripGear } from "./StripGear";

afterEach(cleanup);

describe("StripGear", () => {
  it("draws one icon button named Settings on the aria-label and the title, and opens on click", () => {
    const onOpen = vi.fn();
    const { container } = render(createElement(StripGear, { onOpen }));
    const buttons = container.querySelectorAll("button");
    expect(buttons.length).toBe(1);
    const gear = buttons[0] as HTMLButtonElement;
    expect(gear.classList.contains("icon-button")).toBe(true);
    expect(gear.classList.contains("strip-gear")).toBe(true);
    expect(gear.getAttribute("aria-label")).toBe("Settings");
    expect(gear.getAttribute("title")).toBe("Settings");
    expect(gear.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
    fireEvent.click(gear);
    expect(onOpen).toHaveBeenCalledTimes(1);
  });
});
