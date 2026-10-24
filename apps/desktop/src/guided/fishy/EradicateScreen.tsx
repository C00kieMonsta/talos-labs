import type { WatchDetailsItem } from "@talos/core";
import { StepFrame } from "../StepFrame";
import { REVEAL_LABEL } from "../../components/FixCard";
import { FISHY } from "../copy";
import { ActionStep } from "./ActionStep";
import { DetailsDisclosure } from "./DetailsDisclosure";
import { SourceLine } from "./SourceLine";
import { useFishyController } from "./controller";
import { SecuritySoftwareStep } from "./SecuritySoftwareStep";

/** Screen 4: move a flagged user start-up file aside, or open Login Items for every other scope. */
export function EradicateScreen({ row }: { row: WatchDetailsItem | null }) {
  const fishy = useFishyController();
  const copy = FISHY.eradicate;
  if (row?.securityProduct !== undefined || row === null) return <SecuritySoftwareStep row={row} />;
  const show = () => {
    fishy.showPane("login_items");
    fishy.next();
  };
  const details = (
    <DetailsDisclosure actionId="act.review_background_programs" row={row}>
      {row?.plistPath !== undefined && (
        <button type="button" className="button button-small fishy-reveal" onClick={fishy.reveal}>
          {REVEAL_LABEL}
        </button>
      )}
    </DetailsDisclosure>
  );
  if (row?.scope === "user_agent" && row.plistPath !== undefined) {
    return (
      <ActionStep
        title={copy.title}
        body={
          <>
            <p>{copy.moveBody}</p>
            <SourceLine text={copy.source} />
          </>
        }
        actionId="watch.move_aside_user_agent"
        primaryLabel={copy.move}
        notNowAction="act.review_background_programs"
        linkLabel={copy.link}
        hasPane
        onShowWhere={show}
      >
        {details}
      </ActionStep>
    );
  }
  return (
    <StepFrame
      progress={null}
      title={copy.title}
      body={
        <>
          <p>{copy.body}</p>
          <SourceLine text={copy.source} />
        </>
      }
      primary={{ label: copy.primary, onClick: show }}
      link={{ label: copy.link, onClick: () => fishy.notNow("act.review_background_programs") }}
      className="guided-fishy"
    >
      {details}
    </StepFrame>
  );
}
