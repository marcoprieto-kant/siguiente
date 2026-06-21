"use strict";

const STORAGE_KEY = "siguiente-data-v1";
const TMDB_API = "https://api.themoviedb.org/3";
const TMDB_IMAGE = "https://image.tmdb.org/t/p";
const TVMAZE_API = "https://api.tvmaze.com";

const defaultState = {
  version: 1,
  settings: { tmdbToken: "", onboardingSeen: false },
  library: [],
  ui: { filter: "todas", selectedSeasons: {} }
};

let state = loadState();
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

function progress(show) {
  const total = allEpisodes(show).length;
  const watched = new Set(show.watched || []).size;
  return { total, watched: Math.min(watched, total), percent: total ? Math.round((watched / total) * 100) : 0 };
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
  if (data.watched > 0) return "viendo";
  return "pendientes";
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
  document.querySelectorAll(".nav-item").forEach(item => {
    item.classList.toggle("active", item.dataset.route === route);
  });
  document.querySelector(".bottom-nav").hidden = route === "serie";
  document.querySelector(".topbar").hidden = route === "serie";
}

function render() {
  const { route, id } = currentRoute();
  updateNavigation(route);
  if (route === "buscar") renderSearch();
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
    .filter(show => nextEpisode(show))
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
    <section class="section">
      <div class="row between section-heading"><h2>Mis series</h2><button class="text-button" data-route-to="buscar">Añadir</button></div>
      <div class="filters" role="group" aria-label="Filtrar series">
        ${filterButton("todas", "Todas")}${filterButton("viendo", "Viendo")}${filterButton("pendientes", "Pendientes")}${filterButton("terminadas", "Terminadas")}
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
  return `<article class="hero-card">
    ${backdrop ? `<img class="hero-backdrop" src="${backdrop}" alt="" aria-hidden="true">` : ""}
    <div class="hero-kicker">CONTINUAR VIENDO</div>
    <h2>${escapeHtml(show.name)}</h2>
    <p class="episode-label">T${episode.seasonNumber} · E${episode.episodeNumber} — ${escapeHtml(episode.name || "Sin título")}</p>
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
  const label = next ? `Siguiente: T${next.seasonNumber} E${next.episodeNumber}` : "Serie completada";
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
      <div class="detail-actions">
        <button class="primary-button" data-watch-next="${escapeHtml(show.id)}" ${next ? "" : "disabled"}>${icon("check")} ${next ? `Marcar T${next.seasonNumber} E${next.episodeNumber}` : "Serie completada"}</button>
        <button class="secondary-button" data-update-show="${escapeHtml(show.id)}" aria-label="Actualizar información">${icon("refresh")}</button>
      </div>
      <div class="row between section-heading"><h2>Episodios</h2><span class="muted" style="font-size:12px">${data.watched}/${data.total}</span></div>
      ${availableSeasons.length ? `
        <div class="season-tabs" role="tablist">${availableSeasons.map(item => `<button class="season-tab ${item.seasonNumber === season.seasonNumber ? "active" : ""}" data-season="${item.seasonNumber}" data-show-id="${escapeHtml(show.id)}">Temporada ${item.seasonNumber}</button>`).join("")}</div>
        <div class="episode-list">${(season.episodes || []).map(episode => episodeMarkup(show, season, episode)).join("")}</div>`
        : `<div class="empty-state"><h2>Sin episodios</h2><p>El catálogo todavía no tiene episodios para esta serie.</p></div>`}
      <section class="section"><button class="danger-button wide" data-delete-show="${escapeHtml(show.id)}">Eliminar de mi biblioteca</button></section>
    </div>
  </div>`;
}

function episodeMarkup(show, season, episode) {
  const watched = (show.watched || []).includes(episode.id);
  const runtime = episode.runtime ? `${episode.runtime} min` : formatDate(episode.airDate);
  return `<article class="episode ${watched ? "watched" : ""}">
    <div class="episode-number">${String(episode.episodeNumber).padStart(2, "0")}</div>
    <div class="episode-info"><h3>${escapeHtml(episode.name)}</h3><p>${escapeHtml(runtime)}</p></div>
    <button class="watch-toggle" data-toggle-episode="${episode.id}" data-show-id="${escapeHtml(show.id)}" aria-label="${watched ? "Desmarcar" : "Marcar"} episodio ${episode.episodeNumber}">${icon("check")}</button>
  </article>`;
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
  show.lastActivity = Date.now();
  saveState();
  render();
  toast(shouldWatch ? "Episodio marcado como visto." : "Episodio desmarcado.");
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
      <div class="settings-card-header"><h2>Tus datos</h2><p>La copia incluye tu biblioteca, episodios vistos y configuración.</p></div>
      <div>
        <button class="settings-action" data-export><svg viewBox="0 0 24 24"><path d="M12 3v12m0 0 4-4m-4 4-4-4M5 21h14"/></svg><span>Exportar copia de seguridad</span><small>JSON</small></button>
        <button class="settings-action" data-import><svg viewBox="0 0 24 24"><path d="M12 15V3m0 0 4 4m-4-4L8 7M5 21h14"/></svg><span>Importar copia</span></button>
        <button class="settings-action" data-load-demo><svg viewBox="0 0 24 24"><path d="M8 5v14l11-7Z"/></svg><span>Añadir serie de ejemplo</span></button>
      </div>
    </section>

    <section class="settings-card">
      <div class="settings-card-header"><h2>Aplicación</h2><p>Siguiente · versión 1.0</p></div>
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
        state = {
          ...structuredClone(defaultState),
          ...parsed,
          settings: { ...defaultState.settings, ...parsed.settings },
          ui: { ...defaultState.ui, ...parsed.ui }
        };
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
  else if (target.dataset.addShow) addShow(target.dataset.addShow);
  else if (target.dataset.watchNext) watchNext(target.dataset.watchNext);
  else if (target.dataset.toggleEpisode) toggleEpisode(target.dataset.showId, target.dataset.toggleEpisode);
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
