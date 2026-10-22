import { StepFrame } from "../StepFrame";
import { FISHY, FIX } from "../copy";
import { FISHY_PANES } from "./copy";
import { DetailsDisclosure } from "./DetailsDisclosure";
import { SourceLine } from "./SourceLine";
import { useFishyController } from "./controller";

/** Screen 2: cut it off from the internet. Opens Network for Wi-Fi, or Firewall on a wired Mac, then carries on. */
export function DisconnectScreen({ wired }: { wired: boolean }) {
  const fishy = useFishyController();
  const copy = FISHY.disconnect;
  const notNowAction = wired ? "act.block_incoming" : "act.disconnect_network";
  const show = () => {
    fishy.showPane(wired ? "firewall" : "network");
    fishy.next();
  };
  return (
    <StepFrame
      progress={null}
      title={copy.title}
      body={
        <>
          <p>{wired ? FISHY_PANES.disconnect.bodyWired : FISHY_PANES.disconnect.body}</p>
          <SourceLine text={copy.source} />
          <p>{copy.effect}</p>
          <p>{copy.keepOn}</p>
          <SourceLine text={copy.keepOnSource} />
        </>
      }
      primary={{ label: FIX.showWhere, onClick: show }}
      link={{ label: copy.link, onClick: () => fishy.notNow(notNowAction) }}
      className="guided-fishy"
    >
      <DetailsDisclosure actionId={notNowAction} />
    </StepFrame>
  );
}
