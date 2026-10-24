import type { WatchDetailsItem } from "@talos/core";
import { useApp } from "../../app/context";
import { StepFrame } from "../StepFrame";
import { DetailsDisclosure } from "./DetailsDisclosure";

export function SecuritySoftwareStep({ row }: { row: WatchDetailsItem | null }) {
  const { router } = useApp();
  const name = row?.securityProduct;
  return <StepFrame progress={null} className="guided-fishy" title={name ? `Keep ${name} running` : "Check the program first"}
    body={<p>{name ? `This is a verified ${name} component. It provides malware protection. A new background entry alone does not mean it is malware.` : "I couldn't match this alert to a specific background program. No program has been stopped. Refresh the menu bar watch before reviewing it again."}</p>}
    primary={{ label: "Back to Home", onClick: () => router.back() }}>
    <DetailsDisclosure actionId={null} row={row} />
  </StepFrame>;
}
