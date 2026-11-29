import { createHash } from "node:crypto";

/**
 * Bounded, pure, non-executing inspection of one saved Traceguide HTML export.
 *
 * It never evaluates the page, never visits a URL, and never renders pixels. It reads the
 * saved HTML as text, parses the renderer's JSON payload with JSON.parse only, and hashes the
 * decoded bytes in the renderer's supported embedded raster slots (`guide.steps[].frameDataUri`).
 * Everything else is reported as an unsupported or unknown layer, never as "redacted".
 */

export const INSPECTION_LIMITS = {
  maxHtmlChars: 4_000_000,
  maxSlots: 64,
  maxSlotBytes: 2_000_000,
} as const;

/** Mirrors the renderer's SAFE_RASTER_DATA_URI_RE in src/render/html.ts. */
const SUPPORTED_SLOT_RE = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/;
const ANY_DATA_URI_RE = /data:[a-z0-9.+-]+\/[a-z0-9.+-]+(?:;[a-z0-9=.-]+)*;base64,[A-Za-z0-9+/=]{8,}/gi;

/** Renderer convention: `const DATA = <json>;` followed by `const steps = DATA.guide.steps`. */
const PAYLOAD_START = "const DATA = ";
const PAYLOAD_END = ";\n    const steps = DATA.guide.steps";

export const UNSUPPORTED_LAYERS: readonly string[] = [
  "browser-rendered pixels (no browser is run; a screenshot of the page proves nothing here)",
  "visual covers such as blur masks (CSS overlays hide nothing in the underlying bytes)",
  "image content (only exact decoded bytes are hashed; cropped, re-encoded or edited copies are unknown)",
  "text drawn inside rasters (no OCR)",
  "encodings other than the literal canary and its JSON-escaped form",
  "external URLs and remote assets (never fetched)",
  "any renderer slot other than guide.steps[].frameDataUri",
];

export type ExportStatus = "canary-present" | "absent-in-supported-layers" | "unknown";

export interface EmbeddedSlot {
  stepIndex: number;
  mime: string;
  byteLength: number;
  sha256: string;
}

export interface ExportInspection {
  payloadFound: boolean;
  slots: EmbeddedSlot[];
  invalidSlots: number;
  /** Distinct data URIs seen in the HTML that are not in a supported slot. */
  unaccountedDataUris: number;
  textCanaryFound: boolean;
  pngCanaryFound: boolean;
  status: ExportStatus;
  unsupportedLayers: readonly string[];
}

export function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** Returns the parsed renderer payload, or null when the marker or JSON is not as expected. */
export function extractRendererPayload(html: string): { guide: { steps: Array<Record<string, unknown>> } } | null {
  if (html.length > INSPECTION_LIMITS.maxHtmlChars) {
    throw new Error(`HTML export exceeds inspection limit of ${INSPECTION_LIMITS.maxHtmlChars} characters.`);
  }
  const start = html.indexOf(PAYLOAD_START);
  if (start < 0) return null;
  const from = start + PAYLOAD_START.length;
  const end = html.indexOf(PAYLOAD_END, from);
  if (end < 0) return null;
  try {
    const parsed = JSON.parse(html.slice(from, end)) as { guide?: { steps?: unknown } };
    if (!parsed || !parsed.guide || !Array.isArray(parsed.guide.steps)) return null;
    return parsed as { guide: { steps: Array<Record<string, unknown>> } };
  } catch {
    return null;
  }
}

export function inspectExportHtml(html: string, canaries: { text: string; pngSha256: string }): ExportInspection {
  const payload = extractRendererPayload(html);
  const slots: EmbeddedSlot[] = [];
  const slotUris = new Set<string>();
  let invalidSlots = 0;

  if (payload) {
    for (const step of payload.guide.steps) {
      const uri = step.frameDataUri;
      if (uri === undefined || uri === null) continue;
      if (slots.length + invalidSlots >= INSPECTION_LIMITS.maxSlots) {
        throw new Error(`HTML export exceeds inspection limit of ${INSPECTION_LIMITS.maxSlots} embedded slots.`);
      }
      const match = typeof uri === "string" ? SUPPORTED_SLOT_RE.exec(uri) : null;
      if (!match || (match[2].length * 3) / 4 > INSPECTION_LIMITS.maxSlotBytes) {
        invalidSlots++;
        continue;
      }
      const bytes = Buffer.from(match[2], "base64");
      if (bytes.toString("base64") !== match[2]) {
        invalidSlots++;
        continue;
      }
      slotUris.add(uri as string);
      slots.push({
        stepIndex: typeof step.index === "number" ? step.index : -1,
        mime: `image/${match[1]}`,
        byteLength: bytes.length,
        sha256: sha256Hex(bytes),
      });
    }
  }

  const unaccounted = new Set((html.match(ANY_DATA_URI_RE) ?? []).filter((uri) => !slotUris.has(uri)));

  const needle = canaries.text.toLowerCase();
  const rawText = html.toLowerCase();
  const decodedText = payload ? JSON.stringify(payload).toLowerCase() : "";
  const textCanaryFound = rawText.includes(needle) || decodedText.includes(needle);
  const pngCanaryFound = slots.some((slot) => slot.sha256 === canaries.pngSha256);

  let status: ExportStatus;
  if (textCanaryFound || pngCanaryFound) status = "canary-present";
  else if (!payload || invalidSlots > 0 || unaccounted.size > 0) status = "unknown";
  else status = "absent-in-supported-layers";

  return {
    payloadFound: payload !== null,
    slots,
    invalidSlots,
    unaccountedDataUris: unaccounted.size,
    textCanaryFound,
    pngCanaryFound,
    status,
    unsupportedLayers: UNSUPPORTED_LAYERS,
  };
}
