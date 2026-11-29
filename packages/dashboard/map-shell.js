(() => {
  var __defProp = Object.defineProperty;
  var __returnValue = (v) => v;
  function __exportSetter(name, newValue) {
    this[name] = __returnValue.bind(null, newValue);
  }
  var __export = (target, all) => {
    for (var name in all)
      __defProp(target, name, {
        get: all[name],
        enumerable: true,
        configurable: true,
        set: __exportSetter.bind(all, name)
      });
  };

  // packages/dashboard/client-vm.ts
  var exports_client_vm = {};
  __export(exports_client_vm, {
    ALLOCATION: () => ALLOCATION,
    E_MAP: () => E_MAP,
    TICK_MS: () => TICK_MS,
    WILD_OVERLAY: () => WILD_OVERLAY,
    ago: () => ago,
    allocation: () => allocation,
    boardKey: () => boardKey,
    dur: () => dur,
    escapeHtml: () => escapeHtml,
    gp: () => gp,
    handleMapShellKey: () => handleMapShellKey,
    latestGain: () => latestGain,
    nextAction: () => nextAction,
    nf: () => nf,
    resolveWildTarget: () => resolveWildTarget,
    sgn: () => sgn,
    tickTime: () => tickTime,
    ticksTxt: () => ticksTxt,
    workMetric: () => workMetric
  });
  var E_MAP = {
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  };
  function escapeHtml(s) {
    return String(s ?? "").replaceAll("⟦MAIN⟧", "Main · reserved").replace(/[&<>"']/g, (c) => E_MAP[c]);
  }
  function ago(ms) {
    if (ms == null || ms < -1e4 || !Number.isFinite(ms))
      return "–";
    const clamped = Math.max(0, ms);
    if (clamped < 60000)
      return `${Math.floor(clamped / 1000)}s`;
    if (clamped < 3600000)
      return `${Math.floor(clamped / 60000)}m`;
    if (clamped < 86400000)
      return `${Math.floor(clamped / 3600000)}h`;
    return `${Math.floor(clamped / 86400000)}d`;
  }
  function dur(ms) {
    if (ms == null || ms < 0)
      return "–";
    if (ms < 60000)
      return `${Math.floor(ms / 1000)}s`;
    if (ms < 3600000)
      return `${Math.floor(ms / 60000)}m ${String(Math.floor(ms % 60000 / 1000)).padStart(2, "0")}s`;
    return `${Math.floor(ms / 3600000)}h ${String(Math.floor(ms % 3600000 / 60000)).padStart(2, "0")}m`;
  }
  var NF = new Intl.NumberFormat("en-US");
  function nf(n) {
    const v = Number(n || 0);
    return Number.isInteger(v) && v > -1000 && v < 1000 ? String(v) : NF.format(v);
  }
  function gp(n) {
    if (n == null)
      return "–";
    if (n >= 999500000)
      return (n / 1e9).toFixed(2) + "B";
    if (n >= 1e7)
      return (n / 1e6).toFixed(1) + "M";
    if (n >= 999500)
      return (n / 1e6).toFixed(2) + "M";
    if (n >= 1e5)
      return Math.round(n / 1000) + "K";
    return nf(Math.round(n));
  }
  function sgn(n) {
    if (n == null)
      return "–";
    return (n > 0 ? "+" : n < 0 ? "−" : "") + nf(Math.abs(n));
  }
  var TICK_MS = 400;
  function tickTime(t) {
    return t == null ? "–" : dur(Math.abs(t) * TICK_MS);
  }
  function ticksTxt(t) {
    return t == null ? "–" : nf(Math.round(t));
  }
  var boardKey = (name) => String(name ?? "").split(" (")[0].trim().toLowerCase().replace(/\s+/g, "");
  function allocation(b) {
    const job = b.planJob || b.job;
    if (["blocked", "failed", "died", "active-stale"].includes(b.operation))
      return "repair";
    if (b.operation === "observed" || b.operation === "unobserved")
      return "observed";
    if (b.reserved || b.operation === "reserved" || job?.state === "reserved")
      return "reserved";
    if (/^waiting offline:/.test(job?.state || ""))
      return "demand";
    if (job?.enabled === false)
      return "held";
    if (/^ended: done/.test(job?.state || ""))
      return "next";
    return "unknown";
  }
  var ALLOCATION = {
    observed: "Observed",
    repair: "Repair",
    demand: "Demand wait",
    next: "Next job",
    held: "Held",
    reserved: "Reserved",
    unknown: "Unassigned"
  };
  function workMetric(b, isObserved, formatCompact, formatNum) {
    if (!isObserved(b.at, 20000))
      return { text: "—", title: "No recent work observation" };
    if (b.role === "thieving") {
      if (!Array.isArray(b.inventory))
        return { text: "?", title: "Carried coin stock unobserved" };
      const coins = b.inventory.filter((i) => i?.id === 995);
      if (coins.some((i) => !Number.isSafeInteger(i.count) || i.count < 0))
        return { text: "?", title: "Invalid carried coin observation" };
      const total = coins.reduce((n, i) => n + i.count, 0);
      return { text: formatCompact(total) + " gp", title: formatNum(total) + " carried coins · stock, not earnings or net profit; bank receipts prove output" };
    }
    return { text: Number.isFinite(b.xpPerTick) ? formatCompact(b.xpPerTick) + "/t" : "?", title: "Observed XP per tick · not net output" };
  }
  function nextAction(b) {
    const note = String((b.planJob || b.job)?.note || "");
    const next = note.match(/\bNext(?: qualification)?\s*:?\s+([^.!]+)(?:[.!]|$)/i);
    if (next)
      return next[1].trim();
    const before = note.match(/\bBefore (?:enabling|re-enable|activation)\b[^.!]*(?:[.!]|$)/i);
    return before ? before[0].replace(/[.!]$/, "").trim() : note ? "Review assignment note; next action not explicit" : "Not assigned";
  }
  function latestGain(bots, now) {
    return bots.filter((b) => !b.practice && !b.reserved && /^ok\b/.test(b.result || "") && Number.isFinite(b.at) && b.at > 0 && b.at <= now && now - b.at < 3600000).filter((b) => {
      const c = b.counters || {};
      return Number.isInteger(c.startLevel) && Number.isInteger(c.finalLevel) && c.startLevel >= 1 && c.finalLevel <= 99 && c.finalLevel > c.startLevel && Number.isFinite(c.selectedXp) && c.selectedXp > 0 && /trainSkill=(Attack|Strength|Defence)(?: |$)/.test(b.result);
    }).sort((a, b) => b.at - a.at)[0] || null;
  }
  var WILD_OVERLAY = {
    bounds: { xMin: 2944, xMax: 3392, zMin: 3520, zMax: 3968 },
    bands: [
      { id: "tele", label: "Lvl 1–20 (Tele)", zMin: 3520, zMax: 3680, colour: "#86c862", fill: "rgba(134,200,98,0.09)" },
      { id: "glory", label: "Lvl 21–30 (Glory)", zMin: 3680, zMax: 3760, colour: "#e8a844", fill: "rgba(232,168,68,0.12)" },
      { id: "deep", label: "Lvl 31+ (Deep Wild)", zMin: 3760, zMax: 3968, colour: "#e05347", fill: "rgba(224,83,71,0.14)" }
    ],
    hotspots: [
      { id: "edgeville-ditch", label: "Wilderness Edge", x: 3094, z: 3520, level: 0, wild: 1, band: "tele", note: "Lvl 1 Wilderness edge" },
      { id: "chaos-temple", label: "Chaos Temple", x: 3236, z: 3610, level: 0, wild: 12, band: "tele", note: "Lvl 12 Chaos Temple altar" },
      { id: "green-dragons", label: "Green Dragons", x: 3092, z: 3810, level: 0, wild: 37, band: "deep", note: "Lvl 37 Green Dragons" },
      { id: "lava-maze", label: "Lava Maze", x: 3067, z: 3856, level: 0, wild: 43, band: "deep", note: "Lvl 43 Lava Maze & runite" },
      { id: "rogues-castle", label: "Rogue's Castle", x: 3285, z: 3930, level: 0, wild: 52, band: "deep", note: "Lvl 52 Rogue's Castle" },
      { id: "mage-bank", label: "Mage Bank / Arena", x: 3098, z: 3955, level: 0, wild: 55, band: "deep", note: "Lvl 55 Mage Arena & bank cellar" }
    ]
  };
  function resolveWildTarget(b) {
    if (!b || typeof b !== "object")
      return null;
    for (const c of [b.target, b.dest, b.destination, b.progressionContext?.target]) {
      if (!c || typeof c !== "object")
        continue;
      const tx = Array.isArray(c) ? c[0] : c.x;
      const tz = Array.isArray(c) ? c[1] : c.z;
      const tl = Array.isArray(c) ? c[2] : c.level;
      if (Number.isFinite(tx) && Number.isFinite(tz)) {
        return {
          x: Math.trunc(tx),
          z: Math.trunc(tz),
          level: Number.isFinite(tl) ? Math.trunc(tl) : 0,
          label: typeof c.label === "string" && c.label.trim() ? c.label.trim() : typeof b.targetLabel === "string" && b.targetLabel.trim() ? b.targetLabel.trim() : "Target"
        };
      }
    }
    const txt = [b.targetLabel, b.phase, b.goal].filter((x) => typeof x === "string").join(" ");
    for (const h of WILD_OVERLAY.hotspots) {
      if (new RegExp(h.label.replace(/['’/]/g, ".?").replace(/\s+/g, "\\s+"), "i").test(txt)) {
        return { x: h.x, z: h.z, level: h.level, label: h.label };
      }
    }
    if (/\bmage\s*(?:bank|arena)\b/i.test(txt))
      return { x: 3098, z: 3955, level: 0, label: "Mage Bank / Arena" };
    if (/\brogue'?s?\s*castle\b/i.test(txt))
      return { x: 3285, z: 3930, level: 0, label: "Rogue's Castle" };
    if (/\brunite\b/i.test(txt))
      return { x: 3058, z: 3884, level: 0, label: "Lava Maze runite" };
    if (/\bedgeville\b/i.test(txt))
      return { x: 3094, z: 3494, level: 0, label: "Edgeville" };
    return null;
  }
  function handleMapShellKey(e, ctx) {
    if (ctx.document.querySelector?.("dialog[open]") || e.target?.closest?.(".op-palette-overlay,.op-detail-overlay,.game-bank"))
      return false;
    if (e.key === "Tab" && e.target === ctx.document.body) {
      e.preventDefault();
      ctx.focusMap();
      return true;
    }
    if (e.key === "Escape" && ctx.app.classList.contains("focus-map")) {
      ctx.app.classList.remove("focus-map");
      return true;
    }
    if (e.key === "/" && !/INPUT|SELECT|TEXTAREA/.test(e.target?.tagName || "")) {
      e.preventDefault();
      ctx.app.classList.remove("left-hidden");
      ctx.app.classList.add("mobile-fleet");
      ctx.$("#search")?.focus?.();
      return true;
    }
    return false;
  }

  // packages/dashboard/map-shell.entry.ts
  if (typeof globalThis !== "undefined") {
    globalThis.atlasVm = exports_client_vm;
  }
  (() => {
    const app = document.querySelector(".app");
    const icons = {
      jobs: "M4 5h16v14H4z M8 3v4m8-4v4M7 11h3m3 0h4m-10 4h3m3 0h4",
      account: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8M4 21v-2a8 8 0 0 1 16 0v2",
      pack: "M7 8V5a5 5 0 0 1 10 0v3M5 8h14v13H5zM8 12h8v5H8z",
      gear: "m5 20 14-16 2 2L7 22M4 14l6 6M14 3l7 7",
      skills: "M4 20h16M6 17v-5h3v5m3 0V8h3v9m3 0V3h3v14",
      goals: "M12 3v18M4 4h15l-4 5 4 5H4",
      stock: "m3 7 9-4 9 4v11l-9 4-9-4zM3 7l9 5 9-5M12 12v10",
      bank: "M3 8h18L12 2zM5 10v9m5-9v9m5-9v9m5-9v9M2 22h20",
      activity: "M2 12h5l3-8 4 16 3-8h5",
      machine: "M3 4h18v13H3zM8 21h8m-4-4v4",
      world: "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20M2 12h20M12 2c6 7 6 13 0 20-6-7-6-13 0-20",
      focus: "M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6"
    };
    const svg = (key) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${icons[key]}"></path></svg>`;
    const rail = document.createElement("nav");
    rail.className = "plugin-rail";
    rail.setAttribute("aria-label", "Dashboard plugins");
    const plugins = [["jobs", "Agents & jobs"], ["account", "Account"], ["pack", "Inventory"], ["gear", "Equipment"], ["skills", "Skills"], ["bank", "Account bank"], ["goals", "Goals"], ["stock", "Shared stock"], ["activity", "Activity"], ["world", "World"], ["machine", "Host resources"]];
    rail.innerHTML = plugins.map(([key, label]) => `<button data-plugin="${key}" aria-label="${label}" title="${label}" aria-pressed="false">${svg(key)}</button>`).join("") + `<span class="rail-space"></span><button data-map-focus aria-label="Focus map" title="Focus map · Tab">${svg("focus")}</button><a class="rail-text" style="text-align:center" href="RUNELITE-LICENSE.txt" target="_blank" rel="noreferrer" title="RuneLite palette attribution; independent project">RS</a>`;
    app.append(rail);
    $("#detail-menu").insertAdjacentHTML("afterbegin", '<option value="jobs">Agents & jobs</option>');
    $(".brand").innerHTML = "SWARM ATLAS<small>WORLD OPERATIONS</small>";
    $(".brand").insertAdjacentHTML("afterend", '<button class="hud-toggle" id="toggle-fleet" aria-label="Toggle fleet" aria-expanded="true">Fleet</button><button class="hud-toggle" id="toggle-inspector" aria-label="Toggle inspector" aria-expanded="true">Inspector</button>');
    const summary = document.createElement("div");
    summary.className = "fleet-summary";
    summary.id = "fleet-summary";
    $("#fleet-panel .bar").after(summary);
    const dock = document.createElement("section");
    dock.className = "map-dock";
    dock.setAttribute("aria-label", "World journal");
    dock.innerHTML = '<nav class="dock-tabs" aria-label="Journal views"><button data-dock="events" class="on">Journal</button><button data-dock="boards">24 boards</button><button data-dock="allocation">Allocation</button><div class="dock-end"><span id="journal-age">Read-only observations</span><button id="toggle-dock" aria-label="Collapse journal" aria-expanded="true">−</button></div></nav><div class="dock-body"><div id="world-journal"></div></div>';
    app.append(dock);
    $(".dock-body").append($(".boards"), $("#allocation-panel"));
    $(".boards").hidden = true;
    $("#allocation-panel").hidden = true;
    const controls = document.createElement("div");
    controls.className = "map-place";
    controls.innerHTML = '<select id="atlas-place" aria-label="Map destination">' + PLACES.map(([name, x, z]) => `<option value="${x},${z}">${E(name)}</option>`).join("") + '</select><button id="atlas-go" aria-label="Go to place" title="Move the camera; does not move a game account">Go</button>';
    app.append(controls);
    const quality = document.createElement("select");
    quality.id = "atlas-quality";
    quality.setAttribute("aria-label", "Map render quality");
    quality.title = "Render resolution; lower it to reduce GPU use";
    quality.innerHTML = '<option value="1">Sharp</option><option value="0.75">Balanced</option><option value="0.5">Light</option>';
    $("#world-panel>.bar").append(quality);
    window.atlasQuality = 1;
    quality.onchange = () => {
      window.atlasQuality = Number(quality.value);
      $("#rsw").contentWindow?.postMessage({ scale: window.atlasQuality }, location.origin);
    };
    const help = document.createElement("div");
    help.className = "map-help";
    help.innerHTML = "<kbd>Drag</kbd> orbit &nbsp; <kbd>Scroll</kbd> zoom<br><kbd>W A S D</kbd> move &nbsp; <kbd>Tab</kbd> focus map";
    app.append(help);
    let selectedJob = null, jobFilter = "active", dockView = "events", showInspector = true;
    const saved = (key, fallback) => {
      try {
        return localStorage.getItem("atlas." + key) ?? fallback;
      } catch {
        return fallback;
      }
    };
    const save = (key, value) => {
      try {
        localStorage.setItem("atlas." + key, value);
      } catch {}
    };
    if (saved("fleet", "open") === "closed")
      app.classList.add("left-hidden");
    if (saved("inspector", "open") === "closed") {
      app.classList.add("right-hidden");
      showInspector = false;
    }
    view = "jobs";
    function markPlugins() {
      rail.querySelectorAll("[data-plugin]").forEach((b) => {
        const on = b.dataset.plugin === view && showInspector;
        b.classList.toggle("on", on);
        b.setAttribute("aria-pressed", String(on));
      });
      $("#toggle-fleet").setAttribute("aria-expanded", String(!app.classList.contains("left-hidden") && (innerWidth > 760 || app.classList.contains("mobile-fleet"))));
      $("#toggle-inspector").setAttribute("aria-expanded", String(showInspector));
    }
    function openInspector() {
      showInspector = true;
      app.classList.remove("right-hidden");
      if (innerWidth <= 760)
        app.classList.remove("mobile-fleet");
      save("inspector", "open");
    }
    function agentView(c) {
      const planner = c.agents?.find((a) => a.name === "brain") || c.agents?.[0], busy = c.available && (c.activeChains > 0 || planner?.planning), label = !c.fresh ? "State stale" : c.paused ? "Paused" : c.infraOpen ? "Breaker open" : busy ? `${c.activeChains ?? planner?.tasks?.length ?? 0} active chains` : "Idle";
      return '<div class="agent-strip">' + `<div class="agent-card ${busy && c.fresh ? "busy" : ""}"><b><i class="agent-dot" style="opacity:${busy && c.fresh ? 1 : 0.25}"></i>Fleet Brain</b><small>${E(label)}</small></div>` + "</div>";
    }
    function jobsView() {
      const c = S.coordination || {}, tasks = c.tasks || [];
      $("#inspect-title").textContent = "Agents & jobs";
      if (!c.available) {
        put("#inspector", '<h3>Agents & jobs</h3><p class="subline">No Fleet Brain state is available.</p><p class="next-proof">Game activity and planned chains are separate observations.</p>');
        return;
      }
      const filters = [["active", "Working"], ["pending", "Waiting"], ["failed", "Defects"], ["all", "All"]];
      const chosen = selectedJob && tasks.find((t) => t.id === selectedJob);
      const visible = tasks.filter((t) => jobFilter === "all" || jobFilter === "active" && t.status === "running" || t.status === jobFilter).sort((a, b) => (b.finishedAt || b.startedAt || 0) - (a.finishedAt || a.startedAt || 0));
      let html = agentView(c) + `<div class="job-counts"><span><b>${c.counts?.running ?? 0}</b> running · <b>${c.counts?.pending ?? 0}</b> queued</span><span class="${c.fresh ? "dm" : "warn"}">State ${age(c.at)} old</span></div><div class="job-filters">` + filters.map(([id, label]) => `<button data-job-filter="${id}" class="${jobFilter === id ? "on" : ""}">${label}</button>`).join("") + "</div>";
      if (chosen) {
        const deps = chosen.dependsOn.map((id) => {
          const d = tasks.find((t) => t.id === id);
          return `${id}: ${d?.status ?? "not in current view"}`;
        });
        html += `<div class="job-detail"><button data-job-back>← Job list</button><h4>${E(chosen.id)}</h4><p>${E(chosen.kind)} · ${E(chosen.goal)} · ${E(chosen.agent || "brain")} · ${E(chosen.status)}</p><h4>Step / reason</h4><p>${E(chosen.why)}</p>${chosen.detail ? `<h4>Latest result</h4><p class="${chosen.status === "failed" ? "error" : ""}">${E(chosen.detail)}</p>` : ""}${deps.length ? "<h4>Dependencies</h4><p>" + deps.map(E).join("<br>") + "</p>" : ""}<h4>Observed</h4><p>${chosen.finishedAt ? age(chosen.finishedAt) + " old" : "active chain"}</p></div>`;
      } else
        html += visible.map((t) => `<button class="job-card ${E(t.status)}" data-job="${E(t.id)}"><span class="job-top"><span>${E(t.agent || "brain")} / ${E(t.kind)}</span><span>${E(t.goal)}</span></span><strong>${E(t.capability || t.id)}</strong><p>${E(t.status === "failed" ? t.detail || "Defect quarantined; inspect log" : t.why)}</p><p>${E(t.status)}${t.startedAt ? " · " + age(t.startedAt) + " since start" : ""}</p></button>`).join("") || '<p class="dock-empty">No chains or defects in this view.</p>';
      html += '<p class="hint">Planned chains are not game progress. Native proof, live output and ranks remain separate.</p>';
      put("#inspector", html);
      $("#detail-menu").value = "jobs";
      $("#detail-page").textContent = chosen ? "Chain detail" : "Fleet Brain";
      $("#detail-prev").disabled = true;
      $("#detail-next").disabled = true;
    }
    const isElVisible = (el) => !el || el.offsetParent !== null || typeof el.getClientRects === "function" && el.getClientRects().length > 0 || !el.hidden && !el.closest?.("[hidden]") && el.offsetParent === undefined;
    function journal() {
      if (!isElVisible($("#world-journal")))
        return;
      const c = S.coordination || {}, jobs = (c.tasks || []).filter((t) => t.status === "running" || t.finishedAt).map((t) => ({ at: t.finishedAt || t.startedAt, name: t.agent || "harness", status: t.status, text: t.id + (t.detail ? " · " + t.detail : ""), job: t.id }));
      const game = (S.results || []).filter((r) => !r.practice).slice(0, 8).map((r) => ({ at: r.at, name: safeName(r.name), status: resultKind(r), text: r.text, account: r.name }));
      const rows = [...jobs, ...game].sort((a, b) => b.at - a.at).slice(0, 20);
      put("#world-journal", rows.map((r) => `<div class="event-line"><time>${E(hm(r.at))}</time><span class="tag ${r.status === "failed" || r.status === "fail" ? "fail" : r.status === "ok" ? "live" : ""}">${r.job ? "AI " + E(r.status) : "GAME " + E(r.status)}</span><button ${r.job ? 'data-job="' + E(r.job) + '"' : 'data-journal-account="' + E(r.account) + '"'} class="message" title="${E(r.text)}"><b>${E(r.name)}</b> &nbsp; ${E(r.text)}</button></div>`).join("") || '<p class="dock-empty">Waiting for a completed game batch or a claimed AI job.</p>');
    }
    function mapShell() {
      if (!S)
        return;
      const bots = liveBots(), observed = bots.filter((b) => b.operation === "observed").length, attention = bots.filter((b) => ["blocked", "failed", "died", "active-stale"].includes(b.operation)).length;
      put("#fleet-summary", `<b>${observed}</b><span>playing</span> <b class="${attention ? "warn" : ""}">${attention}</b><span>need attention</span>`);
      if (view === "jobs" && isElVisible($("#inspector")))
        jobsView();
      else if (view !== "jobs")
        $("#inspect-title").textContent = view === "account" ? "Account inspector" : view[0].toUpperCase() + view.slice(1);
      if (view === "goals" && !$("#atlas-goal")) {
        const chooser = document.createElement("select");
        chooser.id = "atlas-goal";
        chooser.setAttribute("aria-label", "Project goal");
        chooser.style.maxWidth = "100%";
        chooser.innerHTML = goalMetrics().map((g, i) => `<option value="${i}">${E(g.title)}</option>`).join("");
        chooser.value = String(lane);
        $("#inspector").prepend(chooser);
        chooser.onchange = () => {
          lane = Number(chooser.value);
          detailPage = 0;
          render();
        };
      }
      journal();
      markPlugins();
      const c = S.coordination;
      $("#journal-age").textContent = c?.available ? `${c.counts.running} jobs · ${c.counts.pending} waiting` : "Queue unavailable";
      app.classList.toggle("shell-viewer-error", VIEWER.state === "unavailable");
    }
    const oldRender = render;
    render = function() {
      oldRender();
      mapShell();
    };
    const oldPick = pick;
    pick = function(name) {
      openInspector();
      oldPick(name);
    };
    const oldChoose = choose;
    choose = function(next) {
      openInspector();
      selectedJob = null;
      oldChoose(next);
    };
    rail.addEventListener("click", (e) => {
      const button = e.target.closest("[data-plugin]");
      if (!button)
        return;
      const next = button.dataset.plugin;
      if (view === next && showInspector) {
        showInspector = false;
        app.classList.add("right-hidden");
        save("inspector", "closed");
        markPlugins();
      } else
        choose(next);
    });
    $("#inspector").addEventListener("click", (e) => {
      const job = e.target.closest("[data-job]");
      if (job) {
        selectedJob = job.dataset.job;
        jobsView();
      }
      const filter = e.target.closest("[data-job-filter]");
      if (filter) {
        jobFilter = filter.dataset.jobFilter;
        selectedJob = null;
        jobsView();
      }
      if (e.target.closest("[data-job-back]")) {
        selectedJob = null;
        jobsView();
      }
    });
    dock.addEventListener("click", (e) => {
      const tab = e.target.closest("[data-dock]");
      if (tab) {
        dockView = tab.dataset.dock;
        $("#world-journal").hidden = dockView !== "events";
        $(".boards").hidden = dockView !== "boards";
        $("#allocation-panel").hidden = dockView !== "allocation";
        dock.querySelectorAll("[data-dock]").forEach((b) => b.classList.toggle("on", b === tab));
        app.classList.remove("dock-hidden");
        if (S) {
          journal();
          boardGrid();
          allocationView();
        }
      }
      const job = e.target.closest("[data-job]");
      if (job) {
        choose("jobs");
        selectedJob = job.dataset.job;
        jobsView();
      }
      const account = e.target.closest("[data-journal-account]");
      if (account)
        pick(account.dataset.journalAccount);
      if (e.target.closest("[data-allocation]")) {
        app.classList.remove("left-hidden");
        app.classList.add("mobile-fleet");
        markPlugins();
      }
    });
    $("#toggle-dock").onclick = () => {
      const hidden = app.classList.toggle("dock-hidden");
      $("#toggle-dock").textContent = hidden ? "+" : "−";
      $("#toggle-dock").setAttribute("aria-expanded", String(!hidden));
    };
    $("#toggle-fleet").onclick = () => {
      if (innerWidth <= 760) {
        if (app.classList.toggle("mobile-fleet")) {
          showInspector = false;
          app.classList.add("right-hidden");
        }
      } else {
        app.classList.toggle("left-hidden");
        save("fleet", app.classList.contains("left-hidden") ? "closed" : "open");
      }
      markPlugins();
      if (S)
        roster();
    };
    $("#toggle-inspector").onclick = () => {
      showInspector = !showInspector;
      app.classList.toggle("right-hidden", !showInspector);
      save("inspector", showInspector ? "open" : "closed");
      markPlugins();
    };
    const focusMap = () => {
      app.classList.toggle("focus-map");
    };
    rail.querySelector("[data-map-focus]").addEventListener("click", focusMap);
    document.addEventListener("keydown", (e) => {
      handleMapShellKey(e, { document, app, $, focusMap });
    });
    function goTo(pos) {
      if (!Number.isFinite(pos.x) || !Number.isFinite(pos.z))
        return;
      window.atlasFreeCamera = true;
      window.atlasFollowOther = null;
      window.atlasDestination = pos;
      if (typeof mode !== "undefined" && mode === "3d" && typeof VIEWER !== "undefined" && VIEWER.state === "ready" && $("#rsw")?.contentWindow) {
        const target = { x: pos.x, z: pos.z };
        if (Number.isInteger(pos.level) && pos.level >= 0 && pos.level <= 3)
          target.level = pos.level;
        $("#rsw").contentWindow.postMessage({ panTo: target }, VIEWER.origin || location.origin);
        window.atlasSyncRoofs?.();
      } else {
        rswFor = null;
        request3D();
      }
      $("#follow").textContent = "Camera · " + pos.x + ", " + pos.z + " · no game input";
    }
    $("#atlas-go").onclick = () => {
      const [x, z] = $("#atlas-place").value.split(",").map(Number);
      goTo({ x, z });
    };
    window.addEventListener("message", (event) => {
      if (event.source !== $("#rsw").contentWindow || event.origin !== location.origin)
        return;
      const name = event.data?.atlasFollow;
      if (typeof name !== "string" || !S?.bots || window.atlasWallOn?.())
        return;
      const b = S.bots.find((b) => b.name.toLowerCase() === name.toLowerCase() && !b.practice);
      if (b) {
        if (sel !== b.name || window.atlasFreeCamera || window.atlasFollowOther)
          window.atlasClient.follow(b.name);
      } else if (name !== MARK && window.atlasFollowOther !== name) {
        window.atlasFreeCamera = false;
        window.atlasDestination = null;
        window.atlasFollowOther = name;
        render();
      }
    });
    document.addEventListener("visibilitychange", () => $("#rsw").contentWindow?.postMessage({ fps: document.hidden ? 1 : 20 }, location.origin));
    if (S?.bots && !S.bots.some((b) => !b.practice && b.inWorld))
      window.atlasFreeCamera = true;
    if (S)
      render();
    markPlugins();
    request3D();
  })();
})();
