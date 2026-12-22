import { createFileRoute } from "@tanstack/react-router";
import { DiagnosisWorkspace } from "@/components/mediscan/diagnosis-workspace";

export const Route = createFileRoute("/_authenticated/brain")({
  head: () => ({
    meta: [
      { title: "Brain MRI Diagnosis — MediScan AI" },
      { name: "description", content: "Upload an image and get an AI prediction: Brain MRI Diagnosis." },
      { property: "og:title", content: "Brain MRI Diagnosis — MediScan AI" },
      { property: "og:description", content: "Upload an image and get an AI prediction: Brain MRI Diagnosis." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: () => <DiagnosisWorkspace module="brain" />,
});
