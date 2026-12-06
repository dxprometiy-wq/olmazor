/* NANO BURGER - menu page */
(function () {
  'use strict';

  const { t, icon, productCard, escapeHtml, api, state } = window.NB;
  const params = new URLSearchParams(window.location.search);

  let activeCategory = params.get('category') || '';
  let searchTerm = params.get('search') || '';
  let discountedOnly = params.get('discounted') === 'true';
  let categories = [];

  const grid = document.getElementById('menu-grid');
  const chipsHost = document.getElementById('menu-categories');
  const countNode = document.getElementById('menu-count');
  const searchInput = document.getElementById('menu-search');

  function chip(slug, label, iconName, active) {
    return `
      <button class="cat-chip ${active ? 'active' : ''}" type="button" data-category="${escapeHtml(slug)}">
        <span class="cat-icon">${icon(iconName, 18)}</span>
        <span>${escapeHtml(label)}</span>
      </button>`;
  }

  function renderCategories() {
    if (!chipsHost) return;
    chipsHost.innerHTML = [
      chip('', t('common.all'), 'grid', activeCategory === ''),
      ...categories.map((category) => chip(
        category.slug,
        state.lang === 'ru' ? category.name_ru : category.name_uz,
        category.icon || 'burger',
        activeCategory === category.slug
      ))
    ].join('');

    chipsHost.querySelectorAll('[data-category]').forEach((button) => {
      button.addEventListener('click', () => {
        activeCategory = button.dataset.category;
        discountedOnly = false;
        const url = new URL(window.location.href);
        if (activeCategory) url.searchParams.set('category', activeCategory);
        else url.searchParams.delete('category');
        url.searchParams.delete('discounted');
        window.history.replaceState({}, '', url);
        renderCategories();
        loadProducts();
      });
    });
  }

  function renderEmpty() {
    grid.innerHTML = `
      <div class="menu-empty">
        ${icon('search', 30)}
        <h3 style="margin-top:12px">${t('menu.empty')}</h3>
        <p class="muted">${t('menu.subtitle')}</p>
      </div>`;
  }

  async function loadProducts() {
    const query = new URLSearchParams();
    if (activeCategory) query.set('category', activeCategory);
    if (searchTerm) query.set('search', searchTerm);
    if (discountedOnly) query.set('discounted', 'true');
    query.set('limit', '100');

    try {
      const data = await api(`/catalog/products?${query.toString()}`);
      const products = data.products || [];
      if (countNode) countNode.textContent = `${products.length} ${t('common.menu').toLowerCase()}`;
      if (!products.length) return renderEmpty();
      grid.innerHTML = products.map(productCard).join('');
      window.NB.applyI18n();
    } catch (error) {
      grid.innerHTML = `<div class="menu-empty"><h3>${t('common.error')}</h3><p>${escapeHtml(error.message)}</p></div>`;
    }
  }

  function bindSearch() {
    if (!searchInput) return;
    searchInput.value = searchTerm;
    let timer = null;
    searchInput.addEventListener('input', () => {
      searchTerm = searchInput.value.trim();
      clearTimeout(timer);
      timer = setTimeout(loadProducts, 280);
    });
  }

  async function load() {
    try {
      const data = await api('/catalog/categories');
      categories = data.categories || [];
    } catch (error) {
      categories = [];
    }
    renderCategories();
    await loadProducts();
    window.NB.mountFooter();

    if (params.get('product')) {
      window.NB.openProduct(params.get('product'));
    }
  }

  document.addEventListener('nb:lang', () => {
    renderCategories();
    loadProducts();
  });

  bindSearch();
  load();
})();
