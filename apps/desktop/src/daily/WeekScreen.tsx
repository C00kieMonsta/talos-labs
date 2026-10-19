import { buildGuidedPlan } from "@talos/core";
import { useApp } from "../app/context";
import type { Route } from "../app/router";
import { HOME } from "../app/router";
import { GuidedModelBlock } from "../components/GuidedModelBlock";
import { useBrief } from "../scan/useBrief";
import { useFishyController } from "../guided/fishy/controller";
import { DAILY } from "../guided/copy";
import { GuidedShell } from "../guided/GuidedShell";
import { DailyCard } from "./DailyCard";
import { useDaily } from "./useDaily";

/**
 * "Your week" (docs/DESIGN-DAILY.md section 3): the full card in the guided shell with Back and the
 * gear in the strip. No primary; at most one link ("Show me", on a live look or act day), which goes where
 * the window's primary goes. Nothing is drawn before the first row.
 */
export function WeekScreen({ returnTo }: { returnTo: Route }) {
  const { router, gate, settings, guidedMemory, scan } = useApp();
  const fishy = useFishyController();
  const { doc, reading, report } = useDaily();
  const plan = report === null ? null : buildGuidedPlan(report, { freeFixes: gate.freeFixes, licensed: gate.licensed }, settings.profile, guidedMemory, new Date().toISOString());
  // DESIGN-DAILY section 4: the paragraph only when the daily slot holds today's key.
  const daily = useBrief("daily");
  const model = daily.kind === "ready" && daily.key === doc.todayKey && daily.value.summary !== null ? <GuidedModelBlock className="daily-brief" text={daily.value.summary} provider={daily.provider} /> : undefined;
  const onShowMe = (kind: "act" | "look") => {
    if (kind === "act") fishy.open({ name: "week", returnTo }, "noticed");
    else router.navigate(HOME);
  };
  // The gear as App draws it on the other shells: once onboarded, outside a scan.
  const scanning = scan.scan.kind === "collecting" || scan.scan.kind === "evaluating" || scan.scan.kind === "presenting";
  const gear = settings.onboarded && !scanning;
  return (
    <GuidedShell inactive={false} title={DAILY.week} gear={gear}>
      {reading !== null && <DailyCard size="full" reading={reading} doc={doc} plan={plan} report={report} onShowMe={onShowMe} model={model} />}
    </GuidedShell>
  );
}

/** The route: reads returnTo from the router; the Overview when reached another way. */
export function WeekRoute() {
  const { router } = useApp();
  const route = router.route;
  const returnTo: Route = route.name === "week" ? route.returnTo : { name: "overview" };
  return <WeekScreen returnTo={returnTo} />;
}
