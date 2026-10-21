import { useMemo } from "react";
import { useApp } from "../app/context";
import { watchActive } from "../app/gate";
import type { UseChat } from "../chat/useChat";
import { ruleIdsOf } from "../guided/plan";
import type { GuidedController } from "../guided/state";
import { lastReport } from "../scan/machine";
import { asideRows, unreadableCount } from "./aside";
import type { PanelExtra } from "./derive";
import { settledOf } from "./rows";
import { usePanelTally } from "./tally";

/** The one PanelExtra the panel and the folded bar both read, so their counts never disagree. */
export function usePanelExtra(controller: GuidedController, chat: UseChat): PanelExtra {
  const { gate, settings, scan } = useApp();
  const bridge = controller.chat;
  const licensed = gate.licensed;
  const watchOn = watchActive(settings, gate);
  const plan = bridge.plan;
  const tally = usePanelTally(controller, chat.state);
  const report = lastReport(scan.scan);
  return useMemo((): PanelExtra => {
    const undone = bridge.undone();
    const locked = licensed ? [] : (plan?.locked ?? []);
    return {
      fixed: bridge.fixed.length,
      settledIds: settledOf(bridge),
      undone: undone.length + locked.length,
      openIds: [...undone.filter((s) => s.kind !== "permission").flatMap(ruleIdsOf), ...locked],
      order: (plan?.steps ?? []).flatMap(ruleIdsOf),
      watchOn,
      tally,
      aside: tally === null || report === null ? [] : asideRows(tally, report, bridge.memory(), new Date().toISOString(), licensed),
      unreadable: report === null ? 0 : unreadableCount(report, plan, bridge.permission === "granted"),
    };
  }, [bridge, licensed, watchOn, plan, tally, report]);
}
