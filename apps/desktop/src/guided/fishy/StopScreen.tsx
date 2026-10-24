import type { WatchDetailsItem } from "@talos/core";
import { REVEAL_LABEL } from "../../components/FixCard";
import { StepFrame } from "../StepFrame";
import { FISHY, FIX } from "../copy";
import { ActionStep } from "./ActionStep";
import { FISHY_PANES } from "./copy";
import { DetailsDisclosure } from "./DetailsDisclosure";
import { SourceLine } from "./SourceLine";
import { useFishyController } from "./controller";
import { stopsHere } from "./useFishy";
import { SecuritySoftwareStep } from "./SecuritySoftwareStep";

/** Screen 3: stop the program. A system start-up entry is shown in Finder; a listener with no entry gets the Firewall pane. */
export function StopScreen({ hasEntry, row }: { hasEntry: boolean; row: WatchDetailsItem | null }) {
  const fishy = useFishyController();
  const copy = FISHY.stop;
  if (row?.securityProduct !== undefined || (hasEntry && row === null)) return <SecuritySoftwareStep row={row} />;
  if (!hasEntry) {
    const show = () => {
      fishy.showPane("firewall");
      fishy.next();
    };
    return (
      <StepFrame
        progress={null}
        title={copy.title}
        body={
          <>
            <p>{copy.bodyNoEntry}</p>
            <p>{FISHY_PANES.stop.blockNoEntry}</p>
            <SourceLine text={copy.source} />
          </>
        }
        primary={{ label: FIX.showWhere, onClick: show }}
        link={{ label: copy.link, onClick: () => fishy.notNow("act.block_incoming") }}
        className="guided-fishy"
      >
        <DetailsDisclosure actionId="act.block_incoming" row={row} />
      </StepFrame>
    );
  }
  if (!stopsHere(row)) {
    const reveal = () => {
      fishy.reveal();
      fishy.next();
    };
    return (
      <StepFrame
        progress={null}
        title={copy.title}
        body={
          <>
            <p>{FISHY_PANES.stop.bodyDaemon}</p>
            <p>{FISHY.experts.rows.getHelp.text}</p>
            <SourceLine text={copy.source} />
          </>
        }
        primary={{ label: REVEAL_LABEL, onClick: reveal }}
        link={{ label: copy.link, onClick: () => fishy.notNow("act.stop_background_program") }}
        className="guided-fishy"
      >
        <DetailsDisclosure actionId="act.stop_background_program" row={row} />
      </StepFrame>
    );
  }
  return (
    <ActionStep
      title={copy.title}
      body={
        <>
          <p>{copy.body}</p>
          <SourceLine text={copy.source} />
        </>
      }
      actionId="watch.stop_user_agent"
      primaryLabel={copy.primary}
      notNowAction="act.stop_background_program"
      linkLabel={copy.link}
      hasPane
      onShowWhere={() => {
        fishy.showPane("login_items");
        fishy.next();
      }}
    >
      <DetailsDisclosure actionId="act.stop_background_program" row={row} />
    </ActionStep>
  );
}
