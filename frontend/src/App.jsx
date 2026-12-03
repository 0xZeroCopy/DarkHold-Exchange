import React, { useState, useCallback, useEffect, useRef } from "react";
import { useWebSocket } from "./hooks/useWebSocket.js";
import OrderBookLadder from "./components/OrderBookLadder.jsx";
import DepthChart from "./components/DepthChart.jsx";

const WS_URL =
  import.meta.env.VITE_WS_URL ||
  (window.location.host.includes("github.dev")
    ? `${window.location.protocol === "https:" ? "wss:" : "ws:"}//${window.location.host}/ws`
    : `${window.location.protocol === "https:" ? "wss:" : "ws:"}//${window.location.hostname}:5000`);

const OPEN_STATUSES = ["ESCROWED", "PARTIALLY_FILLED"];
const STATUS_STYLES = {
  FILLED: "bg-zinc-200 text-zinc-900 border-zinc-300 font-semibold",
  PARTIALLY_FILLED: "bg-zinc-100 text-zinc-700 border-zinc-300 font-semibold",
  CANCELLED: "bg-zinc-50 text-zinc-400 border-zinc-200",
  EXPIRED: "bg-zinc-50 text-zinc-400 border-zinc-200",
  FAILED: "bg-zinc-900 text-white border-zinc-900 font-semibold",
  ESCROWED: "bg-zinc-100 text-zinc-800 border-zinc-200 font-medium",
};

const TICKERS = [
  { id: 1, symbol: "TICK-1", name: "VIP Pass" },
  { id: 2, symbol: "TICK-2", name: "General Admission" },
  { id: 3, symbol: "TICK-3", name: "Early Bird" },
  { id: 4, symbol: "TICK-4", name: "Backstage Access" },
  { id: 5, symbol: "TICK-5", name: "Balcony Tier" },
];

// Anti-scalping collar configuration tied to original face value (default 2.0x max ceiling)
const DEFAULT_COLLARS = {
  1: {
    tickerId: 1,
    symbol: "TICK-1",
    name: "VIP Pass",
    faceValue: 100,
    collarMultiplier: 2.0,
    maxPrice: 200,
  },
  2: {
    tickerId: 2,
    symbol: "TICK-2",
    name: "General Admission",
    faceValue: 50,
    collarMultiplier: 2.0,
    maxPrice: 100,
  },
  3: {
    tickerId: 3,
    symbol: "TICK-3",
    name: "Early Bird",
    faceValue: 40,
    collarMultiplier: 2.0,
    maxPrice: 80,
  },
  4: {
    tickerId: 4,
    symbol: "TICK-4",
    name: "Backstage Access",
    faceValue: 80,
    collarMultiplier: 2.0,
    maxPrice: 160,
  },
  5: {
    tickerId: 5,
    symbol: "TICK-5",
    name: "Balcony Tier",
    faceValue: 30,
    collarMultiplier: 2.0,
    maxPrice: 60,
  },
};

const money = (n) => `$${Number(n ?? 0).toLocaleString()}`;
const timeOf = (d) => (d ? new Date(d).toLocaleTimeString() : "--");

export default function App({ auth = {} }) {
  const [userId] = useState(String(auth?.user?.accountId || "1001"));
  const [balances, setBalances] = useState(null);
  const [orders, setOrders] = useState([]);
  const [trades, setTrades] = useState([]);
  const [config, setConfig] = useState({ maxPrice: 200, maxQuantity: 1000 });
  const [collars, setCollars] = useState(DEFAULT_COLLARS);
  const [engineOnline, setEngineOnline] = useState(true);
  const [notice, setNotice] = useState(null);
  const [price, setPrice] = useState("100");
  const [quantity, setQuantity] = useState("1");
  const [isBuy, setIsBuy] = useState(true);
  const [tickerId, setTickerId] = useState(1);

  const userIdRef = useRef(userId);
  userIdRef.current = userId;
  const noticeTimer = useRef(null);

  const currentCollar = collars[tickerId] ||
    DEFAULT_COLLARS[tickerId] || {
      faceValue: 100,
      maxPrice: 200,
      collarMultiplier: 2.0,
    };
  const currentTicker = TICKERS.find((t) => t.id === tickerId) || TICKERS[0];

  const showNotice = useCallback((kind, text) => {
    setNotice({ kind, text });
    clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNotice(null), 5000);
  }, []);

  const upsertOrder = (order) =>
    setOrders((prev) => {
      const targetId = Number(order.orderId);
      const i = prev.findIndex((o) => Number(o.orderId) === targetId);
      if (i === -1) return [order, ...prev];
      const next = [...prev];
      next[i] = { ...next[i], ...order };
      return next;
    });

  const handleMessage = useCallback(
    (data) => {
      switch (data.type) {
        case "INIT_USER_DATA":
          setBalances(data.balances);
          setOrders(data.orders || []);
          setTrades(data.trades || []);
          if (data.config) {
            setConfig(data.config);
            if (data.config.collars) {
              setCollars((prev) => ({ ...prev, ...data.config.collars }));
            }
          }
          break;
        case "COLLAR_CONFIG":
        case "COLLAR_UPDATE":
          if (data.collar) {
            setCollars((prev) => ({ ...prev, [data.tickerId]: data.collar }));
          }
          break;
        case "ORDER_ACCEPTED":
        case "ORDER_UPDATE":
          upsertOrder(data.order);
          break;
        case "BALANCE_UPDATE":
          setBalances(data.balances);
          break;
        case "TRADE_EXECUTED":
          setTrades((prev) => [data, ...prev].slice(0, 20));
          break;
        case "ENGINE_STATUS":
          setEngineOnline(data.online);
          break;
        case "AUTH_ERROR":
          showNotice("error", data.message || "Authentication expired.");
          auth?.logout?.();
          break;
        case "ERROR":
          showNotice("error", data.message);
          break;
        case "WARNING":
          showNotice("warn", data.message);
          break;
        default:
          break;
      }
    },
    [showNotice, auth],
  );

  const register = useCallback(
    (send) =>
      send({
        action: "REGISTER_USER",
        userId: userIdRef.current,
        token: auth?.token,
      }),
    [auth?.token],
  );
  const { depthByTicker, isConnected, send } = useWebSocket(WS_URL, {
    onOpen: register,
    onMessage: handleMessage,
  });

  const depthData = depthByTicker[tickerId] || { bids: [], asks: [], lastPrice: null };
  const lastPrice = depthData.lastPrice ?? null;
  const tickerTrades = trades.filter((t) => Number(t.tickerId || 1) === tickerId);

  const handleSelectTicker = (id) => {
    setTickerId(id);
    const targetCollar = collars[id] || DEFAULT_COLLARS[id];
    if (targetCollar && Number(price) > targetCollar.maxPrice) {
      setPrice(String(targetCollar.faceValue));
    }
    send({ action: "GET_BALANCE", tickerId: id });
  };

  // Register the signed-in trader on the socket (the gateway takes the account from the token)
  useEffect(() => {
    setBalances(null);
    setOrders([]);
    send({ action: "REGISTER_USER", userId, token: auth?.token });
  }, [userId, send, auth?.token]);

  const handleSubmitOrder = (e) => {
    e.preventDefault();
    const p = Number(price);
    const q = Number(quantity);
    if (!Number.isInteger(p) || p < 1)
      return showNotice(
        "error",
        "Price must be a whole number of at least $1.",
      );
    if (p > currentCollar.maxPrice) {
      return showNotice(
        "error",
        `Anti-scalping price collar: ${currentTicker.symbol} cannot exceed $${currentCollar.maxPrice} (${currentCollar.collarMultiplier || 2}x face value $${currentCollar.faceValue}).`,
      );
    }
    if (!Number.isInteger(q) || q < 1 || q > config.maxQuantity)
      return showNotice(
        "error",
        `Quantity must be between 1 and ${config.maxQuantity}.`,
      );
    if (
      !send({ action: "SUBMIT_ORDER", isBuy, price: p, quantity: q, tickerId })
    )
      showNotice("error", "Not connected to the gateway.");
  };

  const handleCancelOrder = (orderId) =>
    send({ action: "CANCEL_ORDER", orderID: orderId });

  const canTrade = isConnected && engineOnline && balances;
  const estimate = Number(price) * Number(quantity);

  return (
    <div className="min-h-screen bg-zinc-100 text-zinc-900 p-4 md:p-8 font-sans">
      <div className="max-w-6xl mx-auto space-y-6">
        <header className="flex flex-wrap gap-4 justify-between items-center bg-white p-6 rounded-xl border border-zinc-200 shadow-sm text-zinc-900">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-zinc-900">
              THE DARKHOLD EXCHANGE
            </h1>
            <p className="text-xs font-medium text-zinc-500 mt-1">
              C++ TCP Matching Engine + Node Gateway
            </p>
          </div>
          <div className="flex items-center gap-5 flex-wrap">
            <div className="text-right">
              <p className="text-xs font-semibold text-zinc-400 uppercase tracking-wider">
                Last Price
              </p>
              <p className="text-xl font-bold text-zinc-900">
                {lastPrice != null ? money(lastPrice) : "—"}
              </p>
            </div>
            <div className="flex items-center gap-3 text-xs font-medium text-zinc-600 bg-zinc-50 px-3 py-1.5 rounded-lg border border-zinc-200">
              <div className="flex items-center gap-1.5">
                <span
                  className={`inline-block w-2 h-2 rounded-full ${isConnected ? "bg-zinc-900" : "bg-zinc-300"}`}
                />
                <span>Gateway</span>
              </div>
              <span className="text-zinc-300">|</span>
              <div className="flex items-center gap-1.5">
                <span
                  className={`inline-block w-2 h-2 rounded-full ${isConnected && engineOnline ? "bg-zinc-900" : "bg-zinc-300"}`}
                />
                <span>Engine</span>
              </div>
            </div>
            <div className="flex items-center space-x-3">
              <span className="text-sm font-medium text-zinc-700">
                Signed in as{" "}
                <span className="font-bold text-zinc-900">
                  {auth?.user?.username || "Trader"}
                </span>{" "}
                <span className="text-zinc-400">
                  #{auth?.user?.accountId || userId}
                </span>
              </span>
              {auth?.logout && (
                <button
                  onClick={auth.logout}
                  className="bg-zinc-100 border border-zinc-200 text-zinc-800 hover:bg-zinc-200 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors"
                >
                  Log out
                </button>
              )}
            </div>
          </div>
        </header>

        {/* 5-Ticker Type Selector */}
        <div className="flex gap-2 overflow-x-auto pb-1">
          {TICKERS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => handleSelectTicker(t.id)}
              className={`px-4 py-2 rounded-xl font-semibold text-xs transition-all border ${
                tickerId === t.id
                  ? "bg-zinc-900 text-white border-zinc-900 shadow-sm font-bold"
                  : "bg-white text-zinc-600 border-zinc-200 hover:border-zinc-300 hover:text-zinc-900 hover:bg-zinc-50"
              }`}
            >
              <span className="font-bold">{t.symbol}</span> — {t.name}
            </button>
          ))}
        </div>

        {notice && (
          <div
            role="alert"
            className={`px-4 py-3 rounded-xl text-sm font-medium border ${
              notice.kind === "error"
                ? "bg-zinc-900 text-white border-zinc-800"
                : "bg-zinc-200 text-zinc-900 border-zinc-300"
            }`}
          >
            {notice.text}
          </div>
        )}

        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {[
            ["Available Cash", balances && money(balances.availableCash)],
            ["Escrowed Cash", balances && money(balances.heldCash)],
            [
              `Available ${currentTicker.symbol}`,
              balances && balances.availableTickets,
            ],
            [
              `Escrowed ${currentTicker.symbol}`,
              balances && balances.heldTickets,
            ],
          ].map(([label, value]) => (
            <div
              key={label}
              className="bg-white p-5 rounded-xl border border-zinc-200 shadow-sm"
            >
              <p className="text-xs font-semibold text-zinc-500 uppercase tracking-wider">
                {label}
              </p>
              <p className="text-2xl font-bold text-zinc-900 mt-1">
                {value ?? "…"}
              </p>
            </div>
          ))}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <div className="bg-white p-6 rounded-xl border border-zinc-200 shadow-sm h-fit text-zinc-900">
            <div className="flex justify-between items-center mb-5">
              <h2 className="text-sm font-bold text-zinc-900 uppercase tracking-wider">
                Place Order
              </h2>
              <span className="text-xs font-bold px-2.5 py-0.5 rounded-md bg-zinc-100 text-zinc-700 border border-zinc-200">
                {currentTicker.symbol}
              </span>
            </div>
            <form onSubmit={handleSubmitOrder} className="space-y-4">
              <div className="flex bg-zinc-100 rounded-lg p-1 border border-zinc-200">
                <button
                  type="button"
                  onClick={() => setIsBuy(true)}
                  className={`flex-1 py-2 rounded-md font-semibold text-xs transition-all ${isBuy ? "bg-white text-zinc-900 shadow-sm font-bold border border-zinc-200" : "text-zinc-500 hover:text-zinc-900"}`}
                >
                  BUY
                </button>
                <button
                  type="button"
                  onClick={() => setIsBuy(false)}
                  className={`flex-1 py-2 rounded-md font-semibold text-xs transition-all ${!isBuy ? "bg-white text-zinc-900 shadow-sm font-bold border border-zinc-200" : "text-zinc-500 hover:text-zinc-900"}`}
                >
                  SELL
                </button>
              </div>

              <div>
                <label className="text-xs font-semibold text-zinc-600 block mb-1.5">
                  TICKER / ASSET
                </label>
                <select
                  value={tickerId}
                  onChange={(e) => handleSelectTicker(Number(e.target.value))}
                  className="w-full bg-zinc-50 border border-zinc-200 rounded-lg px-3.5 py-2.5 text-sm text-zinc-900 focus:outline-none focus:ring-2 focus:ring-zinc-800 focus:border-zinc-800 focus:bg-white transition-all"
                >
                  {TICKERS.map((t) => (
                    <option
                      key={t.id}
                      value={t.id}
                      className="bg-white text-zinc-900"
                    >
                      {t.symbol} — {t.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="text-xs font-semibold text-zinc-600 block mb-1.5">
                  PRICE ($)
                </label>
                <input
                  type="number"
                  min="1"
                  max={currentCollar.maxPrice}
                  step="1"
                  value={price}
                  onChange={(e) => setPrice(e.target.value)}
                  required
                  className="w-full bg-zinc-50 border border-zinc-200 rounded-lg px-3.5 py-2.5 text-sm text-zinc-900 focus:outline-none focus:ring-2 focus:ring-zinc-800 focus:border-zinc-800 focus:bg-white transition-all"
                />
                <span className="text-[11px] text-zinc-400 mt-1.5 block">
                  Anti-scalping collar cap: ${currentCollar.maxPrice} (
                  {currentCollar.collarMultiplier || 2}x face value $
                  {currentCollar.faceValue})
                </span>
              </div>

              <div>
                <label className="text-xs font-semibold text-zinc-600 block mb-1.5">
                  QUANTITY
                </label>
                <input
                  type="number"
                  min="1"
                  max={config.maxQuantity}
                  step="1"
                  value={quantity}
                  onChange={(e) => setQuantity(e.target.value)}
                  required
                  className="w-full bg-zinc-50 border border-zinc-200 rounded-lg px-3.5 py-2.5 text-sm text-zinc-900 focus:outline-none focus:ring-2 focus:ring-zinc-800 focus:border-zinc-800 focus:bg-white transition-all"
                />
                {Number.isFinite(estimate) && estimate > 0 && (
                  <span className="text-[11px] text-zinc-400 mt-1.5 block">
                    {isBuy ? "Cash escrowed" : "Order value"}: {money(estimate)}
                  </span>
                )}
              </div>

              <button
                type="submit"
                disabled={!canTrade}
                className="w-full py-3 rounded-lg font-bold transition-all shadow-sm mt-3 text-white bg-zinc-900 hover:bg-zinc-800 active:scale-[0.99] disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {!isConnected
                  ? "Connecting…"
                  : !engineOnline
                    ? "Engine offline"
                    : `Submit ${isBuy ? "Buy" : "Sell"} Order (${currentTicker.symbol})`}
              </button>
              <p className="text-[11px] text-zinc-400 mt-2 text-center">
                Open orders expire after 10 minutes.
              </p>
            </form>
          </div>

          <div className="md:col-span-2 space-y-6">
            <OrderBookLadder
              depthData={depthData}
              onSelectPrice={(p) =>
                setPrice(String(Math.min(Number(p), currentCollar.maxPrice)))
              }
            />
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <DepthChart depthData={depthData} />
              <div className="bg-white text-zinc-900 p-5 rounded-xl border border-zinc-200 shadow-sm">
                <div className="flex justify-between items-center mb-3">
                  <h2 className="text-xs font-bold tracking-wider uppercase text-zinc-500">
                    Recent Trades
                  </h2>
                  <span className="text-[11px] font-bold px-2 py-0.5 rounded bg-zinc-100 text-zinc-700 border border-zinc-200">
                    {currentTicker.symbol}
                  </span>
                </div>
                <div className="space-y-1.5 max-h-32 overflow-y-auto font-mono text-xs">
                  {tickerTrades.length === 0 && (
                    <div className="text-xs text-zinc-400 px-2 py-2 italic">
                      No trades yet
                    </div>
                  )}
                  {tickerTrades.map((t, i) => (
                    <div
                      key={`${t.tradeID}-${i}`}
                      className="flex justify-between items-center bg-zinc-50 px-2.5 py-1.5 rounded-lg border border-zinc-100 text-zinc-900"
                    >
                      <span className="font-bold text-zinc-900">
                        {money(t.price)}
                      </span>
                      <span className="text-zinc-600">{t.quantity} tix</span>
                      <span className="text-zinc-400">
                        {timeOf(t.timestamp)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>

        <div className="bg-white p-6 rounded-xl border border-zinc-200 shadow-sm text-zinc-900">
          <div className="flex justify-between items-center mb-6">
            <h2 className="text-sm font-bold text-zinc-900 uppercase tracking-wider">
              ORDER LEDGER
            </h2>
            <span className="text-xs font-semibold text-zinc-600 bg-zinc-100 px-3 py-1 rounded-full border border-zinc-200">
              {orders.length} Order(s) Recorded
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm text-zinc-700">
              <thead className="text-xs text-zinc-500 uppercase font-semibold border-b border-zinc-200">
                <tr>
                  <th className="pb-3 px-2">ORDER ID</th>
                  <th className="pb-3 px-2">TICKER</th>
                  <th className="pb-3 px-2">TYPE</th>
                  <th className="pb-3 px-2">PRICE</th>
                  <th className="pb-3 px-2">FILLED / QTY</th>
                  <th className="pb-3 px-2">STATUS</th>
                  <th className="pb-3 px-2 text-right">TIME / ACTION</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {orders.length === 0 ? (
                  <tr>
                    <td
                      colSpan="7"
                      className="py-10 text-center text-zinc-400 font-medium italic"
                    >
                      No orders recorded yet.
                    </td>
                  </tr>
                ) : (
                  orders.map((order) => (
                    <tr
                      key={order.orderId}
                      className="hover:bg-zinc-50 transition-colors border-b border-zinc-100"
                    >
                      <td className="py-4 px-2 font-bold text-zinc-900">
                        #{order.orderId}
                      </td>
                      <td className="py-4 px-2">
                        <span className="font-mono text-xs font-bold px-2 py-0.5 rounded bg-zinc-100 text-zinc-700 border border-zinc-200">
                          {TICKERS.find((t) => t.id === order.tickerId)
                            ?.symbol || `TICK-${order.tickerId || 1}`}
                        </span>
                      </td>
                      <td className="py-4 px-2">
                        <span
                          className={`px-2.5 py-1 rounded-md text-xs font-bold tracking-wide border ${order.isBuy ? "border-zinc-300 bg-zinc-800 text-white" : "border-zinc-200 bg-zinc-100 text-zinc-700"}`}
                        >
                          {order.isBuy ? "BUY" : "SELL"}
                        </span>
                      </td>
                      <td className="py-4 px-2 font-bold text-zinc-900">
                        ${Number(order.price).toFixed(2)}
                      </td>
                      <td className="py-4 px-2 font-medium text-zinc-600">
                        {(order.quantity ?? 0) - (order.quantityRemaining ?? 0)} /{" "}
                        {order.quantity ?? 0}
                      </td>
                      <td className="py-4 px-2">
                        <span
                          className={`px-2.5 py-1 rounded-md text-xs border tracking-wide ${STATUS_STYLES[order.status] || STATUS_STYLES.ESCROWED}`}
                        >
                          {order.status}
                        </span>
                      </td>
                      <td className="py-4 px-2 text-right">
                        {OPEN_STATUSES.includes(order.status) ? (
                          <button
                            onClick={() => handleCancelOrder(order.orderId)}
                            className="text-xs font-semibold text-zinc-600 hover:text-zinc-900 underline"
                          >
                            Cancel
                          </button>
                        ) : (
                          <span className="text-xs text-zinc-400">
                            {timeOf(order.createdAt)}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
