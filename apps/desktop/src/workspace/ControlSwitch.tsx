import { useId } from "react";
import * as Switch from "@radix-ui/react-switch";

export function ControlSwitch({ label, description, checked, disabled = false, onChange }: { label: string; description?: string; checked: boolean; disabled?: boolean; onChange(checked: boolean): void }) {
  const id = useId();
  return <div className="workspace-switch-row">
    <label htmlFor={id} className="setting-text"><strong id={`${id}-label`}>{label}</strong>{description && <small id={`${id}-description`}>{description}</small>}</label>
    <Switch.Root id={id} className="control-switch" checked={checked} disabled={disabled} onCheckedChange={onChange} aria-labelledby={`${id}-label`} aria-describedby={description ? `${id}-description` : undefined}><Switch.Thumb className="control-switch-thumb" /></Switch.Root>
  </div>;
}
