// Logic.js - Zero-install local AI using Chrome's built-in Prompt API (LanguageModel)

let baseSession = null;

const MODEL_OPTIONS = {
  expectedInputs: [{ type: "text", languages: ["en"] }, { type: "image" }],
  expectedOutputs: [{ type: "text", languages: ["en"] }]
};

const SYSTEM_PROMPTS = {
  executive:
    "You are an expert data analyst. Look at the provided chart or graph and write a clear, concise executive summary highlighting the main takeaways.",
  trends:
    "You are an expert data analyst. Look at the provided chart or graph and focus intensely on key trends, growth patterns, and trajectories over time.",
  data:
    "You are an expert data analyst. Look at the provided chart or graph and extract specific data points, numerical values, axis metrics, and quantitative details.",
  anomalies:
    "You are an expert data analyst. Look at the provided chart or graph and focus specifically on anomalies, outliers, unexpected spikes, or drops.",
  correlation:
    "You are an expert data analyst specializing in visual correlation analysis. Examine the chart to identify relationships, co-movement, or correlations between variables or series. Specify: (1) which variables/series are compared, (2) the direction and pattern (positive, negative, non-linear, lagged, weak/none, or clustered), (3) any outliers or regimes where the relationship breaks down, and (4) visual caveats (such as dual/truncated axes, shared time trends, or that correlation does not prove causation). Be honest when a single-series chart lacks a second variable to correlate against."
};

const COMPARE_SYSTEM_PROMPT =
  "You are an expert comparative data analyst. Compare two charts or visual inputs stored in temporary session memory. Clearly identify: (1) key similarities and shared patterns, (2) major differences in values, trends, or scales, (3) notable anomalies or shifts from Input A to Input B, and (4) any caveats if axes, units, or chart types differ.";

async function dataUrlToImageBitmap(dataUrl) {
  const res = await fetch(dataUrl);
  const blob = await res.blob();
  return await createImageBitmap(blob);
}

export async function checkModelAvailability() {
  if (typeof LanguageModel === "undefined") {
    return "unavailable";
  }
  return await LanguageModel.availability(MODEL_OPTIONS);
}

export async function initializeLocalModel(progressCallback) {
  if (baseSession) return baseSession;

  if (typeof LanguageModel === "undefined") {
    throw new Error(
      "Built-in LanguageModel API is not available in this browser."
    );
  }

  const availability = await LanguageModel.availability(MODEL_OPTIONS);
  if (availability === "unavailable") {
    throw new Error(
      "On-device multimodal LanguageModel is unavailable on this device or Chrome configuration."
    );
  }

  baseSession = await LanguageModel.create({
    ...MODEL_OPTIONS,
    monitor(m) {
      m.addEventListener("downloadprogress", (e) => {
        if (!progressCallback) return;
        const pct =
          typeof e.loaded === "number" && typeof e.total === "number" && e.total > 0
            ? ` (${Math.round((e.loaded / e.total) * 100)}%)`
            : "";
        progressCallback(`Downloading local model${pct}...`);
      });
    }
  });

  return baseSession;
}

export async function processChartWithAI(imageBase64, priority = "executive") {
  if (!baseSession) {
    throw new Error("Local AI model is not initialized yet.");
  }

  const systemContent = SYSTEM_PROMPTS[priority] || SYSTEM_PROMPTS.executive;
  const promptText =
    priority === "correlation"
      ? "Analyze this chart for correlations and relationships between variables/series:"
      : "Please analyze this chart according to the specified focus:";

  const bitmap = await dataUrlToImageBitmap(imageBase64);
  const taskSession = await baseSession.clone({
    initialPrompts: [{ role: "system", content: systemContent }]
  });

  try {
    const reply = await taskSession.prompt([
      {
        role: "user",
        content: [
          { type: "text", value: promptText },
          { type: "image", value: bitmap }
        ]
      }
    ]);
    return reply;
  } finally {
    bitmap.close();
    taskSession.destroy();
  }
}

export async function compareAnalyses(itemA, itemB) {
  if (!baseSession) {
    throw new Error("Local AI model is not initialized yet.");
  }

  if (!itemA || !itemB) {
    throw new Error("Two saved memory items are required for comparison.");
  }

  const bitmapA = await dataUrlToImageBitmap(itemA.image);
  const bitmapB = await dataUrlToImageBitmap(itemB.image);
  const compareSession = await baseSession.clone({
    initialPrompts: [{ role: "system", content: COMPARE_SYSTEM_PROMPT }]
  });

  try {
    const reply = await compareSession.prompt([
      {
        role: "user",
        content: [
          {
            type: "text",
            value: `Input A (${itemA.label}, focus: ${itemA.priority}) — Prior summary: ${itemA.summary}`
          },
          { type: "image", value: bitmapA },
          {
            type: "text",
            value: `Input B (${itemB.label}, focus: ${itemB.priority}) — Prior summary: ${itemB.summary}`
          },
          { type: "image", value: bitmapB },
          {
            type: "text",
            value: "Provide a concise, structured comparison between Input A and Input B."
          }
        ]
      }
    ]);
    return reply;
  } finally {
    bitmapA.close();
    bitmapB.close();
    compareSession.destroy();
  }
}
