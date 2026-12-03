import React, { useMemo } from 'react';

export default function OrderBookLadder({ depthData, onSelectPrice }) {
  // Memoize top-10 levels to optimize rendering performance
  const topBids = useMemo(() => (depthData?.bids || []).slice(0, 10), [depthData?.bids]);
  const topAsks = useMemo(() => (depthData?.asks || []).slice(0, 10), [depthData?.asks]);

  const maxQty = useMemo(() => {
    const all = [...topBids, ...topAsks];
    return all.length ? Math.max(...all.map((l) => Number(l.quantity) || 1)) : 1;
  }, [topBids, topAsks]);

  const spread =
    topAsks.length > 0 && topBids.length > 0
      ? topAsks[0].price - topBids[0].price
      : null;

  return (
    <div className="bg-white text-zinc-900 p-5 rounded-xl border border-zinc-200 shadow-sm font-mono">
      <div className="flex justify-between items-center mb-3">
        <h2 className="text-xs font-bold tracking-wider uppercase text-zinc-500">Live Order Book Ladder</h2>
        {spread !== null && (
          <span className="text-[11px] font-semibold text-zinc-600 bg-zinc-100 px-2 py-0.5 rounded border border-zinc-200">
            Spread: ${spread}
          </span>
        )}
      </div>
      <div className="grid grid-cols-2 gap-4">
        {/* Asks Section (Sellers) */}
        <div>
          <span className="text-xs text-zinc-500 font-semibold uppercase tracking-wide">Asks (Sell Orders)</span>
          <div className="mt-2 space-y-1">
            {topAsks.length === 0 && <div className="text-xs text-zinc-400 px-2 py-2 italic">No asks</div>}
            {topAsks.map((ask, idx) => {
              const pct = Math.min(100, Math.round(((Number(ask.quantity) || 0) / maxQty) * 100));
              return (
                <button
                  type="button"
                  key={`${ask.price}-${idx}`}
                  onClick={() => onSelectPrice?.(ask.price)}
                  className="w-full relative overflow-hidden flex justify-between items-center text-xs bg-zinc-50 hover:bg-zinc-100 px-2.5 py-1.5 rounded border-l-2 border-zinc-400 transition-colors text-left"
                >
                  <span
                    className="absolute inset-y-0 left-0 bg-zinc-200/70 pointer-events-none"
                    style={{ width: `${pct}%` }}
                  />
                  <span className="relative text-zinc-900 font-bold">${ask.price}</span>
                  <span className="relative text-zinc-500">{ask.quantity} tix</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Bids Section (Buyers) */}
        <div>
          <span className="text-xs text-zinc-500 font-semibold uppercase tracking-wide">Bids (Buy Orders)</span>
          <div className="mt-2 space-y-1">
            {topBids.length === 0 && <div className="text-xs text-zinc-400 px-2 py-2 italic">No bids</div>}
            {topBids.map((bid, idx) => {
              const pct = Math.min(100, Math.round(((Number(bid.quantity) || 0) / maxQty) * 100));
              return (
                <button
                  type="button"
                  key={`${bid.price}-${idx}`}
                  onClick={() => onSelectPrice?.(bid.price)}
                  className="w-full relative overflow-hidden flex justify-between items-center text-xs bg-zinc-50 hover:bg-zinc-100 px-2.5 py-1.5 rounded border-r-2 border-zinc-800 transition-colors text-left"
                >
                  <span
                    className="absolute inset-y-0 right-0 bg-zinc-300/60 pointer-events-none"
                    style={{ width: `${pct}%` }}
                  />
                  <span className="relative text-zinc-900 font-bold">${bid.price}</span>
                  <span className="relative text-zinc-500">{bid.quantity} tix</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}