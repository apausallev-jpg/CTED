(() => {
  const root = document.documentElement;
  const startedAt = performance.now();
  const minimumDisplayTime = 2000;
  root.classList.add('page-loading');

  const timeout = window.setTimeout(finishLoading, 4000);
  window.addEventListener('load', () => {
    const remainingTime = minimumDisplayTime - (performance.now() - startedAt);
    if (remainingTime > 0) {
      window.setTimeout(finishLoading, remainingTime);
    } else {
      finishLoading();
    }
  }, { once: true });
  window.addEventListener('pageshow', event => {
    if (event.persisted) finishLoading();
  });

  function finishLoading() {
    window.clearTimeout(timeout);
    root.classList.remove('page-loading');
  }
})();
