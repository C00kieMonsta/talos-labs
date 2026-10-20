import { useMemo } from "react";
import { useApp } from "../app/context";
import { watchActive } from "../app/gate";
import type { UseChat } from "../chat/useChat";
import { ruleIdsOf } from "../guided/plan";
import type { GuidedController } from "../guided/state";
import type { PanelExtra } from "./derive";
import { settledOf } from "./rows";
import { usePanelTally } from "./tally";

/** The one PanelExtra the panel and the folded bar both read, so their counts never disagree. */
export function usePanelExtra(controller: GuidedController, chat: UseChat): PanelExtra {
  const { gate, settings } = useApp();
  const bridge = controller.chat;
  const licensed = gate.licensed;
  const watchOn = watchActive(settings, gate);
  const plan = bridge.plan;
  const tally = usePanelTally(controller, chat.state);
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
    };
  }, [bridge, licensed, watchOn, plan, tally]);
}
