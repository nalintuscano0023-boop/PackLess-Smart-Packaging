(function () {
  try {
    var pref = window.localStorage.getItem('packless_theme_v1');
    var isDark =
      pref === 'dark' ||
      ((pref === null || pref === 'system') &&
        window.matchMedia &&
        window.matchMedia('(prefers-color-scheme: dark)').matches);
    var root = document.documentElement;
    if (isDark) {
      root.classList.add('dark');
      root.style.colorScheme = 'dark';
    } else {
      root.classList.remove('dark');
      root.style.colorScheme = 'light';
    }
  } catch (e) {
    // Ignore storage access failures in restricted environments
  }
})();
