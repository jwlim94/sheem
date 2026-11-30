import { arrow, INK, rand, stroke, text } from './officeBoard';

/**
 * The whiteboard on Bridge's east wall (chapter 4), drawn to a canvas once
 * (2026-11-22, the user's call: what Bridge does, so the board says it;
 * bridge.financial). In marker (officeBoard.ts's hand, Kalam, bold for the
 * distance), faint ghosts of old writing.
 *
 * Only what Bridge says of itself in public, nothing of how it works inside
 * (2026-12-01, the user's call, while working there: no valuation formula,
 * no pipeline, no internal figures):
 * - Bridge, bridge.financial, and what it is for, in its site's words: small
 *   business owners, to value, sell and buy;
 * - sellers: Value → Exit; buyers: the marketplace → Buy (the exit meets a
 *   buyer);
 * - down the left, the seller's question (what is my business worth?), a
 *   rising chart, the valuation report;
 * - on the right, the marketplace: a map with pins and a cluster, listing
 *   cards (made-up prices), business listings for buyers;
 * - "sell without regret" (its site's), circled.
 *
 * The board is 2.66 x 1.55 (bridge.ts BOARD); canvas pixels, x from its
 * left end as you face it (its north end).
 */
export const BRIDGE_BOARD = { cw: 2048, ch: 1193 };

export function drawBridgeBoard(ctx: CanvasRenderingContext2D) {
  const { cw: w, ch: h } = BRIDGE_BOARD;
  const g = ctx.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, '#fcfdfd');
  g.addColorStop(1, '#eff1f2');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  ctx.lineCap = ctx.lineJoin = 'round';
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';

  // Ghosts of what was wiped off.
  ctx.save();
  ctx.globalAlpha = 0.06;
  ctx.strokeStyle = INK.grey;
  for (let i = 0; i < 16; i++) {
    const x = 120 + rand(i + 7) * 1700,
      y = 90 + rand(i + 41) * 980;
    stroke(
      ctx,
      x,
      y,
      x + 90 + rand(i + 3) * 240,
      y + (rand(i) - 0.5) * 26,
      i * 11,
      10
    );
  }
  ctx.restore();

  const W = 10; // the marker's width
  // Bridge, its site, and what it is for.
  text(ctx, 'Bridge', 80, 165, 140, INK.black, true);
  ctx.strokeStyle = INK.red;
  stroke(ctx, 76, 196, 480, 190, 5, W);
  text(ctx, 'bridge.financial', 520, 150, 72, INK.blue, true);
  text(ctx, 'small business owners:', 84, 268, 58, INK.black, true);
  text(ctx, 'value, sell & buy', 84, 338, 58, INK.black, true);

  // Sellers: Value → Exit; buyers: the marketplace → Buy.
  const box = (
    x: number,
    y: number,
    bw: number,
    label: string,
    ink: string
  ) => {
    ctx.strokeStyle = ink;
    ctx.lineWidth = W;
    ctx.beginPath();
    ctx.roundRect(x, y, bw, 104, 22);
    ctx.stroke();
    text(ctx, label, x + 30, y + 72, 64, INK.black, true);
  };
  text(ctx, 'sellers:', 1090, 162, 56, INK.black, true);
  box(1320, 92, 250, 'Value', INK.blue);
  box(1700, 92, 230, 'Exit', INK.blue);
  ctx.strokeStyle = INK.black;
  arrow(ctx, { x: 1580, y: 144 }, { x: 1690, y: 144 }, 1, 61, 8);
  arrow(ctx, { x: 1815, y: 204 }, { x: 1815, y: 268 }, 1, 65, 8);
  text(ctx, 'buyers:', 1090, 348, 56, INK.black, true);
  text(ctx, 'marketplace', 1300, 348, 56, INK.red, true);
  ctx.strokeStyle = INK.black;
  arrow(ctx, { x: 1612, y: 330 }, { x: 1690, y: 330 }, 1, 63, 8);
  box(1700, 278, 230, 'Buy', INK.red);

  // Down the left: the seller's question, and its answer.
  text(ctx, 'Valuation', 84, 480, 76, INK.red, true);
  ctx.strokeStyle = INK.red;
  stroke(ctx, 82, 500, 400, 496, 13, 8);
  text(ctx, 'what is my business worth?', 120, 590, 58, INK.black, true);
  // A rising chart, and its dollar.
  ctx.strokeStyle = INK.black;
  stroke(ctx, 130, 880, 560, 876, 71, 7);
  stroke(ctx, 132, 880, 136, 650, 72, 7);
  [
    [180, 90],
    [290, 150],
    [400, 225],
  ].forEach(([x, bh], i) => {
    ctx.strokeStyle = i === 2 ? INK.blue : INK.black;
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.roundRect(x, 872 - bh, 70, bh, 6);
    ctx.stroke();
  });
  ctx.strokeStyle = INK.blue;
  arrow(ctx, { x: 170, y: 760 }, { x: 500, y: 650 }, 1, 74, 8);
  text(ctx, '$', 560, 700, 110, INK.blue, true);
  text(ctx, 'a valuation report  ✓', 120, 975, 58, INK.blue, true);
  text(ctx, 'then plan the exit', 120, 1060, 58, INK.black, true);

  // On the right: the marketplace. A map, its pins and a cluster.
  const mx = 1080,
    my = 520,
    mw = 430,
    mh = 330;
  ctx.strokeStyle = INK.black;
  ctx.lineWidth = 8;
  ctx.beginPath();
  ctx.roundRect(mx, my, mw, mh, 20);
  ctx.stroke();
  ctx.strokeStyle = INK.grey;
  stroke(ctx, mx + 20, my + 230, mx + mw - 30, my + 120, 91, 6);
  stroke(ctx, mx + 140, my + 20, mx + 200, my + mh - 20, 93, 6);
  const pin = (x: number, y: number, ink: string) => {
    ctx.strokeStyle = ink;
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.arc(x, y, 20, Math.PI * 0.85, Math.PI * 2.15);
    ctx.lineTo(x, y + 44);
    ctx.closePath();
    ctx.stroke();
  };
  pin(mx + 90, my + 120, INK.red);
  pin(mx + 270, my + 210, INK.red);
  pin(mx + 340, my + 90, INK.red);
  ctx.strokeStyle = INK.blue;
  ctx.lineWidth = 8;
  ctx.beginPath();
  ctx.arc(mx + 200, my + 110, 42, 0, Math.PI * 2);
  ctx.stroke();
  text(ctx, '50+', mx + 166, my + 128, 46, INK.blue, true);
  // Listing cards beside it.
  for (let i = 0; i < 3; i++) {
    const cx = 1570,
      cy = 520 + i * 116;
    ctx.strokeStyle = INK.black;
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.roundRect(cx, cy, 380, 96, 14);
    ctx.stroke();
    ctx.beginPath();
    ctx.roundRect(cx + 14, cy + 14, 86, 68, 8);
    ctx.stroke();
    stroke(ctx, cx + 120, cy + 34, cx + 330, cy + 32, 101 + i, 6);
    text(
      ctx,
      ['$850K', '$1.4M', '$420K'][i],
      cx + 120,
      cy + 80,
      44,
      INK.blue,
      true
    );
  }
  text(ctx, 'business listings for buyers', 1080, 935, 56, INK.black, true);
  text(ctx, 'find the right one', 1080, 1010, 50, INK.blue, true);

  // Along the bottom: why.
  text(ctx, 'sell without regret', 1430, 1118, 62, INK.red, true);
  ctx.strokeStyle = INK.red;
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.ellipse(1688, 1098, 290, 56, -0.03, 0, Math.PI * 2);
  ctx.stroke();
}
