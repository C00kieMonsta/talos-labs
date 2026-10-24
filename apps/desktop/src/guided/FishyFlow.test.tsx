import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createRequire } from "node:module";
import type { WatchDetails, WatchItem } from "@talos/core";
import { FISHY_KINDS, playbookRow } from "@talos/core";
import { DECIDED_BY_APP, formatTime, MODEL_MARK_NAMES } from "../app/labels";
import { StatefulProvider, fakeAdapters, fakeContextValue } from "../app/testing";
import { REVEAL_LABEL } from "../components/FixCard";
import { DEFAULT_SETTINGS } from "../settings";
import type { AppSettings } from "../settings";
import { INERT_WATCH, WatchControllerContext } from "../watch/watch-controller";
import { FishyFlow } from "./FishyFlow";
import { FISHY, FIX, SHOW, STATUS, WATCH, failureCopy } from "./copy";
import { EXPERT_ROWS, expertRows } from "./fishy/ExpertsScreen";
import type { FishyController, FishyStage } from "./fishy/controller";
import { FishyContext, INERT_FISHY } from "./fishy/controller";
import { FISHY_PANES } from "./fishy/copy";
import { stubGate } from "../app/gate.testing";

const require = createRequire(import.meta.url);
const axe = require("axe-core") as { run(ctx: Element, opts: object): Promise<{ violations: { id: string }[] }> };

afterEach(cleanup);

it.each(["stop", "eradicate"] as const)("keeps verified malware protection running on the %s screen", (stage) => {
  const {fishy, value} = renderFlow(stage, { details: { wifiAvailable:true, items:[{signalId:"sig.persistence_new",plistPath:"/Library/LaunchAgents/com.malwarebytes.mbam.frontend.agent.plist",scope:"system_agent",securityProduct:"Malwarebytes"}] } });
  expect(screen.getByRole("heading",{name:"Keep Malwarebytes running"})).toBeTruthy();
  expect(screen.queryByRole("button",{name:"Stop it"})).toBeNull();
  expect(screen.queryByRole("button",{name:FISHY.eradicate.move})).toBeNull();
  fireEvent.click(screen.getByRole("button",{name:"Back to Home"}));
  expect(value.router.back).toHaveBeenCalled(); expect(fishy.runAction).not.toHaveBeenCalled();
});

it("refuses a stop recommendation until the exact program is identified", () => {
  renderFlow("stop",{details:{wifiAvailable:true,items:[]}});
  expect(screen.getByRole("heading",{name:"Check the program first"})).toBeTruthy();
  expect(screen.queryByRole("button",{name:"Stop it"})).toBeNull();
});

const gate = stubGate(false);
const CHANGED_AT = "2026-10-17T13:32:00.000Z";

const ITEM: WatchItem = {
  signalId: "sig.persistence_new",
  kind: "persistence",
  severity: "high",
  points: 6,
  change: "appeared",
  changedAt: CHANGED_AT,
  gated: false,
  snoozedUntil: null,
  hasStartupEntry: true,
  isListener: false,
  actionIds: ["act.disconnect_network", "act.change_passwords"],
  modelSentence: "A program you did not install now starts by itself.",
  modelProvider: "chatgpt",
};

const DETAILS: WatchDetails = {
  items: [{ signalId: "sig.persistence_new", plistPath: "/Users/me/Library/LaunchAgents/com.example.helper.plist", label: "com.example.helper", programPath: "/tmp/.helper", scope: "user_agent" }],
  wifiAvailable: true,
};

function fakeFishy(overrides: Partial<FishyController>): FishyController {
  return {
    ...INERT_FISHY,
    item: ITEM,
    details: DETAILS,
    setRansomNote: vi.fn(),
    open: vi.fn(),
    next: vi.fn(),
    notNow: vi.fn(),
    thisIsFine: vi.fn(),
    answerGate: vi.fn(),
    runAction: vi.fn(async () => undefined),
    showPane: vi.fn(),
    reconnect: vi.fn(),
    reveal: vi.fn(),
    openSource: vi.fn(),
    done: vi.fn(),
    ...overrides,
  };
}

function renderFlow(stage: FishyStage, overrides: Partial<FishyController> = {}, settings: Partial<AppSettings> = {}) {
  const value = fakeContextValue({ adapters: fakeAdapters(), license: { status: "none" }, gate, scanState: { kind: "idle", last: null }, settings: { ...DEFAULT_SETTINGS, onboarded: true, ...settings } });
  const fishy = fakeFishy({ stage, ...overrides });
  render(createElement(StatefulProvider, { value }, createElement(WatchControllerContext.Provider, { value: INERT_WATCH }, createElement(FishyContext.Provider, { value: fishy }, createElement(FishyFlow)))));
  return { fishy, value };
}

function primaries(): string[] {
  return Array.from(document.querySelectorAll(".button-primary")).map((b) => b.textContent ?? "");
}

function links(): string[] {
  return Array.from(document.querySelectorAll(".guided-link")).map((b) => b.textContent ?? "");
}

function sources(): string[] {
  return Array.from(document.querySelectorAll(".guided-body .guided-source")).map((p) => p.textContent ?? "");
}

function openDetails(): HTMLDetailsElement {
  const details = document.querySelector("details.fishy-details") as HTMLDetailsElement;
  details.open = true;
  return details;
}

describe("FishyFlow, every screen", () => {
  const stages: FishyStage[] = ["gate", "noticed", "disconnect", "stop", "eradicate", "experts", "recover"];
  it.each(stages)("%s draws one primary, at most one link, no progress line and the fishy class", (stage) => {
    renderFlow(stage, { item: { ...ITEM, kind: "remote", signalId: "sig.remote_access_on", gated: true } });
    expect(primaries().length).toBe(1);
    expect(links().length).toBeLessThanOrEqual(1);
    expect(document.querySelector("[role='progressbar']")).toBeNull();
    expect(document.querySelector(".guided-step")?.className).toContain("guided-fishy");
    expect(document.body.textContent).not.toContain("{time}");
  });

  it("opened with no item it shows the calm word and Done", () => {
    const { fishy } = renderFlow("noticed", { item: null, details: null });
    expect(screen.getByRole("heading", { level: 1, name: WATCH.calm })).toBeTruthy();
    expect(primaries()).toEqual([FISHY.experts.primary]);
    fireEvent.click(screen.getByRole("button", { name: FISHY.experts.primary }));
    expect(fishy.done).toHaveBeenCalledTimes(1);
  });
});

describe("FishyFlow, the gate", () => {
  it("asks whether the person made the flip, with the time, and answers through the controller", () => {
    const { fishy } = renderFlow("gate", { item: { ...ITEM, kind: "remote", signalId: "sig.remote_access_on", gated: true } });
    expect(screen.getByRole("heading", { level: 1, name: FISHY.gate.title })).toBeTruthy();
    expect(screen.getByText(FISHY.gate.body.remote.replace("{time}", formatTime(CHANGED_AT)))).toBeTruthy();
    expect(primaries()).toEqual([FISHY.gate.primary]);
    expect(links()).toEqual([FISHY.gate.link]);
    expect(document.querySelector("details")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: FISHY.gate.primary }));
    expect(fishy.answerGate).toHaveBeenCalledWith(false);
    fireEvent.click(screen.getByRole("button", { name: FISHY.gate.link }));
    expect(fishy.answerGate).toHaveBeenCalledWith(true);
  });

  it("falls back to the noticed screen for a gated item whose kind has no gate sentence", () => {
    renderFlow("gate", { item: { ...ITEM, gated: true } });
    expect(screen.getByRole("heading", { level: 1, name: FISHY.noticed.headline.persistence })).toBeTruthy();
  });
});

describe("FishyFlow, what I noticed", () => {
  it.each(FISHY_KINDS)("headlines %s from the fixed set, with the time and the source line", (kind) => {
    renderFlow("noticed", { item: { ...ITEM, kind } });
    expect(screen.getByRole("heading", { level: 1, name: FISHY.noticed.headline[kind] })).toBeTruthy();
    expect(screen.getByText(FISHY.noticed.body.replace("{time}", formatTime(CHANGED_AT)))).toBeTruthy();
    expect(screen.queryByText(FISHY.noticed.appNote) !== null).toBe(kind === "app");
    expect(sources()).toEqual([FISHY.noticed.source]);
    expect(primaries()).toEqual([FISHY.noticed.primary]);
    expect(links()).toEqual([FISHY.noticed.link]);
  });

  it("keeps the program's name and folder under Details only, with the ransom box, Reveal and the source button", async () => {
    const { fishy } = renderFlow("noticed");
    const body = document.querySelector(".guided-body") as HTMLElement;
    expect(body.textContent).not.toContain("com.example.helper");
    const details = openDetails();
    expect(details.className).toBe("guided-explain fishy-details");
    expect(details.querySelector("summary")?.textContent).toBe(FISHY.noticed.details);
    const lines = Array.from(details.querySelectorAll(".fishy-detail-lines li")).map((li) => li.textContent);
    expect(lines).toEqual(["com.example.helper", "/Users/me/Library/LaunchAgents/com.example.helper.plist", "/tmp/.helper"]);
    // The evidence sentence sits under Details, next to the file it is about, and nowhere else on the screen.
    expect(details.querySelector(".fishy-evidence")?.textContent).toBe(FISHY.evidence);
    expect(screen.getAllByText(FISHY.evidence).length).toBe(1);
    const row = playbookRow("act.note_what_you_saw");
    expect(details.querySelector(".fishy-experts-do")?.textContent).toBe(row?.whatExpertsDo);
    expect(details.querySelector(".fishy-phase")?.textContent).toBe(`${row?.phase}, ${row?.outcome}`);
    const source = details.querySelector(".fishy-source-button") as HTMLButtonElement;
    expect(source.tagName).toBe("BUTTON");
    expect(source.className).not.toContain("guided-link");
    expect(source.textContent).toBe(row?.step);
    expect(details.querySelector("a")).toBeNull();
    fireEvent.click(source);
    expect(fishy.openSource).toHaveBeenCalledWith("act.note_what_you_saw");
    const box = screen.getByLabelText(FISHY.noticed.ransom) as HTMLInputElement;
    expect(box.checked).toBe(false);
    fireEvent.click(box);
    expect(fishy.setRansomNote).toHaveBeenCalledWith(true);
    fireEvent.click(screen.getByRole("button", { name: REVEAL_LABEL }));
    expect(fishy.reveal).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: FISHY.noticed.primary }));
    expect(fishy.next).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: FISHY.noticed.link }));
    expect(fishy.thisIsFine).toHaveBeenCalledTimes(1);
    const result = await axe.run(document.body, { runOnly: ["button-name", "label", "nested-interactive", "heading-order"] });
    expect(result.violations.map((v) => v.id)).toEqual([]);
  });

  it("hides Reveal when the item has no start-up entry path and lists a port or process as plain text", () => {
    renderFlow("noticed", { item: { ...ITEM, kind: "listener", signalId: "sig.listener_new_ports", hasStartupEntry: false, isListener: true }, details: { items: [{ signalId: "sig.listener_new_ports", port: 4444, processName: "helper" }], wifiAvailable: true } });
    openDetails();
    expect(screen.queryByRole("button", { name: REVEAL_LABEL })).toBeNull();
    expect(Array.from(document.querySelectorAll(".fishy-detail-lines li")).map((li) => li.textContent)).toEqual(["Port 4444", "helper"]);
  });
});

describe("FishyFlow, disconnect", () => {
  it("Show me where opens Network and moves on, with both source lines and the keep-it-running sentence", () => {
    const { fishy } = renderFlow("disconnect");
    expect(screen.getByRole("heading", { level: 1, name: FISHY.disconnect.title })).toBeTruthy();
    expect(screen.getByText(FISHY_PANES.disconnect.body)).toBeTruthy();
    expect(screen.getByText(FISHY.disconnect.effect)).toBeTruthy();
    expect(screen.getByText(FISHY.disconnect.keepOn)).toBeTruthy();
    expect(sources()).toEqual([FISHY.disconnect.source, FISHY.disconnect.keepOnSource]);
    expect(primaries()).toEqual([FIX.showWhere]);
    expect(links()).toEqual([FISHY.disconnect.link]);
    fireEvent.click(screen.getByRole("button", { name: FIX.showWhere }));
    expect(fishy.showPane).toHaveBeenCalledWith("network");
    expect(fishy.next).toHaveBeenCalledTimes(1);
    expect(fishy.runAction).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: FISHY.disconnect.link }));
    expect(fishy.notNow).toHaveBeenCalledWith("act.disconnect_network");
    const details = openDetails();
    fireEvent.click(details.querySelector(".fishy-source-button") as HTMLButtonElement);
    expect(fishy.openSource).toHaveBeenCalledWith("act.disconnect_network");
  });

  it("on a wired Mac opens Network and keeps disconnecting separate from blocking incoming traffic", () => {
    const { fishy } = renderFlow("disconnect", { wired: true });
    expect(screen.getByText(FISHY_PANES.disconnect.bodyWired)).toBeTruthy();
    expect(screen.queryByText(FISHY_PANES.disconnect.body)).toBeNull();
    expect(screen.getByText(FISHY.disconnect.keepOn)).toBeTruthy();
    expect(sources()).toEqual([FISHY.disconnect.source, FISHY.disconnect.keepOnSource]);
    expect(primaries()).toEqual([FIX.showWhere]);
    fireEvent.click(screen.getByRole("button", { name: FIX.showWhere }));
    expect(fishy.showPane).toHaveBeenCalledWith("network");
    expect(fishy.next).toHaveBeenCalledTimes(1);
    expect(fishy.runAction).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: FISHY.disconnect.link }));
    expect(fishy.notNow).toHaveBeenCalledWith("act.disconnect_network");
  });
});

describe("FishyFlow, stop the program", () => {
  it("stops an entry in the person's own folder; a system daemon reads Reveal in Finder with its body and the advice line", () => {
    const { fishy } = renderFlow("stop");
    expect(screen.getByRole("heading", { level: 1, name: FISHY.stop.title })).toBeTruthy();
    expect(screen.getByText(FISHY.stop.body)).toBeTruthy();
    expect(sources()).toEqual([FISHY.stop.source]);
    expect(primaries()).toEqual([FISHY.stop.primary]);
    expect(links()).toEqual([FISHY.stop.link]);
    fireEvent.click(screen.getByRole("button", { name: FISHY.stop.primary }));
    expect(fishy.runAction).toHaveBeenCalledWith("watch.stop_user_agent");
    fireEvent.click(screen.getByRole("button", { name: FISHY.stop.link }));
    expect(fishy.notNow).toHaveBeenCalledWith("act.stop_background_program");
    cleanup();
    const daemon = renderFlow("stop", { details: { items: [{ signalId: "sig.persistence_new", plistPath: "/Library/LaunchDaemons/com.example.plist", scope: "system_daemon" }], wifiAvailable: true } });
    expect(screen.getByText(FISHY_PANES.stop.bodyDaemon)).toBeTruthy();
    expect(screen.getByText(FISHY.experts.rows.getHelp.text)).toBeTruthy();
    expect(screen.queryByText(FISHY.stop.body)).toBeNull();
    expect(sources()).toEqual([FISHY.stop.source]);
    expect(primaries()).toEqual([REVEAL_LABEL]);
    expect(links()).toEqual([FISHY.stop.link]);
    fireEvent.click(screen.getByRole("button", { name: REVEAL_LABEL }));
    expect(daemon.fishy.reveal).toHaveBeenCalledTimes(1);
    expect(daemon.fishy.next).toHaveBeenCalledTimes(1);
    expect(daemon.fishy.runAction).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: FISHY.stop.link }));
    expect(daemon.fishy.notNow).toHaveBeenCalledWith("act.stop_background_program");
  });

  it("for a listener with no start-up entry asks the person to quit it and opens Firewall", () => {
    const { fishy } = renderFlow("stop", { item: { ...ITEM, kind: "listener", signalId: "sig.listener_new_ports", hasStartupEntry: false, isListener: true }, details: { items: [{ signalId: "sig.listener_new_ports", port: 4444, processName: "helper" }], wifiAvailable: true } });
    expect(screen.getByText(FISHY.stop.bodyNoEntry)).toBeTruthy();
    expect(screen.getByText(FISHY_PANES.stop.blockNoEntry)).toBeTruthy();
    expect(screen.queryByText(FISHY.stop.body)).toBeNull();
    expect(primaries()).toEqual([FIX.showWhere]);
    fireEvent.click(screen.getByRole("button", { name: FIX.showWhere }));
    expect(fishy.showPane).toHaveBeenCalledWith("firewall");
    expect(fishy.next).toHaveBeenCalledTimes(1);
    expect(fishy.runAction).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: FISHY.stop.link }));
    expect(fishy.notNow).toHaveBeenCalledWith("act.block_incoming");
    openDetails();
    expect(Array.from(document.querySelectorAll(".fishy-detail-lines li")).map((li) => li.textContent)).toEqual(["Port 4444", "helper"]);
  });

  it("shows the status line and disables both controls while the stop row runs", () => {
    renderFlow("stop", { busy: "working" });
    expect(document.querySelector(".guided-status[role='status']")?.textContent).toBe(STATUS.working);
    expect((document.querySelector(".button-primary") as HTMLButtonElement).disabled).toBe(true);
    expect((document.querySelector(".guided-link") as HTMLButtonElement).disabled).toBe(true);
  });

  it("shows the failure table on error: Try again runs the stop row, Not now stays the link, a row that cannot run hands over to Show me where", () => {
    const { fishy } = renderFlow("stop", { error: "timeout" });
    const copy = failureCopy("timeout", false, true, true);
    expect(screen.getByRole("heading", { level: 1, name: copy.title })).toBeTruthy();
    expect(screen.getByText(copy.body as string)).toBeTruthy();
    expect(primaries()).toEqual([FIX.tryAgain]);
    expect(links()).toEqual([FISHY.stop.link]);
    fireEvent.click(screen.getByRole("button", { name: FIX.tryAgain }));
    expect(fishy.runAction).toHaveBeenCalledWith("watch.stop_user_agent");
    fireEvent.click(screen.getByRole("button", { name: FISHY.stop.link }));
    expect(fishy.notNow).toHaveBeenCalledWith("act.stop_background_program");
    cleanup();
    const failed = renderFlow("stop", { error: "command_failed" });
    expect(primaries()).toEqual([FIX.showWhere]);
    expect(links()).toEqual([FISHY.stop.link]);
    fireEvent.click(screen.getByRole("button", { name: FIX.showWhere }));
    expect(failed.fishy.next).toHaveBeenCalledTimes(1);
    expect(failed.fishy.showPane).toHaveBeenCalledWith("login_items");
    expect(failed.fishy.runAction).not.toHaveBeenCalled();
  });
});

describe("FishyFlow, keep it from starting again", () => {
  it("moves a flagged user start-up file aside, keeps Reveal and the later link, and disables actions while working", () => {
    const { fishy } = renderFlow("eradicate");
    expect(screen.getByText(FISHY.eradicate.moveBody)).toBeTruthy();
    expect(primaries()).toEqual([FISHY.eradicate.move]);
    fireEvent.click(screen.getByRole("button", { name: FISHY.eradicate.move }));
    expect(fishy.runAction).toHaveBeenCalledWith("watch.move_aside_user_agent");
    expect(fishy.next).not.toHaveBeenCalled();
    expect(fishy.showPane).not.toHaveBeenCalled();
    openDetails();
    fireEvent.click(screen.getByRole("button", { name: REVEAL_LABEL }));
    expect(fishy.reveal).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: FISHY.eradicate.link }));
    expect(fishy.notNow).toHaveBeenCalledWith("act.review_background_programs");
    cleanup();
    renderFlow("eradicate", { busy: "working" });
    expect((screen.getByRole("button", { name: FISHY.eradicate.move }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: FISHY.eradicate.link }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("opens Login Items when moving the file fails, rather than skipping to the experts", () => {
    const { fishy } = renderFlow("eradicate", { error: "command_failed" });
    fireEvent.click(screen.getByRole("button", { name: FIX.showWhere }));
    expect(fishy.showPane).toHaveBeenCalledWith("login_items");
    expect(fishy.next).toHaveBeenCalledTimes(1);
    expect(fishy.runAction).not.toHaveBeenCalled();
  });

  it.each(["system_agent", "system_daemon", undefined] as const)("keeps the pane route for scope %s, with Reveal under Details", (scope) => {
    const { fishy } = renderFlow("eradicate", { details: { items: [{ ...DETAILS.items[0]!, scope }], wifiAvailable: true } });
    expect(screen.getByRole("heading", { level: 1, name: FISHY.eradicate.title })).toBeTruthy();
    expect(screen.getByText(FISHY.eradicate.body)).toBeTruthy();
    expect(sources()).toEqual([FISHY.eradicate.source]);
    expect(primaries()).toEqual([FISHY.eradicate.primary]);
    expect(links()).toEqual([FISHY.eradicate.link]);
    fireEvent.click(screen.getByRole("button", { name: FISHY.eradicate.primary }));
    expect(fishy.showPane).toHaveBeenCalledWith("login_items");
    expect(fishy.next).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: FISHY.eradicate.link }));
    expect(fishy.notNow).toHaveBeenCalledWith("act.review_background_programs");
    openDetails();
    fireEvent.click(screen.getByRole("button", { name: REVEAL_LABEL }));
    expect(fishy.reveal).toHaveBeenCalledTimes(1);
  });
});

describe("FishyFlow, what experts do next", () => {
  it("lists the rows as 44 px controls with no inline links or buttons, Done as the one primary and no link", async () => {
    const { fishy } = renderFlow("experts");
    expect(screen.getByRole("heading", { level: 1, name: FISHY.experts.title })).toBeTruthy();
    const { main, more } = expertRows(false, false);
    expect(main).toEqual(["passwords", "devices", "twoFactor", "restore", "reinstall", "report", "update"]);
    expect(more).toEqual(["lockdown"]);
    const list = document.querySelector(".guided-end-list") as HTMLElement;
    const rows = Array.from(list.querySelectorAll(".guided-end-row"));
    expect(rows.map((r) => r.querySelector(".guided-end-row-text")?.textContent)).toEqual(main.map((key) => FISHY.experts.rows[key].text));
    expect(list.querySelectorAll("button").length).toBe(rows.length);
    expect(list.querySelectorAll("a, .guided-link, .button-primary").length).toBe(0);
    for (const row of rows) expect(row.querySelectorAll("svg").length).toBe(2);
    expect(primaries()).toEqual([FISHY.experts.primary]);
    expect(links()).toEqual([]);
    const moreDetails = document.querySelector("details.fishy-more") as HTMLDetailsElement;
    expect(moreDetails.querySelector("summary")?.textContent).toBe(FISHY.experts.more);
    expect(moreDetails.querySelector(".guided-end-row-text")?.textContent).toBe(FISHY.experts.rows.lockdown.text);
    fireEvent.click(screen.getByRole("button", { name: FISHY.experts.primary }));
    expect(fishy.next).toHaveBeenCalledTimes(1);
    const result = await axe.run(document.body, { runOnly: ["button-name", "nested-interactive", "list", "listitem", "heading-order", "aria-valid-attr-value"] });
    expect(result.violations.map((v) => v.id)).toEqual([]);
  });

  it("adds the do-not-pay row after the ransom box and the Lockdown row to the list for someone who handles others' data", () => {
    renderFlow("experts", { ransomNote: true }, { profile: { ...DEFAULT_SETTINGS.profile, handlesClientData: true } });
    const texts = Array.from(document.querySelectorAll(".guided-end-row-text")).map((t) => t.textContent);
    expect(texts).toEqual(EXPERT_ROWS.map((row) => FISHY.experts.rows[row.key].text));
    expect(document.querySelector("details.fishy-more")).toBeNull();
  });

  it("a row opens its own Details with the source line, the model's sentence with its name, and the pane button", () => {
    const { fishy } = renderFlow("experts");
    const passwords = screen.getByRole("button", { name: `${FISHY.experts.rows.passwords.text} ${FISHY.noticed.details}` });
    expect(passwords.getAttribute("aria-expanded")).toBe("false");
    expect(document.querySelector("details.fishy-details")).toBeNull();
    fireEvent.click(passwords);
    expect(passwords.getAttribute("aria-expanded")).toBe("true");
    const details = document.querySelector("details.fishy-details") as HTMLDetailsElement;
    expect(details.open).toBe(true);
    expect(details.closest("li")?.contains(passwords)).toBe(true);
    expect(details.textContent).toContain(FISHY.experts.rows.passwords.details);
    // act.change_passwords is in the item's action ids: the model's sentence and its name alone, no "Not verified".
    expect(details.querySelector(".fishy-model")?.textContent).toBe(ITEM.modelSentence);
    expect(details.querySelector(".guided-meta.guided-explain-badge")?.textContent).toBe(MODEL_MARK_NAMES.chatgpt);
    expect(details.textContent).not.toMatch(/Not verified|Written by/);
    const source = details.querySelector(".fishy-source-button") as HTMLButtonElement;
    expect(source.textContent).toBe(playbookRow("act.change_passwords")?.step);
    fireEvent.click(source);
    expect(fishy.openSource).toHaveBeenCalledWith("act.change_passwords");
    fireEvent.click(passwords);
    expect(document.querySelector("details.fishy-details")).toBeNull();
    // A row the model did not pick says the app decided; a pane row carries "Show me where".
    fireEvent.click(screen.getByRole("button", { name: `${FISHY.experts.rows.report.text} ${FISHY.noticed.details}` }));
    expect(document.querySelector(".fishy-model")).toBeNull();
    expect(document.querySelector(".guided-explain-badge")?.textContent).toBe(DECIDED_BY_APP);
    fireEvent.click(screen.getByRole("button", { name: `${FISHY.experts.rows.restore.text} ${FISHY.noticed.details}` }));
    fireEvent.click(screen.getByRole("button", { name: SHOW.button }));
    expect(fishy.showPane).toHaveBeenCalledWith("time_machine");
    expect(fishy.next).not.toHaveBeenCalled();
  });

  it("says the app decided when the watch had no model sentence", () => {
    renderFlow("experts", { item: { ...ITEM, modelSentence: null, modelProvider: null } });
    fireEvent.click(screen.getByRole("button", { name: `${FISHY.experts.rows.passwords.text} ${FISHY.noticed.details}` }));
    expect(document.querySelector(".fishy-model")).toBeNull();
    expect(document.querySelector(".guided-explain-badge")?.textContent).toBe(DECIDED_BY_APP);
  });
});

describe("FishyFlow, back to normal", () => {
  it("Show me where reconnects through Network on Wi-Fi and wired Macs", () => {
    const { fishy } = renderFlow("recover");
    expect(screen.getByRole("heading", { level: 1, name: FISHY.recover.title })).toBeTruthy();
    expect(screen.getByText(FISHY_PANES.recover.body)).toBeTruthy();
    expect(screen.getByText(FISHY.recover.condition)).toBeTruthy();
    expect(sources()).toEqual([FISHY.recover.source]);
    expect(primaries()).toEqual([FIX.showWhere]);
    expect(links()).toEqual([FISHY.recover.link]);
    fireEvent.click(screen.getByRole("button", { name: FIX.showWhere }));
    expect(fishy.reconnect).toHaveBeenCalledWith("network");
    expect(fishy.runAction).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: FISHY.recover.link }));
    expect(fishy.notNow).toHaveBeenCalledWith("act.reconnect_and_watch");
    cleanup();
    const wired = renderFlow("recover", { wired: true });
    expect(screen.getByRole("heading", { level: 1, name: FISHY_PANES.recover.titleWired })).toBeTruthy();
    expect(screen.getByText(FISHY_PANES.recover.bodyWired)).toBeTruthy();
    expect(screen.getByText(FISHY.recover.condition)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: FIX.showWhere }));
    expect(wired.fishy.reconnect).toHaveBeenCalledWith("network");
  });
});

describe("FishyFlow, no machine text outside Details", () => {
  it.each<FishyStage>(["noticed", "disconnect", "stop", "eradicate", "experts", "recover"])("%s keeps the path, label and program out of the headline, body and controls", (stage) => {
    renderFlow(stage);
    for (const selector of [".guided-title", ".guided-body", ".guided-actions", ".guided-link"]) {
      const text = Array.from(document.querySelectorAll(selector)).map((n) => n.textContent).join(" ");
      expect(text).not.toContain("com.example");
      expect(text).not.toContain("/tmp/.helper");
    }
  });
});
