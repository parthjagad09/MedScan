import { describe, expect, it } from "vitest";
import { ApiError, parsePredictionResponse } from "@/lib/api";

describe("parsePredictionResponse", () => {
  it("returns exactly what the backend sent", () => {
    const result = parsePredictionResponse(
      {
        success: true,
        data: {
          model: "chest",
          prediction: "Normal",
          confidence: 95.5,
          probabilities: { "COVID-19": 2.5, Normal: 95.5, "Viral Pneumonia": 2.0 },
        },
      },
      "chest",
    );
    expect(result.prediction).toBe("Normal");
    expect(result.confidence).toBe(95.5);
    expect(result.probabilities).toEqual({ "COVID-19": 2.5, Normal: 95.5, "Viral Pneumonia": 2.0 });
    expect(result.gradcam).toBeUndefined();
  });

  it("rejects an unsuccessful response instead of showing a result", () => {
    expect(() => parsePredictionResponse({ success: false, error: "Bad image" }, "brain")).toThrow(
      "Bad image",
    );
  });

  it("rejects a response without a prediction", () => {
    expect(() => parsePredictionResponse({ success: true, data: {} }, "bone")).toThrow(ApiError);
  });
});
