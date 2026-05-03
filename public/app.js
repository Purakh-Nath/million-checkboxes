const state = {
  bits:         null, 
  total:        10000,
  ws:           null,
  connected:    false,
  authenticated:false,
  user:         null,
  pendingToggles: new Set(), // indices currently in flight
  onlineCount:  0,
  reconnectTimeout: null,
  reconnectDelay: 1000,
};

// DOM refs
const $ = id => document.getElementById(id);
const els = {
  grid:         () => $("checkbox-grid"),
  gridContainer:() => $("grid-container"),
  loadingScreen:() => $("loading-screen"),
  statusDot:    () => $("status-dot"),
  onlineCount:  () => $("online-count"),
  checkedCount: () => $("checked-count"),
  totalCount:   () => $("total-count"),
  toastContainer:() => $("toast-container"),
  authOverlay:  () => $("auth-overlay"),
  userArea:     () => $("user-area"),
  loginBtn:     () => $("login-btn"),
  logoutBtn:    () => $("logout-btn"),
  userName:     () => $("user-name"),
  userAvatar:   () => $("user-avatar"),
  gridSkeleton: () => $("grid-skeleton"),
};

function getGridCols() {
  const w = window.innerWidth;
  if (w < 480)  return 50;
  if (w < 768)  return 80;
  return 100;
}

function getBit(index) {
  if (!state.bits) return 0;
  const byte = Math.floor(index / 8);
  const bit  = 7 - (index % 8);
  return (state.bits[byte] >> bit) & 1;
}

function setBit(index, value) {
  if (!state.bits) return;
  const byte = Math.floor(index / 8);
  const bit  = 7 - (index % 8);
  if (value) {
    state.bits[byte] |= (1 << bit);
  } else {
    state.bits[byte] &= ~(1 << bit);
  }
}

function countChecked() {
  if (!state.bits) return 0;
  let count = 0;
  for (let i = 0; i < state.total; i++) {
    if (getBit(i)) count++;
  }
  return count;
}

function base64ToUint8(b64) {
  const bin = atob(b64);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return arr;
}


let cellElements = [];

function buildGrid(total) {
  const grid = els.grid();
  const cols = getGridCols();
  grid.style.setProperty("--grid-cols", cols);
  document.documentElement.style.setProperty("--grid-cols", cols);

  const frag = document.createDocumentFragment();
  cellElements = new Array(total);

  for (let i = 0; i < total; i++) {
    const cell = document.createElement("div");
    cell.className = "cb-cell" + (getBit(i) ? " checked" : "");
    cell.dataset.index = i;
    cellElements[i] = cell;
    frag.appendChild(cell);
  }

  grid.innerHTML = "";
  grid.appendChild(frag);
  grid.style.gridTemplateColumns = `repeat(${cols}, 1fr)`;
}

function updateCell(index, value) {
  const cell = cellElements[index];
  if (!cell) return;
  if (value) {
    cell.classList.add("checked");
  } else {
    cell.classList.remove("checked");
  }
}

function flashCell(index) {
  const cell = cellElements[index];
  if (!cell) return;
  cell.classList.remove("flash");
  void cell.offsetWidth;
  cell.classList.add("flash");
  setTimeout(() => cell.classList.remove("flash"), 400);
}

function onGridClick(e) {
  const cell = e.target.closest(".cb-cell");
  if (!cell) return;

  if (!state.authenticated) {
    showAuthOverlay();
    return;
  }

  if (!state.connected) {
    toast("Not connected to server", "error");
    return;
  }

  const index = parseInt(cell.dataset.index, 10);
  if (isNaN(index)) return;
  if (state.pendingToggles.has(index)) return; // already in flight

  const newVal = getBit(index) ? 0 : 1;
  setBit(index, newVal);
  updateCell(index, newVal);
  cell.classList.add("pending");
  state.pendingToggles.add(index);

  updateCheckedCount();

  wsSend({ type: "toggle", index });

  setTimeout(() => {
    if (state.pendingToggles.has(index)) {
      state.pendingToggles.delete(index);
      cell.classList.remove("pending");
    }
  }, 3000);
}

// WebSocket
function connect() {
  const protocol = location.protocol === "https:" ? "wss:" : "ws:";
  const ws = new WebSocket(`${protocol}//${location.host}`);
  state.ws = ws;

  ws.addEventListener("open", () => {
    console.log("[WS] Connected");
    state.connected = true;
    state.reconnectDelay = 1000;
    els.statusDot().classList.add("connected");
  });

  ws.addEventListener("message", (e) => {
    let msg;
    try { msg = JSON.parse(e.data); } catch { return; }
    handleMessage(msg);
  });

  ws.addEventListener("close", () => {
    console.log("[WS] Disconnected");
    state.connected = false;
    els.statusDot().classList.remove("connected");
    scheduleReconnect();
  });

  ws.addEventListener("error", (err) => {
    console.error("[WS] Error:", err);
  });
}

function wsSend(data) {
  if (state.ws?.readyState === WebSocket.OPEN) {
    state.ws.send(JSON.stringify(data));
  }
}

function scheduleReconnect() {
  clearTimeout(state.reconnectTimeout);
  state.reconnectTimeout = setTimeout(() => {
    console.log(`[WS] Reconnecting (delay: ${state.reconnectDelay}ms)...`);
    connect();
    state.reconnectDelay = Math.min(state.reconnectDelay * 2, 30000);
  }, state.reconnectDelay);
}

// message handler 
function handleMessage(msg) {
  switch (msg.type) {

    case "init": {
      // full state on connection
      state.total        = msg.total;
      state.bits         = base64ToUint8(msg.state);
      state.user         = msg.user;
      state.authenticated = msg.isAuthed;
      state.onlineCount  = msg.onlineCount;

      buildGrid(state.total);
      updateStats();
      hideLoading();
      updateAuthUI();

      if (els.gridSkeleton()) els.gridSkeleton().style.display = "none";
      break;
    }

    case "update": {
      const { index, value, by } = msg;

      const wasPending = state.pendingToggles.has(index);
      state.pendingToggles.delete(index);

      setBit(index, value);
      updateCell(index, value);

      if (cellElements[index]) {
        cellElements[index].classList.remove("pending");
      }

      if (!wasPending) {
        flashCell(index);
      }

      updateCheckedCount();
      break;
    }

    case "online": {
      state.onlineCount = msg.count;
      updateOnlineCount();
      break;
    }

    case "error": {
      if (msg.code === "AUTH_REQUIRED") {
        showAuthOverlay();
      } else {
        toast(msg.message, "error");
      }
      break;
    }

    case "rateLimit": {
      toast(`Slow down! Try again in ${Math.ceil(msg.resetIn / 1000)}s`, "rate-limit");
      break;
    }

    case "pong":
      break;

    default:
      console.warn("[WS] Unknown message type:", msg.type);
  }
}

// UI 
function updateStats() {
  updateOnlineCount();
  updateCheckedCount();
  const t = els.totalCount();
  if (t) t.textContent = state.total.toLocaleString();
}

function updateOnlineCount() {
  const el = els.onlineCount();
  if (el) el.textContent = state.onlineCount.toLocaleString();
}

function updateCheckedCount() {
  const el = els.checkedCount();
  if (el) el.textContent = countChecked().toLocaleString();
}

function hideLoading() {
  const screen = els.loadingScreen();
  if (!screen) return;
  screen.classList.add("hidden");
  setTimeout(() => screen.style.display = "none", 400);
}

function showAuthOverlay() {
  const overlay = els.authOverlay();
  if (overlay) overlay.classList.add("visible");
}

function hideAuthOverlay() {
  const overlay = els.authOverlay();
  if (overlay) overlay.classList.remove("visible");
}

function updateAuthUI() {
  const userArea = els.userArea();
  if (!userArea) return;

  if (state.authenticated && state.user) {
    userArea.innerHTML = `
      <span class="user-info">
        <div class="user-avatar" id="user-avatar">
          ${state.user.picture
            ? `<img src="${state.user.picture}" alt="" style="width:100%;height:100%;object-fit:cover;border-radius:50%;">`
            : state.user.name?.[0]?.toUpperCase() || "U"}
        </div>
        <span id="user-name" style="font-size:13px;color:var(--storm-200)">${state.user.name}</span>
      </span>
      <a href="/auth/logout" class="btn btn-ghost" style="font-size:12px;">Logout</a>
    `;
  } else {
    userArea.innerHTML = `
      <a href="/auth/login" class="btn btn-primary" id="login-btn">Login to play</a>
    `;
  }
}


const activeToasts = new Set();

function toast(message, type = "info", duration = 3000) {
  const key = `${type}:${message}`;
  if (activeToasts.has(key)) return; // deduplicate
  activeToasts.add(key);

  const el = document.createElement("div");
  el.className = `toast ${type}`;
  el.textContent = message;
  els.toastContainer().appendChild(el);

  setTimeout(() => {
    el.style.opacity = "0";
    el.style.transform = "translateY(8px)";
    el.style.transition = "all 0.2s";
    setTimeout(() => { el.remove(); activeToasts.delete(key); }, 200);
  }, duration);
}

async function checkAuth() {
  try {
    const res  = await fetch("/auth/me");
    const data = await res.json();
    state.authenticated = data.authenticated;
    state.user          = data.user;
  } catch (e) {
    state.authenticated = false;
  }
}

setInterval(() => {
  if (state.connected) wsSend({ type: "ping" });
}, 30000);


let resizeTimer;
window.addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    if (state.bits) {
      buildGrid(state.total);
    }
  }, 250);
});


document.addEventListener("click", (e) => {
  const overlay = els.authOverlay();
  if (overlay && e.target === overlay) hideAuthOverlay();
});

document.addEventListener("DOMContentLoaded", () => {
  
  const container = els.gridContainer();
  if (container) container.addEventListener("click", onGridClick);

  checkAuth().then(() => {
    connect();
  });
});