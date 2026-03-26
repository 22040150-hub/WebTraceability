// ====== CONFIG DE BÚSQUEDA POR RANGO ======
// === Throttle de re-render de la tabla de rango (anti-flicker) ===
let rangeRenderScheduled = false;
let lastRangeRender = 0;
const RANGE_RENDER_MIN_MS = 800; // ajusta 500–1200ms según preferencia

function queueRangeRender(){
  const now = (typeof performance !== 'undefined' ? performance.now() : Date.now());
  if (rangeRenderScheduled) return;
  const delay = Math.max(0, RANGE_RENDER_MIN_MS - (now - lastRangeRender));
  rangeRenderScheduled = true;
  setTimeout(() => {
    rangeRenderScheduled = false;
    lastRangeRender = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    try { renderRangePage(); } catch(_) {}
  }, delay);
}
// === Fin throttle ===
const RANGE_MODE = 'complete'; // 'complete' | 'fast' | 'mixed'
const FAST_TIMEOUT_MS = 55_000;

// Chunks adaptativos según duración del rango
function calcStepMinutes(startISO, endISO) {
  const hours = (new Date(endISO) - new Date(startISO)) / (1000*60*60);
  if (hours <= 1)  return 10;   // rangos pequeños -> chunks más finos
  if (hours <= 6)  return 20;
  if (hours <= 24) return 30;
  return 60;                    // rangos muy grandes -> chunks amplios
}

// Concurrencia adaptativa
function calcConcurrency(hours) {
  if (hours <= 1)  return 6;
  if (hours <= 6)  return 5;
  if (hours <= 24) return 4;
  return 4;
}


// =====================
// Progreso global (minibar junto a "All:")
// =====================
let rangeChunksTotal = 0;
let rangeChunksDone  = 0;
let rangeProgressActive = false;
let rangeProgressTickId = null; // intervalo de refresco cada 5s
let rangeProgressNode = null; // <- memoizamos el nodo para reusarlo



// Referencias (se crean/inyectan dinámicamente dentro del header de rango)
function showProgress(){
  const wrap = document.getElementById('range-progress-wrap');
  if (wrap){ wrap.classList.remove('hidden','is-error','is-done'); }
}
function hideProgress(){
  const wrap = document.getElementById('range-progress-wrap');
  if (wrap){ wrap.classList.add('hidden'); wrap.classList.remove('is-error','is-done'); }
}
function markProgressDone(){
  const wrap = document.getElementById('range-progress-wrap');
  if (wrap){ wrap.classList.add('is-done'); }
}
function markProgressError(){
  const wrap = document.getElementById('range-progress-wrap');
  if (wrap){ wrap.classList.add('is-error'); }
}
function setProgress(done, total){
  const raw = total ? (done / total) * 100 : 0;
  const pct = Math.max(0, Math.min(100, Math.floor(raw))); // clamp 0..100
  const bar = document.getElementById('range-progress-bar');
  const txt = document.getElementById('range-progress-pct');
  if (bar) bar.style.width = pct + '%';
  // si es 0, no mostramos texto
  if (txt) txt.textContent = (pct > 0 ? (pct + '%') : '');
}



// Crea (o reutiliza) la mini barra y la devuelve para insertarla junto a "All:"
function buildInlineProgress(){
  // Si ya tenemos un nodo, lo reusamos (aunque no esté en el DOM)
  if (rangeProgressNode) {
    // Asegura que el % actual esté pintado
    const pctNow = (rangeChunksTotal ? Math.floor((rangeChunksDone / rangeChunksTotal) * 100) : 0);
    const bar = rangeProgressNode.querySelector('#range-progress-bar');
    const txt = rangeProgressNode.querySelector('#range-progress-pct');
    if (bar) bar.style.width = (pctNow > 0 ? pctNow : 0) + '%';
    if (txt) txt.textContent = (pctNow > 0 ? (pctNow + '%') : '');
    return rangeProgressNode;
  }

  // Crear el nodo solo una vez
  const wrap = document.createElement('div');
  wrap.id = 'range-progress-wrap';
  wrap.className = 'range-progress-wrap';

  const track = document.createElement('div');
  track.className = 'range-progress-track';

  const bar = document.createElement('div');
  bar.id = 'range-progress-bar';
  track.appendChild(bar);

  const pct = document.createElement('div');
  pct.id = 'range-progress-pct';

  // Precarga con el valor real para evitar “barra vacía” al insertar
  const pctNow = (rangeChunksTotal ? Math.floor((rangeChunksDone / rangeChunksTotal) * 100) : 0);
  bar.style.width = (pctNow > 0 ? pctNow : 0) + '%';
  pct.textContent = (pctNow > 0 ? (pctNow + '%') : '');

  wrap.append(track, pct);
  rangeProgressNode = wrap; // memoriza el nodo
  return wrap;
}





// Referencias de la barra de progreso



// ======================
// Inicialización Flatpickr para fechas/horas
// ======================
document.addEventListener("DOMContentLoaded", function() {
    flatpickr("#start-datetime", {
        enableTime: true,
        dateFormat: "Y-m-d H:i",
        time_24hr: true
    });
    flatpickr("#end-datetime", {
        enableTime: true,
        dateFormat: "Y-m-d H:i",
        time_24hr: true
    });
});

// ======================
document.addEventListener('DOMContentLoaded', function () {
    // -------------------------
    // DOM Elements (con guardas)
    // -------------------------
    const searchInput = document.getElementById('search-input');
    const searchButton = document.getElementById('search-button');
    const toggleRangeBtn = document.getElementById('toggle-range-panel');
    const rangePanel = document.querySelector('.input-group2');
    const resultsSection = document.getElementById('results-section');
    const resultsContainer = document.getElementById('results-container');
    const errorContainer = document.getElementById('error-container');
    const errorMessage = document.getElementById('error-message');
    const tryAgainButton = document.getElementById('try-again-button');
    const loader = document.getElementById('loader');
    const exportJsonButton = document.getElementById('export-json');
    const printResultsButton = document.getElementById('print-results');
    const useSampleDataToggle = document.getElementById('use-sample-data');
    const searchRangeButton = document.getElementById('search-range-button');
    const backToRangeBtnContainer = document.getElementById('back-to-range');
    const backToRangeBtn = backToRangeBtnContainer?.querySelector('.btn-back');
    
    
    // --- Range results DOM ---
    const rangeResultsSection = document.getElementById('range-results-section');
    const rangeResultsContainer = document.getElementById('range-results-container');
    const closeRangeBtn = document.getElementById('close-range-results');

    // Part Information Elements
    const partJsn = document.getElementById('part-jsn');
    const partGok = document.getElementById('part-gok');
    const partCategory = document.getElementById('part-category');
    const partDescription = document.getElementById('part-description');
    const partZpl = document.getElementById('part-zpl');
    const partTimestamp = document.getElementById('part-timestamp');

    // Station Information Elements
    const stationGroup = document.getElementById('station-group');
    const stationName = document.getElementById('station-name');
    const stationId = document.getElementById('station-id');
    const prevStations = document.getElementById('prev-stations');
    const expectedMarriages = document.getElementById('expected-marriages');

    // Process and Marriage Containers
    const processTimeline = document.getElementById('process-timeline');
    const marriageContainer = document.getElementById('marriage-container');

    // State
    let currentTraceabilityData = null;
    let resizeTimeout = null;
    let rangeResultsData = [];
    window.rangeResultsData = [];
    let currentPage = 1;
    let itemsPerPage = parseInt(localStorage.getItem('itemsPerPage') || '15', 10);
    let lastRangeHumanText = '';


    // NEW: current filter for range results
    let currentRangeFilter = 'all'; // 'all'|'success'|'failed'|'unknown'

    // -------------------------
    // Event listeners (solo si existen los elementos)
    // -------------------------
    if (toggleRangeBtn && rangePanel) {
    toggleRangeBtn.addEventListener('click', () => {
        rangePanel.classList.toggle('hidden');
        // Opcional: enfocar el primer campo al mostrar
        if (!rangePanel.classList.contains('hidden')) {
        document.getElementById('start-datetime')?.focus();
        }
    });
    }




    if (backToRangeBtn) {
        backToRangeBtn.addEventListener('click', () => {
            resultsContainer.classList.add('hidden'); 
            rangeResultsSection.classList.remove('hidden'); 
            backToRangeBtnContainer.classList.add('hidden'); 
            window.scrollTo({ top: 0, behavior: 'smooth' });

            // 🔹 Guardar estado en historial
            history.pushState({ view: "range", page: currentPage }, "", `?view=range&page=${currentPage}`);
        });
    }

    if (closeRangeBtn) {
        closeRangeBtn.addEventListener('click', () => {
            if (rangeResultsSection) rangeResultsSection.classList.add('hidden');
            if (resultsContainer) resultsContainer.classList.remove('hidden');
        });
    }
    if (searchButton) searchButton.addEventListener('click', performSearch);
    if (searchInput) {
        searchInput.addEventListener('keypress', function (e) {
            if (e.key === 'Enter') performSearch();
        });
    }
    if (tryAgainButton) tryAgainButton.addEventListener('click', resetSearch);
    if (exportJsonButton) exportJsonButton.addEventListener('click', exportJson);
    if (printResultsButton) printResultsButton.addEventListener('click', printResults);

    if (useSampleDataToggle) {
        useSampleDataToggle.addEventListener('change', function () {
            localStorage.setItem('useSampleData', this.checked);
        });
        if (localStorage.getItem('useSampleData') !== null) {
            useSampleDataToggle.checked = localStorage.getItem('useSampleData') === 'true';
        }
    }

    if (searchRangeButton) {
        searchRangeButton.addEventListener('click', handleSearchByRange);
    }

    if (searchInput) searchInput.focus();

    // -------------------------
    // Handlers
    // -------------------------
    function performSearch() {
        const searchValue = searchInput ? searchInput.value.trim() : '';
        const searchTypeEl = document.querySelector('input[name="search-type"]:checked');
        const searchType = searchTypeEl ? searchTypeEl.value : 'jsn';

        if (!searchValue) {
           Swal.fire({
  icon: 'warning',
  title: 'Incomplete search',
  text: 'Please enter a JSN or GOK code to search.',
  confirmButtonText: 'OK',
  confirmButtonColor: '#1a2a3a',
  showCancelButton: false,
  showDenyButton: false,
  customClass: { actions: 'swal-actions-low', actions: 'swal-actions-deeper', htmlContainer: 'swal-html-gap', actions: 'swal-actions-deeper', htmlContainer: 'swal-html-gap' }   // << empuja el OK hacia abajo
});


            return;
        }

        if (resultsSection) resultsSection.classList.remove('hidden');
        if (resultsContainer) resultsContainer.classList.add('hidden');
        if (errorContainer) errorContainer.classList.add('hidden');
        if (loader) loader.classList.remove('hidden');
        if (resultsSection) resultsSection.scrollIntoView({ behavior: 'smooth' });

        fetchTraceabilityData(searchValue, searchType)
            .then(data => {
                console.log('🔍 API Response for JSN/GOK search:', data);
                if (loader) loader.classList.add('hidden');
                if (resultsContainer) resultsContainer.classList.remove('hidden');
                currentTraceabilityData = data;
                populateTraceabilityData(data);
                setTimeout(initializeAfterDataLoad, 500);

                // 🔹 Guardar estado en historial
                history.pushState({ view: "detail", jsn: data.part?.jsn }, "", `?view=detail&jsn=${data.part?.jsn}`);
            })
            .catch(error => {
                if (loader) loader.classList.add('hidden');
                if (errorContainer) errorContainer.classList.remove('hidden');
                if (errorMessage) errorMessage.textContent = error.message;
            });
    }

        async function handleSearchByRange() {
  const startEl = document.getElementById('start-datetime');
  const endEl   = document.getElementById('end-datetime');
  const startInput = startEl ? startEl.value : '';
  const endInput   = endEl ? endEl.value   : '';

  if (!startInput || !endInput) {
    Swal.fire({
  icon: 'warning',
  title: 'Incomplete dates',
  text: 'Please select both the start date/time and the end date/time.',
  confirmButtonText: 'OK',
  confirmButtonColor: '#1a2a3a',
  showCancelButton: false,
  showDenyButton: false,
  customClass: { actions: 'swal-actions-low' }
});


    return;
  }

  const startUTC = new Date(startInput).toISOString();
  const endUTC   = new Date(endInput).toISOString();
  

// Guardar el texto "humano" del rango para usarlo en el título
lastRangeHumanText = humanizeRangeEs(startInput, endInput);

  // UI inicial
  if (resultsSection) resultsSection.classList.remove('hidden');
  if (resultsContainer) resultsContainer.classList.add('hidden');
  if (errorContainer) errorContainer.classList.add('hidden');
  if (loader) loader.classList.remove('hidden');
  if (rangeResultsSection) rangeResultsSection.classList.add('hidden');

  // === Timeout opcional según modo ===
  let ac = null;
  let timeoutId = null;

  const hours = (new Date(endUTC) - new Date(startUTC)) / (1000*60*60);
  const stepMinutes = calcStepMinutes(startUTC, endUTC);
  const concurrency = calcConcurrency(hours);

  const enableTimeout = (RANGE_MODE === 'fast' || RANGE_MODE === 'mixed');
  if (enableTimeout) {
    ac = new AbortController();
    timeoutId = setTimeout(() => {
      // En 'mixed', si ya hay buen progreso, no abortamos
      if (RANGE_MODE === 'mixed') {
        const progressed = rangeChunksDone >= Math.max(4, Math.ceil(rangeChunksTotal * 0.15));
        if (progressed) return; // deja seguir sin abortar
      }
      ac.abort('Timed out');
    }, FAST_TIMEOUT_MS);
  } else {
    ac = new AbortController(); // se usa para “Cancelar” manual si implementas un botón
  }

  try {
    // === Progreso: prepara y muestra en 0% ===
    rangeProgressActive = true;
    rangeChunksTotal = Math.max(1, Math.ceil(((new Date(endUTC) - new Date(startUTC)) / (1000*60)) / stepMinutes));
    rangeChunksDone  = 0;
    showProgress();

    // Refresco periódico del % cada 5s (aunque no llegue nuevo chunk)
// Refresco periódico del % cada 5s (aunque no llegue nuevo chunk)
if (rangeProgressTickId) clearInterval(rangeProgressTickId);
rangeProgressTickId = setInterval(() => {
  // Usar el valor actual acumulado, no reiniciar en 0
  setProgress(rangeChunksDone, rangeChunksTotal);
  updateRangeBadges();
}, 2000);



    const stream = await fetchRangeInChunks({
      startUTC,
      endUTC,
      stepMinutes,
      concurrency,
      signal: ac.signal
    });

    let firstBatch = true;
    for await (const batch of stream) {
      // avanzar progreso por chunk completado
      rangeChunksDone = Math.min(rangeChunksDone + 1, rangeChunksTotal);
setProgress(rangeChunksDone, rangeChunksTotal);
updateRangeBadges();


      if (!Array.isArray(batch) || batch.length === 0) continue;

      if (firstBatch) {
        if (loader) loader.classList.add('hidden');
        rangeResultsData = batch.slice();
        window.rangeResultsData = rangeResultsData;
        renderRangeResults(rangeResultsData);
        updateRangeBadges();
        if (rangeResultsSection) {
          rangeResultsSection.classList.remove('hidden');
          rangeResultsSection.scrollIntoView({ behavior: 'smooth' });
        }
        history.replaceState({ view: "range", page: 1 }, "", `?view=range&page=1`);
        firstBatch = false;
      } else {
        const beforeLen = rangeResultsData.length;
        rangeResultsData = mergeUniqueRange(rangeResultsData, batch);
          window.rangeResultsData = rangeResultsData;
        if (rangeResultsData.length !== beforeLen) {
          updateRangeBadges();
        queueRangeRender();
        }
      }
    }

    if (rangeResultsData.length === 0) {
      throw new Error('No records found.');
    }

    // Completo -> 100%
    setProgress(rangeChunksTotal, rangeChunksTotal);
    markProgressDone();
    updateRangeBadges();

    // Flush final estable
    try { renderRangePage(); } catch(_) {}


  } catch (error) {
    if (loader) loader.classList.add('hidden');
    if (resultsContainer) resultsContainer.classList.add('hidden');
    if (errorContainer) errorContainer.classList.remove('hidden');
    if (errorMessage) errorMessage.textContent = (error?.name === 'AbortError')
      ? 'Search stopped due to timeout (fast mode).'
      : (error?.message || 'Unknown error');
    markProgressError();
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
    rangeProgressActive = false; // ya terminó (éxito o error)
    if (rangeProgressTickId) {
    clearInterval(rangeProgressTickId);
    rangeProgressTickId = null;
    }

  }
}



    // -------------------------
    // 🔹 NUEVO: Manejo del botón Atrás
    // -------------------------
    window.addEventListener("popstate", (event) => {
        const state = event.state;

        if (!state) {
            if (resultsSection) resultsSection.classList.add("hidden");
            if (rangeResultsSection) rangeResultsSection.classList.add("hidden");
            return;
        }

        if (state.view === "range") {
            if (resultsContainer) resultsContainer.classList.add("hidden");
            if (rangeResultsSection) rangeResultsSection.classList.remove("hidden");
            currentPage = state.page || 1;
            renderRangePage();
        }

        if (state.view === "detail") {
            if (rangeResultsSection) rangeResultsSection.classList.add("hidden");
            if (resultsContainer) resultsContainer.classList.remove("hidden");
            // opcional: fetchTraceabilityData(state.jsn, "jsn").then(populateTraceabilityData);
        }
    });




    
    // -------------------------
    // Fetching (simulado si está en modo sample)
    // -------------------------
    function fetchTraceabilityData(code, type) {
        const useSampleData = useSampleDataToggle ? useSampleDataToggle.checked : true;

        if (useSampleData) {
            return new Promise((resolve, reject) => {
                setTimeout(() => {
                    if (code && code.length > 0) {
                        resolve(getSampleData(code));
                    } else {
                        reject(new Error('No part found with the provided ' + type.toUpperCase() + ' code.'));
                    }
                }, 700);
            });
        } else {
            return fetch(`/api/traceability?code=${encodeURIComponent(code)}`)
                .then(response => {
                    if (!response.ok) {
                        if (response.status === 404) throw new Error('No part found with the provided ' + type.toUpperCase() + ' code.');
                        throw new Error('An error occurred while fetching data.');
                    }
                    return response.json();
                })
                .catch(error => {
                    if (error.name === 'TypeError' && error.message.includes('Failed to fetch')) {
                        throw new Error('Could not connect to the server. Enable the "Use sample data" option.');
                    }
                    throw error;
                });
        }
    }

    // -------------------------
    // Populate UI (incluye ZPL ver más/ver menos)
    // -------------------------
    function populateTraceabilityData(data) {
        if (!data || !data.part) {
            showError('Invalid data received.');
            return;
        }

        // Part info
        if (partJsn) partJsn.textContent = data.part.jsn || '-';
        if (partGok) partGok.textContent = data.part.gok || '-';
        if (partCategory) partCategory.textContent = (data.catid && data.catid.jsn_catid) || '-';
        if (partDescription) partDescription.textContent = (data.catid && data.catid.description) || '-';
        if (partZpl) partZpl.textContent = data.part.zpl || '-';

        // ZPL preview + toggles
        const zplPreview = document.getElementById('part-zpl-preview');
        const zplContent = document.getElementById('part-zpl');
        const toggleZpl = document.getElementById('toggle-zpl'); // Show more
        const toggleZplCollapse = document.getElementById('toggle-zpl-collapse'); // Show less
        const zplPreviewWrapper = document.getElementById('zpl-preview-wrapper');

        // Aseguramos estado inicial
        if (zplContent) zplContent.classList.add('hidden');
        if (toggleZplCollapse) toggleZplCollapse.classList.add('hidden');
        if (toggleZpl) toggleZpl.classList.remove('hidden');
        if (zplPreviewWrapper) zplPreviewWrapper.classList.remove('hidden');

        if (data.part.zpl) {
            const zplText = String(data.part.zpl).trim();
            const preview = zplText.length > 21 ? zplText.slice(0, 21) + '...' : zplText;

            if (zplPreview) zplPreview.textContent = preview;
            if (zplContent) zplContent.textContent = zplText;

            if (toggleZpl && toggleZplCollapse && zplPreviewWrapper && zplContent) {
                // reasignamos para evitar múltiples handlers
                toggleZpl.onclick = function (e) {
                    e.preventDefault();
                    zplContent.classList.remove('hidden');
                    toggleZplCollapse.classList.remove('hidden');
                    toggleZpl.classList.add('hidden');
                    zplPreviewWrapper.classList.add('hidden');
                };

                toggleZplCollapse.onclick = function (e) {
                    e.preventDefault();
                    zplContent.classList.add('hidden');
                    toggleZplCollapse.classList.add('hidden');
                    toggleZpl.classList.remove('hidden');
                    zplPreviewWrapper.classList.remove('hidden');
                };
            }
        } else {
            if (zplPreview) zplPreview.textContent = '-';
            if (zplContent) zplContent.textContent = '';
            if (toggleZpl) toggleZpl.classList.add('hidden');
            if (toggleZplCollapse) toggleZplCollapse.classList.add('hidden');
        }

        // Timestamp
        if (partTimestamp) partTimestamp.textContent = formatDateTime(data.part.timestamp) || '-';

        // Station info
        if (stationGroup) stationGroup.textContent = (data.station_group && `${data.station_group.group_name} (ID: ${data.station_group.group_id})`) || '-';
        if (stationName) stationName.textContent = (data.station && data.station.station_name) || '-';
        if (stationId) stationId.textContent = (data.station && data.station.station_id) || '-';
        if (prevStations) prevStations.textContent = (data.station && data.station.prev_stations ? data.station.prev_stations.join(', ') : '-') ;
        if (expectedMarriages) expectedMarriages.textContent = (data.station && data.station.expected_marriage_count) || '-';

        // Process & marriage
        populateProcessTimeline(data.process);
        populateMarriageInfo(data.marriage);
    }

    // -------------------------
    // Process timeline
    // -------------------------
    function populateProcessTimeline(processData) {
        if (!processTimeline) return;
        processTimeline.innerHTML = '';

        if (!processData || (Array.isArray(processData) && processData.length === 0)) {
            processTimeline.innerHTML = `
                <div class="empty-state">
                    <i class="fas fa-info-circle"></i>
                    <p>No process data available</p>
                </div>
            `;
            return;
        }

        const processes = Array.isArray(processData) ? processData : [processData];
        const collapsed = collapseProcessesByStation(processes);

        collapsed.forEach(proc => {
            const classNameEnhanced = getStatusClassEnhanced(proc.result_status, proc);
            const statusClass = (classNameEnhanced || 'status-warning').replace('status-','');

            let formattedResultData = '';
            if (proc.result_data) {
                const lines = proc.result_data.includes('\n') ? proc.result_data.split('\n') : proc.result_data.split(';');
                formattedResultData = lines.map(line => {
                    const parts = line.trim().split(':');
                    const lastPart = parts[parts.length - 1];
                    const isWarning = lastPart !== '10000';
                    return isWarning ? `<div class="warning-line">${line.trim()}</div>` : `<div>${line.trim()}</div>`;
                }).join('');
            }

            const processItem = document.createElement('div');
            processItem.className = `process-item ${statusClass}`;

            const processContent = document.createElement('div');
            processContent.className = 'process-content';

            processContent.innerHTML = `
                <div class="process-header">
                    <div class="header-left">
                        <div class="process-station">${proc.station_name} (ID: ${proc.station_id})</div>
                        <div class="process-details">
                            Status: ${getStatusTextEnhanced(proc.result_status, proc)}
                            ${proc.container_serial ? `<br>Container: ${proc.container_serial}` : ''}
                            ${proc.execute_function ? `<br>Function: ${proc.execute_function}` : ''}
                            ${typeof proc.bypass_enable !== 'undefined' ? `<br>Bypass: ${proc.bypass_enable === 1 ? 'Enabled' : 'Disabled'}` : ''}
                        </div>
                    </div>
                    <div class="header-right">
                        <div class="process-time">${formatDateTime(proc.timestamp)}</div>
                    </div>
                </div>
                ${formattedResultData ? `<div class="process-data hidden">${formattedResultData}</div>` : ''}
            `;

            processItem.appendChild(processContent);
            processTimeline.appendChild(processItem);

            const dataSection = processContent.querySelector('.process-data');
            if (dataSection) {
                processItem.addEventListener('click', () => {
                    const isHidden = dataSection.classList.toggle('hidden');
                    processItem.classList.toggle('open', !isHidden);
                });
            }
        });
    }

    // -------------------------
    // Marriage info
    // -------------------------
    function populateMarriageInfo(marriageData) {
        if (!marriageContainer) return;
        marriageContainer.innerHTML = '';

        if (!marriageData || (Array.isArray(marriageData) && marriageData.length === 0)) {
            marriageContainer.innerHTML = `
                <div class="empty-state">
                    <i class="fas fa-info-circle"></i>
                    <p>No marriage data available</p>
                </div>
            `;
            return;
        }

        const marriages = Array.isArray(marriageData) ? marriageData : [marriageData];
        marriages.sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));

        marriages.forEach(marriage => {
            const marriageItem = document.createElement('div');
            marriageItem.className = 'marriage-item';

            const currentJsn = partJsn ? partJsn.textContent : '';
            const isLead = marriage.lead_jsn === currentJsn;
            const displayJsn = isLead ? marriage.jsn : marriage.lead_jsn;

            marriageItem.innerHTML = `
                <div class="marriage-icon">
                    <i class="fas ${isLead ? 'fa-arrow-down' : 'fa-arrow-up'}"></i>
                </div>
                <div class="marriage-details">
                    <div class="marriage-jsn">${displayJsn}</div>
                    <div class="marriage-time">${formatDateTime(marriage.timestamp)}</div>
                </div>
            `;

            marriageContainer.appendChild(marriageItem);
        });
    }

    // -------------------------
    // Nuevas funciones para mostrar tarjetas de rango
    // -------------------------
function renderRangeResults(dataArray) {
    if (!rangeResultsContainer) return;

    // Guardar datos completos para paginación
    rangeResultsData = [...dataArray];

    window.rangeResultsData = rangeResultsData;

    // Ordenar por fecha ascendente
    rangeResultsData.sort((a, b) => {
        const ta = (a.part && a.part.timestamp) ? new Date(a.part.timestamp) : new Date(0);
        const tb = (b.part && b.part.timestamp) ? new Date(b.part.timestamp) : new Date(0);
        return ta - tb;
    });

    currentPage = 1;
    renderRangePage();
}


// === Speed helpers: chunked fetch with limited concurrency and incremental yielding ===
async function* fetchRangeInChunks({ startUTC, endUTC, stepMinutes = 30, concurrency = 4, signal }) {
  const start = new Date(startUTC).getTime();
  const end   = new Date(endUTC).getTime();
  const step  = stepMinutes * 60 * 1000;

  const intervals = [];
  for (let t = start; t < end; t += step) {
    const a = new Date(t).toISOString();
    const b = new Date(Math.min(t + step, end)).toISOString();
    intervals.push([a, b]);
  }

  let idx = 0;
  const inFlight = new Set();
  const resultsQueue = [];

  async function runOne(i) {
    const [a, b] = intervals[i];
    const url = `/api/traceability/searchByDateRange?start=${encodeURIComponent(a)}&end=${encodeURIComponent(b)}`;
    const res = await fetch(url, { signal });
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data) ? data : (data ? [data] : []);
  }

  while (idx < intervals.length && !(signal && signal.aborted)) {
    while (inFlight.size < concurrency && idx < intervals.length) {
      const myIdx = idx++;
      const p = runOne(myIdx)
        .then(batch => { resultsQueue.push(batch); })
        .catch(() => { resultsQueue.push([]); })
        .finally(() => inFlight.delete(p));
      inFlight.add(p);
    }
    if (inFlight.size > 0) {
      await Promise.race(inFlight);
    }
    while (resultsQueue.length) {
      yield resultsQueue.shift();
    }
  }

  while (inFlight.size) {
    await Promise.race(inFlight);
    while (resultsQueue.length) {
      yield resultsQueue.shift();
    }
  }
}

// Merge unique by part.id or part.jsn, keep chronological order
function mergeUniqueRange(prev, next) {
  const getKey = it => (it && it.part && (it.part.id ?? it.part.jsn)) ?? null;
  const seen = new Set(prev.map(getKey));
  const out = prev.slice();
  for (const it of next) {
    const key = getKey(it);
    if (!seen.has(key)) {
      seen.add(key);
      out.push(it);
    }
  }
  out.sort((a,b) => {
    const ta = (a.part && a.part.timestamp) ? new Date(a.part.timestamp) : new Date(0);
    const tb = (b.part && b.part.timestamp) ? new Date(b.part.timestamp) : new Date(0);
    return ta - tb;
  });
  return out;
}


function computeRangeStatusCounts(dataArray) {
    const counts = { success: 0, failed: 0, unknown: 0 };
    if (!Array.isArray(dataArray)) return counts;

    dataArray.forEach(item => {
        try {
            const latest = getLatestStatusFromData(item);
            const text = (latest && latest.text) ? latest.text.toLowerCase() : 'unknown';
            if (text.includes('success')) counts.success++;
            else if (text.includes('failed') || text.includes('fail') || text.includes('error')) counts.failed++;
            else counts.unknown++;
        } catch (e) {
            counts.unknown++;
        }
    });

    return counts;
}


// =======================================================
// Live update of stats badges (Total/Success/Failed/Unknown)
// =======================================================
function updateRangeBadges(){
  try {
    const data = Array.isArray(window.rangeResultsData) ? window.rangeResultsData : [];
    const counts = computeRangeStatusCounts(data);
    const total  = data.length;

    const setTxt = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.textContent = String(val);
    };

    setTxt('badge-total-count',   total);
    setTxt('badge-success-count', counts.success);
    setTxt('badge-failed-count',  counts.failed);
    setTxt('badge-unknown-count', counts.unknown);
  } catch(e) { /* no-op */ }
}

// -------------------------
// NEW: filter helper
// -------------------------
function passesRangeFilter(item) {
    if (currentRangeFilter === 'all') return true;
    const latest = getLatestStatusFromData(item);
    const txt = (latest && latest.text) ? latest.text.toLowerCase() : 'unknown';
    if (currentRangeFilter === 'success') return txt.includes('success');
    if (currentRangeFilter === 'failed') return txt.includes('failed') || txt.includes('error') || txt.includes('fail');
    if (currentRangeFilter === 'unknown') return !txt.includes('success') && !txt.includes('failed') && !txt.includes('error');
    return true;
}

function renderRangePage() {
    history.pushState(
      { view: "range", page: currentPage }, 
      "", 
      `?view=range&page=${currentPage}`
    );

    if (!rangeResultsContainer) return;
    rangeResultsContainer.innerHTML = '';

    // --- HEADER ROW (title a la izquierda, controles + filtros a la derecha) ---
    const headerRow = document.createElement('div');
    headerRow.className = 'range-header-row';
    headerRow.style.display = 'flex';
    headerRow.style.justifyContent = 'space-between';
    headerRow.style.alignItems = 'center';
    headerRow.style.gap = '12px';
    headerRow.style.marginBottom = '12px';

    // Título
    const titleDiv = document.createElement('div');
    titleDiv.className = 'range-title';
    // Tomar el texto ya generado bajo el buscador, si existe
    const hintEl = document.getElementById('range-length-hint');
    let humanText = '';
    if (hintEl && hintEl.textContent) {
      humanText = hintEl.textContent.replace(/^.*?:\s*/,'').trim();
    }
    titleDiv.innerHTML = `<h1>Selected Time Range${lastRangeHumanText ? `: ${lastRangeHumanText}` : ''}</h1>`;


    // Controles wrapper (items per page + badges)
    const controlsWrapper = document.createElement('div');
    controlsWrapper.style.display = 'flex';
    controlsWrapper.style.alignItems = 'center';
    controlsWrapper.style.gap = '12px';
    // (Items per page moved to .table-controls)


    // --- Badges ---
    const counts = computeRangeStatusCounts(rangeResultsData);
    const totalCount = rangeResultsData.length;

    const statsBar = document.createElement('div');
    statsBar.style.display = 'flex';
    statsBar.style.gap = '10px';
    statsBar.style.alignItems = 'center';

    const badgeStyleBase = 'padding:6px 10px; border-radius:12px; font-weight:600; font-size:0.9rem; cursor:pointer; user-select:none;';

    function makeBadge(html, style, filterKey) {
        const b = document.createElement('div');
        b.innerHTML = html;
        b.setAttribute('style', badgeStyleBase + style);
        b.addEventListener('click',()=>{
            currentRangeFilter = (currentRangeFilter===filterKey?'all':filterKey);
            currentPage=1;
            renderRangePage();
        });
        return b;
    }

    const allBadge = makeBadge(`<i class="fas fa-list"></i> Total: <span id="badge-total-count">${totalCount}</span>`,
                               'background:rgba(52,152,219,0.08);color:#2980b9;', 'all');
    const successBadge = makeBadge(`<i class="fas fa-check-circle"></i> Success: <span id="badge-success-count">${counts.success}</span>`,
                               'background:rgba(46,204,113,0.12);color:#2ecc71;', 'success');
    const failedBadge = makeBadge(`<i class="fas fa-times-circle"></i> Failed: <span id="badge-failed-count">${counts.failed}</span>`,
                               'background:rgba(231,76,60,0.08);color:#e74c3c;', 'failed');
    const unknownBadge = makeBadge(`<i class="fas fa-question-circle"></i> Unknown: <span id="badge-unknown-count">${counts.unknown}</span>`,
                               'background:rgba(241,196,15,0.08);color:#f1c40f;', 'unknown');

    const prog = buildInlineProgress();
    statsBar.append(prog, allBadge, successBadge, failedBadge, unknownBadge);
            // ✅ Ahora sí, ya está en el DOM — actualizamos al valor real
    setProgress(rangeChunksDone, rangeChunksTotal);
    updateRangeBadges();


    // Ensamblar controles
    controlsWrapper.append(statsBar);
    headerRow.append(titleDiv, controlsWrapper);
    
rangeResultsContainer.appendChild(headerRow);

// --- TABLA ---
    const startIndex = (currentPage - 1) * itemsPerPage;
    const endIndex = startIndex + itemsPerPage;

    const filtered = Array.isArray(rangeResultsData) ? rangeResultsData.filter(passesRangeFilter) : [];
    const pageItems = filtered.slice(startIndex, endIndex);

    const table = document.createElement('table');
    // justo después de: const table = document.createElement('table');
    table.className = 'range-results-table';

    // agrega esto PARA FIJAR ANCHOS EXACTOS
    const colgroup = document.createElement('colgroup');
    colgroup.innerHTML = `
    <col style="width: 24%;">   <!-- JSN -->
    <col style="width: 3%;">    <!-- ID (compacto, pegado a Station) -->
    <col style="width: 20%;">   <!-- Station -->
    <col style="width: 2%;">   <!-- Status -->
    <col style="width: 20%;">   <!-- Date/Time -->
    `;
    table.appendChild(colgroup);

    table.className = 'range-results-table';


    const thead = document.createElement('thead');
    thead.innerHTML = `
        <tr>
            <th>JSN</th>
            <th>ID</th>
            <th>Station</th>
            <th>Status</th>
            <th></th>
        </tr>
    `;
    table.appendChild(thead);


        
// ⬇️ Add "Items per page" selector inside the last <th> (Date/Time), aligned to the right
(function(){
  const lastTh = thead.querySelector('th:last-child');
  if (lastTh) {
    lastTh.style.display = 'flex';
    lastTh.style.justifyContent = 'space-between';
    lastTh.style.alignItems = 'center';
    const rightWrap = document.createElement('span');
    rightWrap.style.marginLeft = 'auto';
    rightWrap.style.display = 'flex';
    rightWrap.style.alignItems = 'center';
    rightWrap.style.gap = '6px';

    const labelIPP = document.createElement('label');
    labelIPP.setAttribute('for','items-per-page-select');
    labelIPP.textContent = '';
    labelIPP.style.fontSize = '0.9rem';
    labelIPP.style.margin = '0';

    const selectIPP = document.createElement('select');
    selectIPP.id = 'items-per-page-select';
    selectIPP.style.padding = '4px';
    selectIPP.style.borderRadius = '6px';
    selectIPP.style.border = '1px solid rgba(0,0,0,0.08)';

    [10,15,20,25,50,100].forEach(n => {
      const opt = document.createElement('option');
      opt.value = n; opt.textContent = n;
      if (n === itemsPerPage) opt.selected = true;
      selectIPP.appendChild(opt);
    });

    selectIPP.addEventListener('change', e => {
      itemsPerPage = parseInt(e.target.value, 10) || 15;
      localStorage.setItem('itemsPerPage', itemsPerPage);
      currentPage = 1;
      renderRangePage();
    });

    rightWrap.appendChild(labelIPP);
    rightWrap.appendChild(selectIPP);
    // Wrap the "Date/Time" text into a span to keep left alignment
    const dtSpan = document.createElement('span');
    dtSpan.textContent = '';

    // If the lastTh already contains text nodes, replace them with dtSpan
    lastTh.innerHTML = '';
    lastTh.appendChild(dtSpan);
    lastTh.appendChild(rightWrap);
  }
})();
// 1) Crear <tbody> vacío una sola vez
    const tbody = document.createElement('tbody');

    // 2) Preparar un DocumentFragment (memoria, aún no toca el DOM)
    const frag = document.createDocumentFragment();

    // 3) Construir todas las filas en memoria SIN usar innerHTML
    for (let i = 0; i < pageItems.length; i++) {
    const item = pageItems[i];

    // --- (tus extracciones habituales) ---
    const jsn = item?.part?.jsn ?? 'N/A';
    const station = item?.station?.station_name ?? 'Unknown';
    const idVal =
        (item?.station_id != null) ? item.station_id :
        (item?.station?.station_id != null) ? item.station.station_id :
        (item?.part?.id != null) ? item.part.id : '-';

    const latestStatus = getLatestStatusFromData(item);
    const ts = item?.part?.timestamp ? formatDateTime(item.part.timestamp) : '-';
    const statusText = latestStatus?.text ?? 'Unknown';
    const statusClass = latestStatus?.className ?? '';

    // --- Crear la fila y celdas como nodos (más rápido y seguro que innerHTML) ---
    const row = document.createElement('tr');
    row.dataset.idx = String(i); // para event delegation

    const tdJsn = document.createElement('td');
    tdJsn.className = 'range-jsn';
    tdJsn.textContent = jsn;

    const tdId = document.createElement('td');
    tdId.className = 'range-id';
    tdId.textContent = String(idVal);

    const tdStation = document.createElement('td');
    tdStation.className = 'range-station';
    tdStation.textContent = station;

    const tdStatus = document.createElement('td');
    tdStatus.className = 'range-status-cell';
    const statusBadge = document.createElement('span');
    statusBadge.className = `status-badge ${statusClass}`;
    statusBadge.textContent = statusText;
    tdStatus.appendChild(statusBadge);

    const tdTs = document.createElement('td');
    tdTs.className = 'range-datetime-cell';
    tdTs.textContent = ts;

    // Armar la fila
    row.appendChild(tdJsn);
    row.appendChild(tdId);
    row.appendChild(tdStation);
    row.appendChild(tdStatus);
    row.appendChild(tdTs);

    // Añadir fila al fragmento (en memoria)
    frag.appendChild(row);
    }

    // 4) Un solo append de TODO el fragmento al tbody
    tbody.appendChild(frag);

    // 5) Un solo append del tbody a la tabla
    table.appendChild(tbody);

    // 6) Delegación de eventos: un listener para todo el tbody
    tbody.addEventListener('click', (ev) => {
    const tr = ev.target.closest('tr');
    if (!tr) return;
    const idx = Number(tr.dataset.idx);
    // Usamos pageItems[idx] porque el handler está en el mismo scope
    const clickedItem = pageItems[idx];
    if (!clickedItem) return;

    currentTraceabilityData = clickedItem;
    if (rangeResultsSection) rangeResultsSection.classList.add('hidden');
    if (resultsContainer) resultsContainer.classList.remove('hidden');
    populateTraceabilityData(clickedItem);
    setTimeout(initializeAfterDataLoad, 300);
    resultsContainer.scrollIntoView({ behavior: 'smooth' });
    backToRangeBtnContainer.classList.remove('hidden');
    });



    

    table.appendChild(tbody);
    rangeResultsContainer.appendChild(table);

    // --- PAGINACIÓN ---
    if (filtered.length > itemsPerPage) {
        const pagination = document.createElement('div');
        pagination.className = 'pagination-controls';

        const prevBtn = document.createElement('button');
        prevBtn.innerHTML = '<i class="fas fa-chevron-left"></i> Prev';
        prevBtn.disabled = currentPage === 1;
        prevBtn.onclick = () => {
            currentPage--;
            renderRangePage();
        };

        const pageInfo = document.createElement('span');
        pageInfo.textContent = `Page ${currentPage} of ${Math.ceil(filtered.length / itemsPerPage)}`;

        const nextBtn = document.createElement('button');
        nextBtn.innerHTML = 'Next <i class="fas fa-chevron-right"></i>';
        nextBtn.disabled = endIndex >= filtered.length;
        nextBtn.onclick = () => {
            currentPage++;
            renderRangePage();
        };

        pagination.append(prevBtn, pageInfo, nextBtn);
        rangeResultsContainer.appendChild(pagination);
    }
}



function createRangeCard(data) {
    const jsn = (data.part && data.part.jsn) ? `JSN: ${data.part.jsn}` : 'JSN: N/A';
    const station = (data.station && data.station.station_name) ? `Station: ${data.station.station_name}` : 'Station: Unknown';
    const timestamp = (data.part && data.part.timestamp) ? formatDateTime(data.part.timestamp) : '-';
    const latestStatus = getLatestStatusFromData(data);

    // 🔹 Info extra solo del JSN
    const gok = (data.part && data.part.gok) ? `GOK: ${data.part.gok}` : 'GOK: N/A';
    const category = (data.catid && data.catid.jsn_catid) ? `Category: ${data.catid.jsn_catid}` : 'Category: N/A';

    const card = document.createElement('div');
card.className = `range-card ${latestStatus.className}`; // clase del estado
card.innerHTML = `
    <div class="jsn">${jsn}</div>
    <div class="meta" style="display: flex; justify-content: space-between; flex-wrap: wrap; width: 100%;">
        <div class="details" style="flex: 1; min-width: 200px;">
            <div>${station}</div>
            <div>${gok}</div>
            <div>${category}</div>
            <div style="margin-top:6px; font-size:0.9em; color:#666;">${timestamp}</div>
        </div>
        <div class="status-container" style="display: flex; flex-direction: column; align-items: flex-end;">
            <!-- Status badge intentionally left blank -->
            <div class="status-badge ${latestStatus.className}"></div>
        </div>
    </div>
`;

// Click para cargar detalle completo
card.addEventListener('click', () => {
    currentTraceabilityData = data;
    if (rangeResultsSection) rangeResultsSection.classList.add('hidden');
    if (resultsContainer) resultsContainer.classList.remove('hidden');
    populateTraceabilityData(data);
    setTimeout(initializeAfterDataLoad, 300);
    resultsContainer.scrollIntoView({ behavior: 'smooth' });
    backToRangeBtnContainer.classList.remove('hidden');
});

    return card;
}


    function getLatestStatusFromData(data) {
        let processes = data.process;
        if (!processes) processes = [];
        if (!Array.isArray(processes) && processes) processes = [processes];

        if (processes.length > 0) {
            processes.sort((a,b) => new Date(b.timestamp) - new Date(a.timestamp));
            const statusCode = processes[0].result_status;
            const text = getStatusTextEnhanced(statusCode, processes[0]);
            const className = getStatusClassEnhanced(statusCode, processes[0]);
            return { text, className };
        }

        // fallback
        return { text: 'Unknown', className: 'status-warning' };
    }

    function getStatusClassEnhanced(status) {
        switch (status) {
            case 10000: return 'status-success';
            case 10005: return 'status-error';
            default: return 'status-warning';
        }
    }

    // -------------------------
    // Helpers y utilidades
    // -------------------------

    function pluralEs(n, sing, pl){ return `${n} ${n===1 ? sing : pl}`; }

function humanizeRangeEs(startStr, endStr){
  const ms = Math.max(0, new Date(endStr) - new Date(startStr));
  const mins = Math.round(ms / 60000);
  if (mins < 60) return pluralEs(mins || 1, 'minute', 'minutes');

  const hrs = Math.round(mins / 60);
  if (hrs < 24) return pluralEs(hrs || 1, 'hour', 'hours');

  const days = Math.round(hrs / 24);
  if (days < 7) return pluralEs(days || 1, 'day', 'days');

  if (days < 30) {
    const weeks = Math.round(days / 7);
    return pluralEs(weeks || 1, 'week', 'weeks');
  }

  const months = Math.round(days / 30);
  return pluralEs(months || 1, 'month', 'months');
}


    
// === Enhanced status mapping to reduce "Unknown" ===
const STATUS_MAP = new Map([
  [10000, ['Success', 'status-success']],
  [10005, ['Failed',  'status-error'  ]],
  [1,     ['Success', 'status-success']], // PLC-style OK
  [0,     ['Failed',  'status-error'  ]], // PLC-style NG
]);

function inferFromResultData(proc){
  try{
    const s = proc && proc.result_data;
    if(!s) return null;
    // Split tokens and look for OK/10000/FAIL patterns
    const tokens = s.split(/[;\n]/).map(t=>t.trim());
    if (tokens.length && tokens.every(t => /(:|^)OK(:|;|$)|10000\b/i.test(t))) {
      return ['Success','status-success'];
    }
    if (tokens.some(t => /fail|error|ng|10005\b/i.test(t))) {
      return ['Failed','status-error'];
    }
    return null;
  }catch(_){ return null; }
}

// Unified resolver
function getStatusTupleEnhanced(status, proc){
  if (STATUS_MAP.has(status)) return STATUS_MAP.get(status);
  const inferred = inferFromResultData(proc);
  if (inferred) return inferred;
  return ['Unknown','status-warning'];
}

// Backwards-compatible helpers

// === Collapse timeline to last record per station ===
function collapseProcessesByStation(list){
  if (!Array.isArray(list)) return [];
  const byStation = new Map();
  for (const p of list){
    const k = p.station_id ?? p.station_name ?? 'unknown';
    const prev = byStation.get(k);
    if (!prev){ byStation.set(k, p); continue; }
    // Pick the newer timestamp; if tie, prefer one with status/result_data
    const tPrev = new Date(prev.timestamp).getTime() || 0;
    const tNew  = new Date(p.timestamp).getTime() || 0;
    if (tNew > tPrev){
      byStation.set(k, p);
    } else if (tNew === tPrev){
      const prevScore = (prev.result_status != null ? 2 : 0) + (!!prev.result_data ? 1 : 0);
      const newScore  = (p.result_status    != null ? 2 : 0) + (!!p.result_data    ? 1 : 0);
      if (newScore > prevScore) byStation.set(k, p);
    }
  }
  return Array.from(byStation.values())
    .sort((a,b) => new Date(a.timestamp) - new Date(b.timestamp));
}

function getStatusTextEnhanced(status, proc){ return getStatusTupleEnhanced(status, proc)[0]; }
function getStatusClassEnhanced(status, proc){ return getStatusTupleEnhanced(status, proc)[1]; }
function getStatusTextEnhanced(status) {
        switch (status) {
            case 10000: return 'Success';
            case 10005: return 'Failed';
            default: return 'Unknown';
        }
    }

    function formatDateTime(dateTimeStr) {
        if (!dateTimeStr) return '-';
        const date = new Date(dateTimeStr);
        if (isNaN(date.getTime())) return dateTimeStr;
        return new Intl.DateTimeFormat('en-US', {
            year: 'numeric', month: 'short', day: 'numeric',
            hour: '2-digit', minute: '2-digit', second: '2-digit'
        }).format(date);
    }

    function showError(message) {
        if (resultsSection) resultsSection.classList.remove('hidden');
        if (resultsContainer) resultsContainer.classList.add('hidden');
        if (loader) loader.classList.add('hidden');
        if (errorContainer) errorContainer.classList.remove('hidden');
        if (errorMessage) errorMessage.textContent = message;
        if (errorContainer) errorContainer.scrollIntoView({ behavior: 'smooth' });
        
    }

    function resetSearch() {
        if (errorContainer) errorContainer.classList.add('hidden');
        if (resultsSection) resultsSection.classList.add('hidden');
        if (searchInput) searchInput.value = '';
        if (searchInput) searchInput.focus();
    }

    function exportJson() {
        if (!currentTraceabilityData) return;
        const dataStr = JSON.stringify(currentTraceabilityData, null, 2);
        const dataUri = 'data:application/json;charset=utf-8,' + encodeURIComponent(dataStr);
        const exportFileDefaultName = `traceability_${currentTraceabilityData.part ? currentTraceabilityData.part.jsn : 'data'}_${new Date().toISOString().slice(0, 10)}.json`;
        const linkElement = document.createElement('a');
        linkElement.setAttribute('href', dataUri);
        linkElement.setAttribute('download', exportFileDefaultName);
        document.body.appendChild(linkElement);
        linkElement.click();
        document.body.removeChild(linkElement);
    }

    function printResults() {
        window.print();
    }

    function getSampleData(code) {
        return {
            "station_group": { "group_id": 1, "group_name": "System 4" },
            "station": { "station_id": 101, "group_id": 1, "station_name": "Endform Inspection", "prev_stations": [99, 100], "expected_marriage_count": 2 },
            "catid": { "jsn_catid": "CAT001", "description": "Model A" },
            "part": { "id": 1001, "jsn": code.toUpperCase(), "jsn_catid": "CAT001", "gok": "GOK" + Math.floor(Math.random() * 10000), "zpl": "ZPL Sample Data Example Text", "timestamp": new Date().toISOString() },
            "process": [
                { "id": 5001, "part_id": 1001, "station_id": 101, "result_data": "diameter=12.04;depth=5.43", "result_status": 1, "container_serial": "C001238", "execute_function": 55, "image_path": null, "bypass_enable": 0, "timestamp": new Date(Date.now() - 3600000).toISOString() }
            ],
            "marriage": []
        };
    }

    // -------------------------
    // Drag & Drop + Resize (se mantienen)
    // -------------------------
    function initDragAndDrop() {
        const resultsGrid = document.querySelector('.results-grid');
        const cards = document.querySelectorAll('.card');
        if (!resultsGrid || cards.length === 0) return;

        loadCardSizes();

        cards.forEach(card => {
            const cardHeader = card.querySelector('.card-header');
            if (!cardHeader) return;

            cardHeader.addEventListener('mousedown', function (e) {
                if (e.button !== 0) return;
                e.preventDefault();

                const initialX = e.clientX;
                const initialY = e.clientY;
                const cardRect = card.getBoundingClientRect();
                const offsetX = initialX - cardRect.left;
                const offsetY = initialY - cardRect.top;

                const clone = card.cloneNode(true);
                clone.classList.add('dragging');
                clone.style.position = 'absolute';
                clone.style.width = `${cardRect.width}px`;
                clone.style.height = `${cardRect.height}px`;
                clone.style.left = `${cardRect.left}px`;
                clone.style.top = `${cardRect.top}px`;
                clone.style.pointerEvents = 'none';
                document.body.appendChild(clone);

                const placeholder = document.createElement('div');
                placeholder.classList.add('card-placeholder');
                placeholder.style.width = `${cardRect.width}px`;
                placeholder.style.height = `${cardRect.height}px`;

                card.style.visibility = 'hidden';

                const cardPositions = Array.from(cards).map(c => {
                    if (c === card) return null;
                    const rect = c.getBoundingClientRect();
                    return {
                        element: c,
                        center: { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
                    };
                }).filter(Boolean);

                function onMouseMove(e) {
                    requestAnimationFrame(() => {
                        const newX = e.clientX - offsetX;
                        const newY = e.clientY - offsetY;
                        clone.style.left = `${newX}px`;
                        clone.style.top = `${newY}px`;
                    });

                    let closestCard = null;
                    let closestDistance = Infinity;

                    cardPositions.forEach(pos => {
                        const distance = Math.hypot(e.clientX - pos.center.x, e.clientY - pos.center.y);
                        if (distance < closestDistance) {
                            closestDistance = distance;
                            closestCard = pos.element;
                        }
                    });

                    if (closestCard) {
                        const parent = closestCard.parentNode;
                        const next = closestCard.nextElementSibling;
                        const closestRect = closestCard.getBoundingClientRect();
                        const insertBefore = e.clientY < closestRect.top + closestRect.height / 2;

                        if (insertBefore) parent.insertBefore(placeholder, closestCard);
                        else if (next) parent.insertBefore(placeholder, next);
                        else parent.appendChild(placeholder);
                    }
                }

                function onMouseUp() {
                    document.removeEventListener('mousemove', onMouseMove);
                    document.removeEventListener('mouseup', onMouseUp);

                    if (clone && clone.parentNode) document.body.removeChild(clone);
                    if (placeholder.parentNode) placeholder.parentNode.replaceChild(card, placeholder);
                    card.style.visibility = 'visible';
                }

                card.parentNode.replaceChild(placeholder, card);
                document.addEventListener('mousemove', onMouseMove);
                document.addEventListener('mouseup', onMouseUp);
            });
        });
    }

    function initializeAfterDataLoad() {
        setTimeout(() => {
            initDragAndDrop();
            addResizeListeners();
        }, 300);
    }

    function saveCardSizes() {
        const cards = document.querySelectorAll('.card');
        const cardSizes = {};
        cards.forEach((card, index) => {
            const cardId = card.classList.contains('part-info') ? 'part-info' :
                card.classList.contains('station-info') ? 'station-info' :
                    card.classList.contains('process-info') ? 'process-info' :
                        card.classList.contains('marriage-info') ? 'marriage-info' : `card-${index}`;
            cardSizes[cardId] = { width: card.style.width || null, height: card.style.height || null };
        });
        localStorage.setItem('cardSizes', JSON.stringify(cardSizes));
    }

    function loadCardSizes() {
        const savedSizes = localStorage.getItem('cardSizes');
        if (!savedSizes) return;
        const cardSizes = JSON.parse(savedSizes);
        const cards = document.querySelectorAll('.card');
        cards.forEach(card => {
            const cardId = card.classList.contains('part-info') ? 'part-info' :
                card.classList.contains('station-info') ? 'station-info' :
                    card.classList.contains('process-info') ? 'process-info' :
                        card.classList.contains('marriage-info') ? 'marriage-info' : null;
            if (cardId && cardSizes[cardId]) {
                if (cardSizes[cardId].width) card.style.width = cardSizes[cardId].width;
                if (cardSizes[cardId].height) card.style.height = cardSizes[cardId].height;
            }
        });
    }

    function addResizeListeners() {
        const cards = document.querySelectorAll('.card');
        cards.forEach(card => {
            const resizeObserver = new ResizeObserver(entries => {
                if (resizeTimeout) clearTimeout(resizeTimeout);
                resizeTimeout = setTimeout(saveCardSizes, 500);
            });
            resizeObserver.observe(card);
        });
    }

    // Inicialización si ya hay resultados visibles
    if (resultsContainer && !resultsContainer.classList.contains('hidden')) {
        initializeAfterDataLoad();
    }
});




/* Removed legacy [ADDON] stats/PPH block */



/* ==== PATCH v2 (robusto): "Ver estadística" en header de range-results-table
   y "Objetivos PPH" DENTRO del modal de estadística. Usa MutationObserver,
   no depende de window.renderRangePage. ====================================== */
(function patchStatsIntoHeader_v2(){
  const DOM_READY = (document.readyState === 'loading')
    ? new Promise(res => document.addEventListener('DOMContentLoaded', res, {once:true}))
    : Promise.resolve();

  DOM_READY.then(() => {
    // Remueve botones viejos montados cerca del buscador (si existen aún)
    try {
      const oldStats = document.getElementById('view-stats-button');
      const oldPph   = document.getElementById('pph-targets-button');
      if (oldStats && !closestTag(oldStats, 'TH')) oldStats.remove();
      if (oldPph   && !closestTag(oldPph,   'TH')) oldPph.remove();
    } catch(_) {}

    // Inyección inicial (por si ya hay tabla)
    inject();

    // Observamos cambios del DOM que puedan re-renderizar la tabla/thead
    const mo = new MutationObserver(debounce(() => {
      inject();
    }, 60));
    const _hook = document.querySelector('#range-results-container') || document.body;
    mo.observe(_hook, { childList: true, subtree: true });
  });

  function inject(){
    const theadRow = document.querySelector('.range-results-table thead tr');
    if (!theadRow) return;

    // Asegura un <th> extra al final si no existe (o usa el último)
    let lastTh = theadRow.querySelector('th:last-child');
    if (!lastTh) return;

    // Layout flexible del último th (tu script ya lo hace; reforzamos)
    lastTh.style.display = 'flex';
    lastTh.style.justifyContent = 'space-between';
    lastTh.style.alignItems = 'center';

    // Si ya está nuestro wrap, no dupliques
    let wrap = lastTh.querySelector('#stats-btn-wrap');
    if (!wrap) {
      wrap = document.createElement('span');
      wrap.id = 'stats-btn-wrap';
      wrap.style.display = 'flex';
      wrap.style.alignItems = 'center';
      wrap.style.gap = '8px';
      lastTh.appendChild(wrap);

      // Botón: Ver estadística
      const statsBtn = document.createElement('button');
      statsBtn.id = 'view-stats-button';
      statsBtn.type = 'button';
      statsBtn.className = 'btn btn-secondary';
      statsBtn.innerHTML = '<i class="fas fa-chart-bar"></i>View Statistics';
      wrap.appendChild(statsBtn);

      statsBtn.addEventListener('click', onOpenStatsModal);
    }
  }

function onOpenStatsModal(){
  const data = (Array.isArray(window.rangeResultsData) && window.rangeResultsData.length)
    ? window.rangeResultsData : null;

  if (!data) {
    return Swal.fire({
      icon:'info',
      title:'No range data',
      text:'Perform a range search to view statistics.',
      confirmButtonColor:'#1a2a3a'
    });
  }

  const stationRows = computeStationUtilization(data);
  const hourRows    = computeProductionPerHourTotalsOnly(data);
  
  const unknownRows = computeUnknownPerStation(data);
const stations    = Array.from(new Set(
    (data||[]).map(it => it?.station?.station_name || 'Unknown')
  )).sort((a,b)=>a.localeCompare(b));

  Swal.fire({
  title: 'Range Statistics',
  width: '90%',
  html: (window.buildCombinedStatsHTML || buildCombinedStatsHTML)(stationRows, hourRows, stations, unknownRows),
  showCloseButton: true,
  showConfirmButton: false,
  customClass: { popup: 'stats-popup' },
  willOpen: () => {
    // Inicializa la sección de objetivos PPH
    initPphTargetsPanel(data || [], stations);
  },
  didOpen: (popup) => {
    (function attachExportButton(){
  const tools = document.createElement('div');
  
  Object.assign(tools.style, {
    position: 'absolute',
    bottom: '14px',
    right: '14px',
    display: 'flex',
    gap: '8px',
    zIndex: '10'
    
  });

  const btnExport = document.createElement('button');
  btnExport.type = 'button';

  // Estilo base (círculo verde Excel con solo ícono)
  btnExport.style.background = '#198754'; // verde Excel Bootstrap
  btnExport.style.border = 'none';
  btnExport.style.color = '#fff';
  btnExport.style.fontWeight = '600';
  btnExport.style.cursor = 'pointer';
  btnExport.style.boxShadow = '0 2px 6px rgba(0,0,0,0.2)';
  btnExport.style.transition = 'all 0.3s ease';
  btnExport.style.overflow = 'hidden';
  btnExport.style.whiteSpace = 'nowrap';
  btnExport.style.width = '40px';
  btnExport.style.height = '40px';
  btnExport.style.borderRadius = '50%';
  btnExport.style.padding = '0';
  btnExport.innerHTML = '<i class="fas fa-file-excel"></i>';

  // Hover → expandir con texto
  btnExport.addEventListener('mouseenter', () => {
    btnExport.style.width = '170px';
    btnExport.style.height = '40px';
    btnExport.style.borderRadius = '999px';
    btnExport.style.padding = '8px 16px';
    btnExport.innerHTML = '<i class="fas fa-file-excel"></i> Export to Excel';
  });

  // Salida del cursor → volver a ícono circular
  btnExport.addEventListener('mouseleave', () => {
    btnExport.style.width = '40px';
    btnExport.style.height = '40px';
    btnExport.style.borderRadius = '50%';
    btnExport.style.padding = '0';
    btnExport.innerHTML = '<i class="fas fa-file-excel"></i>';
  });

  // Acción de exportar
  btnExport.addEventListener('click', () => {
    try {
      exportStatsToExcel(stationRows, hourRows);
    } catch (err) {
      console.error('Export error:', err);
      Swal.fire({icon:'error', title:'Export failed', text:String(err)});
    }
  });

  tools.appendChild(btnExport);
  popup.appendChild(tools);
})();



    // Logo arriba a la izquierda del modal
    const logo1 = document.createElement('img');
    logo1.src = 'images/Vision/Vision_logo_Black.svg';
    logo1.alt = 'Vision';
    Object.assign(logo1.style, {
      position: 'absolute',
      left: '14px',
      top: '-35px',
      height: '170px',
      opacity: '0.9',
      pointerEvents: 'none'
    });
    popup.appendChild(logo1);
      // ── Export to Excel button ───────────────────────────────────────────────
      (function attachExportButton(){
        const tools = document.createElement('div');
        Object.assign(tools.style, {
          position: 'absolute',
          right: '14px',
          top: '10px',
          display: 'flex',
          gap: '8px',
          zIndex: '10'
        });

        const btnExport = document.createElement('button');
        btnExport.type = 'button';
        btnExport.className = 'btn btn-primary';
        
        btnExport.addEventListener('click', () => {
          try {
            exportStatsToExcel(stationRows, hourRows);
          } catch (err) {
            console.error('Export error:', err);
            Swal.fire({icon:'error', title:'Export failed', text:String(err)});
          }
        });

        tools.appendChild(btnExport);
        popup.appendChild(tools);
      })();
      // ─────────────────────────────────────────────────────────────────────────

  }
});

}


  // ===== Helpers =====

  // Helper global por si alguna sección usa esc() sin definirla localmente
(function(){
  if (typeof window !== 'undefined' && typeof window.esc !== 'function') {
    const MAP = {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'};
    window.esc = function(s){ return String(s ?? '').replace(/[&<>"']/g, m => MAP[m]); };
  }
})();

  function computeStationUtilization(arr){
    const counts = new Map();
    for (const it of (arr||[])) {
      const name = (it?.station?.station_name) || 'Unknown';
      counts.set(name, (counts.get(name)||0) + 1);
    }
    const max = Math.max(1, ...counts.values());
    const out = Array.from(counts.entries()).map(([station,count]) => ({
      station, count, pct: Math.round((count / max) * 100)
    }));
    out.sort((a,b)=> b.pct - a.pct || b.count - a.count || a.station.localeCompare(b.station));
    return out;
  }

  /* === Utilization → Bar Chart (SVG, responsive) ========================== */
function renderUtilizationBarChart(rows, { mount, topN = 25 } = {}) {
  const host = (typeof mount === 'string') ? document.getElementById(mount) : mount;
  if (!host) return;
  const data = (rows || []).slice().sort((a,b)=> b.count - a.count).slice(0, topN);

  // Limpia y crea contenedor
  host.innerHTML = '';
  const wrap = document.createElement('div');
  wrap.className = 'util-chart-wrap';
  host.appendChild(wrap);

  // Dimensiones (responsivo al ancho del modal)
  const W = Math.max(720, Math.floor((host.clientWidth || 900)));
  const left = 200, right = 28, top = 18, bottom = 26;
  const barH = 22, gap = 8;
  const H = top + bottom + (data.length ? (data.length * (barH + gap) - gap) : 0);
  const maxCount = Math.max(1, ...data.map(d => d.count));
  const x = (val) => left + ((W - left - right) * (val / maxCount));

  // Estilos in–line (tema azul marino)
  const style = `
    .util-chart-wrap{border:1px solid #e6edf5;border-radius:12px;background:#fff;padding:12px}
    .util-title{margin:0 0 8px 0;font-size:16px;color:#0f172a;font-weight:700}
    .axis-label{font: 12px system-ui, -apple-system, Segoe UI, Roboto, 'Helvetica Neue', Arial; fill:#0f172a}
    .station-label{font: 12px system-ui, -apple-system, Segoe UI, Roboto, 'Helvetica Neue', Arial; fill:#0b1220}
    .bar{fill:#4f6cfb}
    .track{fill:#edf2ff}
    .count{font: 12px system-ui, -apple-system, Segoe UI, Roboto, 'Helvetica Neue', Arial; fill:#0b1220}
    .pct{font: 12px system-ui, -apple-system, Segoe UI, Roboto, 'Helvetica Neue', Arial; fill:#64748b}
  `;

  const svg = [
    `<style>${style}</style>`,
    `<div class="util-title">Utilization of Stations</div>`,
    `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Utilization bar chart">`
  ];

  let y = top;
  data.forEach(d => {
    const barEnd = x(d.count);
    // Etiqueta estación
    svg.push(`<text x="${left - 10}" y="${y + barH*0.72}" class="station-label" text-anchor="end">${esc(d.station)}</text>`);
    // Track y barra
    svg.push(`<rect class="track" x="${left}" y="${y}" width="${W-left-right}" height="${barH}" rx="6" ry="6"></rect>`);
    svg.push(`<rect class="bar"   x="${left}" y="${y}" width="${Math.max(2, barEnd - left)}" height="${barH}" rx="6" ry="6"></rect>`);
    // Conteo y %
    const tx = left + 8;
    const ty = y + barH*0.72;
    svg.push(`<text x="${tx}" y="${ty}" class="count">${d.count}</text>`);
    svg.push(`<text x="${W - right}" y="${ty}" class="pct" text-anchor="end">${d.pct}%</text>`);
    y += barH + gap;
  });

  // Eje superior (mínimo / máximo)
  svg.push(
    `<text x="${left}" y="${top - 4}" class="axis-label">0</text>`,
    `<text x="${W - right}" y="${top - 4}" class="axis-label" text-anchor="end">${maxCount}</text>`,
    `</svg>`
  );

  wrap.innerHTML = svg.join('');
}

/* Encuentra la sección “Utilization of Stations” del modal y la reemplaza por el gráfico */
function replaceUtilizationTableWithChart(rows, { topN = 25 } = {}) {
  const popup = document.querySelector('.swal2-popup');
  if (!popup) return;

  // 1) Intenta localizar el título/tabla de utilización
  let titleEl = Array.from(popup.querySelectorAll('h1,h2,h3,h4,th,caption'))
    .find(el => /Utilization of Stations/i.test(el.textContent || ''));
  let table = titleEl ? titleEl.closest('table') : null;

  // 2) Crea un host para el gráfico y oculta la tabla si existe
  const host = document.createElement('div');
  host.id = 'utilization-chart';
  if (table && table.parentNode) {
    table.style.display = 'none';
    table.parentNode.insertBefore(host, table);
  } else {
    // fallback: inserta arriba en el contenido del modal
    (popup.querySelector('.swal2-html-container') || popup).prepend(host);
  }

  // 3) Renderiza gráfico
  renderUtilizationBarChart(rows, { mount: host, topN });
}

// util para texto seguro (mismo que usas en otros lados)
function esc(s){ return String(s ?? '').replace(/[&<>"']/g, m => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m])); }


  function computeProductionPerHourTotalsOnly(arr){
    const buckets = new Map();
    for (const it of (arr||[])) {
      const ts = it?.part?.timestamp;
      if (!ts) continue;
      const d = new Date(ts);
      if (isNaN(d)) continue;
      d.setMinutes(0,0,0);
      const label = formatHourLabel(d);
      buckets.set(label, (buckets.get(label)||0) + 1);
    }
    return Array.from(buckets.entries())
      .map(([hour,total]) => ({hour,total}))
      .sort((a,b)=> a.hour.localeCompare(b.hour));
  }

  // === NEW: Unknown per station (cuenta "veces unknown" por estación en los resultados de rango) ===
  function computeUnknownPerStation(arr){
    const map = new Map();
    for (const it of (arr || [])) {
      const st = (it && it.station && it.station.station_name) ? it.station.station_name : 'Unknown';
      let t = 'Unknown';
      try {
        const latest = getLatestStatusFromData(it);
        if (latest && typeof latest.text === 'string') t = latest.text;
      } catch(_){}
      if (/^unknown$/i.test(String(t))) {
        map.set(st, (map.get(st) || 0) + 1);
      }
    }
    return Array.from(map.entries())
      .map(([station, unknown]) => ({ station, unknown }))
      .sort((a,b) => (b.unknown - a.unknown) || a.station.localeCompare(b.station));
  }


// === NEW: Render de gráfica (SVG) para Unknown per station ===
function renderUnknownChart(rows, showAll=false){
  const container = document.getElementById('unknown-chart');
  if (!container) return;

  const data = Array.isArray(rows) ? (showAll ? rows : rows.slice(0, 20)) : [];
  if (!data.length){
    container.innerHTML = `<div class="muted">No hay datos "unknown" en este rango.</div>`;
    return;
  }

  const width = 960;                 // ancho total del SVG
  const leftLabel = 320;             // ancho reservado para etiquetas
  const rightPad = 28;
  const barH = 22;
  const gap = 8;
  const topPad = 20;
  const bottomPad = 24;

  const maxVal = Math.max(1, ...data.map(d => d.unknown));
  const chartW = width - leftLabel - rightPad;
  const height = topPad + bottomPad + data.length * (barH + gap) - gap;

  // Utilidad para escape
  const escMap = {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'};
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, m => escMap[m]);

  // Ejes (opcionales) y barras
  let bars = `
    <line x1="${leftLabel}" y1="${topPad}" x2="${leftLabel}" y2="${height-bottomPad}"
          stroke="#e5e7eb" stroke-width="1"/>
    <line x1="${leftLabel}" y1="${height-bottomPad}" x2="${width-rightPad}" y2="${height-bottomPad}"
          stroke="#e5e7eb" stroke-width="1"/>
  `;

  data.forEach((r, i) => {
    const y = topPad + i * (barH + gap);
    const w = Math.max(1, Math.round((r.unknown / maxVal) * chartW));
    const barX = leftLabel;
    const valX = leftLabel + w + 6;
    const labelY = y + barH * 0.75;

    bars += `
      <text x="${leftLabel-10}" y="${labelY}" text-anchor="end" font-size="12"
            fill="#111827" font-family="Inter, system-ui, -apple-system, Segoe UI, Roboto">
        ${esc(r.station)}
      </text>
      <rect x="${barX}" y="${y}" width="${w}" height="${barH}" rx="6" ry="6" fill="#2563eb" opacity="0.9"></rect>
      <text x="${valX}" y="${labelY}" text-anchor="start" font-size="12" fill="#111827"
            font-family="Inter, system-ui, -apple-system, Segoe UI, Roboto">
        ${r.unknown}
      </text>
    `;
  });

  const svg = `
    <svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"
         role="img" aria-label="Unknown per station (top ${data.length})"
         style="max-width:100%;height:auto;display:block">
      <defs>
        <linearGradient id="gBlue" x1="0" x2="1" y1="0" y2="0">
          <stop offset="0%" stop-color="#3b82f6"/><stop offset="100%" stop-color="#2563eb"/>
        </linearGradient>
      </defs>
      <rect x="0" y="0" width="${width}" height="${height}" fill="white" />
      ${bars}
    </svg>
  `;
  container.innerHTML = svg;
}




  function formatHourLabel(d){
    const pad = n => (n<10 ? '0'+n : n);
    return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())} ${pad(d.getHours())}:00`;
  }

  function buildStatsHTML(stationRows, hourRows){
    const escMap = {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'};
    const esc = s => String(s).replace(/[&<>"']/g, m => escMap[m]);
    const styles = `
      <style>
        .stats-grid{display:grid;grid-template-columns:1fr;gap:16px}
        @media (min-width:1200px){.stats-grid{grid-template-columns:1fr 1fr}}
        .stats-section{background:#fff;border-radius:12px;box-shadow:0 1px 4px rgba(0,0,0,.06);padding:12px}
        .stats-title{font-weight:700;margin:4px 0 8px 0}
        .table-box{max-height:380px;overflow:auto;border:1px solid rgba(0,0,0,.06);border-radius:10px background:#fff;}
        .stats-table{width:100%;border-collapse:collapse}
        .stats-table th,.stats-table td{padding:8px 10px;border-bottom:1px solid rgba(0,0,0,.06);font-size:.92rem}
        .stats-table thead th{background:#0f1f2f;color:#fff;position:sticky;top:0 z-index: 5;}
        .bar{position:relative;height:10px;background:#e9edf3;border-radius:999px;overflow:hidden z-index:0;}
        .bar .fill{position:absolute;left:0;top:0;height:100%;background:#3b82f6;border-radius:999px;transition:width .3s ease z-index:0;}
        .row-inline.space-between {
        justify-content: space-between;
        align-items: flex-end;
        flex-wrap: wrap;}
      </style>
    `;
    const stationTable = `
      <div class="stats-section">
        <div class="stats-title">Utilization of Stations</div>
        <div class="table-box">
          <table class="stats-table">
            <thead><tr><th>Station</th><th style="min-width:220px">Utilization</th><th>%</th><th>Count</th></tr></thead>
            <tbody>
              ${stationRows.map(r=>`
                <tr>
                  <td>${esc(r.station)}</td>
                  <td><div class="bar"><div class="fill" style="width:${r.pct}%"></div></div></td>
                  <td>${r.pct}%</td>
                  <td>${r.count}</td>
                </tr>`).join('')}
            </tbody>
          </table>
        </div>
      </div>`;
    const hoursTable = `
      <div class="stats-section">
        <div class="stats-title">Production per hour (Total)</div>
        <div class="table-box">
          <table class="stats-table">
            <thead><tr><th>Hour</th><th>Total</th></tr></thead>
            <tbody>
              ${hourRows.map(r=>`<tr><td>${esc(r.hour)}</td><td>${r.total}</td></tr>`).join('')}
            </tbody>
          </table>
        </div>
      </div>`;
    return `${styles}<div class="stats-grid">${stationTable}${hoursTable}</div>`;
  }

  // Reemplazo de buildCombinedStatsHTML: incluye esc() interno




// =========================
// REEMPLAZO: Export estadístico a Excel
// =========================
function exportStatsToExcel(stationRows = [], hourRows = []) {
  // Verifica SheetJS
  if (typeof XLSX === "undefined") {
    console.warn("XLSX no está cargado. Exportando CSV simple como fallback.");
    return exportStatsAsCSVFallback(stationRows, hourRows);
  }

  // --- Helpers locales
  const n = (v) => (Number.isFinite(+v) ? +v : 0);
  const pct = (v) =>
    Number.isFinite(v) ? `${(v * 100).toFixed(1)}%` : (typeof v === "string" && v.endsWith("%") ? v : "");
  const sum = (arr) => arr.reduce((a, b) => a + n(b), 0);
  const safe = (s) => String(s ?? "");
  const nowLocal = new Date().toLocaleString();

  const startEl = document.getElementById("start-datetime");
  const endEl   = document.getElementById("end-datetime");
  const rangeText = startEl?.value && endEl?.value ? `${startEl.value} — ${endEl.value}` : "N/A";

  // --- Normaliza datos
  const stations = (stationRows || []).map(r => ({
    station: safe(r.station ?? r.name ?? r.Station ?? ""),
    count: n(r.count ?? r.Count ?? r.total ?? 0),
    pct: r.pct ?? r.Percent ?? null,
  }));
  const hours = (hourRows || []).map(r => ({
    hour: safe(r.hour ?? r.Hour ?? ""),
    total: n(r.total ?? r.Total ?? 0),
  }));

  // --- KPIs
  const totalByHour = sum(hours.map(h => h.total));
  const perHourVals = hours.map(h => h.total);
  const avgPerHour  = perHourVals.length ? (totalByHour / perHourVals.length) : 0;
  const minPerHour  = perHourVals.length ? Math.min(...perHourVals) : 0;
  const maxPerHour  = perHourVals.length ? Math.max(...perHourVals) : 0;

  const totalByStation = sum(stations.map(s => s.count));
  const top5Stations = [...stations].sort((a, b) => b.count - a.count).slice(0, 5);
  const unknownFromStations =
    stations.find(s => /unknown|desconocido/i.test(s.station))?.count ?? 0;

  // --- Workbook
  const wb = XLSX.utils.book_new();

  // ===== Sheet 1: Summary =====
  const summaryAOA = [
    ["Product Traceability – Statistics"],
    ["Generated at", nowLocal],
    ["Date range", rangeText],
    [],
    ["KPIs", "Value"],
    ["Total parts (hourly)", totalByHour],
    ["Hours in range", hours.length],
    ["Average / hour", avgPerHour],
    ["Min / hour", minPerHour],
    ["Max / hour", maxPerHour],
    ["#Stations with activity", stations.length],
    ["Unknown (from station table)", unknownFromStations],
    [],
    ["Top stations", "Count", "Share %"],
    ...top5Stations.map(s => [
      s.station,
      s.count,
      s.pct != null ? s.pct : pct(totalByStation ? s.count / totalByStation : 0),
    ]),
  ];

  const wsSummary = XLSX.utils.aoa_to_sheet(summaryAOA);
  wsSummary["!cols"] = [{ wch: 36 }, { wch: 40 }, { wch: 22 }];
  wsSummary["!rows"] = [{ hpt: 28 }, { hpt: 18 }]; // título un poco más alto
  XLSX.utils.book_append_sheet(wb, wsSummary, "Summary");

  // ===== Sheet 2: By station =====
  const orderedStations = [...stations].sort((a, b) => b.count - a.count);
  const stationAOA = [
    ["Station", "Count", "%", "Rank"],
    ...orderedStations.map((s, i) => [
      s.station,
      s.count,
      s.pct != null ? s.pct : pct(totalByStation ? s.count / totalByStation : 0),
      i + 1,
    ]),
    ["TOTAL", totalByStation, "100%", ""],
  ];
  const wsStations = XLSX.utils.aoa_to_sheet(stationAOA);
  wsStations["!cols"] = [{ wch: 26 }, { wch: 12 }, { wch: 10 }, { wch: 8 }];
  wsStations["!autofilter"] = { ref: XLSX.utils.encode_range({ r: 0, c: 0 }, { r: stationAOA.length - 2, c: 3 }) };
  wsStations["!freeze"] = { ySplit: 1, xSplit: 0, topLeftCell: "A2", activePane: "bottomLeft" };
  XLSX.utils.book_append_sheet(wb, wsStations, "By station");

  // ===== Sheet 3: By hour =====
  const hourlyAOA = [
    ["Hour", "Total", "% of range"],
    ...hours.map(h => [h.hour, h.total, pct(totalByHour ? h.total / totalByHour : 0)]),
    ["TOTAL", totalByHour, "100%"],
    [],
    ["KPI", "Value"],
    ["Hours", hours.length],
    ["Average / hour", avgPerHour],
    ["Min / hour", minPerHour],
    ["Max / hour", maxPerHour],
  ];
  const wsHours = XLSX.utils.aoa_to_sheet(hourlyAOA);
  wsHours["!cols"] = [{ wch: 14 }, { wch: 12 }, { wch: 12 }];
  wsHours["!autofilter"] = { ref: XLSX.utils.encode_range({ r: 0, c: 0 }, { r: hours.length, c: 2 }) };
  wsHours["!freeze"] = { ySplit: 1, xSplit: 0, topLeftCell: "A2", activePane: "bottomLeft" };
  XLSX.utils.book_append_sheet(wb, wsHours, "By hour");

  // Nombre de archivo amigable
  const fileSafeRange = safe(rangeText).replace(/[\\/:*?"<>|]/g, "-").slice(0, 80) || "range";
  const filename = `trace-stats_${fileSafeRange}.xlsx`;

  try {
    XLSX.writeFile(wb, filename, { compression: true });
  } catch (err) {
    console.error(err);
    Swal.fire("Export error", safe(err.message), "error");
  }
}

// =========================
// Fallback CSV (por si falta XLSX)
// =========================
function exportStatsAsCSVFallback(stationRows = [], hourRows = []) {
  const toCSV = (rows) => {
    if (!rows.length) return "";
    const headers = Object.keys(rows[0]);
    const lines = [headers.join(",")];
    for (const r of rows) {
      lines.push(headers.map(h => String(r[h] ?? "").replace(/"/g, '""')).join(","));
    }
    return lines.join("\n");
  };

  const parts = [];
  parts.push("=== Stations ===");
  parts.push(toCSV(stationRows));
  parts.push("\n=== Hours ===");
  parts.push(toCSV(hourRows));

  const blob = new Blob([parts.join("\n")], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "trace-stats.csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}








function buildExcelXML(stationRows, hourRows){
  const esc = s => String(s)
    .replace(/&/g,'&amp;')
    .replace(/</g,'&lt;')
    .replace(/>/g,'&gt;')
    .replace(/"/g,'&quot;')
    .replace(/'/g,'&#39;');

  const stationBody = (stationRows||[]).map(r => `
    <Row>
      <Cell><Data ss:Type="String">${esc(r.station)}</Data></Cell>
      <Cell><Data ss:Type="Number">${r.count}</Data></Cell>
      <Cell><Data ss:Type="Number">${r.pct}</Data></Cell>
    </Row>
  `).join('');

  const hourBody = (hourRows||[]).map(r => `
    <Row>
      <Cell><Data ss:Type="String">${esc(r.hour)}</Data></Cell>
      <Cell><Data ss:Type="Number">${r.total}</Data></Cell>
    </Row>
  `).join('');

  return `<?xml version="1.0"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
          xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
  <Worksheet ss:Name="Stations">
    <Table>
      <Row>
        <Cell><Data ss:Type="String">Station</Data></Cell>
        <Cell><Data ss:Type="String">Count</Data></Cell>
        <Cell><Data ss:Type="String">% Utilization</Data></Cell>
      </Row>
      ${stationBody}
    </Table>
  </Worksheet>
  <Worksheet ss:Name="PerHour">
    <Table>
      <Row>
        <Cell><Data ss:Type="String">Hour</Data></Cell>
        <Cell><Data ss:Type="String">Total</Data></Cell>
      </Row>
      ${hourBody}
    </Table>
  </Worksheet>
</Workbook>`;
}
// ===== End Excel Export Helpers =====





  function openPphTargetsPanel(data){
    const stations = Array.from(new Set(
      (data||[]).map(it => it?.station?.station_name || 'Unknown')
    )).sort((a,b)=>a.localeCompare(b));

    Swal.fire({
      title: 'Objetivos por máquina/estación',
      width: '1000px',
      html: buildPphTargetsHTML(stations),
      showCloseButton: true,
      showConfirmButton: false,
      willOpen: () => initPphTargetsPanel(data || [], stations)
    });
  }

function buildPphTargetsHTML(stations){
  const styles = `
    <style>
      .pph-grid{display:grid;grid-template-columns:1fr;gap:12px}
      .row-inline{display:flex;gap:10px;align-items:center;flex-wrap:wrap}
      .card-mini{min-width:160px;background:#fff;border-radius:12px;border:1px solid rgba(0,0,0,.06);padding:12px}
      .card-mini .k{font-size:.8rem;color:#64748b}
      .card-mini .v{font-size:1.6rem;font-weight:700;margin-top:4px}
      .table-box{max-height:380px;overflow:auto;border:1px solid rgba(0,0,0,.06);border-radius:10px}
      table.pph{width:100%;border-collapse:collapse}
      table.pph th,table.pph td{padding:8px 10px;border-bottom:1px solid rgba(0,0,0,.06);font-size:.92rem}
      table.pph thead th{background:#0f1f2f;color:#fff;position:sticky;top:0}
      .input, .select{height:36px;border:1px solid #cbd5e1;border-radius:10px;padding:0 10px}
      .btnx{height:32px;border-radius:10px;border:1px solid transparent;padding:0 10px;cursor:pointer}
      .btn-save{background:#162434;color:#fff}
      .btn-del{background:#fff;color:#ef4444;border-color:#ef4444}
      .muted{font-size:.85rem;color:#64748b}
    </style>
  `;
  const stationOptions = ['<option value="__ALL__">All Machines</option>']
    .concat(stations.map(s=>`<option value="${s}">${s}</option>`)).join('');
  return `
    ${styles}
    <div class="pph-grid">
      <div class="row-inline">
        <div>
          <label>Machine / Station</label><br/>
          <select id="pph-station-filter" class="select">${stationOptions}</select>
        </div>
        <div>
          <label>Global Target (PPH)</label><br/>
          <input id="pph-global-goal" type="number" class="input" placeholder="e.g. 120" min="0" step="1"/>
        </div>
      </div>

      <div class="row-inline">
        <div class="card-mini"><div class="k">Total</div><div class="v" id="pph-total">0</div></div>
        <div class="card-mini"><div class="k">PPH</div><div class="v" id="pph-pph">0.0</div></div>
        <div class="card-mini"><div class="k">Efficiency</div><div class="v" id="pph-eff">—</div></div>
      </div>

      <div class="muted">Indicate how many parts <b>should</b> be produced per hour for each station. This is stored in the browser.</div>


      <div class="table-box">
        <table class="pph">
          <thead><tr><th>Station</th><th>Objective PPH</th><th></th><th></th></tr></thead>
          <tbody id="pph-rows"></tbody>
        </table>
      </div>
    </div>
  `;
}


function initPphTargetsPanel(allData, stations){
  const $ = sel => Swal.getPopup().querySelector(sel);
  const rowsTbody = $('#pph-rows');
  const selFilter = $('#pph-station-filter');
  const inputGlobal = $('#pph-global-goal');
  const labelTotal = $('#pph-total');
  const labelPPH  = $('#pph-pph');
  const labelEff  = $('#pph-eff');

  // Helper: calcula total/horas/pph del arreglo actual
  function computePPH(arr){
    const totals = computeProductionPerHourTotalsOnly(arr || []);
    const total = totals.reduce((s,r)=>s+r.total,0);
    const hours = totals.length || 0;
    return { total, hours, pph: hours ? total / hours : 0 };
  }

  // Cargar meta global
  inputGlobal.value = localStorage.getItem('pph_goal_global') || '';
  inputGlobal.addEventListener('change', ()=>{
    const v = parseFloat(inputGlobal.value);
    if (isNaN(v) || v < 0) { inputGlobal.value = ''; localStorage.removeItem('pph_goal_global'); }
    else { localStorage.setItem('pph_goal_global', String(Math.floor(v))); }
    recalcSummary();
  });

  // Construir filas por estación (con guardar/borrar)
  rowsTbody.innerHTML = stations.map(st => {
    const key = 'pph_goal_'+st;
    const val = localStorage.getItem(key) || '';
    return `
      <tr data-st="${st}">
        <td>${st}</td>
        <td><input type="number" class="input pph-goal" min="0" step="1" value="${val}" placeholder="—"></td>
        <td><button class="btnx btn-save">Save</button></td>
        <td><button class="btnx btn-del">Delete</button></td>
      </tr>`;
  }).join('');

  rowsTbody.addEventListener('click', (e)=>{
    const tr = e.target.closest('tr'); if (!tr) return;
    const st = tr.getAttribute('data-st');
    const key = 'pph_goal_'+st;
    if (e.target.classList.contains('btn-save')) {
      const val = tr.querySelector('.pph-goal').value;
      const num = parseFloat(val);
      if (isNaN(num) || num < 0) {
        localStorage.removeItem(key);
        tr.querySelector('.pph-goal').value = '';
      } else {
        localStorage.setItem(key, String(Math.floor(num)));
      }
      recalcSummary();
    }
    if (e.target.classList.contains('btn-del')) {
      localStorage.removeItem(key);
      tr.querySelector('.pph-goal').value = '';
      recalcSummary();
    }
  });

  selFilter.addEventListener('change', recalcSummary);

  function getFiltered(){
    const selected = selFilter.value;
    if (selected === '__ALL__') return allData;
    return allData.filter(it => (it?.station?.station_name) === selected);
  }

  function currentGoal(){
    const selected = selFilter.value;
    if (selected !== '__ALL__') {
      const bySt = localStorage.getItem('pph_goal_'+selected);
      if (bySt) return parseFloat(bySt);
    }
    const g = localStorage.getItem('pph_goal_global');
    return g ? parseFloat(g) : NaN;
  }

  function recalcSummary(){
    const dataNow = getFiltered();
    const { total, pph } = computePPH(dataNow);
    const goal = currentGoal(); // NaN si no hay meta
    if (labelTotal) labelTotal.textContent = String(total);
    if (labelPPH)  labelPPH.textContent  = pph.toFixed(1);

    // Eficiencia = PPH real / meta (en %)
    if (!isNaN(goal) && goal > 0) {
      const eff = (pph / goal) * 100;
      labelEff.textContent = eff.toFixed(0) + '%';
      labelEff.style.color = eff >= 100 ? '#16a34a' : (eff >= 80 ? '#f59e0b' : '#ef4444');
    } else {
      labelEff.textContent = '—';
      labelEff.style.color = '';
    }
  }

  // Primer cálculo
  recalcSummary();
}


  // Utils
  function debounce(fn, ms){
    let t; return (...a)=>{ clearTimeout(t); t=setTimeout(()=>fn.apply(null,a), ms); };
  }
  function closestTag(el, tag){
    tag = String(tag || '').toUpperCase();
    let n = el;
    while (n) { if (n.tagName === tag) return n; n = n.parentElement; }
    return null;
  }
})();


/* === PATCH: Split Date/Time header cell === */
(function splitHeaderForStatsAndIPP(){
  function arrange(){
    const th = document.querySelector('.range-results-table thead th:last-child');
    if (!th) return;

    th.style.display = 'flex';
    th.style.justifyContent = 'space-between';
    th.style.alignItems = 'center';
    th.style.gap = '8px';

    const statsBtn = th.querySelector('#view-stats-button');
    const ipp = th.querySelector('#items-per-page-select') || th.querySelector('select');

    let left = th.querySelector('.th-left-wrap');
    let right = th.querySelector('.th-right-wrap');

    if (!left){
      left = document.createElement('span');
      left.className = 'th-left-wrap';
      left.style.display = 'flex';
      left.style.alignItems = 'center';
      left.style.gap = '8px';
      th.insertBefore(left, th.firstChild);
    }
    if (!right){
      right = document.createElement('span');
      right.className = 'th-right-wrap';
      right.style.display = 'flex';
      right.style.alignItems = 'center';
      right.style.gap = '8px';
      th.appendChild(right);
    }

    let dt = left.querySelector('.th-datetime-label');
    if (!dt){
      dt = document.createElement('span');
      dt.className = 'th-datetime-label';
      dt.textContent = 'Date/Time';
      left.prepend(dt);
    }

    if (ipp && ipp.parentElement !== left){
      left.appendChild(ipp);
    }

    if (statsBtn && statsBtn.parentElement !== right){
      right.appendChild(statsBtn);
    }
  }

  const mo = new MutationObserver(() => arrange());
  const _hook = document.querySelector('#range-results-container') || document.body;
    mo.observe(_hook, { childList: true, subtree: true });
  if (document.readyState === 'loading'){
    document.addEventListener('DOMContentLoaded', arrange, { once: true });
  } else {
    arrange();
  }
})();



/* =====================================================================
   EXPORT BUTTON — v6 (sticky inside modal, no overlap)
   - Usa position: sticky dentro de .swal2-html-container
   - No crea duplicados ni tapa controles del fondo (agrega padding-bottom)
   - Mantiene hover/animaciones/handlers del botón original
   ===================================================================== */
(function installStickyExportV6(){
  if (window.__stickyExportV6__) return;
  window.__stickyExportV6__ = true;

  // Quita clases previas de versiones anteriores si existieran
  (function cleanupOld(){
    try{ document.getElementById('stats-export-fixed')?.remove(); }catch(_){}
    try{ document.getElementById('stats-export-fixed-v2')?.remove(); }catch(_){}
    document.querySelectorAll('.export-fixed-pin').forEach(el => el.classList.remove('export-fixed-pin'));
  })();

  // CSS para sticky wrapper
  const style = document.createElement('style');
  style.id = 'sticky-export-v6-style';
  style.textContent = `
    .export-sticky-wrapper{
      position: sticky;
      bottom: 12px;
      z-index: 5;
      display: flex;
      justify-content: flex-end;
      width: 100%;
      pointer-events: none; /* el wrapper no captura clics */
    }
    .export-sticky-wrapper > *{
      pointer-events: auto; /* el botón sí recibe clics */
    }
    /* espacio de seguridad para que nada quede tapado */
    .swal2-html-container.export-sticky-padding{
      padding-bottom: 72px !important;
    }
  `;
  document.head.appendChild(style);

  function attrTxt(el, name){ try { return (el.getAttribute(name)||'').toLowerCase(); } catch(_){ return ''; } }
  function hasExcelIcon(el){
    for (const ic of el.querySelectorAll('i, svg, use')){
      const cls = (ic.className && (''+ic.className)) ? (''+ic.className).toLowerCase() : '';
      const t = attrTxt(ic,'title') + ' ' + attrTxt(ic,'aria-label') + ' ' + attrTxt(ic,'href') + ' ' + attrTxt(ic,'xlink:href');
      if (/(excel|file-excel|xlsx|download)/.test(cls + ' ' + t)) return true;
    }
    return false;
  }
  function isExportCandidate(el){
    const id  = (el.id||'').toLowerCase();
    const cls = (el.className||'').toLowerCase();
    const txt = (el.textContent||'').toLowerCase();
    const aria= attrTxt(el,'aria-label') + ' ' + attrTxt(el,'title');
    if (/(export|excel|xlsx|download)/.test(id+ ' ' + cls + ' ' + aria + ' ' + txt)) return true;
    if (hasExcelIcon(el)) return true;
    return false;
  }

  function findExportButton(popup){
    const buttons = popup.querySelectorAll('button, a, [role="button"]');
    // prefer el que esté más a la derecha y abajo (suele ser el FAB de export)
    let best = null, bestScore = -Infinity;
    for (const el of buttons){
      if (!isExportCandidate(el)) continue;
      const r = el.getBoundingClientRect();
      const score = r.bottom * 10000 + r.right;
      if (score > bestScore){
        bestScore = score;
        best = el;
      }
    }
    // si nada cumplió por texto/icono, usa pura geometría como fallback
    if (!best){
      for (const el of buttons){
        const r = el.getBoundingClientRect();
        const score = r.bottom * 10000 + r.right;
        if (score > bestScore){
          bestScore = score; best = el;
        }
      }
    }
    return best;
  }

  function setupSticky(popup){
    if (!popup) return;
    const container = popup.querySelector('.swal2-html-container');
    if (!container) return;
    const btn = findExportButton(popup);
    if (!btn) return;
    // ya está envuelto
    if (btn.parentElement && btn.parentElement.classList.contains('export-sticky-wrapper')) return;

    // agrega padding de seguridad
    container.classList.add('export-sticky-padding');

    // crea wrapper sticky al final del contenido
    const wrapper = document.createElement('div');
    wrapper.className = 'export-sticky-wrapper';
    container.appendChild(wrapper);
    // mueve el botón original dentro del wrapper (conserva handlers)
    wrapper.appendChild(btn);
  }

  function onDomChange(){
    const popup = document.querySelector('.swal2-container .swal2-popup');
    if (!popup) return;
    setupSticky(popup);
  }

  const mo = new MutationObserver(()=> setTimeout(onDomChange, 20));
  mo.observe(document.documentElement, { childList:true, subtree:true });

  if (document.readyState === 'complete') setTimeout(onDomChange, 60);
  else window.addEventListener('load', ()=> setTimeout(onDomChange, 60), { once:true });
})();



// === OVERRIDE: buildCombinedStatsHTML con gráfica de Unknown y lista copiable ===
function buildCombinedStatsHTML(stationRows, hourRows, stations, unknownRows){
  // Local escaper
  const escMap = {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'};
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, m => escMap[m]);

  const styles = `
    <style>
      .stats-grid{display:grid;grid-template-columns:1fr;gap:16px}
      .stats-section{background:#fff;border-radius:12px;box-shadow:0 1px 4px rgba(0,0,0,.06);padding:12px}
      .stats-title{font-weight:700;margin:4px 0 8px 0}
      .table-box{max-height:70vh;overflow:auto;border:1px solid rgba(0,0,0,.06);border-radius:10px;background:#fff;}
      .stats-table{width:100%;border-collapse:collapse}
      .stats-table th,.stats-table td{padding:8px 10px;border-bottom:1px solid rgba(0,0,0,.06);font-size:.92rem}
      .stats-table thead th{background:#0f1f2f;color:#fff;position:sticky;top:0;z-index:5}
      .bar{position:relative;height:10px;background:#e9edf3;border-radius:999px;overflow:hidden}
      .fill{position:absolute;left:0;top:0;bottom:0;width:0%;background:#5b7fff}
      .pct{white-space:nowrap}
      .brand-corner{position:absolute;left:8px;top:8px;height:22px;opacity:.85}
      /* Hidden PPH container kept for JS that expects it */
      .pph-hidden{display:none !important}
    </style>`;

  // Only the Utilization table (2nd section)
  const stationTable = `
    <div class="stats-section">
      <div class="stats-title">Utilization of Stations</div>
      <div class="table-box">
        <table class="stats-table">
          <thead>
            <tr>
              <th>Station</th>
              <th style="min-width:220px">Utilization</th>
              <th>%</th>
              <th>Count</th>
            </tr>
          </thead>
          <tbody>
            ${(stationRows||[]).map(r=>`
              <tr>
                <td>${esc(r.station)}</td>
                <td><div class="bar"><div class="fill" style="width:${r.pct}%"></div></div></td>
                <td class="pct">${r.pct}%</td>
                <td>${r.count}</td>
              </tr>`).join('')}
          </tbody>
        </table>
      </div>
    </div>`;

  // Keep a hidden PPH section so initPphTargetsPanel() doesn't break if called
  const stationOptions = ['<option value="__ALL__">All Machines</option>']
    .concat((stations||[]).map(s=>`<option value="${esc(s)}">${esc(s)}</option>`)).join('');
  const pphSection = `
    <div class="stats-section full-width pph-hidden">
      <img src="images/Vision/Vision_logo_Black.svg" alt="Vision" class="brand-corner">
      <h2 class="stats-subtitle">Targets per Machine/Station</h2>
      <div class="pph-grid">
        <div class="row-inline space-between">
          <div class="row-inline">
            <div>
              <label>Machine / Station</label><br/>
              <select id="pph-station-filter" class="select">${stationOptions}</select>
            </div>
            <div>
              <label>Global Target (PPH)</label><br/>
              <input id="pph-global-goal" type="number" class="input" placeholder="e.g. 120" min="0" step="1"/>
            </div>
          </div>
          <div class="row-inline">
            <div class="summary-box">
              <div>Total</div>
              <div id="pph-total">0</div>
            </div>
            <div class="summary-box">
              <div>PPH</div>
              <div id="pph-pph">0</div>
            </div>
            <div class="summary-box">
              <div>Efficiency</div>
              <div id="pph-eff">—</div>
            </div>
          </div>
        </div>
        <div class="table-box">
          <table class="stats-table">
            <thead><tr><th>Station</th><th>Target (PPH)</th><th></th><th></th></tr></thead>
            <tbody id="pph-rows"></tbody>
          </table>
        </div>
      </div>
    </div>`;

  return `${styles}
    <div class="stats-grid">
      ${stationTable}
      ${pphSection}
    </div>`;
}



// Hook: cuando se abra el modal de estadísticas, dibuja la gráfica de Unknown
document.addEventListener('click', function(e){
  const btn = e.target.closest('#view-stats-button');
  if (!btn) return;
  setTimeout(function(){
    try {
      const data = Array.isArray(window.rangeResultsData) ? window.rangeResultsData : [];
      const unknownRows = computeUnknownPerStation(data);
      renderUnknownChart(unknownRows, false);
      const toggle = document.getElementById('unknown-toggle-all');
      if (toggle){
        let showAll = false;
        toggle.addEventListener('click', () => {
          showAll = !showAll;
          renderUnknownChart(unknownRows, showAll);
          toggle.textContent = showAll ? 'Show top 20' : 'Show all';
        });
      }
    } catch(_) {}
  }, 140);
});




// === FALLBACK ROBUSTO: inyecta la gráfica aunque el modal existente no use nuestro HTML nuevo ===
(function setupUnknownChartAuto(){
  if (window.__unknownChartAutoSetup) return;
  window.__unknownChartAutoSetup = true;

  const tryInject = () => {
    const popup = document.querySelector('.swal2-popup');
    if (!popup) return;

    // Ubica la sección que contiene el título "Unknown per Station"
    const titles = popup.querySelectorAll('.stats-title');
    let section = null;
    for (const t of titles){
      if ((t.textContent || '').trim().toLowerCase() === 'unknown per station'){
        section = t.closest('.stats-section') || popup;
        break;
      }
    }
    if (!section || section.__unknownChartInjected) return;

    section.__unknownChartInjected = true;

    // Crea contenedor si no existe y colócalo ANTES de la tabla, si hay
    let chart = section.querySelector('#unknown-chart');
    if (!chart){
      chart = document.createElement('div');
      chart.id = 'unknown-chart';
      chart.className = 'chart-box';
      chart.style.marginBottom = '8px';
      const tableBox = section.querySelector('.table-box');
      if (tableBox) section.insertBefore(chart, tableBox);
      else section.prepend(chart);
    }

    // Renderiza con los datos actuales
    const data = Array.isArray(window.rangeResultsData) ? window.rangeResultsData : [];
    const unknownRows = (typeof computeUnknownPerStation === 'function')
      ? computeUnknownPerStation(data) : [];

    if (typeof renderUnknownChart === 'function'){
      renderUnknownChart(unknownRows, false);
    } else {
      chart.innerHTML = '<div class="muted">No se pudo renderizar la gráfica (renderUnknownChart no disponible).</div>';
    }

    // Toolbar (caption + toggle)
    let toolbar = section.querySelector('#unknown-toolbar');
    if (!toolbar){
      toolbar = document.createElement('div');
      toolbar.id = 'unknown-toolbar';
      toolbar.style.display = 'flex';
      toolbar.style.justifyContent = 'flex-end';
      toolbar.style.gap = '8px';
      toolbar.style.margin = '6px 0 4px';
      const caption = document.createElement('div');
      caption.className = 'muted';
      caption.id = 'unknown-caption';
      caption.textContent = `Top ${Math.min(unknownRows.length, 20)} de ${unknownRows.length}`;
      const btn = document.createElement('button');
      btn.className = 'btnx';
      btn.id = 'unknown-toggle-all';
      btn.textContent = 'Show all';
      toolbar.appendChild(caption);
      toolbar.appendChild(btn);
      const titleEl = section.querySelector('.stats-title');
      if (titleEl && titleEl.parentNode){
        titleEl.parentNode.insertBefore(toolbar, titleEl.nextSibling);
      } else {
        section.insertBefore(toolbar, chart);
      }
      let showAll = false;
      btn.addEventListener('click', () => {
        showAll = !showAll;
        renderUnknownChart(unknownRows, showAll);
        btn.textContent = showAll ? 'Show top 20' : 'Show all';
      });
    }
  };

  // Observa cambios en el DOM (apertura del modal)
  const obs = new MutationObserver(() => { tryInject(); });
  obs.observe(document.body, { childList: true, subtree: true });

  // Por si el modal ya está abierto cuando cargamos:
  setTimeout(tryInject, 300);
})();




/* ==========================================================================
   UNKNOWN PER STATION – CLEAN GRAPH INJECTOR (v5, debounced & safe)
   - Reemplaza la lista textual por una gráfica SVG (debajo de la tabla)
   - Elimina toolbars/textos sobrantes (Top 0 de 0, Show all, No hay datos...)
   - Lee datos directamente de la tabla para 1:1 con lo que ya ves
   - Usa "debounce" y banderas para evitar loops/infinite observers
   ========================================================================== */
(function(){
  if (window.__unknownCleanV5__) return;
  window.__unknownCleanV5__ = true;

  const ESC = (s)=>String(s??'').replace(/[&<>"']/g, m=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m]));
  let debounceTimer = null, running = false;

  function findSection(){
    const popup = document.querySelector('.swal2-popup');
    if (!popup) return null;
    const titles = popup.querySelectorAll('.stats-title, h2, h3');
    for (const t of titles){
      if ((t.textContent||'').trim().toLowerCase() === 'unknown per station'){
        return t.closest('.stats-section') || popup;
      }
    }
    return null;
  }

  function parseTable(section, limit=500){
    const tbl = section.querySelector('.stats-table');
    const rows = [];
    if (!tbl) return rows;
    const trs = tbl.querySelectorAll('tbody tr');
    const n = Math.min(trs.length, limit);
    for (let i=0;i<n;i++){
      const tr = trs[i];
      const tds = tr.querySelectorAll('td');
      if (tds.length >= 2){
        const st = (tds[0].textContent||'').trim();
        const val = parseInt((tds[1].textContent||'').replace(/[^\d\-]/g,''),10);
        if (st && !isNaN(val)) rows.push({station: st, unknown: val});
      }
    }
    rows.sort((a,b)=> (b.unknown - a.unknown) || a.station.localeCompare(b.station));
    return rows;
  }

  function drawChart(section, data){
    if (!section) return;
    // Clean extras once
    if (!section.dataset.unknownCleaned){
      section.dataset.unknownCleaned = "1";
      section.querySelectorAll('.unknown-phrases, #unknown-caption, #unknown-toggle-all').forEach(n=>n.remove());
      Array.from(section.querySelectorAll('div, p, span')).forEach(el=>{
        const txt = (el.textContent||'').toLowerCase().trim();
        if (txt.startsWith('no hay datos "unknown"')) el.remove();
        if (txt === 'show all') el.remove();
        if (/^top\s+\d+\s+de\s+\d+$/.test(txt)) el.remove();
      });
    }

    let chart = section.querySelector('#unknown-chart');
    const tableBox = section.querySelector('.table-box');
    if (!chart){
      chart = document.createElement('div');
      chart.id = 'unknown-chart';
      chart.className = 'chart-box';
      chart.style.marginTop = '8px';
      if (tableBox && tableBox.parentNode) tableBox.parentNode.insertBefore(chart, tableBox.nextSibling);
      else section.appendChild(chart);
    }

    if (!data.length){ chart.innerHTML = ''; return; }

    const width=960,leftLabel=320,rightPad=28,barH=22,gap=8,topPad=20,bottomPad=24;
    const maxVal = Math.max(1, ...data.map(d=>d.unknown));
    const chartW = width - leftLabel - rightPad;
    const height = topPad + bottomPad + data.length*(barH+gap) - gap;

    let bars = `
      <line x1="${leftLabel}" y1="${topPad}" x2="${leftLabel}" y2="${height-bottomPad}" stroke="#e5e7eb" stroke-width="1"></line>
      <line x1="${leftLabel}" y1="${height-bottomPad}" x2="${width-rightPad}" y2="${height-bottomPad}" stroke="#e5e7eb" stroke-width="1"></line>
    `;
    data.forEach((r,i)=>{
      const y = topPad + i*(barH+gap);
      const w = Math.max(1, Math.round((r.unknown/maxVal)*chartW));
      const valX = leftLabel + w + 6;
      const labelY = y + barH*0.75;
      bars += `
        <text x="${leftLabel-10}" y="${labelY}" text-anchor="end" font-size="12" fill="#111827"
              font-family="Inter, system-ui, -apple-system, Segoe UI, Roboto">${ESC(r.station)}</text>
        <rect x="${leftLabel}" y="${y}" width="${w}" height="${barH}" rx="6" ry="6" fill="#2563eb" opacity="0.9"></rect>
        <text x="${valX}" y="${labelY}" text-anchor="start" font-size="12" fill="#111827"
              font-family="Inter, system-ui, -apple-system, Segoe UI, Roboto">${r.unknown}</text>`;
    });

    chart.innerHTML = `
      <svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img"
           aria-label="Unknown per station" style="max-width:100%;height:auto;display:block">
        <rect x="0" y="0" width="${width}" height="${height}" fill="white"></rect>
        ${bars}
      </svg>`;
  }

  function runOnce(){
    if (running) return;
    running = true;
    try {
      const section = findSection();
      if (!section) return;

      // Si ya se pintó y los datos no cambiaron, evita re-render
      if (section.dataset.unknownRendered === "1") return;

      const data = parseTable(section);
      drawChart(section, data);
      section.dataset.unknownRendered = "1";
    } finally {
      running = false;
    }
  }

  // Debounce handler for mutations
  const onMut = () => {
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(runOnce, 200);
  };

  const mo = new MutationObserver(onMut);
  mo.observe(document.body, {childList:true, subtree:true});
  // Fire initial
  setTimeout(runOnce, 300);
})();
/* ============================ END CLEAN GRAPH INJECTOR (v5) ================= */



/* ==== Global stats builder (triple) ==== */
(function ensureGlobalBuildCombinedStats(){
  if (typeof window === 'undefined') return;
  if (typeof window.buildCombinedStatsHTML === 'function') return;

  window.buildCombinedStatsHTML = function(stationRows, hourRows, stations /*, unknownRows */){
    const escMap = {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'};
    const esc = (s) => String(s ?? '').replace(/[&<>"']/g, m => escMap[m]);

    const styles = `
      <style>
        .stats-grid{display:grid;grid-template-columns:1fr;gap:16px}
        @media (min-width:1200px){.stats-grid{grid-template-columns:1fr 1fr}}
        .stats-section{background:#fff;border-radius:12px;box-shadow:0 1px 4px rgba(0,0,0,.06);padding:12px}
        .stats-title{font-weight:700;margin:4px 0 8px 0}
        .stats-subtitle{font-weight:700;margin:4px 0 8px 0}
        .table-box{max-height:380px;overflow:auto;border:1px solid rgba(0,0,0,.06);border-radius:10px;background:#fff;}
        .stats-table{width:100%;border-collapse:collapse}
        .stats-table th,.stats-table td{padding:8px 10px;border-bottom:1px solid rgba(0,0,0,.06);font-size:.92rem}
        .stats-table thead th{background:#0f1f2f;color:#fff;position:sticky;top:0;z-index:5}
        .bar{position:relative;height:10px;background:#e9edf3;border-radius:999px;overflow:hidden}
        .fill{position:absolute;left:0;top:0;bottom:0;width:0%;background:#5b7fff}
        .pct{white-space:nowrap}
        .brand-corner{position:absolute;left:8px;top:8px;height:22px;opacity:.85}
        .full-width{grid-column:1 / -1}
        .pph-grid{display:grid;grid-template-columns:1fr;gap:14px}
        @media (min-width:880px){.pph-grid{grid-template-columns:1fr 1fr}}
        .row-inline{display:flex;gap:16px;align-items:flex-end;flex-wrap:wrap}
        .space-between{justify-content:space-between}
        .summary-box{min-width:120px;border:1px dashed rgba(0,0,0,.2);border-radius:10px;padding:8px 10px;text-align:center}
      </style>`;

    const stationTable = `
      <div class="stats-section">
        <div class="stats-title">Utilization of Stations</div>
        <div class="table-box">
          <table class="stats-table">
            <thead><tr><th>Station</th><th style="min-width:220px">Utilization</th><th>%</th><th>Count</th></tr></thead>
            <tbody>
              ${(stationRows||[]).map(r=>`
                <tr>
                  <td>${esc(r.station)}</td>
                  <td><div class="bar"><div class="fill" style="width:${r.pct}%"></div></div></td>
                  <td class="pct">${r.pct}%</td>
                  <td>${r.count}</td>
                </tr>`).join('')}
            </tbody>
          </table>
        </div>
      </div>`;

    const hoursTable = `
      <div class="stats-section">
        <div class="stats-title">Production per hour (Total)</div>
        <div class="table-box">
          <table class="stats-table">
            <thead><tr><th>Hour</th><th>Total</th></tr></thead>
            <tbody>
              ${(hourRows||[]).map(r=>`
                <tr>
                  <td>${esc(r.hour)}</td>
                  <td>${r.total}</td>
                </tr>`).join('')}
            </tbody>
          </table>
        </div>
      </div>`;

    const stationOptions = ['<option value="__ALL__">All Machines</option>']
      .concat((stations||[]).map(s=>`<option value="${esc(s)}">${esc(s)}</option>`)).join('');
    const pphSection = `
      <div class="stats-section full-width" style="position:relative">
        <img src="images/Vision/Vision_logo_Black.svg" alt="Vision" class="brand-corner">
        <br><br>
        <h2 class="stats-subtitle">Targets per Machine/Station</h2>
        <div class="pph-grid">
          <div class="row-inline space-between">
            <div class="row-inline">
              <div>
                <label>Machine / Station</label><br/>
                <select id="pph-station-filter" class="select">${stationOptions}</select>
              </div>
              <div>
                <label>Global Target (PPH)</label><br/>
                <input id="pph-global-goal" type="number" class="input" placeholder="e.g. 120" min="0" step="1"/>
              </div>
            </div>
            <div class="row-inline">
              <div class="summary-box"><div>Total</div><div id="pph-total">0</div></div>
              <div class="summary-box"><div>PPH</div><div id="pph-pph">0</div></div>
              <div class="summary-box"><div>Efficiency</div><div id="pph-eff">—</div></div>
            </div>
          </div>
          <div class="table-box">
            <table class="stats-table">
              <thead><tr><th>Station</th><th>Target (PPH)</th><th></th><th></th></tr></thead>
              <tbody id="pph-rows"></tbody>
            </table>
          </div>
        </div>
      </div>`;

    return `${styles}
      <div class="stats-grid">
        ${stationTable}
        ${hoursTable}
        ${pphSection}
      </div>`;
  };
})();
//TRACE DATA INSPECTOR 0.1//
/* ==== PATCH: helpers seguros para Trace Data Inspector ==== */

/** Escapar HTML (por si no existe ya) */
if (typeof window.esc !== 'function') {
  const MAP={'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'};
  window.esc = s => String(s ?? '').replace(/[&<>"']/g, m => MAP[m]);
}

/** ✅ Formateador de fecha/hora seguro (fallback) */
if (typeof window.formatDateTime !== 'function') {
  window.formatDateTime = function(dt) {
    try {
      const d = (dt instanceof Date) ? dt : new Date(dt);
      if (Number.isNaN(d.getTime())) return String(dt ?? '');
      return d.toLocaleString(undefined, {
        year:'numeric', month:'2-digit', day:'2-digit',
        hour:'2-digit', minute:'2-digit', second:'2-digit'
      });
    } catch (e) {
      return String(dt ?? '');
    }
  };
}

/** ✅ Badges de estado (fallbacks muy simples) */
if (typeof window.getStatusTextEnhanced !== 'function') {
  window.getStatusTextEnhanced = (status) =>
    status === 10000 ? 'Success' : (status === 10005 ? 'Failed' : 'Unknown');
}
if (typeof window.getStatusClassEnhanced !== 'function') {
  window.getStatusClassEnhanced = (status) =>
    status === 10000 ? 'status-success' : (status === 10005 ? 'status-error' : 'status-warning');
}

//TRACE DATA INSPECTOR 0.2//
/* ===== TRACE INSPECTOR — polished UI (replace previous IIFE) ===== */
(function addTraceInspectorIntoStats(){
  // 0) helpers/fallbacks seguros
  if (typeof window.esc !== 'function'){
    const MAP={'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}
    window.esc = s => String(s ?? '').replace(/[&<>"']/g, m => MAP[m]);
  }
  if (typeof window.formatDateTime !== 'function'){
    window.formatDateTime = function(dt){
      try{ const d=new Date(dt); if(isNaN(d))return String(dt??'');
        return d.toLocaleString(undefined,{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit'});
      }catch(_){ return String(dt??''); }
    };
  }
  if (typeof window.getStatusTextEnhanced !== 'function'){
    window.getStatusTextEnhanced = (s)=> s===10000?'Success':(s===10005?'Failed':'Unknown');
  }
  if (typeof window.getStatusClassEnhanced !== 'function'){
    window.getStatusClassEnhanced = (s)=> s===10000?'status-success':(s===10005?'status-error':'status-warning');
  }

  // 1) envolver buildCombinedStatsHTML (si existe) para anexar el inspector
  const _prevBuild = window.buildCombinedStatsHTML;
  window.buildCombinedStatsHTML = function(stationRows=[], hourRows=[], stations=[], unknownRows=[]){
    const base = (typeof _prevBuild === 'function')
      ? _prevBuild(stationRows, hourRows, stations, unknownRows)
      : `<div class="card"><div class="card-body muted">Statistics go here</div></div>`;

    const inspector = `
      <style>
        /* ====== visual common ====== */
        .status-badge{display:inline-block;padding:4px 10px;border-radius:999px;font-weight:700;font-size:.85rem}
        .status-success{background:#dcfce7;color:#166534}
        .status-error{background:#fee2e2;color:#991b1b}
        .status-warning{background:#fef9c3;color:#854d0e}
        .mono{font-family:ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono","Courier New", monospace}
        .subtle{opacity:.75}
        .ti-wrap{--ti-border:#e5e7eb;--ti-subtle:#f8fafc;--ti-muted:#64748b}
        .ti-chip{display:inline-flex;align-items:center;gap:6px;padding:4px 10px;border-radius:999px;background:#eef2ff;color:#3730a3;font-weight:700}
        .ti-chip-null{background:#fee2e2;color:#b91c1c}
        .ti-h{margin:0}
        .ti-muted{color:var(--ti-muted)}
        /* ====== toolbar ====== */
        .ti-toolbar{display:flex;gap:14px;align-items:center;justify-content:space-between;margin:10px 0 14px}
        .ti-toolbar .left{display:flex;gap:12px;align-items:center;flex-wrap:wrap}
        .ti-toolbar input[type="text"]{padding:8px 12px;border:1px solid var(--ti-border);border-radius:10px;min-width:260px}
        .ti-toolbar label{display:inline-flex;gap:8px;align-items:center}
        /* ====== table ====== */
        .ti-table{width:100%;border-collapse:separate;border-spacing:0}
        .ti-table thead th{position:sticky;top:0;background:#fff;padding:10px 12px;border-bottom:1px solid var(--ti-border);z-index:1}
        .ti-table tbody td{padding:10px 12px;border-bottom:1px solid #f1f5f9}
        .ti-table tbody tr:nth-child(odd){background:var(--ti-subtle)}
        .ti-actions{text-align:right;white-space:nowrap}
        .ti-btn{padding:8px 12px;border-radius:10px;border:0;cursor:pointer}
        .ti-btn-primary{background:#1f6feb;color:#fff;display:inline-flex;gap:8px;align-items:center;white-space:nowrap}
        .ti-badge-null{display:inline-block;padding:2px 10px;border-radius:999px;background:#fee2e2;color:#b91c1c;font-weight:800}
        .ti-pager{display:flex;gap:10px;align-items:center;justify-content:flex-end;margin-top:10px}
        .ti-pager button{padding:6px 10px;border-radius:8px;border:1px solid var(--ti-border);background:#fff;cursor:pointer}
        /* ====== detail modal ====== */
        .ti-detail{display:flex;flex-direction:column;gap:14px}
        .ti-detail-header{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;border-bottom:1px solid var(--ti-border);padding-bottom:10px}
        .ti-detail-id{display:grid;gap:4px}
        .ti-detail-id .lbl{font-weight:700;font-size:.9rem;opacity:.7}
        .ti-card{border:1px solid var(--ti-border);border-radius:14px;padding:12px}
        .ti-card h5{margin:0 0 8px 0;font-size:1rem}
        .ti-kv{display:grid;grid-template-columns:220px 1fr;gap:8px 12px}
        .ti-null{background:#fff1f2;color:#9f1239;border-radius:8px;padding:0 6px;display:inline-block}
        .ti-grid-2{display:grid;grid-template-columns:1fr 1fr;gap:14px}
        .ti-grid-2 .ti-card{height:100%}
        .ti-proc .tbl{width:100%;border-collapse:collapse}
        .ti-proc .tbl th,.ti-proc .tbl td{border:1px solid #eef2f7;padding:8px 10px;text-align:left}
        .ti-proc .tbl th{background:#f8fafc}
        .ti-link{color:#2563eb;text-decoration:underline;cursor:pointer}
        .ti-pre{white-space:pre-wrap;max-height:50vh;overflow:auto;border:1px solid var(--ti-border);border-radius:10px;padding:10px;background:#0b1020;color:#c9e3ff}
      </style>

      <section id="trace-inspector" class="card ti-wrap" style="margin-top:18px">
        <div class="card-header" style="background:#0f172a;color:#fff;border-radius:12px 12px 0 0">
          <h3 class="ti-h">Trace Data Inspector</h3>
          <div class="ti-muted" style="margin-top:4px">Visualiza y detecta rápidamente campos <span class="status-error" style="background:transparent;color:#fda4af;padding:0">NULL</span> por pieza.</div>
        </div>
        <div class="card-body">
          <div class="ti-toolbar">
            <div class="left">
              <input id="trace-search" type="text" placeholder="Search JSN / Station..." />
              <label><input id="trace-only-nulls" type="checkbox" /> Only records with NULLs</label>
            </div>
            <div class="right">
              <label class="subtle">Items per page:
                <select id="trace-ipp"><option>10</option><option selected>15</option><option>20</option><option>30</option><option>50</option></select>
              </label>
            </div>
          </div>

          <table class="ti-table">
            <colgroup>
              <col style="width:34%"><!-- JSN -->
              <col style="width:22%"><!-- Station -->
              <col style="width:14%"><!-- Status -->
              <col style="width:18%"><!-- Date/Time -->
              <col style="width:8%"><!-- Nulls -->
              <col style="width:4%"><!-- Actions -->
            </colgroup>
            <thead>
              <tr>
                <th>JSN</th><th>Station</th><th>Status</th><th>Date/Time</th><th>Nulls</th><th></th>
              </tr>
            </thead>
            <tbody id="trace-tbody"><tr><td colspan="6" class="subtle">Loading...</td></tr></tbody>
          </table>
          <div class="ti-pager">
            <button id="trace-prev">Prev</button>
            <span id="trace-page" class="subtle">Page 1/1</span>
            <button id="trace-next">Next</button>
          </div>
        </div>
      </section>
    `;
    return base + inspector;
  };

  // 2) observa apertura de modal y monta el inspector
  const mo = new MutationObserver(() => {
    const root = document.querySelector('.stats-popup #trace-inspector');
    if (root && !root.dataset.ready){
      root.dataset.ready = '1';
      try { initTraceInspector(); } catch(e){ console.error('TraceInspector init error:', e); }
    }
  });
  mo.observe(document.body, { childList:true, subtree:true });

  // ====== lógica ======
  function countNullsAndPaths(obj){
    let n=0, paths=[];
    const seen=new WeakSet();
    const walk=(v,p)=>{
      if (v===null || v===undefined || v===''){ n++; paths.push(p||'(root)'); return; }
      if (typeof v!=='object') return;
      if (seen.has(v))return; seen.add(v);
      if (Array.isArray(v)){ v.forEach((it,i)=>walk(it, p?`${p}[${i}]`:`[${i}]`)); return; }
      Object.entries(v).forEach(([k,val])=>walk(val, p?`${p}.${k}`:k));
    };
    walk(obj,'');
    return {count:n, paths};
  }

  function lastStatus(item){
    const procs = Array.isArray(item?.process) ? item.process.slice() : (item?.process ? [item.process] : []);
    procs.sort((a,b)=>new Date(b.timestamp) - new Date(a.timestamp));
    const p0 = procs[0] || {};
    const text = getStatusTextEnhanced(p0.result_status, p0);
    const cls  = getStatusClassEnhanced(p0.result_status, p0);
    return { text, cls, proc: p0 };
  }

  function initTraceInspector(){
    const data = Array.isArray(window.rangeResultsData) ? window.rangeResultsData : [];
    const tbody = document.getElementById('trace-tbody');
    const prev  = document.getElementById('trace-prev');
    const next  = document.getElementById('trace-next');
    const page  = document.getElementById('trace-page');
    const input = document.getElementById('trace-search');
    const onlyN = document.getElementById('trace-only-nulls');
    const ippEl = document.getElementById('trace-ipp');

    let itemsPerPage = parseInt(ippEl?.value || '15',10);
    let currentPage  = 1;
    let query = '';
    let filterNulls = false;

    const withMeta = data.map((it, idx) => {
      const jsn = it?.part?.jsn || '';
      const st  = it?.station?.station_name || 'Unknown';
      const ts  = it?.part?.timestamp || '';
      const stt = lastStatus(it);
      const {count, paths} = countNullsAndPaths(it);
      return { idx, jsn, station: st, ts, status: stt.text, statusCls: stt.cls, nulls: count, nullPaths: paths, raw: it };
    });

    function applyFilter(){
      const q = (query||'').toLowerCase();
      let rows = withMeta.filter(r =>
        (!filterNulls || r.nulls > 0) &&
        (q === '' || r.jsn.toLowerCase().includes(q) || r.station.toLowerCase().includes(q))
      );
      rows.sort((a,b)=> (b.nulls - a.nulls) || (new Date(b.ts)-new Date(a.ts)));
      return rows;
    }

    function render(){
      const rows = applyFilter();
      const total = rows.length;
      const pages = Math.max(1, Math.ceil(total / itemsPerPage));
      currentPage = Math.min(currentPage, pages);

      const start = (currentPage-1)*itemsPerPage;
      const slice = rows.slice(start, start+itemsPerPage);

      tbody.innerHTML = '';
      if (!slice.length){
        tbody.innerHTML = `<tr><td colspan="6" class="subtle">No results.</td></tr>`;
      } else {
        const frag = document.createDocumentFragment();
        slice.forEach(r => {
          const tr = document.createElement('tr');
          const nullTitle = r.nullPaths.slice(0,20).join('\n') + (r.nullPaths.length>20?' …':'');
          tr.innerHTML = `
            <td class="mono">${esc(r.jsn)}</td>
            <td>${esc(r.station)}</td>
            <td><span class="status-badge ${esc(r.statusCls)}">${esc(r.status)}</span></td>
            <td>${r.ts ? esc(formatDateTime(r.ts)) : '-'}</td>
            <td><span class="ti-badge-null" title="${esc(nullTitle)}">${r.nulls}</span></td>
            <td class="ti-actions">
              <button class="ti-btn ti-btn-primary btn-inspect" data-i="${r.idx}">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" style="margin-top:-1px"><path d="M21 21l-4.35-4.35M10 18a8 8 0 1 1 0-16 8 8 0 0 1 0 16Z"/></svg>
                Inspect
              </button>
            </td>
          `;
          frag.appendChild(tr);
        });
        tbody.appendChild(frag);
      }

      prev.disabled = currentPage<=1;
      next.disabled = currentPage>=pages;
      page.textContent = `Page ${currentPage}/${pages}`;
    }

    function showDetail(idx){
  const rec = withMeta.find(x=>x.idx==idx);
  if (!rec) return;
  const it = rec.raw;

  Swal.fire({
    title: 'Trace Detail',
    width: '1100px',
    html: buildDetailHTML(it, rec),
    showCloseButton: true,
    showConfirmButton: false,   // ocultamos "OK"
    showDenyButton: true,       // usamos el deny como "Back"
    denyButtonText: '← Back to Statistics',
    denyButtonColor: '#e5e7eb',
    customClass: { popup: 'stats-popup' },
    didOpen: (popup) => {
      // Botón Copy JSON (se mantiene)
      const copy = document.createElement('button');
      copy.textContent = 'Copy JSON';
      copy.className = 'ti-btn';
      copy.style.cssText = 'position:absolute;right:14px;top:12px;padding:6px 10px;border-radius:8px;border:1px solid #e5e7eb;background:#fff;cursor:pointer';
      copy.onclick = () => {
        try { navigator.clipboard.writeText(JSON.stringify(it, null, 2)); Swal.fire({icon:'success',title:'Copied!'}); }
        catch(e){ console.error(e); }
      };
      popup.appendChild(copy);

      // Botón Back adicional arriba a la izquierda (opcional visual)
      const back = document.createElement('button');
      back.textContent = '← Back';
      back.className = 'ti-btn';
      back.style.cssText = 'position:absolute;left:14px;top:12px;padding:6px 10px;border-radius:8px;border:1px solid #e5e7eb;background:#fff;cursor:pointer';
      back.onclick = () => window.__backToStats();
      popup.appendChild(back);

      // Delegado "View raw"
      popup.addEventListener('click', (ev)=>{
        const a = ev.target.closest('[data-raw]');
        if(!a) return;
        const raw = a.getAttribute('data-raw') || '';
        Swal.fire({
          title:'Process result_data',
          width:'1000px',
          html:`<div class="ti-pre mono">${esc(raw || '(empty)')}</div>`,
          confirmButtonText:'Close'
        });
      });
    }
  }).then(res => {
    if (res.isDenied) {   // si el usuario presiona el botón Back de SweetAlert2
      window.__backToStats();
    }
  });
}


    input?.addEventListener('input', e => { query = e.target.value || ''; currentPage=1; render(); });
    onlyN?.addEventListener('change', e => { filterNulls = !!e.target.checked; currentPage=1; render(); });
    ippEl?.addEventListener('change', e => { itemsPerPage = parseInt(e.target.value||'15',10); currentPage=1; render(); });
    prev?.addEventListener('click', () => { currentPage=Math.max(1, currentPage-1); render(); });
    next?.addEventListener('click', () => { currentPage=currentPage+1; render(); });
    tbody?.addEventListener('click', (ev) => {
      const btn = ev.target.closest('.btn-inspect');
      if (!btn) return;
      const i = btn.getAttribute('data-i');
      // === Helper global para regresar al modal de estadísticas ===
window.__backToStats = function () {
  try { Swal.close(); } catch (_) {}
  // Si existe tu función original que abre el modal, úsala
  if (typeof window.onOpenStatsModal === 'function') {
    // reabrimos el modal de estadísticas completo (con Inspector)
    setTimeout(() => window.onOpenStatsModal(), 0);
    return;
  }
  // Fallback: intenta reconstruir con buildCombinedStatsHTML
  try {
    const html = (typeof window.buildCombinedStatsHTML === 'function')
      ? window.buildCombinedStatsHTML([], [], [], [])
      : '<div class="card"><div class="card-body">Statistics</div></div>';
    Swal.fire({
      title: 'Statistics',
      width: '1100px',
      html,
      showCloseButton: true,
      showConfirmButton: false,
      customClass: { popup: 'stats-popup' }
    });
  } catch (e) {
    console.error('No se pudo reabrir Statistics:', e);
  }
};

      showDetail(i);
    });

    render();
  }

  function flag(v){
    return (v===null || v===undefined || v==='') ? `<span class="ti-null">NULL</span>` : esc(String(v));
  }

  function kvGrid(obj){
    if (!obj) return '<div class="subtle">No data</div>';
    return `<div class="ti-kv">
      ${Object.entries(obj).map(([k,v])=>`<div class="k"><strong>${esc(k)}</strong></div><div class="v">${flag(v)}</div>`).join('')}
    </div>`;
  }

  function buildProcessTable(list){
    const arr = Array.isArray(list)? list : (list ? [list] : []);
    if (!arr.length) return '<div class="subtle">No process data</div>';
    const th = `
      <tr>
        <th>ID</th><th>Timestamp</th><th>Station</th><th>Status</th>
        <th>Exec</th><th>Bypass</th><th>Container</th><th>Data (preview)</th>
      </tr>`;
    const trs = arr.map(p=>{
      const status = getStatusTextEnhanced(p.result_status, p);
      const cls = getStatusClassEnhanced(p.result_status, p);
      const preview = (p.result_data||'').toString().slice(0,120).replace(/\s+/g,' ');
      return `
        <tr>
          <td class="mono">${flag(p.id)}</td>
          <td>${flag(p.timestamp ? formatDateTime(p.timestamp) : '')}</td>
          <td>${esc(p.station_name || '')} <span class="subtle">(ID ${flag(p.station_id)})</span></td>
          <td><span class="status-badge ${esc(cls)}">${esc(status)}</span></td>
          <td>${flag(p.execute_function)}</td>
          <td>${flag(p.bypass_enable)}</td>
          <td class="mono">${flag(p.container_serial)}</td>
          <td class="mono">${preview ? esc(preview) + ' ' : ''}<span class="ti-link" data-raw="${esc(p.result_data||'')}">View raw</span></td>
        </tr>`;
    }).join('');
    return `<div class="ti-proc"><table class="tbl"><thead>${th}</thead><tbody>${trs}</tbody></table></div>`;
  }

  // ===== Replace ONLY this function =====
// ===== Replace ONLY this function =====
// ===== Replace ONLY this function =====
// ===== Replace ONLY this function =====
function buildDetailHTML(it, rec) {
  // --- helpers locales (autosuficientes) ---
  const MAP = {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'};
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, m => MAP[m]);
  const isNullish = v => v === null || v === undefined || v === '';
  const flag = (v) => isNullish(v)
    ? `<span class="ti-null">NULL</span>`
    : `<span>${esc(String(v))}</span>`;

  // fila de 2 pares (k1:v1 | k2:v2)
  const row2 = (k1, v1, k2, v2) => `
    <tr>
      <td class="kv-key">${esc(k1 ?? '')}</td>
      <td class="kv-val">${isNullish(v1) ? `<span class="ti-null">NULL</span>` : esc(v1)}</td>
      <td class="kv-key">${esc(k2 ?? '')}</td>
      <td class="kv-val">${isNullish(v2) ? (k2 ? `<span class="ti-null">NULL</span>` : '') : esc(v2)}</td>
    </tr>`;

  // ZPL en una sola celda (colspan=3) con colapso
  function zplRow(v){
    const content = isNullish(v) ? `<span class="ti-null">NULL</span>` : (()=>{
      const txt = String(v);
      const preview = txt.length > 120 ? txt.slice(0,120) + '…' : txt;
      return `<details class="ti-details">
        <summary><span class="mono">${esc(preview)}</span> <em class="link">view full</em></summary>
        <pre class="ti-pre mono">${esc(txt)}</pre>
      </details>`;
    })();
    return `<tr><td class="kv-key">zpl</td><td class="kv-val" colspan="3">${content}</td></tr>`;
  }

  // último proceso por estación (si no hay helper global, se colapsa aquí)
  function collapseByStationLocal(list){
    const map = new Map();
    for (const p of list) {
      const key = p?.station_name ?? p?.station_id ?? '—';
      const ts = p?.timestamp ? new Date(p.timestamp).valueOf() : -1;
      if (!map.has(key) || ts >= (map.get(key)?.__ts ?? -1)) {
        map.set(key, {...p, __ts: ts});
      }
    }
    return [...map.values()];
  }

  function getStatusClassFallback(s){
    const t = String(s ?? '').toLowerCase();
    if (t.includes('success') || t.includes('ok') || t.includes('pass')) return 'status-success';
    if (t.includes('fail') || t.includes('error')) return 'status-error';
    return 'status-warning';
  }

  function getLatest(){
    try{
      if (typeof getLatestStatusFromData === 'function') return getLatestStatusFromData(it);
    }catch(_){}
    return { text:'Unknown', className:'status-warning' };
  }

  // NULL paths (si no vienen en rec)
  function collectNullPaths(root){
    const paths = []; const seen = new WeakSet();
    (function walk(x, base=''){
      if (x && typeof x === 'object'){
        if (seen.has(x)) return; seen.add(x);
        for (const k of Object.keys(x)){
          const v = x[k]; const p = base ? `${base}.${k}` : k;
          if (v === null || v === undefined || v === '') paths.push(p);
          else if (typeof v === 'object') walk(v, p);
        }
      }
    })(root);
    return paths;
  }

  // --- meta ---
  const latest = getLatest();
  const statusText = rec?.status || latest?.text || 'Unknown';
  const statusCls  = rec?.statusCls || latest?.className || getStatusClassFallback(statusText);
  const station    = it?.station?.station_name || 'Unknown';
  const partTime   = it?.part?.timestamp ? formatDateTime(it.part.timestamp) : null;

  const nullPaths  = Array.isArray(rec?.nullPaths) ? rec.nullPaths : collectNullPaths(it);
  const nullCount  = nullPaths.length;

  // --- tablas anidadas ---
  function processNestedTable(proc){
    let list = Array.isArray(proc) ? proc : (proc ? [proc] : []);
    if (!list.length) return '<div class="subtle">Sin proceso</div>';
    if (typeof collapseProcessesByStation === 'function') {
      try { list = collapseProcessesByStation(list); } catch(_){}
    } else {
      list = collapseByStationLocal(list);
    }
    const rows = list.map(p => `
      <tr>
        <td class="mono">${esc(p?.station_name ?? p?.station_id ?? '—')}</td>
        <td><span class="badge ${esc(
              (typeof getStatusClassEnhanced === 'function')
                ? getStatusClassEnhanced(p?.result_status, p)
                : getStatusClassFallback(p?.result_status)
            )}">
            ${(typeof getStatusTextEnhanced === 'function')
               ? esc(getStatusTextEnhanced(p?.result_status, p))
               : esc(String(p?.result_status ?? 'Unknown'))}
        </span></td>
        <td>${p?.timestamp ? esc(formatDateTime(p.timestamp)) : `<span class="ti-null">NULL</span>`}</td>
      </tr>`).join('');
    return `<table class="tbl nested">
      <thead><tr><th>Station</th><th>Status</th><th>Date/Time</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>`;
  }

  function marriageNestedTable(arrIn){
    const arr = Array.isArray(arrIn) ? arrIn : (arrIn ? [arrIn] : []);
    if (!arr.length) return '<div class="subtle">Sin datos</div>';
    const rows = arr.map(m => `
      <tr>
        <td class="mono">${isNullish(m?.jsn) ? '<span class="ti-null">NULL</span>' : esc(m.jsn)}</td>
        <td class="mono">${isNullish(m?.lead_jsn) ? '<span class="ti-null">NULL</span>' : esc(m.lead_jsn)}</td>
        <td>${m?.timestamp ? esc(formatDateTime(m.timestamp)) : '<span class="ti-null">NULL</span>'}</td>
      </tr>`).join('');
    return `<table class="tbl nested">
      <thead><tr><th>JSN</th><th>Lead JSN</th><th>Date/Time</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>`;
  }

  // --- estilos tabla principal (tema azul marino) ---
  const style = `
  <style>
    .detail-table{width:100%;border-collapse:collapse;font-size:14px;background:#fff}
    .detail-table th,.detail-table td{border:1px solid #e6edf5;padding:8px 10px;vertical-align:top}
    .detail-table .section-th{background:#0f172a;color:#fff;font-size:16px;text-align:left}
    .detail-table .subsection-th{background:#eef2ff;color:#0f172a;text-align:left}
    .kv-key{width:22%;font-weight:600;color:#0b1220;background:#fbfdff}
    .kv-val{width:28%;color:#111827;word-break:break-word}
    .summary{display:flex;flex-wrap:wrap;gap:8px;border:0;padding:8px 0}
    .badge{display:inline-block;padding:4px 10px;border-radius:999px;font-weight:700;font-size:.85rem;background:#eef2ff;color:#3730a3}
    .badge.status-success{background:#dcfce7;color:#166534}
    .badge.status-error{background:#fee2e2;color:#991b1b}
    .badge.status-warning{background:#fef9c3;color:#854d0e}
    .badge.null{background:#fee2e2;color:#b91c1c}
    .tbl.nested{width:100%;border-collapse:collapse;font-size:13px}
    .tbl.nested th,.tbl.nested td{border:1px solid #eef2f7;padding:6px 8px}
    .tbl.nested th{background:#f8fafc}
    .ti-null{background:#fff1f2;color:#9f1239;border-radius:8px;padding:0 6px;display:inline-block}
    .mono{font-family:ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono","Courier New", monospace}
    .subtle{opacity:.75}
    .ti-pre{white-space:pre-wrap;max-height:36vh;overflow:auto;border:1px solid #e6edf5;border-radius:8px;padding:10px;background:#0b1020;color:#c9e3ff}
    .ti-details>summary{cursor:pointer;list-style:none}
    .ti-details>summary::-webkit-details-marker{display:none}
    .ti-details .link{color:#2563eb;margin-left:6px}
  </style>`;

  // --- construir tabla principal ---
  const stationName = station;
  const jsn = it?.part?.jsn;

  let html = `${style}<div class="ti-modal"><table class="detail-table">`;

  // cabecera (título)
  html += `<thead>
    <tr><th class="section-th" colspan="4">Traceability detail</th></tr>
  </thead><tbody>`;

  // resumen (badges dentro de una sola fila)
  const nullTip = esc(nullPaths.slice(0,30).join('\n') + (nullPaths.length>30?' …':''));
  html += `<tr><td colspan="4">
    <div class="summary">
      <span class="badge ${esc(statusCls)}">${esc(statusText)}</span>
      <span class="badge">Station: <strong>${esc(stationName)}</strong></span>
      <span class="badge">JSN: <span class="mono">${isNullish(jsn) ? '—' : esc(jsn)}</span></span>
      <span class="badge">Part date: ${isNullish(partTime) ? '<span class="ti-null">NULL</span>' : esc(partTime)}</span>
      <span class="badge null" title="${nullTip}">${nullCount} NULL</span>
    </div>
  </td></tr>`;

  // PIEZA
  html += `<tr><th class="subsection-th" colspan="4">Part</th></tr>`;
  html += row2('id', it?.part?.id, 'jsn', it?.part?.jsn);
  html += row2('gok', it?.part?.gok, 'catid', it?.catid?.jsn_catid);
  html += row2('description', it?.catid?.description, '', '');
  html += zplRow(it?.part?.zpl);

  // JSN LÍDER
  html += `<tr><th class="subsection-th" colspan="4">Lead JSN</th></tr>`;
  html += row2('lead_jsn', it?.lead_jsn_list?.lead_jsn,
               'timestamp', it?.lead_jsn_list?.timestamp ? formatDateTime(it.lead_jsn_list.timestamp) : null);

  // ESTACIÓN
  html += `<tr><th class="subsection-th" colspan="4">Station</th></tr>`;
  html += row2('station_id', it?.station?.station_id, 'station_name', it?.station?.station_name);
  html += row2('group_id', it?.station?.group_id, 'expected_marriage_count', it?.station?.expected_marriage_count);

  // STATION GROUP
  html += `<tr><th class="subsection-th" colspan="4">Station group</th></tr>`;
  html += row2('group_id', it?.station_group?.group_id, 'group_name', it?.station_group?.group_name);

  // PROCESO (tabla anidada)
  html += `<tr><th class="subsection-th" colspan="4">Process (last per station)</th></tr>`;
  html += `<tr><td colspan="4">${processNestedTable(it?.process)}</td></tr>`;

  // MATRIMONIO (si existe)
  if (it?.marriage || (Array.isArray(it?.marriage) && it.marriage.length)) {
    html += `<tr><th class="subsection-th" colspan="4">Marriage</th></tr>`;
    html += `<tr><td colspan="4">${marriageNestedTable(it?.marriage)}</td></tr>`;
  }

  // CAMPOS NULL
  html += `<tr><th class="subsection-th" colspan="4">NULL fields detected (${nullCount})</th></tr>`;
  if (nullCount) {
    const rows = nullPaths.map((p,i)=>`<tr><td>${i+1}</td><td class="mono">${esc(p)}</td></tr>`).join('');
    html += `<tr><td colspan="4">
      <table class="tbl nested">
        <thead><tr><th>#</th><th>Field path</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </td></tr>`;
  } else {
    html += `<tr><td colspan="4" class="subtle">No se detectaron campos NULL en este registro.</td></tr>`;
  }

  html += `</tbody></table></div>`;
  return html;
}




})();

/* === SweetAlert2 center actions: resilient MutationObserver + CSS === */
(() => {
  const cssId = 'swal-center-actions-global';
  if (!document.getElementById(cssId)) {
    const style = document.createElement('style');
    style.id = cssId;
    style.textContent = `
      .swal2-container .swal2-actions{
        justify-content:center !important;
        width:100% !important;
        gap:8px !important;
      }
      .swal2-container .swal2-actions .swal2-styled:only-child{
        margin-left:auto !important;
        margin-right:auto !important;
      }
      .swal2-container .swal2-actions .swal2-styled{ margin:0 6px !important; }
    `;
    document.head.appendChild(style);
  }

  function applyCenter(root=document){
    const nodes = root.querySelectorAll?.('.swal2-container .swal2-actions');
    nodes?.forEach(actions => {
      if (actions.dataset.centered) return;
      actions.style.justifyContent = 'center';
      actions.style.width = '100%';
      actions.style.gap = '8px';
      const btns = actions.querySelectorAll('.swal2-styled');
      if (btns.length === 1) {
        btns[0].style.marginLeft = 'auto';
        btns[0].style.marginRight = 'auto';
      }
      actions.dataset.centered = '1';
    });
  }

  // Run now and on next microtask (some popups mount after style injection)
  applyCenter();
  setTimeout(applyCenter, 0);

  // Observe DOM for any future SweetAlert popups
  const obs = new MutationObserver(() => applyCenter());
  obs.observe(document.documentElement, { childList:true, subtree:true });
})();


// --- Seguro final: centra botones en cuanto abra cualquier SweetAlert2 ---
(function ensureSwalCentering(){
  function monkeyPatch() {
    if (!window.Swal || !Swal.fire) return false;
    const orig = Swal.fire.bind(Swal);
    Swal.fire = function (optsOrTitle, text, icon){
      const opts = (typeof optsOrTitle === 'object' && optsOrTitle) 
        ? {...optsOrTitle} 
        : { title: optsOrTitle, text, icon };

      // Fuerza clase y estilo en línea para el contenedor de botones
      opts.customClass = { ...(opts.customClass||{}), actions: 'swal2-actions-center' };
      const prevWillOpen = opts.willOpen;
      opts.willOpen = (popup) => {
        try {
          const actions = popup.querySelector('.swal2-actions');
          if (actions){
            actions.style.justifyContent = 'center';
            actions.style.width = '100%';
            actions.style.gap = '8px';
            const btns = actions.querySelectorAll('.swal2-styled');
            if (btns.length === 1) {
              btns[0].style.marginLeft = 'auto';
              btns[0].style.marginRight = 'auto';
            }
          }
        } catch {}
        if (typeof prevWillOpen === 'function') prevWillOpen(popup);
      };

      return orig(opts);
    };
    return true;
  }

  if (!monkeyPatch()) {
    // Si aún no existe Swal (por caché/orden de carga), reintenta cuando cargue la página
    window.addEventListener('load', monkeyPatch, { once:true });
  }
})();

/* Ultra center hook: ensures OK button is centered via inline styles */
(() => {
  function center(actions){
    if(!actions) return;
    try{
      actions.style.setProperty('display','block','important');
      actions.style.setProperty('text-align','center','important');
      actions.style.setProperty('width','100%','important');
      const btns = actions.querySelectorAll('.swal2-styled');
      btns.forEach(b => {
        b.style.setProperty('display','inline-block','important');
        b.style.setProperty('margin-left','auto','important');
        b.style.setProperty('margin-right','auto','important');
        b.style.setProperty('float','none','important');
      });
    }catch(e){}
  }
  function patch(){
    if(!window.Swal || !Swal.fire || Swal.__ultraCenterPatched) return;
    const orig = Swal.fire.bind(Swal);
    Swal.__ultraCenterPatched = true;
    Swal.fire = (a,b,c)=>{
      const opts = (typeof a==='object' && a) ? {...a} : { title:a, text:b, icon:c };
      const w = opts.willOpen, d = opts.didOpen;
      opts.willOpen = (p)=>{ center(p.querySelector('.swal2-actions')); if(typeof w==='function') w(p); };
      opts.didOpen  = (p)=>{ center(p.querySelector('.swal2-actions')); if(typeof d==='function') d(p); };
      return orig(opts);
    };
  }
  // Run now and on load; also observe DOM
  patch();
  window.addEventListener('load', patch, {once:true});
  const mo = new MutationObserver(()=>{
    document.querySelectorAll('.swal2-actions').forEach(center);
  });
  mo.observe(document.documentElement, {childList:true, subtree:true});
})();

// Fuerza por defecto NO mostrar Cancel/Deny en SweetAlert2
(() => {
  if (!window.Swal || !Swal.fire || window.__hideCancelDeny__) return;
  const orig = Swal.fire.bind(Swal);
  window.__hideCancelDeny__ = true;
  Swal.fire = (a, b, c) => {
    const opts = (typeof a === 'object' && a) ? { ...a } : { title: a, text: b, icon: c };
    if (opts.showCancelButton === undefined) opts.showCancelButton = false;
    if (opts.showDenyButton === undefined)   opts.showDenyButton   = false;
    return orig(opts);
  };
})();



/* === Forzar que NO existan Cancel/Deny en cualquier SweetAlert2 === */
(() => {
  function killButtons(popup){
    try{
      const deny   = popup.querySelector('.swal2-deny');
      const cancel = popup.querySelector('.swal2-cancel');
      if (deny)   deny.remove();
      if (cancel) cancel.remove();

      // re-centrar el confirm por si quedó solo
      const actions = popup.querySelector('.swal2-actions');
      const confirm = popup.querySelector('.swal2-confirm');
      if (actions){
        actions.style.justifyContent = 'center';
        actions.style.width = '100%';
      }
      if (confirm){
        confirm.style.marginLeft  = 'auto';
        confirm.style.marginRight = 'auto';
        confirm.style.float = 'none';
      }
    }catch(_){}
  }

  function patch(){
    if (!window.Swal || !Swal.fire || window.__noCancelDeny__) return;
    const orig = Swal.fire.bind(Swal);
    window.__noCancelDeny__ = true;

    // Hook global a todos los Swal.fire
    Swal.fire = (a,b,c) => {
      const opts = (typeof a === 'object' && a) ? { ...a } : { title:a, text:b, icon:c };

      // Fuerza SIEMPRE ambos en false (incluso si el caller los puso true)
      opts.showCancelButton = false;
      opts.showDenyButton   = false;

      // Mata los botones si ya fueron creados por otro lado
      const prevWillOpen = opts.willOpen;
      const prevDidOpen  = opts.didOpen;
      opts.willOpen = (popup) => { killButtons(popup); if (typeof prevWillOpen==='function') prevWillOpen(popup); };
      opts.didOpen  = (popup) => { killButtons(popup); if (typeof prevDidOpen==='function')  prevDidOpen(popup);  };

      return orig(opts);
    };
  }

  // Ejecuta ahora y al cargar la página por si Swal aún no existe
  patch();
  window.addEventListener('load', patch, { once:true });

  // Por si algún popup se crea sin pasar por el hook (mixins raros), observa el DOM
  new MutationObserver(() => {
    document.querySelectorAll('.swal2-container .swal2-actions').forEach(killButtons);
  }).observe(document.documentElement, { childList:true, subtree:true });
})();


// === Centro definitivo para SweetAlert2 cuando queda solo "OK" ===
(function centerSwalOkAlways(){
  function center(actions){
    if (!actions) return;
    // contenedor de botones
    actions.style.setProperty('display', 'flex', 'important');
    actions.style.setProperty('justify-content', 'center', 'important');
    actions.style.setProperty('align-items', 'center', 'important');
    actions.style.setProperty('width', '100%', 'important');

    // botón OK
    const ok = actions.querySelector('.swal2-confirm');
    if (ok){
      ok.style.setProperty('margin-left', 'auto', 'important');
      ok.style.setProperty('margin-right','auto', 'important');
      ok.style.setProperty('float', 'none', 'important');
      ok.style.setProperty('display','inline-block','important');
    }
  }

  // Parchea Swal.fire (si existe)
  if (window.Swal && Swal.fire && !Swal.__centerOkPatched){
    const orig = Swal.fire.bind(Swal);
    Swal.__centerOkPatched = true;
    Swal.fire = (a,b,c)=>{
      const opts = (typeof a==='object' && a) ? { ...a } : { title:a, text:b, icon:c };
      const w = opts.willOpen, d = opts.didOpen;
      opts.willOpen = (p)=>{ center(p.querySelector('.swal2-actions')); if (typeof w==='function') w(p); };
      opts.didOpen  = (p)=>{ center(p.querySelector('.swal2-actions')); if (typeof d==='function') d(p); };
      return orig(opts);
    };
  }

  // Por si el popup se crea por otra ruta, observa el DOM
  new MutationObserver((muts)=>{
    muts.forEach(m=>{
      m.addedNodes && m.addedNodes.forEach(n=>{
        if (n.nodeType===1){
          const a = n.matches?.('.swal2-actions') ? n : n.querySelector?.('.swal2-actions');
          if (a) center(a);
        }
      });
    });
  }).observe(document.documentElement, { childList:true, subtree:true });
})();




// === Empujar el botón OK más abajo (forzado con !important) ===
(function lowerSwalOkSpacing(){
  function pushDown(popup){
    try{
      const actions = popup.querySelector('.swal2-actions');
      const html    = popup.querySelector('.swal2-html-container');
      // margen mayor encima de los botones
      if (actions) actions.style.setProperty('margin-top', '36px', 'important'); // súbelo a 44–56 si quieres más
      // un poco de aire inferior del modal
      popup.style.setProperty('padding-bottom', '36px', 'important');
      // evita que el texto agregue margen extra abajo
      if (html) html.style.setProperty('margin-bottom', '0', 'important');
    }catch(_){}
  }

  // Hook universal a Swal.fire para aplicar el espaciado siempre
  if (window.Swal && Swal.fire && !Swal.__lowerOkPatched){
    const orig = Swal.fire.bind(Swal);
    Swal.__lowerOkPatched = true;
    Swal.fire = (a,b,c)=>{
      const opts = (typeof a==='object' && a) ? { ...a } : { title:a, text:b, icon:c };
      const w = opts.willOpen, d = opts.didOpen;
      opts.willOpen = (p)=>{ pushDown(p); if (typeof w==='function') w(p); };
      opts.didOpen  = (p)=>{ pushDown(p); if (typeof d==='function') d(p); };
      return orig(opts);
    };
  }

  // Por si algún popup se crea por otra ruta, observa el DOM y aplica el empuje
  new MutationObserver((muts)=>{
    muts.forEach(m=>{
      m.addedNodes && m.addedNodes.forEach(n=>{
        if (n.nodeType===1){
          const popup = n.matches?.('.swal2-popup') ? n : n.querySelector?.('.swal2-popup');
          if (popup) pushDown(popup);
        }
      });
    });
  }).observe(document.documentElement, { childList:true, subtree:true });
})();


// Empuja el/los botones OK hacia abajo en cualquier SweetAlert2
(function enforceSwalOkSpacing(){
  function pushDown(popup){
    try{
      const actions = popup.querySelector('.swal2-actions');
      const html    = popup.querySelector('.swal2-html-container');
      if (actions) actions.style.setProperty('margin-top','40px','important'); // sube a 48–56 si quieres
      if (html)    html.style.setProperty('margin-bottom','0','important');
      popup.style.setProperty('padding-bottom','36px','important');
    }catch(_){}
  }

  if (window.Swal && Swal.fire && !Swal.__okSpacingPatched){
    const orig = Swal.fire.bind(Swal);
    Swal.__okSpacingPatched = true;
    Swal.fire = (a,b,c)=>{
      const opts = (typeof a==='object' && a) ? { ...a } : { title:a, text:b, icon:c };
      const w = opts.willOpen, d = opts.didOpen;
      opts.willOpen = (p)=>{ pushDown(p); if (typeof w==='function') w(p); };
      opts.didOpen  = (p)=>{ pushDown(p); if (typeof d==='function') d(p); };
      return orig(opts);
    };
  }
})();


customClass: { actions: 'swal-actions-low' }

/* === SweetAlert2 ULTRA-FORCE (merged): center + push actions down + no cancel/deny === */
(() => {
  function push(actions){
    if(!actions) return;
    try{
      actions.style.setProperty('margin','0 auto 0','important');
      actions.style.setProperty('margin-top','72px','important');   // <-- ajusta 64/72/80
      actions.style.setProperty('display','flex','important');
      actions.style.setProperty('justify-content','center','important');
      actions.style.setProperty('align-items','center','important');
      actions.style.setProperty('width','100%','important');
      const deny   = actions.querySelector('.swal2-deny');
      const cancel = actions.querySelector('.swal2-cancel');
      if (deny)   deny.remove();
      if (cancel) cancel.remove();
      const ok = actions.querySelector('.swal2-confirm');
      if (ok){
        ok.style.setProperty('margin-left','auto','important');
        ok.style.setProperty('margin-right','auto','important');
        ok.style.setProperty('float','none','important');
        ok.style.setProperty('display','inline-block','important');
      }
    }catch(_){}
  }
  function formatPopup(popup){
    if(!popup) return;
    push(popup.querySelector('.swal2-actions'));
    const html = popup.querySelector('.swal2-html-container');
    if (html) html.style.setProperty('margin-bottom','0','important');
    popup.style.setProperty('padding-bottom','44px','important');
  }
  function patch(){
    if(!window.Swal || !Swal.fire || Swal.__ultraForceOkDown) return;
    const orig = Swal.fire.bind(Swal);
    Swal.__ultraForceOkDown = true;
    Swal.fire = (a,b,c)=>{
      const opts = (typeof a==='object' && a) ? { ...a } : { title:a, text:b, icon:c };
      opts.showCancelButton = false;
      opts.showDenyButton   = false;
      const cc = (opts.customClass && typeof opts.customClass==='object') ? { ...opts.customClass } : {};
      cc.actions = (cc.actions ? cc.actions + ' ' : '') + 'swal-actions-deeper';
      opts.customClass = cc;
      const w = opts.willOpen, d = opts.didOpen;
      opts.willOpen = (p)=>{ formatPopup(p); if (typeof w==='function') w(p); };
      opts.didOpen  = (p)=>{ formatPopup(p); if (typeof d==='function') d(p); };
      return orig(opts);
    };
  }
  patch();
  window.addEventListener('load', patch, { once:true });
  new MutationObserver((muts)=>{
    for(const m of muts){
      m.addedNodes && m.addedNodes.forEach(n=>{
        if (n.nodeType===1){
          const popup = n.matches?.('.swal2-popup') ? n : n.querySelector?.('.swal2-popup');
          if (popup) formatPopup(popup);
        }
      });
    }
  }).observe(document.documentElement, { childList:true, subtree:true });
})();

/* === SweetAlert2 GAP helper: ensure html has bottom margin and buttons centered === */
(() => {
  function stylePopup(p){
    if(!p) return;
    const actions = p.querySelector('.swal2-actions');
    if (actions){
      actions.classList.add('swal-actions-deeper');
      actions.style.setProperty('justify-content','center','important');
      actions.style.setProperty('display','flex','important');
      actions.style.setProperty('width','100%','important');
    }
    const html = p.querySelector('.swal2-html-container');
    if (html){
      html.classList.add('swal-html-gap');
    }
    // hide cancel/deny if any
    const deny   = p.querySelector('.swal2-deny');
    const cancel = p.querySelector('.swal2-cancel');
    if (deny)   deny.remove();
    if (cancel) cancel.remove();
  }
  if (window.Swal && Swal.fire && !Swal.__gapHelper){
    const orig = Swal.fire.bind(Swal);
    Swal.__gapHelper = true;
    Swal.fire = (a,b,c) => {
      const opts = (typeof a==='object' && a) ? { ...a } : { title:a, text:b, icon:c };
      const w = opts.willOpen, d = opts.didOpen;
      opts.willOpen = (p)=>{ stylePopup(p); if (typeof w==='function') w(p); };
      opts.didOpen  = (p)=>{ stylePopup(p); if (typeof d==='function') d(p); };
      const cc = (opts.customClass && typeof opts.customClass==='object') ? { ...opts.customClass } : {};
      cc.actions = (cc.actions ? cc.actions + ' ' : '') + 'swal-actions-deeper';
      cc.htmlContainer = (cc.htmlContainer ? cc.htmlContainer + ' ' : '') + 'swal-html-gap';
      opts.customClass = cc;
      opts.showCancelButton = false;
      opts.showDenyButton   = false;
      return orig(opts);
    };
  }
})();








/* === Inspect Compact CSS v6.2 (no DOM changes) === */
(function(){
  if (window.__InspectCompactV62Loaded) return; window.__InspectCompactV62Loaded = true;

  const css = `
  /* Activate compact mode on the Inspect modal without altering structure */
  .swal2-popup .swal2-html-container { padding-top: 8px; padding-bottom: 10px; }
  /* Tighter default text spacing */
  .swal2-popup .swal2-html-container h1,
  .swal2-popup .swal2-html-container h2,
  .swal2-popup .swal2-html-container h3,
  .swal2-popup .swal2-html-container h4,
  .swal2-popup .swal2-html-container h5,
  .swal2-popup .swal2-html-container h6 { margin: 6px 0; }
  .swal2-popup .swal2-html-container p { margin: 6px 0; }
  /* Tables: keep existing framework classes; just reduce inner padding */
  .swal2-popup .swal2-html-container table th,
  .swal2-popup .swal2-html-container table td {
    padding: 6px 10px !important;
    line-height: 1.25;
  }
  /* Code/ZPL blocks: limit height so they don't create huge gaps */
  .swal2-popup .swal2-html-container pre,
  .swal2-popup .swal2-html-container code,
  .swal2-popup .swal2-html-container .code,
  .swal2-popup .swal2-html-container .code-block {
    max-height: 140px;
    overflow: auto;
  }
  /* Optional: slightly reduce big top/bottom margins around sections that the original CSS may set */
  .swal2-popup .swal2-html-container > * { margin-top: 6px; margin-bottom: 6px; }
  `;
  const el = document.createElement('style');
  el.textContent = css;
  document.head.appendChild(el);
})();


/* === Inspect: Robust NULL fields compactor v6.4 ===
   - Finds ANY table whose header has "Field path" (case-insensitive)
   - Splits tbody rows into 2–3 mini-tables in a responsive grid
   - Works even if there's no separate header element
*/
(function(){
  if (window.__InspectNullsCompactV64Loaded) return; window.__InspectNullsCompactV64Loaded = true;

  // CSS (lightweight, non-destructive)
  const CSS_ID = 'inspect-nulls-compact-v64';
  if (!document.getElementById(CSS_ID)){
    const css = `
    .nulls-v64-grid{
      display:grid;
      grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
      gap:10px;
      margin-top:8px;
    }
    .nulls-v64-card{
      border:1px solid #e6edf5;
      border-radius:10px;
      overflow:hidden;
      background:#fff;
    }
    .nulls-v64-card table{ width:100%; border-collapse:collapse; }
    .nulls-v64-card th,.nulls-v64-card td{
      padding:4px 8px; border:1px solid #eef2f7;
      font:12px/1.25 system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial;
      color:#0f172a; word-break:break-word;
    }
    .nulls-v64-card thead th{ background:#f8fafc; font-weight:600; }
    `;
    const st = document.createElement('style'); st.id = CSS_ID; st.textContent = css; document.head.appendChild(st);
  }

  function splitIntoColumns(table){
    if (!table || table.__v64_done) return;
    const head = table.querySelector('thead');
    if (!head) return;
    const ths = head.querySelectorAll('th');
    if (ths.length < 2) return;
    const h1 = (ths[0].textContent||'').trim();
    const h2 = (ths[1].textContent||'').trim();
    if (!/field\s*path/i.test(h2)) return; // guard: only compact the NULL fields table

    const rows = Array.from(table.querySelectorAll('tbody tr'));
    if (rows.length < 8) return; // small lists don't need compaction

    // decide columns by size
    const cols = rows.length >= 24 ? 3 : 2;
    const per = Math.ceil(rows.length / cols);

    const grid = document.createElement('div');
    grid.className = 'nulls-v64-grid';

    for (let c=0;c<cols;c++){
      const start = c*per, end = Math.min(start+per, rows.length);
      if (start >= rows.length) break;
      const card = document.createElement('div'); card.className = 'nulls-v64-card';
      const mini = document.createElement('table');
      const thead = document.createElement('thead');
      thead.innerHTML = `<tr><th>${h1}</th><th>${h2}</th></tr>`;
      mini.appendChild(thead);
      const tb = document.createElement('tbody');
      for (let i=start;i<end;i++){
        tb.appendChild(rows[i].cloneNode(true));
      }
      mini.appendChild(tb);
      card.appendChild(mini);
      grid.appendChild(card);
    }

    table.style.display = 'none';
    table.insertAdjacentElement('afterend', grid);
    table.__v64_done = true;
  }

  function scan(container){
    const tables = (container || document).querySelectorAll('table');
    tables.forEach(t => {
      try { splitIntoColumns(t); } catch(_){}
    });
  }

  // Run immediately for existing modal (if already open)
  const existing = document.querySelector('.swal2-popup .swal2-html-container');
  if (existing) setTimeout(()=>scan(existing), 80);

  // Observe for future modals
  try{
    const mo = new MutationObserver((muts)=>{
      for (const m of muts){
        for (const node of m.addedNodes){
          if (!(node instanceof Element)) continue;
          const popup = node.matches && node.matches('.swal2-container, .swal2-popup')
            ? node : (node.querySelector && node.querySelector('.swal2-popup'));
          if (popup){
            setTimeout(()=>{ scan(popup); }, 120);
            return;
          }
        }
      }
    });
    mo.observe(document.documentElement || document.body, { childList:true, subtree:true });
  }catch(e){/*noop*/}
})();