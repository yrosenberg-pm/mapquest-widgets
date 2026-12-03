(function () {
  'use strict';

  function isObject(v) {
    return v != null && typeof v === 'object';
  }

  function resolveContainer(container) {
    if (!container) return null;
    if (typeof container === 'string') return document.querySelector(container);
    if (container && container.nodeType === 1) return container;
    return null;
  }

  function getScriptBaseUrl() {
    try {
      var el = document.currentScript;
      if (el && el.src) return new URL(el.src).origin;
    } catch (_) {}
    return window.location.origin;
  }

  function toNum(v) {
    if (v == null) return null;
    var n = Number(v);
    return Number.isFinite(n) ? n : null;
  }

  function buildWidgetSrc(baseUrl, cfg) {
    var url = new URL('/traffic', baseUrl);

    if (cfg.title) url.searchParams.set('title', String(cfg.title));
    if (cfg.theme) url.searchParams.set('darkMode', cfg.theme === 'dark' ? '1' : '0');

    if (cfg.center && typeof cfg.center.lat === 'number' && typeof cfg.center.lng === 'number') {
      url.searchParams.set('centerLat', String(cfg.center.lat));
      url.searchParams.set('centerLng', String(cfg.center.lng));
    }

    var zoom = toNum(cfg.zoom);
    if (zoom != null) url.searchParams.set('zoom', String(zoom));

    var w = toNum(cfg.width);
    if (w != null) url.searchParams.set('width', String(w));

    var h = toNum(cfg.height);
    if (h != null) url.searchParams.set('height', String(h));

    var r = toNum(cfg.refreshInterval);
    if (r != null) url.searchParams.set('refreshInterval', String(r));

    if (Array.isArray(cfg.incidentFilters) && cfg.incidentFilters.length) {
      url.searchParams.set('incidentFilters', cfg.incidentFilters.join(','));
    }

    return url.toString();
  }

  function init(config) {
    var cfg = isObject(config) ? config : {};
    var container = resolveContainer(cfg.container);
    if (!container) {
      throw new Error('MapQuestTraffic.init: container not found. Pass a selector or DOM element via { container }.');
    }
    if (!cfg.center || typeof cfg.center.lat !== 'number' || typeof cfg.center.lng !== 'number') {
      throw new Error('MapQuestTraffic.init: missing center { lat, lng }.');
    }

    var baseUrl = cfg.baseUrl || getScriptBaseUrl();
    var src = buildWidgetSrc(baseUrl, cfg);

    var iframe = document.createElement('iframe');
    iframe.src = src;
    iframe.title = cfg.title ? String(cfg.title) : 'MapQuest Live Traffic';
    iframe.setAttribute('loading', 'lazy');
    iframe.setAttribute('referrerpolicy', 'no-referrer-when-downgrade');
    iframe.style.border = '0';
    iframe.style.display = 'block';
    iframe.style.width = cfg.width != null ? String(cfg.width) + 'px' : '100%';
    iframe.style.height = cfg.height != null ? String(cfg.height) + 'px' : '500px';
    iframe.style.background = 'transparent';

    while (container.firstChild) container.removeChild(container.firstChild);
    container.appendChild(iframe);
  }

  window.MapQuestTraffic = { init: init };
})();