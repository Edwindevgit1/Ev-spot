import type { ChargerStatus } from "../../../components/ui/status-badge";
import type { MapPalette } from "../../../lib/map/palette";

const W = 44;
const H = 56;
const RATIO = 2;

/** Image name used by the stations layer for a status. */
export const pinImageId = (status: ChargerStatus) => `station-${status}`;

/** Agent pins show the suggestion's number up to this; a longer list gets a plain badge rather than a wrong number. */
export const AGENT_BADGE_MAX = 9;
export const agentBadgeLabel = (position: number): string => (position >= 1 && position <= AGENT_BADGE_MAX ? String(position) : "more");
/** Image name for a station the charging assistant suggested: its status pin with a numbered badge. */
export const agentPinImageId = (status: ChargerStatus, label: string) => `agent-${status}-${label}`;

/** Teardrop path: a circle on top that narrows to a point at the bottom. */
function pinPath(ctx: CanvasRenderingContext2D) {
  const cx = W / 2;
  const r = 18;
  const cy = r + 4;
  ctx.beginPath();
  ctx.moveTo(cx, H - 3);
  ctx.bezierCurveTo(cx - 7, cy + r - 2, cx - r, cy + 8, cx - r, cy);
  ctx.arc(cx, cy, r, Math.PI, 0);
  ctx.bezierCurveTo(cx + r, cy + 8, cx + 7, cy + r - 2, cx, H - 3);
  ctx.closePath();
}

/** Each status has its own glyph, so the pin never relies on colour alone. */
function glyph(ctx: CanvasRenderingContext2D, status: ChargerStatus) {
  const cx = W / 2;
  const cy = 22;
  if (status === "available") {
    // lightning bolt
    ctx.beginPath();
    ctx.moveTo(cx + 2.5, cy - 11);
    ctx.lineTo(cx - 6, cy + 1.5);
    ctx.lineTo(cx - 0.5, cy + 1.5);
    ctx.lineTo(cx - 2.5, cy + 11);
    ctx.lineTo(cx + 6, cy - 2);
    ctx.lineTo(cx + 0.5, cy - 2);
    ctx.closePath();
    ctx.fill();
  } else if (status === "busy") {
    // pause bars
    ctx.fillRect(cx - 7, cy - 8, 5, 16);
    ctx.fillRect(cx + 2, cy - 8, 5, 16);
  } else {
    // cross
    ctx.lineWidth = 4.5;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(cx - 6.5, cy - 6.5);
    ctx.lineTo(cx + 6.5, cy + 6.5);
    ctx.moveTo(cx + 6.5, cy - 6.5);
    ctx.lineTo(cx - 6.5, cy + 6.5);
    ctx.stroke();
  }
}

/** Draws a station pin and returns it in the shape MapLibre's addImage wants. */
export function drawPin(status: ChargerStatus, overlay: MapPalette["overlay"], badge?: string): { image: ImageData; pixelRatio: number } {
  const canvas = document.createElement("canvas");
  canvas.width = W * RATIO;
  canvas.height = H * RATIO;
  const ctx = canvas.getContext("2d")!;
  ctx.scale(RATIO, RATIO);

  ctx.shadowColor = "rgba(0,0,0,0.32)";
  ctx.shadowBlur = 6;
  ctx.shadowOffsetY = 2;
  pinPath(ctx);
  if (badge !== undefined) {
    // A suggested station: a thick ring in the brand colour around the pin, and its number in a badge. Never colour alone.
    ctx.lineWidth = 7;
    ctx.strokeStyle = overlay.cluster;
    ctx.stroke();
  }
  ctx.fillStyle = overlay.status[status];
  ctx.fill();
  ctx.shadowColor = "transparent";
  ctx.lineWidth = 3;
  ctx.strokeStyle = overlay.pinStroke;
  ctx.stroke();

  ctx.fillStyle = overlay.pinGlyph;
  ctx.strokeStyle = overlay.pinGlyph;
  glyph(ctx, status);

  if (badge !== undefined) {
    const bx = W - 10;
    const by = 10;
    ctx.beginPath();
    ctx.arc(bx, by, 9, 0, Math.PI * 2);
    ctx.fillStyle = overlay.cluster;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = overlay.pinStroke;
    ctx.stroke();
    ctx.fillStyle = overlay.clusterText;
    ctx.font = "700 12px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(badge === "more" ? "+" : badge, bx, by + 0.5);
  }
  return { image: ctx.getImageData(0, 0, canvas.width, canvas.height), pixelRatio: RATIO };
}
