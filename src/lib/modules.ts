import { Bone, Brain, HeartPulse, type LucideIcon } from "lucide-react";
import type { ScanModule } from "./api";

export interface ModuleConfig {
  id: ScanModule;
  title: string;
  shortTitle: string;
  path: "/chest" | "/brain" | "/bone";
  icon: LucideIcon;
  description: string;
  imageLabel: string;
  detects: string;
  chartColor: string;
}

export const MODULES: ModuleConfig[] = [
  {
    id: "chest",
    title: "Chest X-ray Diagnosis",
    shortTitle: "Chest X-ray",
    path: "/chest",
    icon: HeartPulse,
    description: "Screen chest X-rays for COVID-19 and viral pneumonia.",
    imageLabel: "chest X-ray",
    detects: "COVID-19 · Normal · Viral Pneumonia",
    chartColor: "var(--chart-1)",
  },
  {
    id: "brain",
    title: "Brain MRI Diagnosis",
    shortTitle: "Brain MRI",
    path: "/brain",
    icon: Brain,
    description: "Classify brain MRI scans as tumor or normal.",
    imageLabel: "brain MRI",
    detects: "Tumor · Normal",
    chartColor: "var(--chart-2)",
  },
  {
    id: "bone",
    title: "Bone Fracture Detection",
    shortTitle: "Bone X-ray",
    path: "/bone",
    icon: Bone,
    description: "Detect and classify fractures in bone X-rays.",
    imageLabel: "bone X-ray",
    detects: "Fracture classification and detection",
    chartColor: "var(--chart-3)",
  },
];

export function getModule(id: ScanModule): ModuleConfig {
  return MODULES.find((m) => m.id === id) ?? (MODULES[0] as ModuleConfig);
}

/** Colour tone only — the label itself always comes from the backend. */
export function predictionTone(prediction: string): "clear" | "finding" {
  return /\b(normal|healthy|negative|no[\s_-]?(tumou?r|fracture)|not[\s_-]?fractured|non[\s_-]?fractured)\b/i.test(
    prediction,
  )
    ? "clear"
    : "finding";
}

export function formatPercent(value: number): string {
  return `${value.toFixed(1)}%`;
}
