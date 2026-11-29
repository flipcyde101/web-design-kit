import { describe, it, expect } from "vitest";
import { createZipBuffer } from "../src/zip/archive.js";
import { parsePlaywrightTraceZip } from "../src/trace/parser.js";
import { renderGuideHtml } from "../src/render/html.js";
import { renderGuideMarkdown } from "../src/render/markdown.js";
import type { Guide } from "../src/types.js";
import {
  INSPECTION_LIMITS,
  extractRendererPayload,
  inspectExportHtml,
  sha256Hex,
} from "./helpers/export-inspection.js";

// First-party synthetic canaries. Inert bytes and text only; nothing here came from a real trace.
const TEXT_CANARY = "tg-canary-synthetic@example.test";
const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64"
);
const PNG_SHA256 = sha256Hex(TINY_PNG);
const CANARIES = { text: TEXT_CANARY, pngSha256: PNG_SHA256 };

function buildSyntheticZip(): Buffer {
  const trace = [
    JSON.stringify({ type: "context-options", options: { viewport: { width: 640, height: 360 } } }),
    JSON.stringify({ type: "screencast-frame", sha1: "synthetic-frame.png", timestamp: 1000, width: 640, height: 360 }),
    JSON.stringify({
      type: "before",
      callId: "g1",
      method: "goto",
      params: { url: "https://synthetic.example.test/start" },
      startTime: 1001,
    }),
    JSON.stringify({
      type: "before",
      callId: "c1",
      method: "click",
      params: { selector: `text="${TEXT_CANARY}"` },
      startTime: 1002,
    }),
    JSON.stringify({
      type: "before",
      callId: "c2",
      method: "click",
      params: { selector: "#synthetic-continue" },
      startTime: 1003,
    }),
  ].join("\n");
  return createZipBuffer([
    { name: "test.trace", data: Buffer.from(trace, "utf8") },
    { name: "resources/synthetic-frame.png", data: TINY_PNG },
  ]);
}

function control(): { guide: Guide; html: string } {
  const guide = parsePlaywrightTraceZip(buildSyntheticZip(), { title: "Synthetic export proof" });
  return { guide, html: renderGuideHtml(guide) };
}

function redacted(): { guide: Guide; html: string } {
  const guide = parsePlaywrightTraceZip(buildSyntheticZip(), { title: "Synthetic export proof", redactPii: true });
  return { guide, html: renderGuideHtml(guide) };
}

describe("synthetic export assurance (supported layers only)", () => {
  it("control: the unredacted export holds both canaries in the saved HTML text and the embedded raster slots", () => {
    const { guide, html } = control();
    expect(guide.screenshotsOmitted).toBe(false);
    expect(TINY_PNG.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");

    const result = inspectExportHtml(html, CANARIES);
    expect(result.payloadFound).toBe(true);
    expect(result.textCanaryFound).toBe(true);
    expect(result.pngCanaryFound).toBe(true);
    expect(result.status).toBe("canary-present");
    expect(result.slots).toHaveLength(3);
    for (const slot of result.slots) {
      expect(slot.mime).toBe("image/png");
      expect(slot.byteLength).toBe(TINY_PNG.length);
      expect(slot.sha256).toBe(PNG_SHA256);
    }
  });

  it("redacted export keeps the sanitized walkthrough and has neither canary in any supported layer", () => {
    const ctl = control();
    const red = redacted();

    const result = inspectExportHtml(red.html, CANARIES);
    expect(result.payloadFound).toBe(true);
    expect(result.slots).toHaveLength(0);
    expect(result.invalidSlots).toBe(0);
    expect(result.unaccountedDataUris).toBe(0);
    expect(result.textCanaryFound).toBe(false);
    expect(result.pngCanaryFound).toBe(false);
    expect(result.status).toBe("absent-in-supported-layers");

    // The Markdown the player copies is a separate text layer, check it directly too.
    expect(renderGuideMarkdown(red.guide).toLowerCase()).not.toContain(TEXT_CANARY);

    // Walkthrough preserved: same steps, actions, titles and details, canary text replaced only.
    const sanitize = (s: string) => s.split(TEXT_CANARY).join("[REDACTED_EMAIL]");
    const payload = extractRendererPayload(red.html)!;
    expect(payload.guide.steps).toHaveLength(ctl.guide.steps.length);
    payload.guide.steps.forEach((step, i) => {
      const original = ctl.guide.steps[i];
      expect(step.index).toBe(original.index);
      expect(step.action).toBe(original.action);
      expect(step.title).toBe(sanitize(original.title));
      expect(step.detail).toBe(sanitize(original.detail));
      expect(step.frameDataUri).toBeUndefined();
    });
    expect(payload.guide.steps[2].title).toBe('Click "synthetic continue"');
    expect(red.guide.redactedTotal).toBeGreaterThan(0);
    expect((payload.guide.steps[1].blurBoxes as unknown[]).length).toBeGreaterThan(0);
    expect(red.html).toContain("Screenshots omitted");
    expect(red.html).toContain("[REDACTED_EMAIL]");
  });

  it("rejects a fixture whose text is redacted and visually covered but still embeds the original image bytes", () => {
    const ctl = control();
    const sanitizedText = redacted().guide;
    const leaky: Guide = {
      ...sanitizedText,
      screenshotsOmitted: false,
      steps: sanitizedText.steps.map((step, i) => ({
        ...step,
        frameMime: ctl.guide.steps[i].frameMime,
        frameDataUri: ctl.guide.steps[i].frameDataUri,
        // A full-frame cover drawn on top of the image. It hides pixels in a browser, not bytes in the file.
        blurBoxes: [...step.blurBoxes, { xPercent: 0, yPercent: 0, wPercent: 100, hPercent: 100, reason: "visual-cover-only" }],
      })),
    };
    const html = renderGuideHtml(leaky);

    const payload = extractRendererPayload(html)!;
    const lastBox = (payload.guide.steps[0].blurBoxes as Array<{ reason: string }>).at(-1);
    expect(lastBox?.reason).toBe("visual-cover-only");

    const result = inspectExportHtml(html, CANARIES);
    expect(result.textCanaryFound).toBe(false);
    expect(result.pngCanaryFound).toBe(true);
    expect(result.status).toBe("canary-present");
    expect(result.slots.every((slot) => slot.sha256 === PNG_SHA256)).toBe(true);
  });

  it("preserves existing renderer behavior: omitted or missing flags drop frame bytes even when frames are supplied", () => {
    const ctl = control();
    const legacy: Guide = { ...ctl.guide };
    delete legacy.screenshotsOmitted;
    for (const guide of [legacy, { ...ctl.guide, screenshotsOmitted: true }]) {
      const result = inspectExportHtml(renderGuideHtml(guide), { text: "no-such-text-canary", pngSha256: PNG_SHA256 });
      expect(result.slots).toHaveLength(0);
      expect(result.pngCanaryFound).toBe(false);
    }
  });

  it("reports unknown, never absent, for layers the helper cannot account for", () => {
    const none = inspectExportHtml("<!doctype html><html><body>plain</body></html>", CANARIES);
    expect(none.payloadFound).toBe(false);
    expect(none.status).toBe("unknown");

    const sanitizedText = redacted().guide;
    const withStray: Guide = {
      ...sanitizedText,
      steps: sanitizedText.steps.map((step, i) =>
        i === 0 ? { ...step, detail: "data:image/gif;base64,R0lGODlhAQABAAAAACw=" } : step
      ),
    };
    const stray = inspectExportHtml(renderGuideHtml(withStray), CANARIES);
    expect(stray.unaccountedDataUris).toBe(1);
    expect(stray.status).toBe("unknown");

    const badSlot = inspectExportHtml(
      `const DATA = {"guide":{"steps":[{"index":1,"frameDataUri":"data:image/png;base64,@@@"}]}};\n    const steps = DATA.guide.steps`,
      CANARIES
    );
    expect(badSlot.invalidSlots).toBe(1);
    expect(badSlot.status).toBe("unknown");

    // The result always names what is out of scope and never claims full redaction.
    expect(none.unsupportedLayers.length).toBeGreaterThan(0);
    expect(JSON.stringify(redacted().html && inspectExportHtml(redacted().html, CANARIES))).not.toMatch(/fully|complete/i);
  });

  it("is bounded: oversized HTML is refused instead of scanned", () => {
    expect(() => inspectExportHtml("x".repeat(INSPECTION_LIMITS.maxHtmlChars + 1), CANARIES)).toThrow(/limit/);
  });
});
