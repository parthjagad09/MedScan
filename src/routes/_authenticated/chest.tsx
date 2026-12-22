import { createFileRoute } from "@tanstack/react-router";
import { DiagnosisWorkspace } from "@/components/mediscan/diagnosis-workspace";

export const Route = createFileRoute("/_authenticated/chest")({
  head: () => ({
    meta: [
      { title: "Chest X-ray Diagnosis — MediScan AI" },
      { name: "description", content: "Upload an image and get an AI prediction: Chest X-ray Diagnosis." },
      { property: "og:title", content: "Chest X-ray Diagnosis — MediScan AI" },
      { property: "og:description", content: "Upload an image and get an AI prediction: Chest X-ray Diagnosis." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: () => <DiagnosisWorkspace module="chest" />,
});
