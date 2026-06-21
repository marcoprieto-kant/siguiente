"use strict";

const STORAGE_KEY = "siguiente-data-v1";
const TMDB_API = "https://api.themoviedb.org/3";
const TMDB_IMAGE = "https://image.tmdb.org/t/p";
const TVMAZE_API = "https://api.tvmaze.com";
const MOODS = {
  ligera: { label: "Ligero", emoji: "☀️" },
  intensa: { label: "Intenso", emoji: "🔥" },
  intrigante: { label: "Intrigante", emoji: "🧩" },
  emotiva: { label: "Emotivo", emoji: "💙" },
  divertida: { label: "Divertido", emoji: "✨" },
  inquietante: { label: "Inquietante", emoji: "🌒" }
};

const PERSONAL_STATUSES = {
  watching: "Viendo",
  pending: "Pendiente",
  paused: "En pausa",
  maybe: "Quizá vuelva",
  abandoned: "Abandonada"
};

const PREDICTION_OUTCOMES = {
  pending: "Pendiente",
  happened: "Se cumplió",
  partial: "A medias",
  missed: "No ocurrió"
};

const defaultState = {
  version: 1,
  settings: { tmdbToken: "", onboardingSeen: false },
  library: [],
  ui: {
    filter: "todas",
    selectedSeasons: {},
    diaryFilter: "cronologia",
    chooser: { time: "45", mood: "sorpresa" }
  }
};

let state = normalizeState(loadState());
let searchTimer = null;
let latestSearch = "";

const main = document.querySelector("#mainContent");
const modalLayer = document.querySelector("#modalLayer");
const toastRegion = document.querySelector("#toastRegion");
const importInput = document.querySelector("#importInput");

function loadState() {
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (!stored || stored.version !== 1) return structuredClone(defaultState);
    return {
      ...structuredClone(defaultState),
      ...stored,
      settings: { ...defaultState.settings, ...stored.settings },
      ui: { ...defaultState.ui, ...stored.ui },
      library: Array.isArray(stored.library) ? stored.library : []
    };
  } catch {
    return structuredClone(defaultState);
  }
}

function normalizeState(value) {
  const normalized = value || structuredClone(defaultState);
  normalized.ui = {
    ...structuredClone(defaultState.ui),
    ...(normalized.ui || {}),
    chooser: { ...defaultState.ui.chooser, ...(normalized.ui?.chooser || {}) },
    selectedSeasons: normalized.ui?.selectedSeasons || {}
  };
  normalized.library = (normalized.library || []).map(show => {
    show.ratings = show.ratings || {};
    show.journal = show.journal || {};
    show.seasonReflections = show.seasonReflections || {};
    const data = progress(show);
    const inferredStatus = data.total && data.watched === data.total
      ? "completed"
      : data.watched > 0 ? "watching" : "pending";
    show.personal = { status: inferredStatus, pausedUntil: "", pauseReason: "", startedBecause: "", ...(show.personal || {}) };
    const approximateDate = new Date(show.lastActivity || show.addedAt || Date.now()).toISOString();
    for (const episodeId of show.watched || []) {
      const current = show.journal[episodeId] || {};
      if (!current.watchedAt) show.journal[episodeId] = { ...current, watchedAt: approximateDate, approximateDate: true };
    }
    return show;
  });
  return normalized;
}

function saveState() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

function escapeHtml(value = "") {
  return String(value).replace(/[&<>'"]/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#039;", '"': "&quot;"
  }[char]));
}

function imageUrl(path, size = "w500") {
  if (!path) return "";
  if (/^https?:\/\//i.test(path)) return path;
  return `${TMDB_IMAGE}/${size}${path}`;
}

function showProvider(show) {
  if (show.provider) return show.provider;
  if (Number(show.tmdbId) > 0) return "tmdb";
  return "demo";
}

function showSourceId(show) {
  return Number(show.sourceId || show.tmdbId || 0);
}

function hasSource(provider, sourceId) {
  return state.library.some(show => showProvider(show) === provider && showSourceId(show) === Number(sourceId));
}

function stripMarkup(value = "") {
  return String(value)
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#039;|&apos;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function formatDate(date) {
  if (!date) return "Sin fecha";
  const parsed = new Date(`${date}T12:00:00`);
  if (Number.isNaN(parsed.getTime())) return date;
  return new Intl.DateTimeFormat("es-ES", { day: "numeric", month: "short", year: "numeric" }).format(parsed);
}

function yearFrom(date) {
  return date ? String(date).slice(0, 4) : "—";
}

function allEpisodes(show) {
  return (show.seasons || []).flatMap(season => season.episodes || []);
}

function episodeContext(show, episodeId) {
  for (const season of show.seasons || []) {
    const episode = (season.episodes || []).find(item => item.id === Number(episodeId));
    if (episode) return { ...episode, seasonNumber: season.seasonNumber };
  }
  return null;
}

function journalEntry(show, episodeId) {
  return show.journal?.[episodeId] || {};
}

function isoToDateInput(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value).slice(0, 10);
  return date.toISOString().slice(0, 10);
}

function formatJournalDate(value) {
  if (!value) return "Fecha desconocida";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return formatDate(String(value).slice(0, 10));
  return new Intl.DateTimeFormat("es-ES", { weekday: "short", day: "numeric", month: "short", year: "numeric" }).format(date);
}

function daysSince(value) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return Math.max(0, Math.floor((Date.now() - date.getTime()) / 86400000));
}

function progress(show) {
  const total = allEpisodes(show).length;
  const watched = new Set(show.watched || []).size;
  return { total, watched: Math.min(watched, total), percent: total ? Math.round((watched / total) * 100) : 0 };
}

function episodeRating(show, episodeId) {
  const value = Number(show.ratings?.[episodeId]);
  return Number.isInteger(value) && value >= 1 && value <= 10 ? value : null;
}

function averageRating(show) {
  const values = Object.values(show.ratings || {})
    .map(Number)
    .filter(value => Number.isInteger(value) && value >= 1 && value <= 10);
  if (!values.length) return null;
  return (values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(1);
}

function preserveRatings(existing, validEpisodeIds) {
  return Object.fromEntries(
    Object.entries(existing?.ratings || {})
      .filter(([episodeId, value]) => validEpisodeIds.has(Number(episodeId)) && Number(value) >= 1 && Number(value) <= 10)
      .map(([episodeId, value]) => [episodeId, Number(value)])
  );
}

function preserveJournal(existing, validEpisodeIds) {
  return Object.fromEntries(
    Object.entries(existing?.journal || {})
      .filter(([episodeId]) => validEpisodeIds.has(Number(episodeId)))
  );
}

function preserveSeasonReflections(existing, seasonNumbers) {
  const valid = new Set(seasonNumbers.map(Number));
  return Object.fromEntries(
    Object.entries(existing?.seasonReflections || {})
      .filter(([seasonNumber]) => valid.has(Number(seasonNumber)))
  );
}

function nextEpisode(show) {
  const watched = new Set(show.watched || []);
  for (const season of show.seasons || []) {
    const episode = (season.episodes || []).find(item => !watched.has(item.id));
    if (episode) return { ...episode, seasonNumber: season.seasonNumber };
  }
  return null;
}

function showStatus(show) {
  const data = progress(show);
  if (data.total && data.watched === data.total) return "terminadas";
  const personalStatus = show.personal?.status;
  if (personalStatus === "paused") return "pausadas";
  if (personalStatus === "abandoned") return "abandonadas";
  if (personalStatus === "maybe") return "pendientes";
  if (data.watched > 0) return "viendo";
  return "pendientes";
}

function statusLabel(show) {
  if (showStatus(show) === "terminadas") return "Terminada";
  return PERSONAL_STATUSES[show.personal?.status] || (progress(show).watched ? "Viendo" : "Pendiente");
}

function lastWatchedContext(show) {
  const watched = new Set(show.watched || []);
  const contexts = allEpisodes(show)
    .filter(episode => watched.has(episode.id))
    .map(episode => ({ episode: episodeContext(show, episode.id), entry: journalEntry(show, episode.id) }))
    .sort((a, b) => {
      const byDate = new Date(b.entry.watchedAt || 0) - new Date(a.entry.watchedAt || 0);
      if (byDate) return byDate;
      return (b.episode.seasonNumber * 1000 + b.episode.episodeNumber) - (a.episode.seasonNumber * 1000 + a.episode.episodeNumber);
    });
  return contexts[0] || null;
}

function getShow(id) {
  return state.library.find(show => String(show.id) === String(id));
}

function posterMarkup(show, extraClass = "") {
  const src = imageUrl(show.posterPath, "w500");
  return src
    ? `<img class="${extraClass}" src="${src}" alt="Carátula de ${escapeHtml(show.name)}" loading="lazy">`
    : `<div class="poster-fallback ${extraClass}">${escapeHtml(show.name)}</div>`;
}

function icon(name) {
  const icons = {
    plus: '<svg class="button-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
    check: '<svg class="button-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 4 4L19 6"/></svg>',
    search: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg>',
    back: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>',
    refresh: '<svg class="button-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6v5h-5M4 18v-5h5"/><path d="M6.1 9a7 7 0 0 1 11.5-2.6L20 11M4 13l2.4 4.6A7 7 0 0 0 18 15"/></svg>'
  };
  return icons[name] || "";
}

function toast(message, duration = 2600) {
  const element = document.createElement("div");
  element.className = "toast";
  element.textContent = message;
  toastRegion.replaceChildren(element);
  window.setTimeout(() => element.remove(), duration);
}

function openModal(content) {
  modalLayer.innerHTML = `<div class="modal" role="dialog" aria-modal="true">${content}</div>`;
}

function closeModal() {
  modalLayer.replaceChildren();
}

function loadingModal(message = "Cargando…") {
  openModal(`<div class="loader"></div><p style="text-align:center;margin:0">${escapeHtml(message)}</p>`);
}

function confirmModal({ title, message, confirmText = "Confirmar", danger = false, onConfirm }) {
  openModal(`
    <h2>${escapeHtml(title)}</h2>
    <p>${escapeHtml(message)}</p>
    <div class="modal-actions">
      <button class="secondary-button" data-modal-close>Cancelar</button>
      <button class="${danger ? "danger-button" : "primary-button"}" id="modalConfirm">${escapeHtml(confirmText)}</button>
    </div>
  `);
  document.querySelector("#modalConfirm").addEventListener("click", () => {
    closeModal();
    onConfirm();
  });
}

async function tmdb(path, params = {}) {
  const credential = state.settings.tmdbToken.trim();
  if (!credential) throw new Error("Añade primero tu credencial de TMDB en Ajustes.");

  const url = new URL(`${TMDB_API}${path}`);
  Object.entries({ language: "es-ES", ...params }).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== "") url.searchParams.set(key, value);
  });

  const options = { headers: { Accept: "application/json" } };
  if (credential.startsWith("eyJ") || credential.length > 80) {
    options.headers.Authorization = `Bearer ${credential}`;
  } else {
    url.searchParams.set("api_key", credential);
  }

  const response = await fetch(url, options);
  if (!response.ok) {
    if (response.status === 401) throw new Error("La credencial de TMDB no es válida.");
    throw new Error(`TMDB no ha respondido correctamente (${response.status}).`);
  }
  return response.json();
}

async function tvmaze(path, params = {}) {
  const url = new URL(`${TVMAZE_API}${path}`);
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== "") url.searchParams.set(key, value);
  });
  const response = await fetch(url, { headers: { Accept: "application/json" } });
  if (!response.ok) throw new Error(`TVmaze no ha respondido correctamente (${response.status}).`);
  return response.json();
}

function currentRoute() {
  const hash = location.hash.replace(/^#/, "") || "inicio";
  const [route, id] = hash.split("/");
  return { route, id };
}

function updateNavigation(route) {
  const activeRoute = route === "elegir" ? "inicio" : route;
  document.querySelectorAll(".nav-item").forEach(item => {
    item.classList.toggle("active", item.dataset.route === activeRoute);
  });
  document.querySelector(".bottom-nav").hidden = route === "serie";
  document.querySelector(".topbar").hidden = route === "serie";
}

function render() {
  const { route, id } = currentRoute();
  updateNavigation(route);
  if (route === "buscar") renderSearch();
  else if (route === "diario") renderDiary();
  else if (route === "elegir") renderChooser();
  else if (route === "ajustes") renderSettings();
  else if (route === "serie" && getShow(id)) renderDetail(getShow(id));
  else renderHome();
  main.focus({ preventScroll: true });
  window.scrollTo({ top: 0 });
}

function renderHome() {
  const filter = state.ui.filter || "todas";
  const shows = state.library
    .filter(show => filter === "todas" || showStatus(show) === filter)
    .sort((a, b) => (b.lastActivity || b.addedAt || 0) - (a.lastActivity || a.addedAt || 0));
  const all = state.library;
  const episodeCount = all.reduce((sum, show) => sum + progress(show).watched, 0);
  const finished = all.filter(show => showStatus(show) === "terminadas").length;
  const continuing = all
    .filter(show => nextEpisode(show) && !["pausadas", "abandonadas"].includes(showStatus(show)) && show.personal?.status !== "maybe")
    .sort((a, b) => (b.lastActivity || b.addedAt || 0) - (a.lastActivity || a.addedAt || 0))[0];

  main.innerHTML = `<div class="page">
    <p class="eyebrow">Tu biblioteca</p>
    <h1>${greeting()}</h1>
    <p class="page-intro">Lleva el hilo sin convertirlo en otra tarea pendiente.</p>
    ${continuing ? heroMarkup(continuing) : emptyHeroMarkup()}
    <div class="stats">
      <div class="stat"><strong>${all.length}</strong><span>series</span></div>
      <div class="stat"><strong>${episodeCount}</strong><span>episodios vistos</span></div>
      <div class="stat"><strong>${finished}</strong><span>terminadas</span></div>
    </div>
    <div class="home-tools">
      <button class="tool-card" data-route-to="elegir"><span class="tool-icon">◷</span><span><strong>¿Qué veo ahora?</strong><small>Según tu tiempo y ánimo</small></span></button>
      <button class="tool-card" data-route-to="diario"><span class="tool-icon">✦</span><span><strong>Mi diario</strong><small>Recuerdos y frases</small></span></button>
    </div>
    <section class="section">
      <div class="row between section-heading"><h2>Mis series</h2><button class="text-button" data-route-to="buscar">Añadir</button></div>
      <div class="filters" role="group" aria-label="Filtrar series">
        ${filterButton("todas", "Todas")}${filterButton("viendo", "Viendo")}${filterButton("pendientes", "Pendientes")}${filterButton("pausadas", "En pausa")}${filterButton("abandonadas", "Abandonadas")}${filterButton("terminadas", "Terminadas")}
      </div>
      ${shows.length ? `<div class="shows-grid">${shows.map(showCardMarkup).join("")}</div>` : libraryEmptyMarkup(filter)}
    </section>
  </div>`;
}

function greeting() {
  const hour = new Date().getHours();
  if (hour < 13) return "Buenos días";
  if (hour < 20) return "Buenas tardes";
  return "Buenas noches";
}

function heroMarkup(show) {
  const episode = nextEpisode(show);
  const backdrop = imageUrl(show.backdropPath, "w780");
  const previous = lastWatchedContext(show);
  const memory = previous && (previous.entry.note || previous.entry.prediction || previous.entry.quote)
    ? previous.entry.note || previous.entry.prediction || previous.entry.quote
    : "";
  return `<article class="hero-card">
    ${backdrop ? `<img class="hero-backdrop" src="${backdrop}" alt="" aria-hidden="true">` : ""}
    <div class="hero-kicker">CONTINUAR VIENDO</div>
    <h2>${escapeHtml(show.name)}</h2>
    <p class="episode-label">T${episode.seasonNumber} · E${episode.episodeNumber} — ${escapeHtml(episode.name || "Sin título")}</p>
    ${memory ? `<p class="hero-memory">“${escapeHtml(memory.slice(0, 100))}${memory.length > 100 ? "…" : ""}”</p>` : ""}
    <button class="primary-button" data-watch-next="${escapeHtml(show.id)}">${icon("check")} Marcar como visto</button>
  </article>`;
}

function emptyHeroMarkup() {
  return `<div class="empty-state">
    <div class="empty-icon">${icon("plus")}</div>
    <h2>Tu próxima serie empieza aquí</h2>
    <p>Busca una serie y descargaremos sus temporadas y episodios.</p>
    <button class="primary-button" data-route-to="buscar">Añadir una serie</button>
  </div>`;
}

function filterButton(value, label) {
  return `<button class="filter-chip ${state.ui.filter === value ? "active" : ""}" data-filter="${value}">${label}</button>`;
}

function libraryEmptyMarkup(filter) {
  if (!state.library.length) return "";
  return `<div class="empty-state"><h2>No hay series aquí</h2><p>Cambia el filtro para ver el resto de tu biblioteca.</p><button class="secondary-button" data-filter="todas">Ver todas</button></div>`;
}

function showCardMarkup(show) {
  const data = progress(show);
  const next = nextEpisode(show);
  const status = showStatus(show);
  let label = next ? `Siguiente: T${next.seasonNumber} E${next.episodeNumber}` : "Serie completada";
  if (status === "pausadas") label = show.personal?.pausedUntil ? `En pausa hasta ${formatDate(show.personal.pausedUntil)}` : "En pausa";
  if (status === "abandonadas") label = "Abandonada";
  if (show.personal?.status === "maybe") label = "Quizá vuelva";
  return `<article class="show-card" data-open-show="${escapeHtml(show.id)}" tabindex="0" role="button" aria-label="Abrir ${escapeHtml(show.name)}">
    <div class="poster-wrap">
      ${posterMarkup(show)}
      <span class="card-badge">${data.percent}%</span>
      <span class="progress-track"><i style="width:${data.percent}%"></i></span>
    </div>
    <h3>${escapeHtml(show.name)}</h3>
    <p>${label}</p>
  </article>`;
}

function collectDiaryItems() {
  const items = [];
  for (const show of state.library) {
    for (const season of show.seasons || []) {
      for (const episode of season.episodes || []) {
        const entry = journalEntry(show, episode.id);
        const rating = episodeRating(show, episode.id);
        const watched = (show.watched || []).includes(episode.id);
        if (!watched && !rating && !entry.note && !entry.prediction && !entry.quote && !entry.favorite) continue;
        items.push({ show, season, episode, entry, rating, watched });
      }
    }
  }
  return items.sort((a, b) => {
    const dateA = new Date(a.entry.watchedAt || a.entry.updatedAt || a.show.lastActivity || 0).getTime();
    const dateB = new Date(b.entry.watchedAt || b.entry.updatedAt || b.show.lastActivity || 0).getTime();
    return dateB - dateA;
  });
}

function renderDiary() {
  const filter = state.ui.diaryFilter || "cronologia";
  const allItems = collectDiaryItems();
  const notes = allItems.filter(item => item.entry.note).length;
  const favorites = allItems.filter(item => item.entry.favorite).length;
  const predictions = allItems.filter(item => item.entry.prediction).length;
  const filtered = filter === "favoritos"
    ? allItems.filter(item => item.entry.favorite || item.entry.quote)
    : filter === "predicciones"
      ? allItems.filter(item => item.entry.prediction)
      : allItems.filter(item => item.watched);

  main.innerHTML = `<div class="page">
    <p class="eyebrow">Solo para ti</p>
    <h1>Mi diario</h1>
    <p class="page-intro">Lo que viste, lo que sentiste y esas frases que no quieres perder.</p>
    <div class="stats">
      <div class="stat"><strong>${notes}</strong><span>notas</span></div>
      <div class="stat"><strong>${favorites}</strong><span>favoritos</span></div>
      <div class="stat"><strong>${predictions}</strong><span>predicciones</span></div>
    </div>
    <div class="filters section" role="group" aria-label="Filtrar diario">
      ${diaryFilterButton("cronologia", "Cronología")}${diaryFilterButton("favoritos", "Favoritos y frases")}${diaryFilterButton("predicciones", "Predicciones")}
    </div>
    <div class="diary-list">
      ${filtered.length ? diaryContentMarkup(filtered, filter) : diaryEmptyMarkup(filter)}
    </div>
  </div>`;
}

function diaryFilterButton(value, label) {
  return `<button class="filter-chip ${state.ui.diaryFilter === value ? "active" : ""}" data-diary-filter="${value}">${label}</button>`;
}

function diaryContentMarkup(items, filter) {
  if (filter !== "cronologia") return items.map(diaryItemMarkup).join("");
  const groups = new Map();
  for (const item of items) {
    const key = isoToDateInput(item.entry.watchedAt) || "sin-fecha";
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  return [...groups.entries()].map(([date, group]) => `
    <section class="diary-day">
      <h2>${date === "sin-fecha" ? "Fecha aproximada" : formatJournalDate(`${date}T12:00:00`)}</h2>
      ${group.map(diaryItemMarkup).join("")}
    </section>
  `).join("");
}

function diaryItemMarkup(item) {
  const mood = item.entry.mood && MOODS[item.entry.mood];
  return `<article class="diary-entry">
    <button class="diary-entry-main" data-open-show="${escapeHtml(item.show.id)}">
      <span class="diary-poster">${posterMarkup(item.show)}</span>
      <span class="diary-copy">
        <span class="diary-series">${escapeHtml(item.show.name)}</span>
        <strong>T${item.season.seasonNumber} E${item.episode.episodeNumber} · ${escapeHtml(item.episode.name)}</strong>
        <span class="diary-tags">${item.rating ? `<i>★ ${item.rating}/10</i>` : ""}${mood ? `<i>${mood.emoji} ${mood.label}</i>` : ""}${item.entry.favorite ? "<i>♥ Favorito</i>" : ""}</span>
      </span>
    </button>
    ${item.entry.note ? `<p class="diary-note">${escapeHtml(item.entry.note)}</p>` : ""}
    ${item.entry.quote ? `<blockquote>“${escapeHtml(item.entry.quote)}”</blockquote>` : ""}
    ${item.entry.prediction ? `<p class="diary-prediction"><span>Tu predicción${item.entry.predictionOutcome && item.entry.predictionOutcome !== "pending" ? ` · ${escapeHtml(PREDICTION_OUTCOMES[item.entry.predictionOutcome] || "")}` : ""}</span>${escapeHtml(item.entry.prediction)}</p>` : ""}
    <button class="text-button" data-edit-journal="${item.episode.id}" data-show-id="${escapeHtml(item.show.id)}">Editar recuerdo</button>
  </article>`;
}

function diaryEmptyMarkup(filter) {
  const copy = filter === "favoritos"
    ? "Marca episodios favoritos o guarda una frase y aparecerán aquí."
    : filter === "predicciones"
      ? "Escribe qué crees que pasará después de un episodio."
      : "Cuando marques episodios como vistos, tu historia empezará a aparecer aquí.";
  return `<div class="empty-state"><h2>Este rincón aún está vacío</h2><p>${copy}</p><button class="secondary-button" data-route-to="inicio">Volver a mis series</button></div>`;
}

function renderChooser() {
  const chooser = state.ui.chooser || defaultState.ui.chooser;
  const recommendations = getRecommendations(chooser.time, chooser.mood);
  main.innerHTML = `<div class="page">
    <p class="eyebrow">Decide menos, disfruta más</p>
    <h1>¿Qué veo ahora?</h1>
    <p class="page-intro">Solo elegimos entre tus series. Nada de tendencias ni listas ajenas.</p>
    <section class="choice-section">
      <h2>¿Cuánto tiempo tienes?</h2>
      <div class="choice-grid time-grid">
        ${chooserButton("time", "25", "25 min", chooser.time)}${chooserButton("time", "45", "45 min", chooser.time)}${chooserButton("time", "60", "1 hora", chooser.time)}${chooserButton("time", "any", "Me da igual", chooser.time)}
      </div>
    </section>
    <section class="choice-section">
      <h2>¿Qué te apetece?</h2>
      <div class="choice-grid mood-grid">
        ${Object.entries(MOODS).map(([value, mood]) => chooserButton("mood", value, `${mood.emoji} ${mood.label}`, chooser.mood)).join("")}
        ${chooserButton("mood", "sorpresa", "🎲 Sorpréndeme", chooser.mood)}
      </div>
    </section>
    <section class="section">
      <div class="row between section-heading"><h2>Te propongo</h2><button class="text-button" data-reroll>Otra elección</button></div>
      <div class="recommendations">${recommendations.length ? recommendations.map(recommendationMarkup).join("") : `<div class="empty-state"><h2>No encuentro un episodio que encaje</h2><p>Prueba con más tiempo o recupera alguna serie que tengas en pausa.</p></div>`}</div>
    </section>
  </div>`;
}

function chooserButton(kind, value, label, selected) {
  return `<button class="choice-button ${String(selected) === value ? "active" : ""}" data-chooser-${kind}="${value}">${label}</button>`;
}

function getRecommendations(timeValue, moodValue) {
  const limit = timeValue === "any" ? Infinity : Number(timeValue);
  const genreMap = {
    ligera: ["comedy", "animation", "family"],
    intensa: ["drama", "thriller", "crime", "action"],
    intrigante: ["mystery", "science-fiction", "sci-fi", "thriller", "crime"],
    emotiva: ["drama", "romance", "family"],
    divertida: ["comedy", "animation"],
    inquietante: ["horror", "thriller", "mystery", "crime"]
  };
  return state.library
    .filter(show => !["pausadas", "abandonadas", "terminadas"].includes(showStatus(show)) && show.personal?.status !== "maybe")
    .map(show => ({ show, episode: nextEpisode(show) }))
    .filter(item => item.episode)
    .map(item => {
      const runtime = Number(item.episode.runtime || 45);
      const genres = (item.show.genres || []).map(genre => String(genre).toLowerCase());
      const moodGenres = genreMap[moodValue] || [];
      const moodScore = moodValue === "sorpresa" ? Math.random() * 3 : moodGenres.reduce((score, genre) => score + (genres.some(item => item.includes(genre)) ? 3 : 0), 0);
      const timeScore = limit === Infinity ? 2 : runtime <= limit ? 5 - Math.min(4, Math.abs(limit - runtime) / 10) : -20;
      const continuityScore = progress(item.show).watched > 0 ? 2 : 0;
      return { ...item, runtime, score: moodScore + timeScore + continuityScore + Math.random() * .35, moodMatch: moodValue !== "sorpresa" && moodScore > 0 };
    })
    .filter(item => item.score > -10)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);
}

function recommendationMarkup(item, index) {
  const reason = item.moodMatch
    ? "Encaja con el ánimo que has elegido"
    : progress(item.show).watched ? "Es el siguiente paso de una historia empezada" : "Una historia nueva para este momento";
  return `<article class="recommendation ${index === 0 ? "featured" : ""}">
    <span class="recommendation-poster">${posterMarkup(item.show)}</span>
    <div class="recommendation-copy">
      <p>${index === 0 ? "MEJOR OPCIÓN" : "ALTERNATIVA"}</p>
      <h3>${escapeHtml(item.show.name)}</h3>
      <strong>T${item.episode.seasonNumber} E${item.episode.episodeNumber} · ${escapeHtml(item.episode.name)}</strong>
      <span>${item.runtime} min · ${reason}</span>
      <button class="secondary-button" data-open-show="${escapeHtml(item.show.id)}">Abrir episodio</button>
    </div>
  </article>`;
}

function renderSearch() {
  const ready = Boolean(state.settings.tmdbToken.trim());
  main.innerHTML = `<div class="page">
    <p class="eyebrow">Descubrir</p>
    <h1>Añadir serie</h1>
    <p class="page-intro">Escribe el título. Importaremos automáticamente carátula, temporadas y episodios.</p>
    <div class="status-line" style="margin:-10px 0 18px"><span class="status-dot ready"></span>${ready ? "TMDB conectado · resultados en español cuando estén disponibles" : "TVmaze activo · no necesita cuenta ni credencial"}</div>
    <div class="search-box">
      ${icon("search")}
      <input id="seriesSearch" class="search-input" type="search" placeholder="Ej. The Last of Us" autocomplete="off" enterkeyhint="search" aria-label="Buscar series">
    </div>
    <div id="searchResults" class="search-results">
      <div class="empty-state"><div class="empty-icon">${icon("search")}</div><h2>¿Qué estás viendo?</h2><p>Busca por el título de la serie.</p></div>
    </div>
  </div>`;

  const input = document.querySelector("#seriesSearch");
  if (input) window.setTimeout(() => input.focus(), 120);
}

async function runSearch(query) {
  const results = document.querySelector("#searchResults");
  if (!results) return;
  const clean = query.trim();
  latestSearch = clean;
  if (clean.length < 2) {
    results.innerHTML = `<div class="empty-state"><h2>Escribe al menos 2 letras</h2><p>Así podremos encontrar el título correcto.</p></div>`;
    return;
  }
  results.innerHTML = '<div class="loader" aria-label="Buscando"></div>';
  try {
    let useTmdb = Boolean(state.settings.tmdbToken.trim());
    let data;
    try {
      data = useTmdb
        ? await tmdb("/search/tv", { query: clean, include_adult: "false", page: 1 })
        : await tvmaze("/search/shows", { q: clean });
    } catch (primaryError) {
      if (!useTmdb) throw primaryError;
      useTmdb = false;
      data = await tvmaze("/search/shows", { q: clean });
      toast("TMDB no responde; mostrando resultados alternativos.");
    }
    if (latestSearch !== clean || !document.querySelector("#searchResults")) return;
    const items = useTmdb
      ? (data.results || []).slice(0, 12).map(show => ({
          provider: "tmdb",
          sourceId: show.id,
          name: show.name,
          firstAirDate: show.first_air_date,
          overview: show.overview || "",
          posterPath: show.poster_path || ""
        }))
      : (data || []).slice(0, 12).map(result => ({
          provider: "tvmaze",
          sourceId: result.show.id,
          name: result.show.name,
          firstAirDate: result.show.premiered,
          overview: stripMarkup(result.show.summary || ""),
          posterPath: result.show.image?.medium || result.show.image?.original || ""
        }));
    results.innerHTML = items.length
      ? items.map(searchResultMarkup).join("")
      : `<div class="empty-state"><h2>Sin resultados</h2><p>Prueba con el título original o revisa la escritura.</p></div>`;
  } catch (error) {
    results.innerHTML = `<div class="empty-state"><h2>No hemos podido buscar</h2><p>${escapeHtml(error.message)}</p><button class="secondary-button" data-route-to="ajustes">Revisar ajustes</button></div>`;
  }
}

function searchResultMarkup(show) {
  const alreadyAdded = hasSource(show.provider, show.sourceId);
  const poster = show.posterPath
    ? `<img src="${imageUrl(show.posterPath, "w185")}" alt="" loading="lazy">`
    : `<div class="result-fallback">Sin carátula</div>`;
  const overview = show.overview ? `${show.overview.slice(0, 92)}${show.overview.length > 92 ? "…" : ""}` : "Sin descripción disponible.";
  return `<article class="search-result">
    ${poster}
    <div class="result-info"><h3>${escapeHtml(show.name)}</h3><p>${yearFrom(show.firstAirDate)} · ${escapeHtml(overview)}</p></div>
    <button class="result-add" data-add-show="${show.provider}:${show.sourceId}" aria-label="${alreadyAdded ? "Ya está añadida" : `Añadir ${escapeHtml(show.name)}`}" ${alreadyAdded ? "disabled" : ""}>
      ${alreadyAdded ? icon("check") : icon("plus")}
    </button>
  </article>`;
}

async function addShow(reference) {
  const [provider, rawId] = String(reference).split(":");
  const sourceId = Number(rawId);
  if (!sourceId || !["tmdb", "tvmaze"].includes(provider)) return;
  if (hasSource(provider, sourceId)) {
    toast("Esta serie ya está en tu biblioteca.");
    return;
  }
  loadingModal("Descargando temporadas y episodios…");
  try {
    let show;
    if (provider === "tmdb") {
      const details = await tmdb(`/tv/${sourceId}`);
      const seasonRefs = (details.seasons || []).filter(season => season.season_number > 0);
      const seasonData = await Promise.all(seasonRefs.map(season => tmdb(`/tv/${sourceId}/season/${season.season_number}`)));
      show = normalizeShow(details, seasonData);
    } else {
      const details = await tvmaze(`/shows/${sourceId}`, { embed: "episodes" });
      show = normalizeTvmazeShow(details);
    }
    state.library.unshift(show);
    saveState();
    closeModal();
    toast(`${show.name} añadida a tu biblioteca.`);
    location.hash = `#serie/${show.id}`;
  } catch (error) {
    openModal(`<h2>No se ha podido añadir</h2><p>${escapeHtml(error.message)}</p><button class="secondary-button wide" data-modal-close>Cerrar</button>`);
  }
}

function normalizeShow(details, seasons, existing = null) {
  const normalizedSeasons = seasons
    .sort((a, b) => a.season_number - b.season_number)
    .map(season => ({
      seasonNumber: season.season_number,
      name: season.name,
      airDate: season.air_date,
      posterPath: season.poster_path,
      episodes: (season.episodes || []).map(episode => ({
        id: Number(episode.id),
        episodeNumber: episode.episode_number,
        name: episode.name || `Episodio ${episode.episode_number}`,
        overview: episode.overview || "",
        airDate: episode.air_date || "",
        runtime: episode.runtime || null,
        stillPath: episode.still_path || ""
      }))
    }));
  const validEpisodeIds = new Set(normalizedSeasons.flatMap(season => season.episodes.map(episode => episode.id)));
  return {
    id: existing?.id || `tmdb-${details.id}`,
    provider: "tmdb",
    sourceId: Number(details.id),
    tmdbId: Number(details.id),
    name: details.name,
    originalName: details.original_name || "",
    overview: details.overview || "",
    posterPath: details.poster_path || "",
    backdropPath: details.backdrop_path || "",
    firstAirDate: details.first_air_date || "",
    status: details.status || "",
    genres: (details.genres || []).map(genre => genre.name),
    seasons: normalizedSeasons,
    watched: (existing?.watched || []).filter(id => validEpisodeIds.has(id)),
    ratings: preserveRatings(existing, validEpisodeIds),
    journal: preserveJournal(existing, validEpisodeIds),
    seasonReflections: preserveSeasonReflections(existing, normalizedSeasons.map(season => season.seasonNumber)),
    personal: existing?.personal || { status: "pending", pausedUntil: "", pauseReason: "", startedBecause: "" },
    addedAt: existing?.addedAt || Date.now(),
    lastActivity: existing?.lastActivity || Date.now(),
    updatedAt: Date.now()
  };
}

function normalizeTvmazeShow(details, existing = null) {
  const grouped = new Map();
  for (const episode of details._embedded?.episodes || []) {
    const seasonNumber = Number(episode.season || 0);
    if (seasonNumber < 1) continue;
    if (!grouped.has(seasonNumber)) grouped.set(seasonNumber, []);
    grouped.get(seasonNumber).push({
      id: Number(episode.id),
      episodeNumber: Number(episode.number || grouped.get(seasonNumber).length + 1),
      name: episode.name || `Episodio ${episode.number || grouped.get(seasonNumber).length + 1}`,
      overview: stripMarkup(episode.summary || ""),
      airDate: episode.airdate || "",
      runtime: episode.runtime || null,
      stillPath: episode.image?.original || episode.image?.medium || ""
    });
  }
  const seasons = [...grouped.entries()]
    .sort(([a], [b]) => a - b)
    .map(([seasonNumber, episodes]) => ({
      seasonNumber,
      name: `Temporada ${seasonNumber}`,
      airDate: episodes[0]?.airDate || "",
      posterPath: "",
      episodes: episodes.sort((a, b) => a.episodeNumber - b.episodeNumber)
    }));
  const validEpisodeIds = new Set(seasons.flatMap(season => season.episodes.map(episode => episode.id)));
  return {
    id: existing?.id || `tvmaze-${details.id}`,
    provider: "tvmaze",
    sourceId: Number(details.id),
    tmdbId: null,
    name: details.name,
    originalName: details.name,
    overview: stripMarkup(details.summary || ""),
    posterPath: details.image?.original || details.image?.medium || "",
    backdropPath: details.image?.original || details.image?.medium || "",
    firstAirDate: details.premiered || "",
    status: details.status || "",
    genres: details.genres || [],
    seasons,
    watched: (existing?.watched || []).filter(id => validEpisodeIds.has(id)),
    ratings: preserveRatings(existing, validEpisodeIds),
    journal: preserveJournal(existing, validEpisodeIds),
    seasonReflections: preserveSeasonReflections(existing, seasons.map(season => season.seasonNumber)),
    personal: existing?.personal || { status: "pending", pausedUntil: "", pauseReason: "", startedBecause: "" },
    addedAt: existing?.addedAt || Date.now(),
    lastActivity: existing?.lastActivity || Date.now(),
    updatedAt: Date.now()
  };
}

function renderDetail(show) {
  const availableSeasons = show.seasons || [];
  const selected = Number(state.ui.selectedSeasons[show.id]) || availableSeasons[0]?.seasonNumber;
  const season = availableSeasons.find(item => item.seasonNumber === selected) || availableSeasons[0];
  const next = nextEpisode(show);
  const data = progress(show);
  const average = averageRating(show);
  const backdrop = imageUrl(show.backdropPath, "w780");
  main.innerHTML = `<div class="page detail-page">
    <section class="detail-hero">
      ${backdrop ? `<img class="detail-backdrop" src="${backdrop}" alt="">` : ""}
      <button class="back-button" data-go-back aria-label="Volver">${icon("back")}</button>
      <div class="detail-title">
        <p class="eyebrow">${data.watched} de ${data.total} vistos · ${data.percent}%</p>
        <h1>${escapeHtml(show.name)}</h1>
        <div class="detail-meta"><span>${yearFrom(show.firstAirDate)}</span><span>${show.seasons.length} temporada${show.seasons.length === 1 ? "" : "s"}</span>${show.genres?.[0] ? `<span>${escapeHtml(show.genres[0])}</span>` : ""}</div>
      </div>
    </section>
    <div class="detail-content">
      ${show.overview ? `<p class="overview">${escapeHtml(show.overview)}</p>` : ""}
      <button class="personal-status" data-show-status="${escapeHtml(show.id)}">
        <span><small>Tu estado</small><strong>${escapeHtml(statusLabel(show))}</strong></span>
        <span>${show.personal?.pauseReason ? escapeHtml(show.personal.pauseReason.slice(0, 48)) : show.personal?.startedBecause ? escapeHtml(show.personal.startedBecause.slice(0, 48)) : "Cambiar estado y contexto"} ›</span>
      </button>
      ${memoryCardMarkup(show)}
      <div class="detail-actions">
        <button class="primary-button" data-watch-next="${escapeHtml(show.id)}" ${next ? "" : "disabled"}>${icon("check")} ${next ? `Marcar T${next.seasonNumber} E${next.episodeNumber}` : "Serie completada"}</button>
        <button class="secondary-button" data-update-show="${escapeHtml(show.id)}" aria-label="Actualizar información">${icon("refresh")}</button>
      </div>
      <div class="row between section-heading"><h2>Episodios</h2><span class="muted" style="font-size:12px">${data.watched}/${data.total}${average ? ` · ★ ${average}` : ""}</span></div>
      ${availableSeasons.length ? `
        <div class="season-tabs" role="tablist">${availableSeasons.map(item => `<button class="season-tab ${item.seasonNumber === season.seasonNumber ? "active" : ""}" data-season="${item.seasonNumber}" data-show-id="${escapeHtml(show.id)}">Temporada ${item.seasonNumber}</button>`).join("")}</div>
        <div class="episode-list">${(season.episodes || []).map(episode => episodeMarkup(show, season, episode)).join("")}</div>
        ${seasonSummaryMarkup(show, season)}`
        : `<div class="empty-state"><h2>Sin episodios</h2><p>El catálogo todavía no tiene episodios para esta serie.</p></div>`}
      <section class="section"><button class="danger-button wide" data-delete-show="${escapeHtml(show.id)}">Eliminar de mi biblioteca</button></section>
    </div>
  </div>`;
}

function episodeMarkup(show, season, episode) {
  const watched = (show.watched || []).includes(episode.id);
  const rating = episodeRating(show, episode.id);
  const entry = journalEntry(show, episode.id);
  const hasMemory = Boolean(entry.note || entry.prediction || entry.quote || entry.favorite || entry.mood);
  const runtime = episode.runtime ? `${episode.runtime} min` : formatDate(episode.airDate);
  return `<article class="episode ${watched ? "watched" : ""}">
    <div class="episode-number">${String(episode.episodeNumber).padStart(2, "0")}</div>
    <div class="episode-info">
      <h3>${escapeHtml(episode.name)}</h3>
      <div class="episode-meta">
        <p>${escapeHtml(runtime)}</p>
        <button class="rating-pill ${rating ? "rated" : ""}" data-rate-episode="${episode.id}" data-show-id="${escapeHtml(show.id)}" aria-label="${rating ? `Cambiar nota ${rating} de 10` : "Valorar episodio"}">
          <span aria-hidden="true">★</span> ${rating ? `${rating}/10` : "Valorar"}
        </button>
        <button class="memory-pill ${hasMemory ? "saved" : ""}" data-edit-journal="${episode.id}" data-show-id="${escapeHtml(show.id)}" aria-label="${hasMemory ? "Editar recuerdo del episodio" : "Anotar episodio"}">${hasMemory ? "✦ Recuerdo" : "+ Anotar"}</button>
      </div>
    </div>
    <button class="watch-toggle" data-toggle-episode="${episode.id}" data-show-id="${escapeHtml(show.id)}" aria-label="${watched ? "Desmarcar" : "Marcar"} episodio ${episode.episodeNumber}">${icon("check")}</button>
  </article>`;
}

function memoryCardMarkup(show) {
  const context = lastWatchedContext(show);
  if (!context) return "";
  const { episode, entry } = context;
  const gap = daysSince(entry.watchedAt);
  const mood = entry.mood && MOODS[entry.mood];
  return `<aside class="memory-card">
    <div class="row between">
      <p class="eyebrow">Antes de continuar</p>
      <small>${gap === null ? "Último episodio" : gap === 0 ? "Visto hoy" : `Hace ${gap} día${gap === 1 ? "" : "s"}`}</small>
    </div>
    <h3>T${episode.seasonNumber} E${episode.episodeNumber} · ${escapeHtml(episode.name)}</h3>
    ${mood ? `<span class="memory-mood">${mood.emoji} Te resultó ${mood.label.toLowerCase()}</span>` : ""}
    ${entry.note ? `<p>${escapeHtml(entry.note)}</p>` : `<p class="muted">Añade una nota al episodio para recordar por dónde iba todo.</p>`}
    ${entry.prediction ? `<div class="prediction-box"><span>Lo que creías que pasaría${entry.predictionOutcome && entry.predictionOutcome !== "pending" ? ` · ${escapeHtml(PREDICTION_OUTCOMES[entry.predictionOutcome] || "")}` : ""}</span>${escapeHtml(entry.prediction)}</div>` : ""}
    ${entry.quote ? `<blockquote>“${escapeHtml(entry.quote)}”</blockquote>` : ""}
    <button class="text-button" data-edit-journal="${episode.id}" data-show-id="${escapeHtml(show.id)}">Editar este recuerdo</button>
  </aside>`;
}

function seasonSummaryMarkup(show, season) {
  const watched = new Set(show.watched || []);
  const seasonEpisodes = season.episodes || [];
  const watchedEpisodes = seasonEpisodes.filter(episode => watched.has(episode.id));
  const rated = seasonEpisodes
    .map(episode => ({ episode, rating: episodeRating(show, episode.id) }))
    .filter(item => item.rating);
  const average = rated.length ? (rated.reduce((sum, item) => sum + item.rating, 0) / rated.length).toFixed(1) : null;
  const best = rated.sort((a, b) => b.rating - a.rating)[0];
  const memories = seasonEpisodes.filter(episode => {
    const entry = journalEntry(show, episode.id);
    return entry.note || entry.prediction || entry.quote || entry.favorite;
  });
  const moodCounts = {};
  seasonEpisodes.forEach(episode => {
    const mood = journalEntry(show, episode.id).mood;
    if (mood) moodCounts[mood] = (moodCounts[mood] || 0) + 1;
  });
  const topMoodKey = Object.entries(moodCounts).sort((a, b) => b[1] - a[1])[0]?.[0];
  const topMood = topMoodKey && MOODS[topMoodKey];
  const reflection = show.seasonReflections?.[season.seasonNumber]?.text || "";
  return `<section class="season-summary">
    <p class="eyebrow">Resumen personal</p>
    <div class="row between"><h2>Temporada ${season.seasonNumber}</h2><span>${watchedEpisodes.length}/${seasonEpisodes.length}</span></div>
    <div class="summary-metrics">
      <div><strong>${average || "—"}</strong><small>nota media</small></div>
      <div><strong>${memories.length}</strong><small>recuerdos</small></div>
      <div><strong>${topMood ? topMood.emoji : "—"}</strong><small>${topMood ? topMood.label : "sin ánimo"}</small></div>
    </div>
    ${best ? `<p class="summary-best"><span>Mejor valorado</span><strong>${escapeHtml(best.episode.name)} · ${best.rating}/10</strong></p>` : ""}
    ${reflection ? `<p class="season-reflection">${escapeHtml(reflection)}</p>` : ""}
    <button class="secondary-button wide" data-season-reflection="${season.seasonNumber}" data-show-id="${escapeHtml(show.id)}">${reflection ? "Editar balance de temporada" : "Escribir balance de temporada"}</button>
  </section>`;
}

function openRatingModal(showId, episodeId) {
  const show = getShow(showId);
  const episode = show && allEpisodes(show).find(item => item.id === Number(episodeId));
  if (!show || !episode) return;
  const current = episodeRating(show, episode.id);
  openModal(`
    <p class="eyebrow">Tu valoración</p>
    <h2>${escapeHtml(episode.name)}</h2>
    <p>Elige una nota del 1 al 10. Podrás cambiarla cuando quieras.</p>
    <div class="rating-grid" role="group" aria-label="Puntuación del episodio">
      ${Array.from({ length: 10 }, (_, index) => index + 1).map(score => `
        <button class="rating-option ${current === score ? "active" : ""}" data-rating-score="${score}" data-show-id="${escapeHtml(show.id)}" data-episode-id="${episode.id}" aria-label="Puntuar con ${score}">${score}</button>
      `).join("")}
    </div>
    ${current ? `<button class="text-button wide" data-clear-rating data-show-id="${escapeHtml(show.id)}" data-episode-id="${episode.id}">Quitar valoración</button>` : ""}
    <button class="secondary-button wide" style="margin-top:8px" data-modal-close>Cerrar</button>
  `);
}

function setEpisodeRating(showId, episodeId, score) {
  const show = getShow(showId);
  const value = Number(score);
  if (!show || !Number.isInteger(value) || value < 1 || value > 10) return;
  show.ratings = { ...(show.ratings || {}), [Number(episodeId)]: value };
  show.lastActivity = Date.now();
  saveState();
  closeModal();
  render();
  toast(`Valoración guardada: ${value}/10.`);
}

function clearEpisodeRating(showId, episodeId) {
  const show = getShow(showId);
  if (!show?.ratings) return;
  delete show.ratings[Number(episodeId)];
  saveState();
  closeModal();
  render();
  toast("Valoración eliminada.");
}

function openJournalModal(showId, episodeId) {
  const show = getShow(showId);
  const episode = show && episodeContext(show, episodeId);
  if (!show || !episode) return;
  const entry = journalEntry(show, episode.id);
  const watched = (show.watched || []).includes(episode.id);
  const watchedDate = isoToDateInput(entry.watchedAt) || new Date().toISOString().slice(0, 10);
  openModal(`
    <form id="journalForm" data-show-id="${escapeHtml(show.id)}" data-episode-id="${episode.id}">
      <p class="eyebrow">Recuerdo privado</p>
      <h2>T${episode.seasonNumber} E${episode.episodeNumber} · ${escapeHtml(episode.name)}</h2>
      <div class="journal-check-row">
        <label class="check-card"><input type="checkbox" name="watched" ${watched ? "checked" : ""}><span>✓</span> Episodio visto</label>
        <label><span class="field-label">Fecha</span><input class="field-input compact" type="date" name="watchedDate" value="${watchedDate}"></label>
      </div>
      <fieldset class="mood-fieldset">
        <legend>¿Qué sensación te dejó?</legend>
        <input type="hidden" name="mood" value="${escapeHtml(entry.mood || "")}">
        <div class="mood-grid">${Object.entries(MOODS).map(([value, mood]) => `<button type="button" class="mood-button ${entry.mood === value ? "active" : ""}" data-journal-mood="${value}">${mood.emoji}<span>${mood.label}</span></button>`).join("")}</div>
      </fieldset>
      <label class="field-label" for="journalNote">Tu impresión en una frase</label>
      <textarea class="field-textarea" id="journalNote" name="note" maxlength="500" placeholder="Qué te sorprendió, qué cambió o qué quieres recordar…">${escapeHtml(entry.note || "")}</textarea>
      <label class="field-label" for="journalPrediction">¿Qué crees que pasará después?</label>
      <textarea class="field-textarea small" id="journalPrediction" name="prediction" maxlength="350" placeholder="Tu teoría, aunque luego resulte completamente equivocada…">${escapeHtml(entry.prediction || "")}</textarea>
      <label class="field-label" for="predictionOutcome">Cuando vuelvas: ¿qué ocurrió con tu predicción?</label>
      <select class="field-input journal-select" id="predictionOutcome" name="predictionOutcome">
        ${Object.entries(PREDICTION_OUTCOMES).map(([value, label]) => `<option value="${value}" ${(entry.predictionOutcome || "pending") === value ? "selected" : ""}>${label}</option>`).join("")}
      </select>
      <label class="field-label" for="journalQuote">Frase o momento</label>
      <textarea class="field-textarea small" id="journalQuote" name="quote" maxlength="350" placeholder="Una frase, una escena o un detalle que se te quedó dentro…">${escapeHtml(entry.quote || "")}</textarea>
      <label class="favorite-check"><input type="checkbox" name="favorite" ${entry.favorite ? "checked" : ""}><span>♥</span> Guardar entre mis episodios favoritos</label>
      <div class="modal-actions">
        <button type="button" class="secondary-button" data-modal-close>Cancelar</button>
        <button type="submit" class="primary-button">Guardar recuerdo</button>
      </div>
    </form>
  `);
}

function saveJournalForm(form) {
  const show = getShow(form.dataset.showId);
  const episodeId = Number(form.dataset.episodeId);
  if (!show || !episodeContext(show, episodeId)) return;
  const watched = form.querySelector('[name="watched"]').checked;
  const watchedDate = form.querySelector('[name="watchedDate"]').value;
  const current = journalEntry(show, episodeId);
  const entry = {
    ...current,
    mood: form.querySelector('[name="mood"]').value,
    note: form.querySelector('[name="note"]').value.trim(),
    prediction: form.querySelector('[name="prediction"]').value.trim(),
    predictionOutcome: form.querySelector('[name="predictionOutcome"]').value,
    quote: form.querySelector('[name="quote"]').value.trim(),
    favorite: form.querySelector('[name="favorite"]').checked,
    watchedAt: watched ? `${watchedDate || new Date().toISOString().slice(0, 10)}T12:00:00.000Z` : "",
    approximateDate: false,
    updatedAt: new Date().toISOString()
  };
  show.journal = { ...(show.journal || {}), [episodeId]: entry };
  const watchedSet = new Set(show.watched || []);
  if (watched) watchedSet.add(episodeId);
  else watchedSet.delete(episodeId);
  show.watched = [...watchedSet];
  if (watched && ["pending", "maybe"].includes(show.personal?.status)) show.personal.status = "watching";
  show.lastActivity = Date.now();
  saveState();
  closeModal();
  render();
  toast("Recuerdo guardado en tu diario.");
}

function openStatusModal(showId) {
  const show = getShow(showId);
  if (!show) return;
  const personal = show.personal || {};
  openModal(`
    <form id="statusForm" data-show-id="${escapeHtml(show.id)}">
      <p class="eyebrow">Tu relación con la serie</p>
      <h2>${escapeHtml(show.name)}</h2>
      <input type="hidden" name="status" value="${escapeHtml(personal.status || "pending")}">
      <div class="status-choice-grid">
        ${Object.entries(PERSONAL_STATUSES).map(([value, label]) => `<button type="button" class="status-choice ${personal.status === value ? "active" : ""}" data-personal-status="${value}">${label}</button>`).join("")}
      </div>
      <label class="field-label" for="pausedUntil">Pausar hasta una fecha (opcional)</label>
      <input class="field-input" id="pausedUntil" name="pausedUntil" type="date" value="${escapeHtml(personal.pausedUntil || "")}">
      <label class="field-label" for="pauseReason">Motivo o recordatorio</label>
      <textarea class="field-textarea small" id="pauseReason" name="pauseReason" maxlength="300" placeholder="Por qué la pausaste, abandonaste o quizá quieras volver…">${escapeHtml(personal.pauseReason || "")}</textarea>
      <label class="field-label" for="startedBecause">¿Por qué empezaste esta serie?</label>
      <textarea class="field-textarea small" id="startedBecause" name="startedBecause" maxlength="300" placeholder="Quién te la recomendó o qué te llamó la atención…">${escapeHtml(personal.startedBecause || "")}</textarea>
      <div class="modal-actions">
        <button type="button" class="secondary-button" data-modal-close>Cancelar</button>
        <button type="submit" class="primary-button">Guardar estado</button>
      </div>
    </form>
  `);
}

function saveStatusForm(form) {
  const show = getShow(form.dataset.showId);
  if (!show) return;
  show.personal = {
    ...(show.personal || {}),
    status: form.querySelector('[name="status"]').value,
    pausedUntil: form.querySelector('[name="pausedUntil"]').value,
    pauseReason: form.querySelector('[name="pauseReason"]').value.trim(),
    startedBecause: form.querySelector('[name="startedBecause"]').value.trim()
  };
  show.lastActivity = Date.now();
  saveState();
  closeModal();
  render();
  toast("Estado personal actualizado.");
}

function openSeasonReflectionModal(showId, seasonNumber) {
  const show = getShow(showId);
  const season = show?.seasons?.find(item => item.seasonNumber === Number(seasonNumber));
  if (!show || !season) return;
  const reflection = show.seasonReflections?.[season.seasonNumber]?.text || "";
  openModal(`
    <form id="seasonReflectionForm" data-show-id="${escapeHtml(show.id)}" data-season-number="${season.seasonNumber}">
      <p class="eyebrow">Cerrar el capítulo</p>
      <h2>${escapeHtml(show.name)} · Temporada ${season.seasonNumber}</h2>
      <p>Escribe el recuerdo que quieres conservar de esta temporada. No tiene que parecer una reseña.</p>
      <label class="field-label" for="seasonReflection">Tu balance personal</label>
      <textarea class="field-textarea tall" id="seasonReflection" name="reflection" maxlength="1000" placeholder="Cómo empezó, qué acabó importándote y qué esperas recordar dentro de un año…">${escapeHtml(reflection)}</textarea>
      <div class="modal-actions">
        <button type="button" class="secondary-button" data-modal-close>Cancelar</button>
        <button type="submit" class="primary-button">Guardar balance</button>
      </div>
    </form>
  `);
}

function saveSeasonReflection(form) {
  const show = getShow(form.dataset.showId);
  const seasonNumber = Number(form.dataset.seasonNumber);
  if (!show || !seasonNumber) return;
  show.seasonReflections = {
    ...(show.seasonReflections || {}),
    [seasonNumber]: { text: form.querySelector('[name="reflection"]').value.trim(), updatedAt: new Date().toISOString() }
  };
  saveState();
  closeModal();
  render();
  toast("Balance de temporada guardado.");
}

function toggleEpisode(showId, episodeId, forceWatched = null) {
  const show = getShow(showId);
  if (!show) return;
  const watched = new Set(show.watched || []);
  const isWatched = watched.has(Number(episodeId));
  const shouldWatch = forceWatched === null ? !isWatched : forceWatched;
  if (shouldWatch) watched.add(Number(episodeId));
  else watched.delete(Number(episodeId));
  show.watched = [...watched];
  show.journal = show.journal || {};
  const currentEntry = journalEntry(show, episodeId);
  show.journal[Number(episodeId)] = {
    ...currentEntry,
    watchedAt: shouldWatch ? currentEntry.watchedAt || new Date().toISOString() : "",
    approximateDate: false,
    updatedAt: new Date().toISOString()
  };
  if (shouldWatch && ["pending", "maybe"].includes(show.personal?.status)) show.personal.status = "watching";
  show.lastActivity = Date.now();
  saveState();
  render();
  if (shouldWatch && forceWatched === null) openJournalModal(showId, episodeId);
  else toast(shouldWatch ? "Episodio marcado como visto." : "Episodio desmarcado.");
}

function watchNext(showId) {
  const show = getShow(showId);
  const episode = show && nextEpisode(show);
  if (!episode) return;
  toggleEpisode(showId, episode.id, true);
}

async function updateShow(showId) {
  const existing = getShow(showId);
  const provider = existing ? showProvider(existing) : "";
  if (!existing || provider === "demo") {
    toast("La serie de ejemplo no se conecta con el catálogo.");
    return;
  }
  loadingModal("Buscando episodios nuevos…");
  try {
    let updated;
    if (provider === "tvmaze") {
      const details = await tvmaze(`/shows/${showSourceId(existing)}`, { embed: "episodes" });
      updated = normalizeTvmazeShow(details, existing);
    } else {
      const details = await tmdb(`/tv/${showSourceId(existing)}`);
      const refs = (details.seasons || []).filter(season => season.season_number > 0);
      const seasons = await Promise.all(refs.map(season => tmdb(`/tv/${showSourceId(existing)}/season/${season.season_number}`)));
      updated = normalizeShow(details, seasons, existing);
    }
    state.library[state.library.indexOf(existing)] = updated;
    saveState();
    closeModal();
    render();
    toast("Serie actualizada.");
  } catch (error) {
    openModal(`<h2>No se ha podido actualizar</h2><p>${escapeHtml(error.message)}</p><button class="secondary-button wide" data-modal-close>Cerrar</button>`);
  }
}

function renderSettings() {
  const ready = Boolean(state.settings.tmdbToken.trim());
  main.innerHTML = `<div class="page">
    <p class="eyebrow">Preferencias</p>
    <h1>Ajustes</h1>
    <p class="page-intro">Configura el catálogo y protege tu progreso.</p>

    <section class="settings-card">
      <div class="settings-card-header"><h2>Catálogo de series</h2><p>TVmaze funciona sin cuenta. TMDB es opcional y mejora las traducciones y carátulas disponibles.</p></div>
      <div class="settings-body">
        <label class="field-label" for="tmdbToken">Token de TMDB (opcional)</label>
        <div class="token-row">
          <input class="field-input" id="tmdbToken" type="password" value="${escapeHtml(state.settings.tmdbToken)}" placeholder="Pega aquí tu credencial" autocomplete="off" spellcheck="false">
          <button class="small-button" id="saveToken">Guardar</button>
        </div>
        <div class="status-line"><span class="status-dot ready"></span>${ready ? "TMDB conectado" : "TVmaze activo sin credencial"}</div>
        <p class="helper" style="margin:13px 0 0">Puedes obtenerla gratis en <a href="https://www.themoviedb.org/settings/api" target="_blank" rel="noopener" style="color:var(--accent-2)">Ajustes de API de TMDB</a>.</p>
      </div>
    </section>

    <section class="settings-card">
      <div class="settings-card-header"><h2>Tus datos</h2><p>La copia incluye biblioteca, progreso, notas, frases, predicciones y valoraciones.</p></div>
      <div>
        <button class="settings-action" data-export><svg viewBox="0 0 24 24"><path d="M12 3v12m0 0 4-4m-4 4-4-4M5 21h14"/></svg><span>Exportar copia de seguridad</span><small>JSON</small></button>
        <button class="settings-action" data-import><svg viewBox="0 0 24 24"><path d="M12 15V3m0 0 4 4m-4-4L8 7M5 21h14"/></svg><span>Importar copia</span></button>
        <button class="settings-action" data-load-demo><svg viewBox="0 0 24 24"><path d="M8 5v14l11-7Z"/></svg><span>Añadir serie de ejemplo</span></button>
      </div>
    </section>

    <section class="settings-card">
      <div class="settings-card-header"><h2>Aplicación</h2><p>Siguiente · versión 2.0 · diario privado</p></div>
      <button class="settings-action danger" data-clear-data><svg viewBox="0 0 24 24"><path d="M4 7h16M9 7V4h6v3m3 0-1 14H7L6 7m4 4v6m4-6v6"/></svg><span>Borrar todos mis datos</span></button>
    </section>

    <p class="attribution">Datos alternativos proporcionados por <a href="https://www.tvmaze.com" target="_blank" rel="noopener">TVmaze</a>. Este producto utiliza la API de TMDB, pero no está respaldado ni certificado por TMDB. Los metadatos e imágenes pertenecen a sus respectivos titulares.</p>
  </div>`;
}

async function saveToken() {
  const input = document.querySelector("#tmdbToken");
  const value = input?.value.trim() || "";
  if (!value) {
    state.settings.tmdbToken = "";
    saveState();
    renderSettings();
    toast("Credencial eliminada.");
    return;
  }

  const oldValue = state.settings.tmdbToken;
  state.settings.tmdbToken = value;
  const button = document.querySelector("#saveToken");
  if (button) { button.textContent = "Probando"; button.disabled = true; }
  try {
    await tmdb("/configuration", {});
    saveState();
    renderSettings();
    toast("TMDB conectado correctamente.");
  } catch (error) {
    state.settings.tmdbToken = oldValue;
    if (button) { button.textContent = "Guardar"; button.disabled = false; }
    toast(error.message, 3800);
  }
}

function exportBackup() {
  const payload = { ...state, exportedAt: new Date().toISOString(), app: "Siguiente" };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  const date = new Date().toISOString().slice(0, 10);
  link.href = url;
  link.download = `siguiente-copia-${date}.json`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
  toast("Copia de seguridad preparada.");
}

async function importBackup(file) {
  try {
    const parsed = JSON.parse(await file.text());
    if (parsed.version !== 1 || !Array.isArray(parsed.library) || typeof parsed.settings !== "object") {
      throw new Error("El archivo no es una copia válida de Siguiente.");
    }
    confirmModal({
      title: "Importar copia",
      message: `Se sustituirán los datos actuales por ${parsed.library.length} serie${parsed.library.length === 1 ? "" : "s"}.`,
      confirmText: "Importar",
      onConfirm: () => {
        state = normalizeState({
          ...structuredClone(defaultState),
          ...parsed,
          settings: { ...defaultState.settings, ...parsed.settings },
          ui: { ...defaultState.ui, ...parsed.ui }
        });
        saveState();
        render();
        toast("Copia importada correctamente.");
      }
    });
  } catch (error) {
    toast(error.message, 4000);
  } finally {
    importInput.value = "";
  }
}

function createDemoShow() {
  const episodes = [
    ["El umbral", "Una señal inesperada lo cambia todo."],
    ["Interferencias", "El equipo sigue una pista imposible."],
    ["Punto ciego", "Los secretos empiezan a salir a la luz."],
    ["La distancia", "Una decisión pone en peligro la misión."],
    ["Horizonte", "El verdadero objetivo queda al descubierto."],
    ["Después", "Nada vuelve a ser como antes."]
  ];
  return {
    id: "demo-horizonte-cero",
    tmdbId: -1,
    name: "Horizonte Cero",
    originalName: "Horizonte Cero",
    overview: "Una serie ficticia incluida para probar el seguimiento antes de conectar un catálogo. Marca episodios, cambia de temporada y explora el funcionamiento de la aplicación.",
    posterPath: "",
    backdropPath: "",
    firstAirDate: "2025-09-14",
    status: "Returning Series",
    genres: ["Ciencia ficción"],
    seasons: [1, 2].map(seasonNumber => ({
      seasonNumber,
      name: `Temporada ${seasonNumber}`,
      airDate: seasonNumber === 1 ? "2025-09-14" : "2026-09-14",
      posterPath: "",
      episodes: episodes.map(([name, overview], index) => ({
        id: -(seasonNumber * 100 + index + 1),
        episodeNumber: index + 1,
        name: seasonNumber === 1 ? name : `${name} II`,
        overview,
        airDate: `${seasonNumber === 1 ? 2025 : 2026}-${String(9 + Math.floor(index / 4)).padStart(2, "0")}-${String(14 + (index % 4) * 7).padStart(2, "0")}`,
        runtime: 48 + (index % 3),
        stillPath: ""
      }))
    })),
    watched: [-101, -102],
    ratings: { "-101": 8, "-102": 9 },
    journal: {
      "-101": { mood: "intrigante", note: "La señal parece una invitación, pero también una advertencia.", prediction: "Alguien del equipo ya conocía la señal.", quote: "Todo horizonte esconde otra frontera.", favorite: true, watchedAt: new Date(Date.now() - 86400000 * 4).toISOString(), updatedAt: new Date().toISOString() },
      "-102": { mood: "inquietante", note: "Las interferencias parecen responder cuando ellos hablan.", prediction: "La siguiente pista estará dentro de la base.", quote: "", favorite: false, watchedAt: new Date(Date.now() - 86400000 * 2).toISOString(), updatedAt: new Date().toISOString() }
    },
    personal: { status: "watching", pausedUntil: "", pauseReason: "", startedBecause: "Me apetecía una historia breve de ciencia ficción." },
    seasonReflections: {},
    addedAt: Date.now(),
    lastActivity: Date.now(),
    updatedAt: Date.now()
  };
}

function loadDemo() {
  const existing = getShow("demo-horizonte-cero");
  if (existing) {
    location.hash = `#serie/${existing.id}`;
    return;
  }
  const demo = createDemoShow();
  state.library.unshift(demo);
  saveState();
  toast("Serie de ejemplo añadida.");
  location.hash = `#serie/${demo.id}`;
}

function deleteShow(showId) {
  const show = getShow(showId);
  if (!show) return;
  confirmModal({
    title: `Eliminar ${show.name}`,
    message: "También se borrará el progreso de sus episodios. Esta acción no afecta a los catálogos externos.",
    confirmText: "Eliminar",
    danger: true,
    onConfirm: () => {
      state.library = state.library.filter(item => item.id !== show.id);
      delete state.ui.selectedSeasons[show.id];
      saveState();
      location.hash = "#inicio";
      toast("Serie eliminada.");
    }
  });
}

function clearData() {
  confirmModal({
    title: "Borrar todos los datos",
    message: "Se eliminarán tu biblioteca, progreso y credencial de este dispositivo. No se puede deshacer.",
    confirmText: "Borrar todo",
    danger: true,
    onConfirm: () => {
      state = structuredClone(defaultState);
      saveState();
      location.hash = "#inicio";
      render();
      toast("Datos eliminados.");
    }
  });
}

document.addEventListener("click", event => {
  const target = event.target.closest("button, [data-open-show], [data-route-to]");
  if (!target) return;

  if (target.dataset.modalClose !== undefined) closeModal();
  else if (target.dataset.routeTo) location.hash = `#${target.dataset.routeTo}`;
  else if (target.dataset.openShow) location.hash = `#serie/${target.dataset.openShow}`;
  else if (target.dataset.filter) { state.ui.filter = target.dataset.filter; saveState(); renderHome(); }
  else if (target.dataset.diaryFilter) { state.ui.diaryFilter = target.dataset.diaryFilter; saveState(); renderDiary(); }
  else if (target.dataset.chooserTime) { state.ui.chooser.time = target.dataset.chooserTime; saveState(); renderChooser(); }
  else if (target.dataset.chooserMood) { state.ui.chooser.mood = target.dataset.chooserMood; saveState(); renderChooser(); }
  else if (target.dataset.reroll !== undefined) renderChooser();
  else if (target.dataset.addShow) addShow(target.dataset.addShow);
  else if (target.dataset.watchNext) watchNext(target.dataset.watchNext);
  else if (target.dataset.toggleEpisode) toggleEpisode(target.dataset.showId, target.dataset.toggleEpisode);
  else if (target.dataset.rateEpisode) openRatingModal(target.dataset.showId, target.dataset.rateEpisode);
  else if (target.dataset.ratingScore) setEpisodeRating(target.dataset.showId, target.dataset.episodeId, target.dataset.ratingScore);
  else if (target.dataset.clearRating !== undefined) clearEpisodeRating(target.dataset.showId, target.dataset.episodeId);
  else if (target.dataset.editJournal) openJournalModal(target.dataset.showId, target.dataset.editJournal);
  else if (target.dataset.journalMood) {
    const form = target.closest("form");
    form.querySelector('[name="mood"]').value = target.dataset.journalMood;
    form.querySelectorAll("[data-journal-mood]").forEach(button => button.classList.toggle("active", button === target));
  }
  else if (target.dataset.showStatus) openStatusModal(target.dataset.showStatus);
  else if (target.dataset.personalStatus) {
    const form = target.closest("form");
    form.querySelector('[name="status"]').value = target.dataset.personalStatus;
    form.querySelectorAll("[data-personal-status]").forEach(button => button.classList.toggle("active", button === target));
    if (target.dataset.personalStatus === "paused" && !form.querySelector('[name="pausedUntil"]').value) {
      const date = new Date(Date.now() + 86400000 * 14);
      form.querySelector('[name="pausedUntil"]').value = date.toISOString().slice(0, 10);
    }
  }
  else if (target.dataset.seasonReflection) openSeasonReflectionModal(target.dataset.showId, target.dataset.seasonReflection);
  else if (target.dataset.season) {
    state.ui.selectedSeasons[target.dataset.showId] = Number(target.dataset.season);
    saveState();
    render();
  }
  else if (target.dataset.updateShow) updateShow(target.dataset.updateShow);
  else if (target.dataset.deleteShow) deleteShow(target.dataset.deleteShow);
  else if (target.dataset.goBack !== undefined) location.hash = "#inicio";
  else if (target.id === "saveToken") saveToken();
  else if (target.dataset.export !== undefined) exportBackup();
  else if (target.dataset.import !== undefined) importInput.click();
  else if (target.dataset.loadDemo !== undefined) loadDemo();
  else if (target.dataset.clearData !== undefined) clearData();
});

document.addEventListener("submit", event => {
  event.preventDefault();
  if (event.target.id === "journalForm") saveJournalForm(event.target);
  else if (event.target.id === "statusForm") saveStatusForm(event.target);
  else if (event.target.id === "seasonReflectionForm") saveSeasonReflection(event.target);
});

document.addEventListener("keydown", event => {
  if (event.key === "Enter" && event.target.matches("[data-open-show]")) {
    location.hash = `#serie/${event.target.dataset.openShow}`;
  }
});

document.addEventListener("input", event => {
  if (!event.target.matches("#seriesSearch")) return;
  window.clearTimeout(searchTimer);
  const query = event.target.value;
  searchTimer = window.setTimeout(() => runSearch(query), 400);
});

document.querySelector("#profileButton").addEventListener("click", () => { location.hash = "#ajustes"; });
modalLayer.addEventListener("click", event => { if (event.target === modalLayer) closeModal(); });
importInput.addEventListener("change", () => { if (importInput.files?.[0]) importBackup(importInput.files[0]); });
window.addEventListener("hashchange", render);

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => navigator.serviceWorker.register("./sw.js").catch(() => {}));
}

if (!location.hash) history.replaceState(null, "", "#inicio");
render();
