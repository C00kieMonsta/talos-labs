import type { Chip } from "./chips";
import type { ChipId } from "./state";

/** One wrapping row of at most three pills; every chip is a real button and echoes as the person's bubble. Hidden while a turn runs. */
export function ChatChips({ chips, onChip, hidden = false }: { chips: readonly Chip[]; onChip(id: ChipId): void; hidden?: boolean }) {
  if (chips.length === 0 || hidden) return null;
  return (
    <div className="chips chat-chips">
      {chips.map((chip) => (
        <button key={chip.id} type="button" className="chip chat-chip" onClick={() => onChip(chip.id)}>
          {chip.label}
        </button>
      ))}
    </div>
  );
}
