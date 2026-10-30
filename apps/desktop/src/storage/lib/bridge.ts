import { invoke, isTauri } from "@tauri-apps/api/core";
import type { CleanupResult, ScanItem, ScanReport, SystemInsights } from "@talos/core/storage";
import { demoReport } from "./demo";
import { demoInsights } from "./demo";

export const previewMode = !isTauri();

export async function scanSystem(deep = false): Promise<ScanReport> {
  if (previewMode) return { ...structuredClone(demoReport), coverage: { mode: deep ? "deep" : "quick", detectors: deep ? 48 : 18, visitedEntries: deep ? 4200 : 280, elapsedMs: deep ? 6400 : 1200 } };
  return invoke<ScanReport>("storage_scan", { deep });
}

export async function storageCapacity(): Promise<ScanReport["volume"]> {
  if (previewMode) return structuredClone(demoReport.volume);
  return invoke<ScanReport["volume"]>("storage_capacity");
}

export async function systemInsights(): Promise<SystemInsights> {
  if (previewMode) return structuredClone(demoInsights);
  return invoke<SystemInsights>("storage_insights");
}

export async function openSystemSettings(section: "storage" | "timeMachine" | "loginItems" | "diskUtility" | "trash" | "docker"): Promise<void> {
  if (previewMode) throw new Error("System Settings links are available in the Mac app.");
  return invoke<void>("storage_open_settings", { section });
}

export async function pickCleanupFolder(scanId: string): Promise<ScanItem | null> {
  if (previewMode)
    throw new Error(
      "Folder selection is available in the Mac app. This preview uses sample data.",
    );
  return invoke<ScanItem | null>("storage_pick_folder", { scanId });
}

export async function trashItems(
  scanId: string,
  itemIds: string[],
  acknowledgeRisk = false,
): Promise<CleanupResult> {
  if (previewMode)
    throw new Error(
      "Open the Mac app to move files to Trash. This preview uses sample data.",
    );
  return invoke<CleanupResult>("storage_trash", {
    scanId,
    itemIds,
    acknowledgeRisk,
  });
}

export async function revealItem(
  scanId: string,
  itemId: string,
): Promise<void> {
  if (previewMode)
    throw new Error(
      "Finder is available in the Mac app. This preview uses sample data.",
    );
  return invoke<void>("storage_reveal", { scanId, itemId });
}
