
/* =====================================================================
   UNKNOWN EXPORT HOOK (Safe)
   - No reemplaza tu botón de export.
   - No modifica tu función de export.
   - Sólo añade una hoja "Unknown by Station" justo antes de escribir el Excel,
     enganchándose a XLSX.writeFile.
   - Además, calcula las filas automáticamente al abrir el modal "Range Statistics".
   ===================================================================== */
(function(){
  if (window.__unknownExportHook__) return;
  window.__unknownExportHook__ = true;

  // 1) Calcula y guarda filas al abrir el modal
  function captureUnknownRowsIfModal(){
    try{
      const popup = document.querySelector('.swal2-popup');
      if (!popup) return;
      const title = (popup.querySelector('.swal2-title')?.textContent || '').trim();
      if (!/Range Statistics/i.test(title)) return;
      if (!Array.isArray(window.rangeResultsData)) return;

      const rows = (typeof window.computeUnknownByStation === 'function')
        ? window.computeUnknownByStation(window.rangeResultsData || [])
        : [];

      // Guardar para el export
      window.__unknownRowsForExcel = rows;
      window.__piecesInRange = window.rangeResultsData.length;
    }catch(e){ /* ignore */ }
  }

  const mo = new MutationObserver(()=> setTimeout(captureUnknownRowsIfModal, 30));
  mo.observe(document.documentElement, { childList:true, subtree:true });
  if (document.readyState === 'complete') setTimeout(captureUnknownRowsIfModal, 60);
  else window.addEventListener('load', ()=> setTimeout(captureUnknownRowsIfModal, 60), { once:true });

  // 2) Hook a XLSX.writeFile para añadir la hoja si tenemos datos
  function installWriteHook(){
    if (!window.XLSX || !XLSX.writeFile || XLSX.__writeFileHooked) return;
    const orig = XLSX.writeFile;
    XLSX.__writeFileHooked = true;

    XLSX.writeFile = function(workbook, filename, opts){
      try{
        const rows = Array.isArray(window.__unknownRowsForExcel) ? window.__unknownRowsForExcel : null;
        const totalPcs = Number.isFinite(window.__piecesInRange) ? window.__piecesInRange : null;
        if (rows && rows.length && workbook && XLSX.utils && typeof XLSX.utils.json_to_sheet === 'function') {
          // Enriquecer + renombrar cabeceras
          const enriched = rows.map(r => ({
            Station: r.station,
            Unknown: r.unknown,
            TotalEvents: r.total,
            "Unknown % (station)": r.rate,
            PiecesInRange: totalPcs ?? '',
            "Coverage % (vs pieces)": (totalPcs ? Math.round((r.total / totalPcs) * 100) : 0)
          }));

          const ws = XLSX.utils.json_to_sheet(enriched);
          const sheetName = 'Unknown by Station';
          // Evitar sobrescribir si ya existe
          if (!workbook.Sheets || !workbook.SheetNames || !workbook.Sheets[sheetName]) {
            if (typeof XLSX.utils.book_append_sheet === 'function') {
              XLSX.utils.book_append_sheet(workbook, ws, sheetName);
            } else {
              // fallback mínimo
              workbook.Sheets = workbook.Sheets || {};
              workbook.SheetNames = workbook.SheetNames || [];
              workbook.Sheets[sheetName] = ws;
              workbook.SheetNames.push(sheetName);
            }
          }
        }
      }catch(e){ /* si algo falla, no bloqueamos la descarga */ }
      return orig.apply(this, arguments);
    };
  }

  // Instalar hook inmediatamente si XLSX ya está cargado
  installWriteHook();
  // Y también cuando se cargue después
  Object.defineProperty(window, '__installUnknownExportHook', { value: installWriteHook, configurable: false });
  const checkXLSX = setInterval(() => {
    if (window.XLSX && XLSX.writeFile && !XLSX.__writeFileHooked) {
      installWriteHook();
      clearInterval(checkXLSX);
    }
  }, 300);
})();
