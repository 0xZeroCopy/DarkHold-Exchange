import React from 'react';

const W = 400, H = 130, PAD = 4, BASE = H - 14;

const cumulative = (levels) => {
  let total = 0;
  return levels.map((l) => ({ price: l.price, total: (total += l.quantity) }));
};

export default function DepthChart({ depthData }) {
  const bids = cumulative(depthData?.bids || []); // best (highest) price first
  const asks = cumulative(depthData?.asks || []); // best (lowest) price first
  const all = [...bids, ...asks];

  let body = (
    <div className="h-32 flex items-center justify-center border border-dashed border-zinc-200 rounded-lg text-zinc-400 text-xs font-mono">
      No resting orders yet
    </div>
  );

  if (all.length) {
    let lo = Math.min(...all.map((p) => p.price));
    let hi = Math.max(...all.map((p) => p.price));
    if (lo === hi) { lo -= 1; hi += 1; }
    const maxTotal = Math.max(...all.map((p) => p.total));
    const x = (p) => PAD + ((p - lo) / (hi - lo)) * (W - 2 * PAD);
    const y = (t) => BASE - (t / maxTotal) * (BASE - 10);

    const area = (pts, edgeX) => {
      let d = `M${x(pts[0].price)},${BASE} L${x(pts[0].price)},${y(pts[0].total)}`;
      for (let i = 1; i < pts.length; i++) {
        d += ` L${x(pts[i].price)},${y(pts[i - 1].total)} L${x(pts[i].price)},${y(pts[i].total)}`;
      }
      return `${d} L${edgeX},${y(pts[pts.length - 1].total)} L${edgeX},${BASE} Z`;
    };

    body = (
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-32" role="img" aria-label="Cumulative market depth">
        {bids.length > 0 && <path d={area(bids, PAD)} fill="rgba(24, 24, 27, 0.12)" stroke="#18181b" strokeWidth="1.5" />}
        {asks.length > 0 && <path d={area(asks, W - PAD)} fill="rgba(113, 113, 122, 0.08)" stroke="#71717a" strokeWidth="1.5" />}
        <line x1={PAD} x2={W - PAD} y1={BASE} y2={BASE} stroke="#e4e4e7" strokeOpacity="1" />
        <text x={PAD} y={H - 2} fontSize="10" fill="#71717a">${lo}</text>
        <text x={W - PAD} y={H - 2} fontSize="10" fill="#71717a" textAnchor="end">${hi}</text>
      </svg>
    );
  }

  return (
    <div className="bg-white text-zinc-900 p-5 rounded-xl border border-zinc-200 shadow-sm">
      <h2 className="text-xs font-bold tracking-wider uppercase text-zinc-500 mb-3">Cumulative Market Depth</h2>
      {body}
    </div>
  );
}
