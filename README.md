# DarkHold Exchange

A high-performance, secondary-market ticket exchange engineered to eliminate predatory scalping and bot manipulation for limited-edition event passes. It combines a multi-threaded C++17 matching engine (`epoll`/`eventfd`), a low-latency Node.js WebSocket/REST gateway (JWT authentication, MongoDB persistence with in-memory fallback, Token Bucket rate limiting, and dynamic price collars), and a crisp white-canvas React 18 trading UI.

---

## System Architecture

```
+---------------------------------------------------------------------------------------+
|                                    React Frontend UI                                  |
|  * High-Contrast Grayscale UI (#f4f4f5 Canvas / #ffffff Cards / #18181b Ink)         |
|  * Per-Ticker Depth Isolation (depthByTicker), Click-to-Fill Ladder, SVG Depth Chart  |
|  * Session-Scoped JWT AuthGate & Multi-Ticker Balance / Ledger Sync                   |
+---------------------------------------------------------------------------------------+
                                           |
                              WebSocket / HTTP (Port 5000)
                                           v
+---------------------------------------------------------------------------------------+
|                                  Node.js Gateway                                      |
|  * JWT Auth & Account Mapping              * MongoDB Persistence + In-Memory Fallback |
|  * Per-Account TokenBucket Rate Limiter    * Anti-Scalping Dynamic Price Collars      |
|  * FIFO Async EngineClient TCP Queue       * 25ms Throttled O(1) Depth Broadcasting   |
+---------------------------------------------------------------------------------------+
                                           |
                              TCP AF_INET 127.0.0.1:9000
                      (55-Byte Packed Binary Command Packets)
                                           v
+---------------------------------------------------------------------------------------+
|                            C++ Matching Engine (Linux / WSL 2)                        |
|                                                                                       |
|   +-------------------------------------------------------------------------------+   |
|   |                    8 Sharded Worker Threads (accountID % 8)                   |   |
|   |  * Isolated Account Maps + accountMtx    * Authoritative Cash/Ticket Escrow   |   |
|   |  * Non-Blocking epoll + eventfd Loop     * WAL Enqueue Prior to Matching      |
|   |  * OrderID Bit-Packing ((cnt<<3)|wId)    * TCP Response Dispatch (F / X / B)  |
|   +-------------------------------------------------------------------------------+   |
|                                     |                   ^                             |
|                           EngineJob* (Heap)      ResponseQueue*                       |
|                                     v                   |                             |
|   +-------------------------------------------------------------------------------+   |
|   |                       Central Matching Engine Thread                          |   |
|   |  * 5 Isolated OrderBook Instances        * Price-Time Priority Matching       |
|   |  * O(1) Cancel via activeOrders Iterators * std::recursive_mutex Safety       |
|   |  * Uniform 10-min FIFO Expiry Queue      * Maker-Price Execution & Refunds    |
|   +-------------------------------------------------------------------------------+   |
|            |                                                    |                     |
|            v                                                    v                     |
|   +------------------+                                 +------------------+           |
|   | WAL Disk Writer  |                                 | Depth Snapshot   |           |
|   | (WalQueue Thread)|                                 | (100ms Thread)   |           |
|   +------------------+                                 +------------------+           |
+---------------------------------------------------------------------------------------+
```

---

## Class Diagrams

### 1. C++ Matching Engine Core (`cpp-engine/include/engine.h`)

```mermaid
classDiagram
    class matchingEngine {
        -vector~ExpiryRecord~ expireQueue
        -long long tradeID
        -uint64_t nextSequenceNumber
        -bool isRecovering
        -OrderBook orderBooks[6]
        -unordered_map~uint64_t, uint32_t~ orderToTicker
        -Worker workers[8]
        -EngineQueue engineQueue
        -WalQueue walQueue
        -DepthSnapshot currentDepth[6]
        -recursive_mutex engineMutex
        +start() void
        +stop() void
        +runEngine() void
        +runWalWriter() void
        +updateDepthSnapshot() void
        +getWorker(accountID) Worker&
        +getAccount(accountID) Account
        +executeOrder(order, trades) void
        +executeCancel(cancelOrderID) bool
        +checkExpiration(currentTime) void
        +submitJobToWorker(cmd, clientFd) void
        +submitJobToEngine(job) void
        +logWal(cmd) void
        +placeOrderDirect(order, now, trades, errorMsg) bool
        +cancelOrderDirect(cancelOrderID) bool
        +recoverFromWAL(path) void
        +getDepth(tickerID) DepthSnapshot
    }

    class Worker {
        +int workerID
        +uint64_t orderCounter
        +unordered_map~uint64_t, Account~ accounts
        +mutex accountMtx
        +WorkerQueue workerQueue
        +ResponseQueue responseQueue
        +int epollFd
        +thread workerThread
        +matchingEngine* engine
        +start() void
        +stop() void
        +run() void
        +getAccountCopy(accountID) Account
        +lockEscrow(order, errorMsg) bool
        +releaseEscrow(accountID, isBuy, price, qty, tickerID) void
        +applyTrade(trade, isBuyer) void
        +makeOrderID() uint64_t
    }

    class OrderBook {
        +uint32_t tickerID
        +uint32_t lastTradedPrice
        +map~uint32_t, Level, greater~ priceLevelsBuy
        +map~uint32_t, Level~ priceLevelsSell
        +unordered_map~uint64_t, pair~ activeOrders
        +unordered_map~uint64_t, bool~ orderSide
        +unordered_map~uint64_t, uint32_t~ originalLimitPrice
    }

    class Account {
        +uint64_t accountID
        +uint64_t availableCash
        +uint64_t heldCash
        +uint32_t availableTickets[6]
        +uint32_t heldTickets[6]
        +int openOrders
    }

    class Command {
        +uint64_t sequenceNumber
        +CommandType type
        +uint64_t cancelOrderID
        +Order orderPayload
        +uint64_t now
    }

    class Order {
        +uint64_t orderID
        +uint32_t quantityRemaining
        +uint32_t price
        +uint8_t isBuy
        +uint64_t accountID
        +uint64_t expiresAt
        +uint8_t isMarket
        +uint32_t tickerID
    }

    class Trade {
        +long long tradeID
        +uint64_t buyOrderID
        +uint64_t sellOrderID
        +uint32_t quantityFulfilled
        +uint32_t price
        +uint64_t buyerID
        +uint64_t sellerID
        +uint32_t buyerLimitPrice
        +uint32_t tickerID
    }

    class EngineJob {
        +Command cmd
        +int workerID
        +int clientFd
        +bool done
        +vector~Trade~ trades
        +bool cancelSuccess
    }

    class WorkerQueue {
        +vector~WorkerJob~ jobs
        +mutex mtx
        +int eventFd
        +push(job) void
        +pop(job) bool
    }

    class EngineQueue {
        +vector~EngineJob*~ jobs
        +mutex mtx
        +int eventFd
        +push(job) void
        +pop(job) bool
    }

    class ResponseQueue {
        +vector~EngineJob*~ jobs
        +mutex mtx
        +int eventFd
        +push(job) void
        +pop(job) bool
    }

    class WalQueue {
        +vector~Command~ items
        +mutex mtx
        +int eventFd
        +push(cmd) void
        +pop(cmd) bool
    }

    matchingEngine "1" *-- "8" Worker : owns shards
    matchingEngine "1" *-- "6" OrderBook : isolates books (1..5)
    matchingEngine "1" *-- "1" EngineQueue : consumes
    matchingEngine "1" *-- "1" WalQueue : persists
    Worker "1" *-- "1" WorkerQueue : receives TCP jobs
    Worker "1" *-- "1" ResponseQueue : receives matches
    Worker "1" o-- "*" Account : guards via accountMtx
    OrderBook "1" o-- "*" Order : price-time FIFO
    Command *-- Order : union payload (55B)
    EngineJob *-- Command
    EngineJob "1" o-- "*" Trade : outputs fills
```

### 2. Node.js Gateway & Persistence Models (`backend/`)

```mermaid
classDiagram
    class EngineClient {
        +string host
        +number port
        +boolean connected
        +Socket socket
        +string buffer
        +number seq
        +Object pending
        +Array queue
        +connect() void
        +processQueue() void
        +dispatch(req) void
        +onData(chunk) void
        +request(frames, expectTag, expectCount) Promise
        +submitOrder(params) Promise
        +cancelOrder(orderId) Promise
        +getBalance(accountId, tickerId) Promise
        +getDepth(tickerId) Promise
    }

    class TokenBucket {
        +number capacity
        +number tokens
        +number refillPerSec
        +number lastRefill
        +tryConsume(count) boolean
    }

    class User {
        +Number accountId
        +String username
        +String passwordHash
        +String name
        +Object balances
    }

    class Credential {
        +Number accountId
        +String username
        +String passwordHash
        +Date createdAt
    }

    class OrderModel {
        +Number orderId
        +Number accountId
        +Boolean isBuy
        +Number price
        +Number quantity
        +Number quantityRemaining
        +String status
        +Date createdAt
        +Date expiresAt
    }

    class TradeModel {
        +Number tradeId
        +Number buyOrderId
        +Number sellOrderId
        +Number buyerId
        +Number sellerId
        +Number price
        +Number quantity
        +Date timestamp
    }

    class EventModel {
        +Number tickerId
        +String symbol
        +String title
        +Number faceValue
        +Number collarMultiplier
        +Number maxCollarPrice
        +Number totalTickets
        +Date eventDate
    }

    EngineClient --|> EventEmitter : extends
```

---

## End-to-End Execution Pipeline

```mermaid
sequenceDiagram
    participant UI as React UI
    participant GW as Node Gateway (:5000)
    participant W as C++ Worker (accID % 8)
    participant WAL as WAL Writer Thread
    participant ME as Matching Engine Thread

    UI->>GW: WS SUBMIT_ORDER (tickerId, isBuy, price, qty)
    GW->>GW: Check TokenBucket(accountId) & Price Collar <= maxPrice
    GW-->>UI: ORDER_ACCEPTED (optimistic UI row)
    GW->>W: TCP 55B PLACE_ORDER + Sentinel CANCEL_ORDER
    W->>W: lockEscrow() under accountMtx & makeOrderID()
    W->>WAL: logWal(cmd) before matching
    W->>ME: submitJobToEngine(EngineJob*) via eventfd
    ME->>ME: checkExpiration(now) & executeOrder() under engineMutex
    ME->>W: applyTrade(makerPrice) & refund (buyerLimit - matchPrice)
    ME-->>W: push(EngineJob*) to ResponseQueue via eventfd
    W-->>GW: TCP "F <tradeId> <price> <qty>\n" + "X none\n"
    GW-->>UI: ORDER_UPDATE + TRADE_EXECUTED + 25ms Throttled DEPTH_SNAPSHOT
```

---

## Architectural Choices, Tradeoffs & Alternatives

| Component | Design Choice | Rationale & Tradeoffs | Alternative Rejected |
| :--- | :--- | :--- | :--- |
| **Account Balance Thread-Safety** | **8 Sharded Worker Threads (`accountID % 8`) + per-worker `std::mutex accountMtx`** | **Rationale**: Partitions accounts cleanly so worker ingress and escrow validation rarely contend. Matching thread settles trades back onto buyer/seller workers safely.<br>**Tradeoff**: Account routing depends on deterministic modulo hashing. | Global lock across all accounts (high contention) or thread-per-connection (OS context-switch overhead). |
| **Matching Engine Re-Entrancy** | **`std::recursive_mutex engineMutex`** | **Rationale**: During `executeOrder()` (and WAL recovery), `checkExpiration()` invokes `executeCancel()` on the same thread to prune stale orders. Recursive locking eliminates self-deadlock on recovery or expiry sweeps.<br>**Tradeoff**: Negligible uncontended overhead vs splitting internal unlocked helpers. | Non-recursive `std::mutex` (caused deadlock on WAL startup when expired orders existed). |
| **Order Book Data Structure** | **`std::map` Price Levels + `std::list` FIFO Queues + `unordered_map` Iterators** | **Rationale**: Ordered price levels give $O(1)$ best bid/ask access (`begin()`), FIFO `std::list` preserves strict time priority, and storing list iterators in `activeOrders` guarantees $O(1)$ cancellation.<br>**Tradeoff**: Pointer-chasing across heap-allocated list nodes vs flat price arrays. | Flat ring buffers (complex dynamic resizing across arbitrary prices) or vector scans ($O(N)$ cancel). |
| **Inter-Thread Wakeups** | **Mutex Queues + Linux `eventfd` + `epoll_wait`** | **Rationale**: Integrates kernel notification descriptors directly into worker and engine `epoll_wait` event loops with zero busy-spinning CPU burn.<br>**Tradeoff**: Linux-specific (`sys/epoll.h`, `sys/eventfd.h`), requiring WSL 2 or Docker on Windows. | Spinlock polling (burns 100% CPU cores) or lock-free MPSC ring buffers (harder to multiplex with TCP fds). |
| **Order Expiration** | **Uniform FIFO `expireQueue` Vector (`EXPIRY_DURATION = 600,000 ms`)** | **Rationale**: All orders share a uniform 10-minute TTL, so expiration timestamps are monotonically non-decreasing. Front checks take $O(1)$ amortized time with lazy cleanup on `executeCancel`.<br>**Tradeoff**: Manually cancelled orders remain in the vector until their timestamp reaches the front. | Min-heap / `std::priority_queue` ($O(\log N)$ push/pop overhead on every order). |
| **Wire Protocol** | **55-Byte `#pragma pack(push, 1)` Binary Frames + Sentinel Framing** | **Rationale**: Exact byte alignment between C++ `struct Command` and Node.js `Buffer` eliminates serialization parsing overhead. Appending an in-order sentinel `CANCEL_ORDER` flushes all fills cleanly before returning.<br>**Tradeoff**: Struct byte offsets must remain locked across C++ and Node.js. | JSON or Protobuf (significant parsing latency and GC allocation pressure on the hot path). |
| **Trade Execution Price & Escrow** | **Maker Price Execution (`bestOrder.price`) + Authoritative C++ Escrow** | **Rationale**: Aggressive buy orders crossing a lower resting ask execute at the resting seller's price and immediately refund `(buyerLimitPrice - matchPrice) * qty` back to `availableCash`. Gateway never trusts client balances.<br>**Tradeoff**: Gateway queries live balances asynchronously (`GET_BALANCE`). | Taker-price execution (unfair to buyers) or gateway-side balance locking (split-brain risk). |
| **Write-Ahead Logging (WAL)** | **Async `WalQueue` Dedicated Writer Thread (`logWal` before matching)** | **Rationale**: Appends commands after `lockEscrow` and `orderID` assignment, before matching, keeping disk flush latency off the critical worker/engine hot path while syncing `worker.orderCounter` on `recoverFromWAL`.<br>**Tradeoff**: Unflushed records in the async queue could be lost on sudden power failure without `fsync` per frame. | Synchronous blocking `fsync()` on every order (reduces throughput to disk IOPS limits). |
| **Gateway Concurrency & Fan-Out** | **25ms Throttled `DEPTH_SNAPSHOT` + $O(1)$ `activeOrders` Pool** | **Rationale**: Coalesces rapid bursts of depth updates every 25ms and computes top-10 levels exclusively from live open orders rather than scanning historical order arrays.<br>**Tradeoff**: UI depth ladder refreshes at up to 40 Hz instead of per-microsecond ticks. | Immediate unthrottled broadcast on every fill (saturates WebSocket buffers under burst load). |
| **Frontend State Isolation** | **Per-Ticker `depthByTicker` Map & Ticker-Scoped Trades** | **Rationale**: Keeps `OrderBookLadder`, `DepthChart`, `Last Price`, and `Recent Trades` strictly isolated per selected ticker (`TICK-1`..`TICK-5`), preventing cross-ticker `DEPTH_SNAPSHOT` broadcasts from overwriting the active view.<br>**Tradeoff**: Minor client-side memory to cache all 5 ticker snapshots simultaneously. | Single shared depth object (cross-ticker UI flickering whenever another ticker trades). |

---

## Anti-Scalping Dynamic Price Collars

Secondary ticket resale markets suffer from bot-driven price gouging. DarkHold enforces **Dynamic Price Collars** tied directly to each ticket tier's original face value ($F_v$):

$$\text{Max Price Ceiling} = \lfloor \text{FaceValue}(T) \times \text{CollarMultiplier} \rfloor$$

* Default multiplier: **$2.0\times$ face value** (capped by the engine's `MAX_PRICE = 200` invariant).
* **5 Isolated Ticket Tiers**:

| Ticker ID | Symbol | Tier Name | Face Value | Default Ceiling ($2.0\times$) |
| :--- | :--- | :--- | :--- | :--- |
| `1` | `TICK-1` | VIP Pass | `$100` | `$200` |
| `2` | `TICK-2` | General Admission | `$50` | `$100` |
| `3` | `TICK-3` | Early Bird | `$40` | `$80` |
| `4` | `TICK-4` | Backstage Access | `$80` | `$160` |
| `5` | `TICK-5` | Balcony Tier | `$30` | `$60` |

* **Dynamic Runtime Tuning**: `PUT /api/config/collars/:tickerId` accepts `{ faceValue, collarMultiplier }`, updates `TICKER_COLLARS` and `cachedCollarsJson`, and broadcasts `{ type: 'COLLAR_UPDATE', tickerId, collar }` over WebSocket to update UI input bounds live.

---

## Frontend UI & Visual System

The React 18 + Tailwind CSS interface uses a **Simple Monochrome Grayscale Theme** without altering the 3-column trading grid:
* **Canvas & Panels**: Light neutral grey backdrop (`#f4f4f5` / `bg-zinc-100`) paired with crisp white cards (`#ffffff` / `bg-white`), soft borders (`border-zinc-200`), and subtle shadows (`shadow-sm`).
* **Typography & Shades of Grey**: Deep charcoal (`#18181b` / `text-zinc-900`) for primary values and CTAs, medium grey (`text-zinc-600` / `text-zinc-500`) for labels and secondary metadata, and soft grey fills (`bg-zinc-50`, `bg-zinc-100`, `bg-zinc-200`) for inputs, table headers, and status pills.
* **Interactive Ladder & Depth**:
  * [`OrderBookLadder.jsx`](frontend/src/components/OrderBookLadder.jsx): Displays live bid-ask spread, monochrome proportional volume depth bars, and click-to-fill price selection.
  * [`DepthChart.jsx`](frontend/src/components/DepthChart.jsx): Cumulative SVG bid/ask depth curves scoped strictly to the active ticker.
  * [`AuthGate.jsx`](frontend/src/auth/AuthGate.jsx): Session-isolated `sessionStorage` auth gate (`trader1001` / `trader1002` demo accounts or new trader signup).

---

## Wire Protocol Reference (`127.0.0.1:9000`)

All binary fields are **Little-Endian**, 1-byte packed (`static_assert(sizeof(Command) == 55)`):

| Offset | Field | Type | Bytes | Description |
| :--- | :--- | :--- | :--- | :--- |
| `0..7` | `sequenceNumber` | `uint64` | 8 | Monotonically increasing command sequence |
| `8` | `type` | `uint8` | 1 | `1`=PLACE_ORDER, `2`=CANCEL_ORDER, `3`=TICK, `4`=SNAPSHOT, `5`=GET_BALANCE |
| `9..16` | `orderID` / `cancelOrderID` | `uint64` | 8 | Order ID (`0` = auto-generate via `(counter << 3) \| workerID`) |
| `17..20` | `quantityRemaining` | `uint32` | 4 | Order quantity (`1` to `1000`) |
| `21..24` | `price` | `uint32` | 4 | Limit price in whole dollars (`1` to `200`) |
| `25` | `isBuy` | `uint8` | 1 | `1` = BUY, `0` = SELL |
| `26..33` | `accountID` | `uint64` | 8 | Trader account ID (`accountID % 8` routes shard) |
| `34..41` | `expiresAt` | `uint64` | 8 | Expiration timestamp in ms (`0` = `now + 600,000 ms`) |
| `42` | `isMarket` | `uint8` | 1 | `1` = Market (IOC), `0` = Limit |
| `43..46` | `tickerID` | `uint32` | 4 | Ticker ID (`1` to `5`) |
| `47..54` | `now` | `uint64` | 8 | Epoch timestamp in milliseconds |

Engine ASCII TCP responses:
* **Fill**: `F <tradeID> <price> <quantityFulfilled>\n`
* **Cancel / Sentinel**: `X ok\n` or `X none\n`
* **Balance**: `B <accountID> <availableCash> <heldCash> <availableTickets> <heldTickets>\n`
* **Snapshot**: `D <lastPrice> <bidsCount> <asksCount>\n`
* **Error**: `E <errorMessage>\n`

---

## Libraries, Tooling & AI Accelerators

| Layer | Technology | Role |
| :--- | :--- | :--- |
| **Matching Engine** | **C++17 / `g++` (`-O2 -pthread`)**, **Linux `epoll` & `eventfd`**, **TCP (`TCP_NODELAY`)** | Core matching loop, sharded escrow workers, async WAL writer, 100ms depth thread |
| **Gateway** | **Node.js (v18+)**, **Express.js**, **`ws`**, **`jsonwebtoken`**, **`bcryptjs`**, **Mongoose / MongoDB** | Auth REST endpoints, WebSocket hub, rate limiting, price collars, 55B TCP serialization |
| **Frontend** | **React 18**, **Vite 5**, **Tailwind CSS 3** | Responsive UI, custom `useWebSocket` hook, SVG market depth |
| **Load Testing** | **Grafana `k6` (v0.54.0)** | End-to-end zero-sleep REST & WebSocket stress testing |
| **Dev Environment** | **Dev Containers (`.devcontainer/devcontainer.json`)** | Pre-configured Linux container forwarding ports `3000`, `5000`, `9000`, `27017` |

**AI Accelerators Disclosure**: Google Gemini and Anthropic Claude were used to assist with multi-threaded `epoll`/`pthread` concurrency debugging, recursive mutex deadlock resolution during WAL recovery, 55-byte binary buffer serialization, responsive React UI components, and generating the `k6` load testing suite ([`k6/pipeline_load_test.js`](k6/pipeline_load_test.js), [`k6/ws_high_concurrency.js`](k6/ws_high_concurrency.js)).

---

## Verification & Observed Benchmarks

Measured on **AMD Ryzen 7 7435HS (16 vCPUs, 8C/16T), Linux 6.6.87 WSL 2 (`x86_64`), GCC 13.3.0 (`-O2 -pthread`), Node.js v22.23.4, Grafana k6 v0.54.0**:

### 1. C++ Engine Unit Tests (`make -C cpp-engine test`)
* `testBasicLimitMatchingAndEscrow` — **PASSED**
* `testPriceImprovementRefund` — **PASSED**
* `testPriceCollarAndBounds` — **PASSED**
* `testWALPersistenceAndRecovery` — **PASSED**
* `testAsyncWorkerToEngineHandoff` — **PASSED**
* `testMultiTickerIsolation` — **PASSED**

### 2. Core C++ Engine Benchmark (`make -C cpp-engine bench` — 100,000 orders)
* **Direct Matching Throughput**: **674,889.68 orders/sec** (0.15 s total)
* **Direct Latency**: Avg **1.42 µs** | p50 **0.06 µs** | p90 **1.95 µs** | p99 **26.80 µs**
* **Async 8-Worker Pipeline Throughput**: **36,347.75 orders/sec** (2.75 s total)

### 3. Node.js Gateway Micro-Benchmarks & Collar Tests (`npm test --prefix backend`)
* **55-Byte Binary Frame Packing (250k ops)**: **1,025,125 frames/sec** (975.5 ns/frame)
* **In-Process Socket Queue Handoff (20k roundtrips)**: Avg **4.0 µs** | p50 **1.6 µs** | p95 **10.9 µs** | p99 **24.3 µs**
* **Gateway Multi-User Dispatch (50k orders, 25 users w/ JWT)**: **144,681 orders/sec** | Avg **170.5 µs** | p50 **126.1 µs** | p95 **426.4 µs** | p99 **871.0 µs**
* **Anti-Scalping Price Collar Suite**: All 9 tier & dynamic adjustment checks **PASSED**

### 4. Grafana k6 End-to-End Pipeline & Concurrency Tests
* **Full-Pipeline Load Test ([`k6/pipeline_load_test.js`](k6/pipeline_load_test.js) — 28 max VUs, 16s, zero sleep)**:
  * **HTTP Throughput**: **2,129.08 req/s** (31,936 requests, 0% failures)
  * **HTTP Latency**: Avg **5.19 ms** | p50 **4.96 ms** | p95 **9.06 ms** *(passes `<10ms` threshold)*
  * **Order Placement Latency**: Avg **8.72 ms** | p50 **9 ms** | p95 **15 ms**
  * **Checks**: **100.00%** (`144,209 / 144,209`), **3,853** live trades executed, **506** collar violations caught
* **WebSocket High-Concurrency Stress ([`k6/ws_high_concurrency.js`](k6/ws_high_concurrency.js) — 30 VUs, 10s)**:
  * **WS Messages Received**: **9,536.18 msgs/sec** (`97,275` total)
  * **Trade Fills Received**: **4,037.40 fills/sec** (`41,184` total across `2,932` orders)
  * **Order Matching Latency**: Avg **2 ms** | p95 **2 ms**
  * **Checks**: **100.00%** (`1,466 / 1,466`)

---

## Build & Run Instructions

### Prerequisites
- **OS**: Linux, WSL 2 (Windows), or Dev Container (`.devcontainer/devcontainer.json`)
- **Compiler**: `g++` (C++17+) with `pthread`
- **Runtime**: Node.js v18+ and `npm`
- **Optional**: MongoDB (`mongodb://127.0.0.1:27017/darkhold` — automatic in-memory fallback if absent), Grafana `k6`

### 1. Build & Run C++ Matching Engine
```bash
cd cpp-engine
make test      # Run C++ unit tests
make bench     # Run core & async pipeline benchmarks
make           # Build ./engine binary
./engine       # Start TCP server on 127.0.0.1:9000
```

### 2. Run Node.js Gateway
```bash
cd backend
npm install
npm run seed   # Optional: seeds demo accounts #1001/#1002 & 5 ticker events in MongoDB
npm test       # Run gateway micro-benchmarks & anti-scalping collar tests
npm start      # Start HTTP/WebSocket gateway on port 5000
```

### 3. Run React Frontend
```bash
cd frontend
npm install
npm run build  # Build production bundle
npm run dev    # Start Vite dev server at http://localhost:3000
```

### 4. Run Automated k6 Stress Suites
```bash
./scripts/run_k6_pipeline.sh     # Full HTTP + WebSocket pipeline load test
./scripts/run_k6_concurrency.sh  # 30-VU WebSocket concurrency test
```
