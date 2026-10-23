import { StepFrame } from "../StepFrame";
import { FISHY, FIX } from "../copy";
import { FISHY_PANES } from "./copy";
import { DetailsDisclosure } from "./DetailsDisclosure";
import { SourceLine } from "./SourceLine";
import { useFishyController } from "./controller";

/** Screen 6: recovery guidance. Opens Network and starts the closer watch without changing firewall settings. */
export function RecoverScreen({ wired }: { wired: boolean }) {
  const fishy = useFishyController();
  const copy = FISHY.recover;
  return (
    <StepFrame
      progress={null}
      title={wired ? FISHY_PANES.recover.titleWired : copy.title}
      body={
        <>
          <p>{copy.condition}</p>
          <p>{wired ? FISHY_PANES.recover.bodyWired : FISHY_PANES.recover.body}</p>
          <SourceLine text={copy.source} />
        </>
      }
      primary={{ label: FIX.showWhere, onClick: () => fishy.reconnect("network") }}
      link={{ label: copy.link, onClick: () => fishy.notNow("act.reconnect_and_watch") }}
      className="guided-fishy"
    >
      <DetailsDisclosure actionId="act.reconnect_and_watch" />
    </StepFrame>
  );
}
