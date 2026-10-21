import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Evidence, Fix } from "@talos/core";
import { FixCard, REVEAL_LABEL, TERMINAL_LABEL, WATCH_LABEL, choiceFor, choiceOptions, codeLinesByStep } from "./FixCard";
import { ADMIN_CAPTION, INTERACTIVE_CAPTION } from "./CodeBlock";
import { PEM_NOTE } from "./fix-copy";

afterEach(cleanup);

const BASE: Fix = {
  summary: "Turn it on.",
  settingsPath: ["System Settings", "Network", "Firewall"],
  settingsPane: "firewall",
  commands: [{ program: "socketfilterfw", args: ["--setglobalstate", "on"], needsAdmin: true, interactive: false, appliesTo: null }],
  steps: ["Open the pane.", "Switch it on."],
  verify: null,
  effort: "two_minutes",
  sideEffects: "none",
  apply: { kind: "in_app", choice: "none", passphrase: false, needsPassword: true, recheck: ["firewall"], confirmTitle: "Turn the firewall on?", confirmVerb: "Turn on", confirmNote: null, reversible: null },
};

const KEY: Evidence = { key: "keyPath", label: "Key", value: { kind: "path", value: "/Users/a/.ssh/id_ed25519" } };

function finding(fix: Fix, evidence: readonly Evidence[], points: number) {
  const status = "fail" as const;
  return { ruleId: "TL-MAC-001" as const, title: "Your firewall is on", headline: "Firewall is off", severity: "high" as const, category: "network" as const, cis: null, requires: ["firewall" as const], status, evidence, unknownReason: null, points, explanation: "x", fix, guided: { headline: "Firewall is off", why: "It matters.", verb: "Turn it on", done: "Done. Firewall on.", where: null } };
}

// The card now takes a whole finding; this keeps the old test shape.
function card(fix: Fix, evidence: readonly Evidence[], points: number) {
  return {
    finding: finding(fix, evidence, points),
    fixing: null,
    watching: null,
    onApply: vi.fn(),
    onOpenPane: vi.fn(),
    onReveal: vi.fn(),
    onWatch: vi.fn(),
  };
}

const TERMINAL_ONLY: Fix = {
  ...BASE,
  settingsPath: null,
  settingsPane: null,
  commands: [{ program: "chmod", args: ["600", "{path}"], needsAdmin: false, interactive: false, appliesTo: "keyPath" }],
  steps: [],
};

describe("codeLinesByStep", () => {
  it("groups filled lines by step and keeps step-less lines for after the list", () => {
    const fix: Fix = { ...BASE, steps: ["One.", "Two."], commands: [{ ...BASE.commands[0]!, step: 2 }, { program: "ls", args: ["-la"], needsAdmin: false, interactive: false, appliesTo: null }] };
    const { byStep, rest } = codeLinesByStep(finding(fix, [], 1));
    expect([...byStep.keys()]).toEqual([2]);
    expect(byStep.get(2)).toEqual([{ text: "sudo socketfilterfw --setglobalstate on", privilege: "admin", interactive: false }]);
    expect(rest).toEqual([{ text: "ls -la", privilege: "user", interactive: false }]);
  });

  it("drops a step number the list does not have to the rest", () => {
    const fix: Fix = { ...BASE, steps: ["One."], commands: [{ ...BASE.commands[0]!, step: 3 }] };
    const { byStep, rest } = codeLinesByStep(finding(fix, [], 1));
    expect(byStep.size).toBe(0);
    expect(rest.length).toBe(1);
  });

  it("captions only the Step 1 line filled from a .pem key with the PEM note", () => {
    const pem: Evidence = { key: "pemKeyPath", label: "Key (PEM)", value: { kind: "path", value: "/Users/a/.ssh/aws.pem" } };
    const fix: Fix = {
      ...BASE,
      steps: ["One.", "Two.", "Three."],
      commands: [
        { program: "ssh-keygen", args: ["-p", "-f", "{path}"], needsAdmin: false, interactive: true, appliesTo: "keyPath", step: 1 },
        { program: "ssh-keygen", args: ["-p", "-m", "PEM", "-f", "{path}"], needsAdmin: false, interactive: true, appliesTo: "pemKeyPath", step: 1 },
        { program: "ssh-add", args: ["--apple-use-keychain", "{path}"], needsAdmin: false, interactive: false, appliesTo: "keyPath", step: 3 },
      ],
    };
    const both = codeLinesByStep(finding(fix, [KEY, pem], 1));
    expect(both.byStep.get(1)?.map((line) => line.caption)).toEqual([undefined, PEM_NOTE]);
    expect(both.byStep.get(3)?.map((line) => line.caption)).toEqual([undefined]);
    const one = codeLinesByStep(finding(fix, [KEY], 1));
    expect(one.byStep.get(1)?.map((line) => line.caption)).toEqual([undefined]);
  });
});

describe("FixCard", () => {
  it("renders the steps and no block when a fix has no commands, Developer mode off", () => {
    render(createElement(FixCard, card({ ...BASE, commands: [] }, [], 8)));
    expect(document.querySelector("figure.code-block")).toBeNull();
    expect(screen.queryByText(TERMINAL_LABEL)).toBeNull();
    expect(screen.getByText("Switch it on.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Open this settings pane" })).toBeTruthy();
  });

  it("shows the filled line in a block without Developer mode, with a Copy button", () => {
    render(createElement(FixCard, card(TERMINAL_ONLY, [KEY], 2)));
    expect(document.querySelector("figure.code-block pre > code.code-line")?.textContent).toBe("chmod 600 /Users/a/.ssh/id_ed25519");
    expect(screen.getByRole("button", { name: "Copy command 1" })).toBeTruthy();
    expect(document.body.textContent).not.toContain("Developer mode");
  });

  it("puts a command with a step inside that step's li, and one without a step after the list under In Terminal", () => {
    const fix: Fix = {
      ...BASE,
      commands: [{ ...BASE.commands[0]!, step: 2 }, { program: "ls", args: ["-la"], needsAdmin: false, interactive: false, appliesTo: null }],
      apply: { kind: "manual", watch: [], watchEvery: 3, reveal: null },
    };
    render(createElement(FixCard, card(fix, [], 8)));
    const items = document.querySelectorAll(".fix-steps ol > li");
    expect(items.length).toBe(2);
    expect(items[0]!.querySelector("figure.code-block")).toBeNull();
    expect(items[1]!.querySelector("figure.code-block code.code-line")?.textContent).toBe("sudo socketfilterfw --setglobalstate on");
    expect(items[1]!.textContent).toContain(ADMIN_CAPTION);
    const after = document.querySelector(".fix-commands") as HTMLElement;
    expect(after.querySelector(".label")?.textContent).toBe(TERMINAL_LABEL);
    expect(after.querySelector("code.code-line")?.textContent).toBe("ls -la");
    expect(after.compareDocumentPosition(document.querySelector(".fix-steps")!) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    expect(screen.queryByText("If you prefer Terminal")).toBeNull();
    expect(document.body.textContent).not.toContain("Turn on Developer mode");
  });

  it("gives each line of a block its own numbered Copy button", () => {
    const two: Fix = { ...BASE, commands: [...BASE.commands, { program: "ls", args: ["-la"], needsAdmin: false, interactive: false, appliesTo: null }] };
    render(createElement(FixCard, card(two, [], 8)));
    expect(screen.getByRole("button", { name: "Copy command 1" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Copy command 2" })).toBeTruthy();
  });

  it("folds the manual route of an in-app fix under one line named by the app it starts in", () => {
    render(createElement(FixCard, card(BASE, [], 8)));
    const details = document.querySelector("details.fix-manual") as HTMLDetailsElement;
    expect(details.open).toBe(false);
    expect(details.querySelector("summary")?.textContent).toBe("Do it in System Settings instead");
    expect(details.querySelector(".settings-path")).not.toBeNull();
    expect(details.querySelector(".fix-steps")).not.toBeNull();
    expect(details.querySelector(".fix-commands figure.code-block")).not.toBeNull();
    expect(screen.queryByText("In System Settings")).toBeNull();
    cleanup();
    const appStore: Fix = { ...BASE, settingsPath: ["App Store", "Settings", "Automatic Updates"], settingsPane: null };
    render(createElement(FixCard, card(appStore, [], 2)));
    expect(screen.getByText("Do it in App Store instead")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Open this settings pane" })).toBeNull();
  });

  it("folds a Terminal-only in-app fix under Do it in Terminal instead", () => {
    const fix: Fix = { ...BASE, settingsPath: null, settingsPane: null, commands: [{ program: "chmod", args: ["600", "{path}"], needsAdmin: false, interactive: false, appliesTo: "keyPath", step: 1 }], steps: ["Run the line under Step 1."] };
    render(createElement(FixCard, card(fix, [KEY], 2)));
    expect(screen.getByText("Do it in Terminal instead")).toBeTruthy();
  });

  it("shows the path and steps in the open for a manual fix, and only the steps for a deep link", () => {
    const manual: Fix = { ...BASE, verify: "The switch shows on.", apply: { kind: "manual", watch: [], watchEvery: 3, reveal: null } };
    render(createElement(FixCard, card(manual, [], 8)));
    expect(document.querySelector("details.fix-manual")).toBeNull();
    expect(document.querySelector("p.settings-path")).not.toBeNull();
    expect(screen.getByText("Switch it on.")).toBeTruthy();
    expect(document.querySelector("figure.code-block")).not.toBeNull();
    expect(screen.getByText("How to check it worked")).toBeTruthy();
    cleanup();
    const deep: Fix = { ...BASE, apply: { kind: "deep_link", pane: "firewall", watch: [], watchEvery: 3, reveal: null } };
    render(createElement(FixCard, card(deep, [], 8)));
    expect(document.querySelector("p.settings-path")).toBeNull();
    expect(document.querySelector("details.fix-manual")).toBeNull();
    expect(document.querySelector("figure.code-block")).not.toBeNull();
    expect(screen.getByText("Switch it on.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Open System Settings" })).toBeTruthy();
  });

  it("states effort and side effects as one fine-print line with no labels", () => {
    render(createElement(FixCard, card(BASE, [], 8)));
    const meta = document.querySelector(".fix-meta") as HTMLElement;
    expect(meta.textContent).toBe("About two minutes · No side effects");
    expect(meta.closest(".fix-action-row + .fix-meta")).not.toBeNull();
  });

  it("captions an interactive line under its own pre", () => {
    const prompts: Fix = { ...BASE, commands: [{ ...BASE.commands[0]!, needsAdmin: false, interactive: true }] };
    render(createElement(FixCard, card(prompts, [], 8)));
    const note = screen.getByText(INTERACTIVE_CAPTION);
    expect(note.classList.contains("code-block-caption")).toBe(true);
    const figure = note.closest("figure.code-block") as HTMLElement;
    const pre = figure.querySelector("pre") as HTMLElement;
    expect(pre.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByText(ADMIN_CAPTION)).toBeNull();
  });

  it("reads the Settings path with a spoken separator and no prohibited label", () => {
    render(createElement(FixCard, card(BASE, [], 8)));
    const path = document.querySelector("p.settings-path") as HTMLParagraphElement;
    expect(path.getAttribute("aria-label")).toBeNull();
    const spoken = path.cloneNode(true) as HTMLElement;
    spoken.querySelectorAll('[aria-hidden="true"]').forEach((node) => node.remove());
    expect(spoken.textContent).toBe("System Settings, then Network, then Firewall");
  });
});

describe("FixCard without in-app fixes (inApp false, DESIGN-TIERS 1.5)", () => {
  const free = (fix: Fix, evidence: readonly Evidence[] = []) => ({ ...card(fix, evidence, 8), inApp: false });
  const actions = () => Array.from(document.querySelectorAll(".fix-action-row button")).map((b) => b.textContent?.trim());

  it("an in-app rule with a pane leads with Open System Settings, shows the steps unfolded, and has no apply button or caption", () => {
    const props = free(BASE);
    render(createElement(FixCard, props));
    expect(actions()).toEqual(["Open System Settings"]);
    expect(document.querySelector(".fix-action-caption")).toBeNull();
    expect(document.querySelector("details.fix-manual")).toBeNull();
    const open = document.querySelector(".fix-unfolded") as HTMLElement;
    expect(open.querySelector(".fix-steps li")?.textContent).toBe("Open the pane.");
    expect(open.querySelector(".fix-commands figure.code-block")).not.toBeNull();
    // The primary opens the pane, so the path is not repeated with a second Open.
    expect(open.querySelector(".settings-path")).toBeNull();
    expect(screen.queryByRole("button", { name: "Open this settings pane" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Open System Settings" }));
    expect(props.onOpenPane).toHaveBeenCalledWith("firewall");
    expect(props.onApply).not.toHaveBeenCalled();
  });

  it("an in-app rule with no pane has no button and shows its path and steps unfolded", () => {
    const appStore: Fix = { ...BASE, settingsPath: ["App Store", "Settings", "Automatic Updates"], settingsPane: null };
    render(createElement(FixCard, free(appStore)));
    expect(actions()).toEqual([]);
    expect(document.querySelector(".fix-action-caption")).toBeNull();
    expect(document.querySelector("details.fix-manual")).toBeNull();
    expect(document.querySelector(".fix-unfolded p.settings-path")?.textContent).toContain("App Store");
    expect(document.querySelector(".fix-unfolded .fix-steps")).not.toBeNull();
  });

  it("an in-app rule that needs a pick drops the Which one select", () => {
    const login: Fix = { ...BASE, settingsPane: "login_items", apply: { ...BASE.apply, choice: "login_item" } as Fix["apply"] };
    const names: Evidence[] = ["Alpha", "Beta"].map((name) => ({ key: "loginItemName", label: "Login item", value: { kind: "text", value: name } }));
    render(createElement(FixCard, free(login, names)));
    expect(screen.queryByText("Which one")).toBeNull();
    expect(actions()).toEqual(["Open System Settings"]);
  });

  it("a deep link and a manual rule draw as they do licensed", () => {
    const deep: Fix = { ...BASE, apply: { kind: "deep_link", pane: "firewall", watch: [], watchEvery: 3, reveal: null } };
    const manual: Fix = { ...BASE, verify: "The switch shows on.", apply: { kind: "manual", watch: ["firewall"], watchEvery: 3, reveal: null } };
    for (const fix of [deep, manual]) {
      render(createElement(FixCard, card(fix, [], 8)));
      const licensed = document.querySelector(".fix-card")?.innerHTML;
      cleanup();
      render(createElement(FixCard, free(fix)));
      expect(document.querySelector(".fix-card")?.innerHTML).toBe(licensed);
      expect(document.querySelector(".fix-unfolded")).toBeNull();
      cleanup();
    }
  });
});

describe("FixCard choices for 024 and 025", () => {
  const ORPHAN: Fix = {
    ...BASE,
    settingsPath: null,
    settingsPane: null,
    commands: [],
    apply: { kind: "manual", watch: ["persistence"], watchEvery: 3, reveal: "plist" },
  };
  const LOGIN: Fix = {
    ...BASE,
    settingsPath: ["System Settings", "General", "Login Items & Extensions", "Open at Login"],
    settingsPane: "login_items",
    commands: [],
    apply: { kind: "in_app", choice: "login_item", passphrase: false, needsPassword: false, recheck: ["loginItems"], confirmTitle: "Stop this app opening at login?", confirmVerb: "Remove it", confirmNote: null, reversible: null },
  };
  const path = (key: string, value: string): Evidence => ({ key, label: key, value: { kind: "path", value } });
  const name = (value: string): Evidence => ({ key: "loginItemName", label: "App", value: { kind: "text", value } });

  it("024 by hand: lists only the orphan plists, by file name, and reveals the picked one; no apply button", () => {
    const evidence = [
      path("orphanPlist", "/Users/a/Library/LaunchAgents/com.old.helper.plist"),
      path("orphanProgram", "/Applications/Old.app/Contents/MacOS/helper"),
      path("orphanPlist", "/Library/LaunchDaemons/com.gone.daemon.plist"),
      path("orphanProgram", "/usr/local/bin/gone"),
    ];
    const props = card(ORPHAN, evidence, 4);
    render(createElement(FixCard, props));
    const select = screen.getByRole("combobox") as HTMLSelectElement;
    expect([...select.options].map((o) => o.textContent)).toEqual(["com.old.helper.plist", "com.gone.daemon.plist"]);
    fireEvent.change(select, { target: { value: "/Library/LaunchDaemons/com.gone.daemon.plist" } });
    expect(screen.queryByRole("button", { name: /Move it aside/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: new RegExp(REVEAL_LABEL) }));
    expect(props.onReveal).toHaveBeenCalledWith({ kind: "plist", path: "/Library/LaunchDaemons/com.gone.daemon.plist" });
    expect(props.onApply).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: new RegExp(WATCH_LABEL) })).toBeTruthy();
    expect(document.querySelector(".fix-action-caption")).toBeNull();
  });

  it("names two plists that share a file name by their full path", () => {
    const evidence = [path("orphanPlist", "/Users/a/Library/LaunchAgents/x.plist"), path("orphanPlist", "/Library/LaunchAgents/x.plist")];
    expect(choiceOptions(finding(ORPHAN, evidence, 4)).map((o) => o.label)).toEqual(["/Users/a/Library/LaunchAgents/x.plist", "/Library/LaunchAgents/x.plist"]);
  });

  it("offers only the login items Rust can bind, by name, and applies the picked one as a login_item choice", () => {
    const evidence = [name("Slack"), name("Docker"), name("Docker"), name("Café"), name("Say \"hi\""), name("Raycast")];
    expect(choiceOptions(finding(LOGIN, evidence, 0)).map((o) => o.label)).toEqual(["Slack", "Raycast"]);
    const props = card(LOGIN, evidence, 0);
    render(createElement(FixCard, props));
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "Raycast" } });
    fireEvent.click(screen.getByRole("button", { name: /Remove it/ }));
    expect(props.onApply).toHaveBeenCalledWith({ kind: "login_item", name: "Raycast" });
    expect(screen.getByText("No password is needed.")).toBeTruthy();
    expect(choiceFor(finding(LOGIN, evidence, 0), "Slack")).toEqual({ kind: "login_item", name: "Slack" });
  });

  it("keeps the Login Items pane when no name can be bound", () => {
    const props = card(LOGIN, [name("Café"), name("Docker"), name("Docker")], 0);
    render(createElement(FixCard, props));
    expect(screen.queryByRole("button", { name: /Remove it/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Open System Settings" }));
    expect(props.onOpenPane).toHaveBeenCalledWith("login_items");
  });
});

describe("CopyButton", () => {
  it("names itself by its visible text and announces Copied through a status region", async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    render(createElement(FixCard, card(TERMINAL_ONLY, [KEY], 2)));
    const button = screen.getByRole("button", { name: "Copy command 1" });
    expect(button.getAttribute("aria-live")).toBeNull();
    expect(screen.getByRole("status").textContent).toBe("");
    fireEvent.click(button);
    await waitFor(() => expect(screen.getByRole("button", { name: "Copied" })).toBeTruthy());
    expect(writeText).toHaveBeenCalledWith("chmod 600 /Users/a/.ssh/id_ed25519");
    expect(screen.getByRole("status").textContent).toBe("Copied");
  });
});
