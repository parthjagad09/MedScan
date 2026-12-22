import { createFileRoute } from "@tanstack/react-router";
import { DiagnosisWorkspace } from "@/components/mediscan/diagnosis-workspace";

export const Route = createFileRoute("/_authenticated/bone")({
  head: () => ({
    meta: [
      { title: "Bone Fracture Detection — MediScan AI" },
      { name: "description", content: "Upload an image and get an AI prediction: Bone Fracture Detection." },
      { property: "og:title", content: "Bone Fracture Detection — MediScan AI" },
      { property: "og:description", content: "Upload an image and get an AI prediction: Bone Fracture Detection." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: () => <DiagnosisWorkspace module="bone" />,
});
