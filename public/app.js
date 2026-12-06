/* NANO BURGER - homepage */
(function () {
  'use strict';

  const { t, icon, money, productCard, escapeHtml, api, state } = window.NB;

  function categoryChip(category) {
    const name = state.lang === 'ru' ? category.name_ru : category.name_uz;
    return `
      <a class="cat-chip" href="/menu.html?category=${encodeURIComponent(category.slug)}">
        <span class="cat-icon">${icon(category.icon || 'burger', 19)}</span>
        <span>${escapeHtml(name)}<small>${category.product_count} ${t('common.menu').toLowerCase()}</small></span>
      </a>`;
  }

  function renderCategories(categories) {
    const host = document.getElementById('category-strip');
    host.innerHTML = categories.map(categoryChip).join('');
  }

  function renderHeroMeta(products, restaurant) {
    const host = document.getElementById('hero-meta');
    const rating = (products.reduce((sum, product) => sum + Number(product.rating || 0), 0) / (products.length || 1)).toFixed(1);
    host.innerHTML = `
      <div><strong>${restaurant.default_eta_minutes || 35}</strong><span>${t('common.min')} ${t('contact.delivery').toLowerCase()}</span></div>
      <div><strong>${products.length}+</strong><span>${t('common.menu')}</span></div>
      <div><strong>${rating}</strong><span>${t('common.rating')}</span></div>`;
  }

  function renderAboutStats(products, restaurant) {
    const host = document.getElementById('about-stats');
    host.innerHTML = `
      <div><strong>${products.length}</strong><span>${t('common.menu')}</span></div>
      <div><strong>${restaurant.default_eta_minutes || 35}</strong><span>${t('about.stat.minutes')}</span></div>
      <div><strong>${money(restaurant.delivery_fee || 12000)}</strong><span>${t('contact.delivery')}</span></div>`;
  }

  function renderBenefits() {
    const items = [
      { iconName: 'scooter', title: t('benefit.fast.title'), text: t('benefit.fast.text') },
      { iconName: 'appetizer', title: t('benefit.fresh.title'), text: t('benefit.fresh.text') },
      { iconName: 'shield', title: t('benefit.secure.title'), text: t('benefit.secure.text') },
      { iconName: 'chat', title: t('benefit.support.title'), text: t('benefit.support.text') }
    ];
    document.getElementById('benefit-grid').innerHTML = items.map((item) => `
      <article class="benefit-card">
        <span class="benefit-icon">${icon(item.iconName, 22)}</span>
        <h3>${escapeHtml(item.title)}</h3>
        <p>${escapeHtml(item.text)}</p>
      </article>`).join('');
  }

  function renderGallery(restaurant) {
    const images = restaurant.gallery || [];
    document.getElementById('gallery-grid').innerHTML = images.map((src, index) => `
      <figure><img src="${escapeHtml(src)}" alt="NANO BURGER ${index + 1}" loading="lazy"></figure>`).join('');
  }

  function renderReviews(data) {
    const grid = document.getElementById('review-grid');
    const summary = document.getElementById('review-summary');
    const reviews = data.reviews || [];

    if (data.summary && data.summary.count > 0) {
      summary.innerHTML = `<span class="stars">${icon('star', 15)}<span>${Number(data.summary.average).toFixed(1)}</span></span>
        <span style="margin-left:8px">${data.summary.count} ${t('common.rating')}</span>`;
    }

    if (!reviews.length) {
      grid.innerHTML = `<div class="review-empty">${t('reviews.title')} — ${t('chat.empty').toLowerCase()}</div>`;
      return;
    }

    grid.innerHTML = reviews.slice(0, 6).map((review) => {
      const initials = (review.author || 'N').trim().charAt(0).toUpperCase();
      const date = new Date(review.created_at).toLocaleDateString(state.lang === 'ru' ? 'ru-RU' : 'uz-UZ');
      return `
        <article class="review-card">
          <span class="stars">${icon('star', 14)}<span>${review.rating}.0</span></span>
          <blockquote>“${escapeHtml(review.comment)}”</blockquote>
          <div class="review-author">
            <span class="review-avatar">${escapeHtml(initials)}</span>
            <span>${escapeHtml(review.author)}<small>${date}</small></span>
          </div>
        </article>`;
    }).join('');
  }

  function renderContact(restaurant) {
    const items = [
      { iconName: 'pin', label: t('contact.address'), value: restaurant.address },
      { iconName: 'phone', label: t('contact.phone'), value: restaurant.phone },
      { iconName: 'clock', label: t('contact.hours'), value: `${restaurant.working_hours.open} — ${restaurant.working_hours.close}` },
      { iconName: 'scooter', label: t('contact.delivery'), value: `${money(restaurant.delivery_fee)} · ${restaurant.default_eta_minutes} ${t('common.min')}` }
    ];
    document.getElementById('contact-list').innerHTML = items.map((item) => `
      <div class="contact-item">
        <span class="contact-icon">${icon(item.iconName, 19)}</span>
        <div><span>${escapeHtml(item.label)}</span><strong>${escapeHtml(item.value)}</strong></div>
      </div>`).join('');

    const host = document.getElementById('contact-map');
    if (typeof L === 'undefined') {
      host.innerHTML = `<div class="map-fallback">${icon('pin', 26)}<span>${escapeHtml(restaurant.address)}</span></div>`;
      return;
    }
    const map = L.map('contact-map', { scrollWheelZoom: false }).setView([restaurant.lat, restaurant.lng], 15);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap'
    }).addTo(map);
    L.marker([restaurant.lat, restaurant.lng]).addTo(map).bindPopup(escapeHtml(restaurant.name));
  }

  async function load() {
    try {
      const [categories, popular, discounted, restaurant, reviews] = await Promise.all([
        api('/catalog/categories'),
        api('/catalog/products?popular=true&limit=8'),
        api('/catalog/products?discounted=true&limit=4'),
        api('/catalog/restaurant'),
        api('/catalog/reviews?limit=6')
      ]);

      renderCategories(categories.categories);
      renderHeroMeta(popular.products.length ? popular.products : discounted.products, restaurant);
      document.getElementById('popular-grid').innerHTML = popular.products.map(productCard).join('');
      document.getElementById('offers-grid').innerHTML = discounted.products.map(productCard).join('');
      renderAboutStats(popular.products, restaurant);
      renderBenefits();
      renderGallery(restaurant);
      renderReviews(reviews);
      renderContact(restaurant);
      window.NB.mountFooter(restaurant);
      window.NB.applyI18n();
    } catch (error) {
      console.error(error);
      window.NB.toast(error.message || t('common.error'), 'error');
    }
  }

  document.addEventListener('nb:lang', () => {
    load();
  });

  load();
})();
