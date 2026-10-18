import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { ADMIN_CAPTION, CodeBlock, INTERACTIVE_CAPTION } from "./CodeBlock";
import type { CodeLine } from "./CodeBlock";

afterEach(cleanup);

const LINES: readonly CodeLine[] = [
  { text: "chmod 700 ~/.ssh", privilege: "user" },
  { text: "sudo csrutil enable", privilege: "admin" },
  { text: "ssh-keygen -p -f '/Users/a/.ssh/id_ed25519'", privilege: "user", interactive: true, caption: "Older .pem keys need -m PEM on the Step 1 line." },
];

describe("CodeBlock", () => {
  it("draws one pre > code per line inside a figure, text nodes only", () => {
    render(<CodeBlock lines={LINES} copy={false} />);
    const figure = document.querySelector("figure.code-block");
    expect(figure).not.toBeNull();
    const codes = figure!.querySelectorAll("pre > code.code-line");
    expect(codes.length).toBe(3);
    codes.forEach((code, index) => {
      expect(code.childNodes.length).toBe(1);
      expect(code.firstChild?.nodeType).toBe(Node.TEXT_NODE);
      expect(code.textContent).toBe(LINES[index]!.text);
    });
  });

  it("gives every line a numbered Copy button only when copy is on", () => {
    render(<CodeBlock lines={LINES} copy />);
    expect(screen.getByRole("button", { name: "Copy command 1" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Copy command 2" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Copy command 3" })).toBeTruthy();
    expect(document.querySelectorAll("figure.code-block button").length).toBe(3);
    cleanup();
    render(<CodeBlock lines={LINES} copy={false} />);
    expect(document.querySelector("figure.code-block button")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("captions an admin line with the password word and an interactive line with the typing word, each with an icon", () => {
    render(<CodeBlock lines={LINES} copy={false} />);
    const captions = [...document.querySelectorAll("p.code-block-caption")];
    expect(captions.map((p) => p.textContent?.trim())).toEqual([ADMIN_CAPTION, INTERACTIVE_CAPTION, "Older .pem keys need -m PEM on the Step 1 line."]);
    expect(captions[0]!.querySelector("svg")).not.toBeNull();
    expect(captions[1]!.querySelector("svg")).not.toBeNull();
    expect(captions[2]!.querySelector("svg")).toBeNull();
    // Every caption follows its own line.
    expect(captions[0]!.previousElementSibling?.tagName).toBe("PRE");
    expect(captions[0]!.previousElementSibling?.textContent).toBe("sudo csrutil enable");
    const plain = document.querySelector("pre")!;
    expect(plain.nextElementSibling?.tagName).toBe("PRE");
  });

  it("names the subject for the Copy button when given one", () => {
    render(<CodeBlock lines={[LINES[0]!]} copy subject="line" />);
    expect(screen.getByRole("button", { name: "Copy line 1" })).toBeTruthy();
  });
});
