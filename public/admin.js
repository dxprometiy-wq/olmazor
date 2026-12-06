/* NANO BURGER - admin back office (vanilla JavaScript) */
(function () {
  'use strict';

  const { api, toast, escapeHtml: esc, money, icon } = window.NB;
  const content = document.getElementById('admin-content');
  const titleEl = document.getElementById('admin-title');
  const subEl = document.getElementById('admin-sub');

  let current = 'dashboard';
  let liveTimer = null;
  let adminMap = null;
  let orderFilters = { status: '', search: '' };

  const STATUS_LABEL = {
    NEW: 'Yangi', ACCEPTED: 'Qabul qilindi', COOKING: 'Tayyorlanmoqda', READY: 'Tayyor',
    READY_FOR_PICKUP: 'Kuryer kutilmoqda', COURIER_ASSIGNED: 'Kuryer biriktirildi',
    AT_RESTAURANT: 'Kuryer restoranda', PICKED_UP: "Yo'lda", ARRIVED: 'Yetib keldi',
    DELIVERED: 'Yetkazildi', CANCELLED: 'Bekor qilindi'
  };
  const PILL = {
    NEW: 'gold', ACCEPTED: 'gold', COOKING: 'gold', READY: 'green', READY_FOR_PICKUP: 'gold',
    COURIER_ASSIGNED: 'green', AT_RESTAURANT: 'green', PICKED_UP: 'green', ARRIVED: 'green',
    DELIVERED: 'green', CANCELLED: 'red'
  };

  function pill(status) {
    return `<span class="status-pill ${PILL[status] || 'grey'}">${esc(STATUS_LABEL[status] || status)}</span>`;
  }
  function dt(value) {
    if (!value) return '—';
    return new Date(value).toLocaleString('uz-UZ', { dateStyle: 'short', timeStyle: 'short' });
  }
  function table(columns, rows, emptyText) {
    if (!rows.length) return `<div class="table-empty">${esc(emptyText || "Ma'lumot yo'q")}</div>`;
    return `<div class="table-scroll"><table class="data-table">
      <thead><tr>${columns.map((column) => `<th>${column}</th>`).join('')}</tr></thead>
      <tbody>${rows.join('')}</tbody></table></div>`;
  }
  function loading() {
    content.innerHTML = '<div class="skeleton" style="height:200px"></div><div class="skeleton" style="height:200px;margin-top:16px"></div>';
  }
  function fail(error) {
    content.innerHTML = `<div class="admin-card"><h3>Xatolik</h3><p class="muted">${esc(error.message)}</p></div>`;
    toast(error.message, 'error');
  }
  function formObject(form) {
    const data = {};
    new FormData(form).forEach((value, key) => {
      if (value === 'on') data[key] = true;
      else data[key] = value;
    });
    form.querySelectorAll('input[type="checkbox"]').forEach((box) => {
      data[box.name] = box.checked;
    });
    return data;
  }

  // ------------------------------------------------------------------ nav ---
  const MODULES = [
    { id: 'dashboard', label: 'Dashboard', icon: 'chart', group: 'Asosiy' },
    { id: 'orders', label: 'Buyurtmalar', icon: 'bag', group: 'Asosiy' },
    { id: 'dispatch', label: 'Dispetcher', icon: 'location', group: 'Asosiy' },
    { id: 'live', label: 'Kuryer xaritasi', icon: 'pin', group: 'Asosiy' },
    { id: 'products', label: 'Mahsulotlar', icon: 'burger', group: 'Menyu' },
    { id: 'categories', label: 'Kategoriyalar', icon: 'grid', group: 'Menyu' },
    { id: 'media', label: 'Media', icon: 'box', group: 'Menyu' },
    { id: 'customers', label: 'Mijozlar', icon: 'users', group: 'Odamlar' },
    { id: 'couriers', label: 'Kuryerlar', icon: 'scooter', group: 'Odamlar' },
    { id: 'employees', label: 'Xodimlar', icon: 'shield', group: 'Odamlar' },
    { id: 'payments', label: "To'lovlar", icon: 'wallet', group: 'Moliya' },
    { id: 'transactions', label: 'Tranzaksiyalar', icon: 'list', group: 'Moliya' },
    { id: 'inventory', label: 'Ombor', icon: 'box', group: 'Operatsiya' },
    { id: 'promocodes', label: 'Promokodlar', icon: 'tag', group: 'Operatsiya' },
    { id: 'reviews', label: 'Sharhlar', icon: 'star', group: 'Kontent' },
    { id: 'support', label: "Qo'llab-quvvatlash", icon: 'chat', group: 'Kontent' },
    { id: 'reports', label: 'Hisobotlar', icon: 'chart', group: 'Tizim' },
    { id: 'notifications', label: 'Bildirishnomalar', icon: 'bell', group: 'Tizim' },
    { id: 'settings', label: 'Sozlamalar', icon: 'settings', group: 'Tizim' },
    { id: 'zones', label: 'Zonalar', icon: 'location', group: 'Tizim' },
    { id: 'audit', label: 'Audit jurnali', icon: 'shield', group: 'Tizim' }
  ];

  function buildNav() {
    const nav = document.getElementById('admin-nav');
    let html = '';
    let group = '';
    MODULES.forEach((module) => {
      if (module.group !== group) {
        group = module.group;
        html += `<span class="nav-group">${group}</span>`;
      }
      html += `<button type="button" data-module="${module.id}">${icon(module.icon, 17)}<span>${module.label}</span></button>`;
    });
    nav.innerHTML = html;
    nav.querySelectorAll('[data-module]').forEach((button) => {
      button.addEventListener('click', () => {
        navigate(button.dataset.module);
        document.getElementById('admin-sidebar').classList.remove('open');
      });
    });
  }

  function navigate(moduleId) {
    if (!MODULES.find((module) => module.id === moduleId)) moduleId = 'dashboard';
    current = moduleId;
    clearInterval(liveTimer);
    liveTimer = null;
    if (adminMap) { adminMap.remove(); adminMap = null; }
    const module = MODULES.find((item) => item.id === moduleId);
    titleEl.textContent = module.label;
    subEl.textContent = 'NANO BURGER boshqaruv tizimi';
    document.querySelectorAll('#admin-nav [data-module]').forEach((button) => {
      button.classList.toggle('active', button.dataset.module === moduleId);
    });
    history.replaceState(null, '', `#${moduleId}`);
    loading();
    RENDERERS[moduleId]().catch(fail);
  }

  // -------------------------------------------------------------- dashboard ---
  async function renderDashboard() {
    const stats = await api('/admin/stats');
    const maxRevenue = Math.max(...stats.series.map((row) => row.revenue), 1);
    const bars = stats.series.map((row) => {
      const height = Math.max(3, Math.round((row.revenue / maxRevenue) * 100));
      const label = new Date(row.day).toLocaleDateString('uz-UZ', { day: '2-digit', month: '2-digit' });
      return `<div class="bar" title="${row.revenue} UZS"><span class="bar-fill" style="height:${height}%"></span><span class="bar-label">${label}</span></div>`;
    }).join('');

    content.innerHTML = `
      <div class="kpi-grid">
        <div class="kpi-card"><span>Bugungi tushum</span><strong>${money(stats.today.revenue_today)}</strong><small>${stats.today.orders_today} buyurtma</small></div>
        <div class="kpi-card"><span>Faol buyurtmalar</span><strong>${stats.today.active_orders}</strong><small>${stats.today.new_orders} yangi</small></div>
        <div class="kpi-card"><span>Kuryer kutilmoqda</span><strong>${stats.today.waiting_courier}</strong><small>${stats.totals.couriers_online} kuryer onlayn</small></div>
        <div class="kpi-card"><span>O'rtacha chek</span><strong>${money(stats.today.avg_check)}</strong><small>${stats.totals.customers} mijoz</small></div>
      </div>
      <div class="admin-grid">
        <div class="admin-card">
          <div class="admin-card-head"><div><h3>Haftalik savdo</h3><p>Oxirgi 7 kun</p></div>
            <span class="status-pill green">${money(stats.series.reduce((sum, row) => sum + row.revenue, 0))}</span></div>
          <div class="bar-chart">${bars}</div>
        </div>
        <div class="admin-card">
          <div class="admin-card-head"><h3>Ombordagi ogohlantirish</h3></div>
          <p class="muted" style="font-size:12px">Kam qolgan mahsulotlar: <strong>${stats.totals.low_stock}</strong></p>
          <div class="list-row"><span>Yetkazilgan (jami)</span><strong>${stats.totals.delivered_all}</strong></div>
          <div class="list-row"><span>Umumiy tushum</span><strong>${money(stats.totals.revenue_all)}</strong></div>
          <div class="list-row"><span>Kuryerlar</span><strong>${stats.totals.couriers_total}</strong></div>
          <div class="list-row"><span>Onlayn kuryer</span><strong>${stats.totals.couriers_online}</strong></div>
        </div>
      </div>
      <div class="admin-grid-2">
        <div class="admin-card">
          <div class="admin-card-head"><h3>Eng ko'p sotilgan</h3></div>
          ${stats.topProducts.length ? stats.topProducts.map((row) => `
            <div class="list-row"><span>${esc(row.name_uz)}</span><strong>${row.sold} dona</strong></div>`).join('') : '<p class="muted">Ma\'lumot yo\'q</p>'}
        </div>
        <div class="admin-card">
          <div class="admin-card-head"><h3>Oxirgi buyurtmalar</h3><button class="mini-btn" data-open-orders>Barchasi</button></div>
          ${stats.recent.map((row) => `
            <div class="list-row"><span>${esc(row.order_number)} · ${esc(row.customer || '')}</span>
              <strong>${money(row.total)}</strong></div>`).join('')}
        </div>
      </div>`;

    const openOrders = content.querySelector('[data-open-orders]');
    if (openOrders) openOrders.addEventListener('click', () => navigate('orders'));
  }

  // ----------------------------------------------------------------- orders ---
  async function renderOrders() {
    const query = new URLSearchParams();
    if (orderFilters.status) query.set('status', orderFilters.status);
    if (orderFilters.search) query.set('search', orderFilters.search);
    query.set('limit', '100');
    const result = await api(`/admin/orders?${query.toString()}`);
    const chips = [['', 'Barchasi'], ['NEW', 'Yangi'], ['COOKING', 'Tayyorlanmoqda'],
      ['READY_FOR_PICKUP', 'Kuryer kutilmoqda'], ['PICKED_UP', "Yo'lda"],
      ['DELIVERED', 'Yetkazildi'], ['CANCELLED', 'Bekor']];

    const rows = result.orders.map((order) => `
      <tr>
        <td><strong>${esc(order.order_number)}</strong><br><small class="muted">${dt(order.created_at)}</small></td>
        <td>${esc(order.customer_name || order.customer_full_name || '')}<br><small class="muted">${esc(order.phone || '')}</small></td>
        <td><small>${esc(order.address || '')}</small></td>
        <td><strong>${money(order.total)}</strong><br><small class="muted">${esc(order.payment_method)}</small></td>
        <td>${pill(order.status)}</td>
        <td><div class="actions">
          <button class="mini-btn" data-order="${order.id}">Batafsil</button>
          ${['DELIVERED', 'CANCELLED'].includes(order.status) ? '' : `<button class="mini-btn danger" data-cancel="${order.id}">Bekor</button>`}
        </div></td>
      </tr>`).join('');

    content.innerHTML = `
      <div class="admin-card">
        <div class="filter-row">
          ${chips.map(([value, label]) => `<button type="button" class="filter-chip ${orderFilters.status === value ? 'active' : ''}" data-status="${value}">${label}</button>`).join('')}
          <input type="search" id="order-search" placeholder="Buyurtma raqami yoki telefon" value="${esc(orderFilters.search)}" style="margin-left:auto;min-width:200px">
        </div>
        ${table(['Buyurtma', 'Mijoz', 'Manzil', "Summa", 'Holat', 'Amallar'], rows, "Buyurtma yo'q")}
      </div>`;

    content.querySelectorAll('[data-status]').forEach((button) => {
      button.addEventListener('click', () => {
        orderFilters.status = button.dataset.status;
        renderOrders().catch(fail);
      });
    });
    const search = content.querySelector('#order-search');
    let timer = null;
    search.addEventListener('input', () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        orderFilters.search = search.value.trim();
        renderOrders().catch(fail);
      }, 400);
    });
    content.querySelectorAll('[data-order]').forEach((button) => {
      button.addEventListener('click', () => openOrder(button.dataset.order).catch(fail));
    });
    content.querySelectorAll('[data-cancel]').forEach((button) => {
      button.addEventListener('click', () => cancelOrder(button.dataset.cancel));
    });
  }

  async function openOrder(orderId) {
    const result = await api(`/admin/orders/${orderId}`);
    const order = result.order;
    const dispatchData = await api('/admin/dispatch').catch(() => ({ couriers: [] }));
    const courierOptions = dispatchData.couriers
      .filter((courier) => courier.status === 'online' && !courier.active_count)
      .map((courier) => `<option value="${courier.user_id}">${esc(courier.full_name)} (${courier.status})</option>`).join('');

    const items = (order.items || []).map((item) => `
      <tr><td>${esc(item.name_uz)} × ${item.quantity}</td><td>${money(item.line_total)}</td></tr>`).join('');
    const history = (order.history || []).map((row) => `
      <div class="list-row"><span>${esc(STATUS_LABEL[row.status] || row.status)} · ${esc(row.note || '')}</span><strong>${dt(row.created_at)}</strong></div>`).join('');

    window.NB.openModal(`
      <div style="display:flex;justify-content:space-between;gap:12px;align-items:flex-start">
        <div><p class="eyebrow">Buyurtma</p><h3 style="font-size:28px">${esc(order.order_number)}</h3>
          <p class="muted" style="font-size:12px">${dt(order.created_at)} · ${pill(order.status)}</p></div>
        <div style="text-align:right"><strong style="font-family:var(--serif);font-size:22px">${money(order.total)}</strong>
          <p class="muted" style="font-size:11px">${esc(order.payment_method)} / ${esc(order.payment_status || '')}</p></div>
      </div>
      <div style="margin-top:16px;font-size:13px">
        <p><strong>${esc(order.customer_name || '')}</strong> · ${esc(order.phone || '')}</p>
        <p class="muted">${esc(order.address || '')}${order.house ? `, ${esc(order.house)}` : ''}${order.apartment ? `, xonadon ${esc(order.apartment)}` : ''}</p>
        ${order.delivery_note ? `<p class="muted">Izoh: ${esc(order.delivery_note)}</p>` : ''}
      </div>
      <table class="data-table" style="margin-top:14px"><thead><tr><th>Taom</th><th>Summa</th></tr></thead><tbody>${items}</tbody></table>
      <div style="margin-top:14px">
        <div class="list-row"><span>Taomlar</span><strong>${money(order.subtotal)}</strong></div>
        <div class="list-row"><span>Yetkazish</span><strong>${money(order.delivery_fee)}</strong></div>
        <div class="list-row"><span>Chegirma</span><strong>-${money(order.discount)}</strong></div>
      </div>
      <div style="margin-top:16px"><p class="eyebrow">Holat tarixi</p>${history || '<p class="muted">Yo\'q</p>'}</div>
      ${['DELIVERED', 'CANCELLED'].includes(order.status) ? '' : `
        <div style="margin-top:18px;padding-top:16px;border-top:1px solid var(--line-soft)">
          <p class="eyebrow">Kuryer biriktirish</p>
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px">
            <select id="assign-courier" style="flex:1;min-width:160px;padding:10px;border:1px solid var(--line);border-radius:10px">
              <option value="">Kuryer tanlang</option>${courierOptions}
            </select>
            <button class="btn btn-dark btn-sm" id="assign-btn" type="button">Biriktirish</button>
            ${order.courier_id ? '<button class="btn btn-outline btn-sm" id="unassign-btn" type="button">Bekor qilish</button>' : ''}
          </div>
        </div>`}
    `);

    const assignButton = document.getElementById('assign-btn');
    if (assignButton) {
      assignButton.addEventListener('click', async () => {
        const courierId = document.getElementById('assign-courier').value;
        if (!courierId) return toast('Kuryerni tanlang', 'error');
        try {
          await api(`/admin/orders/${order.id}/assign`, { method: 'POST', body: { courier_id: courierId } });
          toast('Kuryer biriktirildi');
          window.NB.closeModal();
          renderOrders().catch(fail);
        } catch (error) { toast(error.message, 'error'); }
      });
    }
    const unassignButton = document.getElementById('unassign-btn');
    if (unassignButton) {
      unassignButton.addEventListener('click', async () => {
        try {
          await api(`/admin/orders/${order.id}/unassign`, { method: 'POST', body: {} });
          toast('Biriktirish bekor qilindi');
          window.NB.closeModal();
          renderOrders().catch(fail);
        } catch (error) { toast(error.message, 'error'); }
      });
    }
  }

  async function cancelOrder(orderId) {
    const reason = window.prompt('Bekor qilish sababi:', 'Administrator bekor qildi');
    if (reason === null) return;
    try {
      await api(`/admin/orders/${orderId}/cancel`, { method: 'POST', body: { reason } });
      toast('Buyurtma bekor qilindi');
      renderOrders().catch(fail);
    } catch (error) { toast(error.message, 'error'); }
  }

  // --------------------------------------------------------------- dispatch ---
  async function renderDispatch() {
    const data = await api('/admin/dispatch');
    const courierOptions = data.couriers
      .filter((courier) => courier.status === 'online' && !courier.active_count)
      .map((courier) => `<option value="${courier.user_id}">${esc(courier.full_name)}</option>`).join('');

    content.innerHTML = `
      <div class="admin-card">
        <div class="admin-card-head"><div><h3>Kuryer kutilayotgan buyurtmalar</h3><p>Oshxona topshirishga tayyor, kuryer yo'q</p></div>
          <span class="status-pill gold">${data.waiting.length} ta</span></div>
        ${table(['Buyurtma', 'Manzil', 'Summa', 'Tayyor'], data.waiting.map((order) => `
          <tr><td><strong>${esc(order.order_number)}</strong></td><td><small>${esc(order.address || '')}</small></td>
          <td>${money(order.total)}</td><td><small>${dt(order.handover_at || order.created_at)}</small></td></tr>`), "Kutayotgan buyurtma yo'q")}
      </div>
      <div class="admin-grid-2">
        <div class="admin-card">
          <div class="admin-card-head"><h3>Faol takliflar</h3></div>
          ${table(['Buyurtma', 'Kuryer', 'Holat', 'Muddat'], data.offers.map((offer) => `
            <tr><td><strong>${esc(offer.order_number)}</strong></td><td>${esc(offer.courier_name)}</td>
            <td><span class="status-pill ${offer.status === 'accepted' ? 'green' : offer.status === 'pending' ? 'gold' : 'grey'}">${esc(offer.status)}</span></td>
            <td><small>${dt(offer.expires_at)}</small></td></tr>`), "Taklif yo'q")}
        </div>
        <div class="admin-card">
          <div class="admin-card-head"><h3>Faol yetkazishlar</h3></div>
          ${table(['Buyurtma', 'Kuryer', 'Holat'], data.active.map((order) => `
            <tr><td><strong>${esc(order.order_number)}</strong></td><td>${esc(order.courier_name)}</td><td>${pill(order.status)}</td></tr>`), "Faol yetkazish yo'q")}
        </div>
      </div>
      <div class="admin-card">
        <div class="admin-card-head"><div><h3>Onlayn kuryerlar</h3><p>Qo'lda biriktirish uchun</p></div></div>
        ${table(['Kuryer', 'Telefon', 'Holat', 'Reyting', 'Faol', 'Amal'], data.couriers.map((courier) => `
          <tr><td><strong>${esc(courier.full_name)}</strong></td><td>${esc(courier.phone || '')}</td>
          <td><span class="status-pill ${courier.status === 'busy' ? 'gold' : courier.status === 'online' ? 'green' : 'grey'}">${esc(courier.status)}</span></td>
          <td>${Number(courier.rating || 0).toFixed(1)}</td><td>${courier.active_count}</td>
          <td><div class="actions"><button class="mini-btn" data-assign="${courier.user_id}">Biriktirish</button></div></td></tr>`), "Kuryer yo'q")}
        <div id="manual-assign" style="margin-top:14px;display:none">
          <div class="filter-row">
            <select id="manual-order" style="min-width:200px"><option value="">Buyurtma</option>
              ${data.waiting.map((order) => `<option value="${order.id}">${esc(order.order_number)}</option>`).join('')}
            </select>
            <button class="btn btn-dark btn-sm" id="manual-confirm" type="button">Tasdiqlash</button>
          </div>
        </div>
      </div>`;

    let selectedCourier = null;
    content.querySelectorAll('[data-assign]').forEach((button) => {
      button.addEventListener('click', () => {
        selectedCourier = button.dataset.assign;
        document.getElementById('manual-assign').style.display = 'block';
        document.getElementById('manual-assign').scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
    });
    const confirmButton = document.getElementById('manual-confirm');
    if (confirmButton) {
      confirmButton.addEventListener('click', async () => {
        const orderId = document.getElementById('manual-order').value;
        if (!orderId || !selectedCourier) return toast('Buyurtma va kuryerni tanlang', 'error');
        try {
          await api(`/admin/orders/${orderId}/assign`, { method: 'POST', body: { courier_id: selectedCourier } });
          toast('Kuryer biriktirildi');
          renderDispatch().catch(fail);
        } catch (error) { toast(error.message, 'error'); }
      });
    }
    void courierOptions;
  }

  // ------------------------------------------------------------------- live ---
  async function renderLive() {
    content.innerHTML = `<div class="admin-card"><h3>Kuryerlar xaritasi</h3>
      <div class="map-admin" id="admin-map" style="margin-top:12px"></div></div>
      <div class="admin-card" id="live-table"></div>`;
    await refreshLive();
    liveTimer = setInterval(() => refreshLive().catch(() => {}), 15000);
  }

  async function refreshLive() {
    const data = await api('/admin/couriers/live');
    const host = document.getElementById('admin-map');
    if (!host || typeof L === 'undefined') return;
    if (!adminMap) {
      adminMap = L.map(host).setView([41.311081, 69.240562], 12);
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19 }).addTo(adminMap);
    }
    adminMap.eachLayer((layer) => { if (layer instanceof L.Marker) adminMap.removeLayer(layer); });
    data.couriers.forEach((courier) => {
      if (!courier.current_lat) return;
      const color = courier.status === 'busy' ? '#C7B77A' : '#A7B47B';
      L.circleMarker([Number(courier.current_lat), Number(courier.current_lng)], {
        radius: 7, color, fillColor: color, fillOpacity: 0.85, weight: 2
      }).addTo(adminMap).bindPopup(`<strong>${esc(courier.full_name)}</strong><br>${esc(courier.status)}${courier.order_number ? `<br>${esc(courier.order_number)}` : ''}`);
    });
    const tableHost = document.getElementById('live-table');
    if (tableHost) {
      tableHost.innerHTML = `<div class="admin-card-head"><h3>Joylashuv holati</h3></div>` +
        table(['Kuryer', 'Holat', 'Buyurtma', 'GPS'], data.couriers.map((courier) => `
          <tr><td><strong>${esc(courier.full_name)}</strong></td>
          <td><span class="status-pill ${courier.status === 'busy' ? 'gold' : 'green'}">${esc(courier.status)}</span></td>
          <td>${esc(courier.order_number || '—')}</td>
          <td><small>${courier.location_updated_at ? dt(courier.location_updated_at) : 'GPS yo\'q'}</small></td></tr>`), "Onlayn kuryer yo'q");
    }
    setTimeout(() => adminMap && adminMap.invalidateSize(), 150);
  }

  // --------------------------------------------------------------- products ---
  async function renderProducts() {
    const [products, categories] = await Promise.all([api('/admin/products'), api('/admin/categories')]);
    const rows = products.products.map((product) => `
      <tr>
        <td style="width:56px"><img src="${esc(product.image_url || '/assets/images/burger.jpg')}" alt="" style="width:44px;height:44px;border-radius:8px;object-fit:cover"></td>
        <td><strong>${esc(product.name_uz)}</strong><br><small class="muted">${esc(product.category_name || '')}</small></td>
        <td>${money(product.price)}${product.old_price ? `<br><small class="muted"><s>${money(product.old_price)}</s></small>` : ''}</td>
        <td>${product.discount_percent ? `<span class="status-pill gold">-${product.discount_percent}%</span>` : '—'}</td>
        <td><span class="status-pill ${product.is_available ? 'green' : 'red'}">${product.is_available ? 'Mavjud' : 'Yopiq'}</span></td>
        <td><div class="actions">
          <button class="mini-btn" data-edit="${product.id}">Tahrir</button>
          <button class="mini-btn ${product.is_available ? 'danger' : 'primary'}" data-toggle="${product.id}" data-available="${product.is_available ? '1' : '0'}">${product.is_available ? 'Yopish' : 'Ochish'}</button>
        </div></td>
      </tr>`).join('');

    content.innerHTML = `
      <div class="admin-card">
        <div class="admin-card-head"><div><h3>Mahsulotlar</h3><p>${products.products.length} ta pozitsiya</p></div>
          <button class="btn btn-dark btn-sm" id="new-product" type="button">+ Yangi mahsulot</button></div>
        ${table(['Rasm', 'Nomi', 'Narx', 'Chegirma', 'Holat', 'Amallar'], rows)}
      </div>`;

    document.getElementById('new-product').addEventListener('click', () => productForm(null, categories.categories));
    content.querySelectorAll('[data-edit]').forEach((button) => {
      button.addEventListener('click', () => {
        const product = products.products.find((item) => String(item.id) === button.dataset.edit);
        productForm(product, categories.categories);
      });
    });
    content.querySelectorAll('[data-toggle]').forEach((button) => {
      button.addEventListener('click', async () => {
        try {
          await api(`/admin/products/${button.dataset.toggle}`, {
            method: 'PATCH', body: { is_available: button.dataset.available !== '1' }
          });
          renderProducts().catch(fail);
        } catch (error) { toast(error.message, 'error'); }
      });
    });
  }

  function productForm(product, categories) {
    const item = product || {};
    window.NB.openModal(`
      <h3 style="font-size:26px">${product ? 'Mahsulotni tahrirlash' : 'Yangi mahsulot'}</h3>
      <form class="admin-form" id="product-form" style="margin-top:14px">
        <div class="field-row">
          <label class="field"><span>Nomi (uz)</span><input name="name_uz" required value="${esc(item.name_uz || '')}"></label>
          <label class="field"><span>Nomi (ru)</span><input name="name_ru" value="${esc(item.name_ru || '')}"></label>
        </div>
        <div class="field-row">
          <label class="field"><span>Kategoriya</span>
            <select name="category_id">${categories.map((category) => `<option value="${category.id}" ${item.category_id === category.id ? 'selected' : ''}>${esc(category.name_uz)}</option>`).join('')}</select>
          </label>
          <label class="field"><span>Tayyorlash (daqiqa)</span><input name="prep_minutes" type="number" min="1" value="${item.prep_minutes || 15}"></label>
        </div>
        <div class="field-row-3">
          <label class="field"><span>Narx (UZS)</span><input name="price" type="number" min="0" required value="${item.price || ''}"></label>
          <label class="field"><span>Eski narx</span><input name="old_price" type="number" min="0" value="${item.old_price || ''}"></label>
          <label class="field"><span>Rasm URL</span><input name="image_url" value="${esc(item.image_url || '/assets/images/burger.jpg')}"></label>
        </div>
        <label class="field"><span>Tarkibi (uz)</span><input name="ingredients_uz" value="${esc(item.ingredients_uz || '')}"></label>
        <label class="field"><span>Tavsif (uz)</span><textarea name="description_uz" rows="2">${esc(item.description_uz || '')}</textarea></label>
        <div style="display:flex;gap:16px;flex-wrap:wrap">
          <label class="checkbox-row"><input type="checkbox" name="is_available" ${item.is_available !== false ? 'checked' : ''}> Mavjud</label>
          <label class="checkbox-row"><input type="checkbox" name="is_popular" ${item.is_popular ? 'checked' : ''}> Ommabop</label>
          <label class="checkbox-row"><input type="checkbox" name="is_new" ${item.is_new ? 'checked' : ''}> Yangi</label>
        </div>
        <button class="btn btn-dark" type="submit">${product ? 'Saqlash' : 'Yaratish'}</button>
      </form>`);

    document.getElementById('product-form').addEventListener('submit', async (event) => {
      event.preventDefault();
      const body = formObject(event.target);
      ['price', 'old_price', 'prep_minutes', 'category_id'].forEach((key) => {
        if (body[key] === '' || body[key] === undefined || body[key] === null) delete body[key];
        else body[key] = Number(body[key]);
      });
      try {
        if (product) await api(`/admin/products/${product.id}`, { method: 'PATCH', body });
        else await api('/admin/products', { method: 'POST', body });
        toast('Saqlandi');
        window.NB.closeModal();
        renderProducts().catch(fail);
      } catch (error) { toast(error.message, 'error'); }
    });
  }

  // ------------------------------------------------------------- categories ---
  async function renderCategories() {
    const result = await api('/admin/categories');
    content.innerHTML = `
      <div class="admin-card">
        <div class="admin-card-head"><h3>Kategoriyalar</h3>
          <button class="btn btn-dark btn-sm" id="new-category" type="button">+ Kategoriya</button></div>
        ${table(['Nomi', 'Slug', 'Tartib', 'Holat', 'Amal'], result.categories.map((category) => `
          <tr><td><strong>${esc(category.name_uz)}</strong><br><small class="muted">${esc(category.name_ru || '')}</small></td>
          <td><small>${esc(category.slug)}</small></td><td>${category.sort_order}</td>
          <td><span class="status-pill ${category.is_active ? 'green' : 'grey'}">${category.is_active ? 'Faol' : "O'chirilgan"}</span></td>
          <td><div class="actions">
            <button class="mini-btn" data-rename="${category.id}">Nom</button>
            <button class="mini-btn ${category.is_active ? 'danger' : 'primary'}" data-toggle-cat="${category.id}" data-active="${category.is_active ? '1' : '0'}">${category.is_active ? "O'chirish" : 'Yoqish'}</button>
          </div></td></tr>`), "Kategoriya yo'q")}
      </div>`;

    document.getElementById('new-category').addEventListener('click', () => {
      window.NB.openModal(`
        <h3>Yangi kategoriya</h3>
        <form class="admin-form" id="category-form" style="margin-top:12px">
          <label class="field"><span>Nomi (uz)</span><input name="name_uz" required></label>
          <label class="field"><span>Nomi (ru)</span><input name="name_ru"></label>
          <button class="btn btn-dark" type="submit">Yaratish</button>
        </form>`);
      document.getElementById('category-form').addEventListener('submit', async (event) => {
        event.preventDefault();
        try {
          await api('/admin/categories', { method: 'POST', body: formObject(event.target) });
          toast('Kategoriya yaratildi');
          window.NB.closeModal();
          renderCategories().catch(fail);
        } catch (error) { toast(error.message, 'error'); }
      });
    });

    content.querySelectorAll('[data-toggle-cat]').forEach((button) => {
      button.addEventListener('click', async () => {
        try {
          await api(`/admin/categories/${button.dataset.toggleCat}`, {
            method: 'PATCH', body: { is_active: button.dataset.active !== '1' }
          });
          renderCategories().catch(fail);
        } catch (error) { toast(error.message, 'error'); }
      });
    });
    content.querySelectorAll('[data-rename]').forEach((button) => {
      button.addEventListener('click', async () => {
        const category = result.categories.find((item) => String(item.id) === button.dataset.rename);
        const name = window.prompt('Yangi nom (uz):', category.name_uz);
        if (!name) return;
        try {
          await api(`/admin/categories/${category.id}`, { method: 'PATCH', body: { name_uz: name } });
          toast('Saqlandi');
          renderCategories().catch(fail);
        } catch (error) { toast(error.message, 'error'); }
      });
    });
  }

  // ------------------------------------------------------------------ media ---
  async function renderMedia() {
    const result = await api('/admin/media');
    content.innerHTML = `
      <div class="admin-card">
        <div class="admin-card-head"><div><h3>Media kutubxona</h3><p>Rasm va video yuklash (8MB gacha)</p></div></div>
        <form id="media-form" class="filter-row">
          <input type="file" name="file" accept="image/*,video/mp4,video/webm" required>
          <button class="btn btn-dark btn-sm" type="submit">Yuklash</button>
        </form>
        <div class="media-grid" style="margin-top:16px">
          ${result.media.map((item) => `
            <div class="media-tile">
              ${item.kind === 'video'
                ? `<video src="${esc(item.url)}" style="width:100%;height:110px;object-fit:cover" muted></video>`
                : `<img src="${esc(item.url)}" alt="${esc(item.filename)}">`}
              <div class="media-meta">${esc(item.filename).slice(0, 26)}<br>
                <button class="mini-btn" data-copy="${esc(item.url)}" type="button">URL nusxa</button>
                <button class="mini-btn danger" data-delete-media="${item.id}" type="button">O'chirish</button>
              </div>
            </div>`).join('') || '<p class="muted">Fayl yo\'q</p>'}
        </div>
      </div>`;

    document.getElementById('media-form').addEventListener('submit', async (event) => {
      event.preventDefault();
      const input = event.target.querySelector('input[type="file"]');
      if (!input.files.length) return;
      const form = new FormData();
      form.append('file', input.files[0]);
      try {
        const response = await fetch('/api/admin/media', { method: 'POST', credentials: 'include', body: form });
        if (!response.ok) {
          const payload = await response.json().catch(() => ({}));
          throw new Error(payload.message || 'Yuklashda xatolik');
        }
        toast('Fayl yuklandi');
        renderMedia().catch(fail);
      } catch (error) { toast(error.message, 'error'); }
    });
    content.querySelectorAll('[data-copy]').forEach((button) => {
      button.addEventListener('click', () => {
        navigator.clipboard.writeText(button.dataset.copy).then(() => toast('URL nusxalandi')).catch(() => {});
      });
    });
    content.querySelectorAll('[data-delete-media]').forEach((button) => {
      button.addEventListener('click', async () => {
        if (!window.confirm("Faylni o'chirish?")) return;
        try {
          await api(`/admin/media/${button.dataset.deleteMedia}`, { method: 'DELETE' });
          renderMedia().catch(fail);
        } catch (error) { toast(error.message, 'error'); }
      });
    });
  }

  // -------------------------------------------------------------- customers ---
  async function renderCustomers() {
    const result = await api('/admin/customers');
    content.innerHTML = `
      <div class="admin-card">
        <div class="admin-card-head"><div><h3>Mijozlar</h3><p>${result.customers.length} ta hisob</p></div></div>
        ${table(['Mijoz', 'Telefon', 'Buyurtmalar', 'Sarflangan', "Oxirgi buyurtma", 'Holat', 'Amal'],
          result.customers.map((customer) => `
            <tr><td><strong>${esc(customer.full_name || 'Mijoz')}</strong><br><small class="muted">${esc(customer.language || 'uz')}</small></td>
            <td>${esc(customer.phone || '')}</td><td>${customer.orders_count}</td>
            <td>${money(customer.total_spent)}</td><td><small>${dt(customer.last_order_at)}</small></td>
            <td><span class="status-pill ${customer.status === 'active' ? 'green' : 'red'}">${esc(customer.status)}</span></td>
            <td><div class="actions"><button class="mini-btn ${customer.status === 'active' ? 'danger' : 'primary'}"
              data-customer="${customer.id}" data-status="${customer.status === 'active' ? 'suspended' : 'active'}">
              ${customer.status === 'active' ? 'Bloklash' : 'Faollashtirish'}</button></div></td></tr>`), "Mijoz yo'q")}
      </div>`;

    content.querySelectorAll('[data-customer]').forEach((button) => {
      button.addEventListener('click', async () => {
        try {
          await api(`/admin/customers/${button.dataset.customer}/status`, {
            method: 'PATCH', body: { status: button.dataset.status }
          });
          renderCustomers().catch(fail);
        } catch (error) { toast(error.message, 'error'); }
      });
    });
  }

  // --------------------------------------------------------------- couriers ---
  async function renderCouriers() {
    const result = await api('/admin/couriers');
    content.innerHTML = `
      <div class="admin-card">
        <div class="admin-card-head"><div><h3>Kuryerlar</h3><p>${result.couriers.length} ta profil</p></div></div>
        ${table(['Kuryer', 'Telefon', 'Transport', 'Holat', 'Reyting', 'Yetkazildi', 'Amallar'],
          result.couriers.map((courier) => `
            <tr><td><strong>${esc(courier.full_name)}</strong><br><small class="muted">${courier.is_approved ? 'Tasdiqlangan' : 'Tasdiqlanmagan'}</small></td>
            <td>${esc(courier.phone || '')}</td><td>${esc(courier.vehicle_type || '—')}<br><small class="muted">${esc(courier.plate_number || '')}</small></td>
            <td><span class="status-pill ${courier.status === 'busy' ? 'gold' : courier.status === 'online' ? 'green' : 'grey'}">${esc(courier.status)}</span></td>
            <td>${Number(courier.rating || 0).toFixed(1)}</td><td>${courier.delivered}</td>
            <td><div class="actions">
              ${courier.is_approved ? '' : `<button class="mini-btn primary" data-approve="${courier.user_id}">Tasdiqlash</button>`}
              <button class="mini-btn" data-edit-courier="${courier.user_id}">Tahrir</button>
            </div></td></tr>`), "Kuryer yo'q")}
      </div>`;

    content.querySelectorAll('[data-approve]').forEach((button) => {
      button.addEventListener('click', async () => {
        try {
          await api(`/admin/couriers/${button.dataset.approve}/approve`, { method: 'POST' });
          toast('Kuryer tasdiqlandi');
          renderCouriers().catch(fail);
        } catch (error) { toast(error.message, 'error'); }
      });
    });
    content.querySelectorAll('[data-edit-courier]').forEach((button) => {
      button.addEventListener('click', () => {
        const courier = result.couriers.find((item) => String(item.user_id) === button.dataset.editCourier);
        window.NB.openModal(`
          <h3>Kuryer profilini tahrirlash</h3>
          <p class="muted">${esc(courier.full_name)}</p>
          <form class="admin-form" id="courier-form" style="margin-top:12px">
            <div class="field-row">
              <label class="field"><span>Transport</span>
                <select name="vehicle_type">
                  ${['bike', 'scooter', 'car', 'on_foot'].map((type) => `<option value="${type}" ${courier.vehicle_type === type ? 'selected' : ''}>${type}</option>`).join('')}
                </select>
              </label>
              <label class="field"><span>Davlat raqami</span><input name="plate_number" value="${esc(courier.plate_number || '')}"></label>
            </div>
            <label class="field"><span>Holat</span>
              <select name="status">${['offline', 'online', 'busy'].map((status) => `<option value="${status}" ${courier.status === status ? 'selected' : ''}>${status}</option>`).join('')}</select>
            </label>
            <label class="checkbox-row"><input type="checkbox" name="is_approved" ${courier.is_approved ? 'checked' : ''}> Tasdiqlangan</label>
            <button class="btn btn-dark" type="submit">Saqlash</button>
          </form>`);
        document.getElementById('courier-form').addEventListener('submit', async (event) => {
          event.preventDefault();
          try {
            await api(`/admin/couriers/${courier.user_id}`, { method: 'PATCH', body: formObject(event.target) });
            toast('Saqlandi');
            window.NB.closeModal();
            renderCouriers().catch(fail);
          } catch (error) { toast(error.message, 'error'); }
        });
      });
    });
  }

  // -------------------------------------------------------------- employees ---
  async function renderEmployees() {
    const result = await api('/admin/employees');
    content.innerHTML = `
      <div class="admin-card">
        <div class="admin-card-head"><div><h3>Xodimlar</h3><p>Menejer, oshpaz, kuryer, admin</p></div>
          <button class="btn btn-dark btn-sm" id="new-employee" type="button">+ Xodim</button></div>
        ${table(['Xodim', 'Rol', 'Aloqa', 'Holat', 'Oxirgi kirish', 'Amal'],
          result.employees.map((employee) => `
            <tr><td><strong>${esc(employee.full_name)}</strong><br><small class="muted">${esc(employee.position || '')}</small></td>
            <td><span class="status-pill">${esc(employee.role)}</span></td>
            <td><small>${esc(employee.email || employee.phone || '')}</small></td>
            <td><span class="status-pill ${employee.status === 'active' ? 'green' : 'red'}">${esc(employee.status)}</span></td>
            <td><small>${dt(employee.last_login_at)}</small></td>
            <td><div class="actions">
              <button class="mini-btn ${employee.status === 'active' ? 'danger' : 'primary'}" data-emp="${employee.id}" data-status="${employee.status === 'active' ? 'suspended' : 'active'}">
                ${employee.status === 'active' ? "To'xtatish" : 'Faollashtirish'}</button>
              <button class="mini-btn" data-reset="${employee.id}">Parol</button>
            </div></td></tr>`), "Xodim yo'q")}
      </div>`;

    document.getElementById('new-employee').addEventListener('click', () => {
      window.NB.openModal(`
        <h3>Yangi xodim</h3>
        <form class="admin-form" id="employee-form" style="margin-top:12px">
          <div class="field-row">
            <label class="field"><span>To'liq ism</span><input name="full_name" required></label>
            <label class="field"><span>Rol</span>
              <select name="role">${['manager', 'chef', 'courier', 'admin', 'super_admin'].map((role) => `<option value="${role}">${role}</option>`).join('')}</select>
            </label>
          </div>
          <div class="field-row">
            <label class="field"><span>Email</span><input name="email" type="email"></label>
            <label class="field"><span>Telefon</span><input name="phone" placeholder="+998901234567"></label>
          </div>
          <div class="field-row">
            <label class="field"><span>Parol (8+)</span><input name="password" type="password" minlength="8" required></label>
            <label class="field"><span>Transport (kuryer)</span>
              <select name="vehicle_type"><option value="bike">bike</option><option value="scooter">scooter</option><option value="car">car</option></select>
            </label>
          </div>
          <label class="checkbox-row"><input type="checkbox" name="approved"> Kuryer tasdiqlangan</label>
          <button class="btn btn-dark" type="submit">Yaratish</button>
        </form>`);
      document.getElementById('employee-form').addEventListener('submit', async (event) => {
        event.preventDefault();
        try {
          await api('/admin/employees', { method: 'POST', body: formObject(event.target) });
          toast('Xodim yaratildi');
          window.NB.closeModal();
          renderEmployees().catch(fail);
        } catch (error) { toast(error.message, 'error'); }
      });
    });

    content.querySelectorAll('[data-emp]').forEach((button) => {
      button.addEventListener('click', async () => {
        try {
          await api(`/admin/employees/${button.dataset.emp}`, { method: 'PATCH', body: { status: button.dataset.status } });
          renderEmployees().catch(fail);
        } catch (error) { toast(error.message, 'error'); }
      });
    });
    content.querySelectorAll('[data-reset]').forEach((button) => {
      button.addEventListener('click', async () => {
        const password = window.prompt('Yangi parol (kamida 8 belgi):');
        if (!password) return;
        try {
          await api(`/admin/employees/${button.dataset.reset}/reset-password`, { method: 'POST', body: { password } });
          toast('Parol yangilandi');
        } catch (error) { toast(error.message, 'error'); }
      });
    });
  }

  // --------------------------------------------------------------- payments ---
  async function renderPayments() {
    const result = await api('/admin/payments');
    content.innerHTML = `
      <div class="kpi-grid" style="grid-template-columns:repeat(3,1fr)">
        <div class="kpi-card"><span>To'langan</span><strong>${money(result.summary.paid_total)}</strong><small>${result.summary.paid_count} tranzaksiya</small></div>
        <div class="kpi-card"><span>Kutilmoqda</span><strong>${result.summary.pending_count}</strong><small>naqd buyurtmalar</small></div>
        <div class="kpi-card"><span>Provayderlar</span><strong>4</strong><small>Click · Payme · Uzum · Naqd</small></div>
      </div>
      <div class="admin-card">${table(['Buyurtma', 'Provayder', 'Summa', 'Holat', 'Sana'], result.payments.map((payment) => `
        <tr><td><strong>${esc(payment.order_number)}</strong></td><td>${esc(payment.provider)}</td>
        <td>${money(payment.amount)}</td>
        <td><span class="status-pill ${payment.status === 'paid' ? 'green' : payment.status === 'pending' ? 'gold' : 'red'}">${esc(payment.status)}</span></td>
        <td><small>${dt(payment.created_at)}</small></td></tr>`), "To'lov yo'q")}</div>`;
  }

  async function renderTransactions() {
    const result = await api('/admin/transactions');
    content.innerHTML = `<div class="admin-card">
      <div class="admin-card-head"><h3>Tranzaksiyalar</h3></div>
      ${table(['Buyurtma', 'Turi', 'Summa', 'Provayder', 'Sana'], result.transactions.map((row) => `
        <tr><td>${esc(row.order_number || '—')}</td><td>${esc(row.type)}</td><td>${money(row.amount)}</td>
        <td>${esc(row.provider || '—')}</td><td><small>${dt(row.created_at)}</small></td></tr>`), "Tranzaksiya yo'q")}</div>`;
  }

  // -------------------------------------------------------------- inventory ---
  async function renderInventory() {
    const result = await api('/admin/inventory');
    content.innerHTML = `
      <div class="admin-card">
        <div class="admin-card-head"><div><h3>Ombor qoldiqlari</h3><p>Ingredientlar va harakatlar</p></div>
          <button class="btn btn-dark btn-sm" id="new-ingredient" type="button">+ Ingredient</button></div>
        ${table(['Ingredient', 'Birlik', 'Qoldiq', 'Minimal', 'Narx', 'Amal'], result.ingredients.map((item) => `
          <tr><td><strong>${esc(item.name_uz)}</strong>${item.stock <= item.low_stock_threshold ? ' <span class="status-pill red">kam</span>' : ''}</td>
          <td>${esc(item.unit)}</td><td>${item.stock}</td><td>${item.low_stock_threshold}</td>
          <td>${money(item.cost_per_unit)}</td>
          <td><div class="actions"><button class="mini-btn" data-move="${item.id}" data-max="${item.stock}">Kirim/chiqim</button></div></td></tr>`), "Ingredient yo'q")}
      </div>
      <div class="admin-card">
        <div class="admin-card-head"><h3>Oxirgi harakatlar</h3></div>
        ${table(['Ingredient', "O'zgarish", 'Sabab', 'Xodim', 'Vaqt'], result.movements.map((movement) => `
          <tr><td>${esc(movement.ingredient_name)}</td>
          <td><strong style="color:${movement.delta > 0 ? 'var(--forest)' : 'var(--danger)'}">${movement.delta > 0 ? '+' : ''}${movement.delta}</strong></td>
          <td><small>${esc(movement.reason || '')}</small></td><td><small>${esc(movement.created_by_name || '—')}</small></td>
          <td><small>${dt(movement.created_at)}</small></td></tr>`), "Harakat yo'q")}
      </div>`;

    document.getElementById('new-ingredient').addEventListener('click', () => {
      window.NB.openModal(`
        <h3>Yangi ingredient</h3>
        <form class="admin-form" id="ingredient-form" style="margin-top:12px">
          <div class="field-row">
            <label class="field"><span>Nomi</span><input name="name_uz" required></label>
            <label class="field"><span>Birlik</span><select name="unit"><option>g</option><option>kg</option><option>ml</option><option>l</option><option>dona</option></select></label>
          </div>
          <div class="field-row-3">
            <label class="field"><span>Qoldiq</span><input name="stock" type="number" value="0"></label>
            <label class="field"><span>Minimal</span><input name="low_stock_threshold" type="number" value="0"></label>
            <label class="field"><span>Narx</span><input name="cost_per_unit" type="number" value="0"></label>
          </div>
          <button class="btn btn-dark" type="submit">Yaratish</button>
        </form>`);
      document.getElementById('ingredient-form').addEventListener('submit', async (event) => {
        event.preventDefault();
        try {
          await api('/admin/inventory', { method: 'POST', body: formObject(event.target) });
          toast('Ingredient yaratildi');
          window.NB.closeModal();
          renderInventory().catch(fail);
        } catch (error) { toast(error.message, 'error'); }
      });
    });

    content.querySelectorAll('[data-move]').forEach((button) => {
      button.addEventListener('click', () => {
        const item = result.ingredients.find((ingredient) => String(ingredient.id) === button.dataset.move);
        window.NB.openModal(`
          <h3>${esc(item.name_uz)}</h3>
          <p class="muted">Joriy qoldiq: ${item.stock} ${esc(item.unit)}</p>
          <form class="admin-form" id="move-form" style="margin-top:12px">
            <label class="field"><span>O'zgarish (+ kirim / - chiqim)</span><input name="delta" type="number" required placeholder="100 yoki -50"></label>
            <label class="field"><span>Sabab</span><input name="reason" placeholder="yetkazib berish / yo'qotish"></label>
            <button class="btn btn-dark" type="submit">Saqlash</button>
          </form>`);
        document.getElementById('move-form').addEventListener('submit', async (event) => {
          event.preventDefault();
          try {
            await api(`/admin/inventory/${item.id}/movement`, { method: 'POST', body: formObject(event.target) });
            toast('Ombor yangilandi');
            window.NB.closeModal();
            renderInventory().catch(fail);
          } catch (error) { toast(error.message, 'error'); }
        });
      });
    });
  }

  // ------------------------------------------------------------- promocodes ---
  async function renderPromocodes() {
    const result = await api('/admin/promocodes');
    content.innerHTML = `
      <div class="admin-card">
        <div class="admin-card-head"><h3>Promokodlar</h3>
          <button class="btn btn-dark btn-sm" id="new-promo" type="button">+ Promokod</button></div>
        ${table(['Kod', 'Turi', 'Qiymat', 'Min summa', 'Ishlatilgan', 'Holat', 'Amal'], result.promocodes.map((promo) => `
          <tr><td><strong>${esc(promo.code)}</strong></td><td>${esc(promo.type)}</td>
          <td>${promo.type === 'percent' ? `${promo.value}%` : money(promo.value)}</td>
          <td>${money(promo.min_total)}</td><td>${promo.uses}${promo.max_uses ? ` / ${promo.max_uses}` : ''}</td>
          <td><span class="status-pill ${promo.is_active ? 'green' : 'grey'}">${promo.is_active ? 'Faol' : "O'chirilgan"}</span></td>
          <td><div class="actions"><button class="mini-btn ${promo.is_active ? 'danger' : 'primary'}"
            data-promo="${promo.id}" data-active="${promo.is_active ? '1' : '0'}">${promo.is_active ? "O'chirish" : 'Yoqish'}</button></div></td></tr>`), "Promokod yo'q")}
      </div>`;

    document.getElementById('new-promo').addEventListener('click', () => {
      window.NB.openModal(`
        <h3>Yangi promokod</h3>
        <form class="admin-form" id="promo-form" style="margin-top:12px">
          <div class="field-row">
            <label class="field"><span>Kod</span><input name="code" required placeholder="NANO10"></label>
            <label class="field"><span>Turi</span><select name="type"><option value="percent">percent</option><option value="fixed">fixed</option></select></label>
          </div>
          <div class="field-row-3">
            <label class="field"><span>Qiymat</span><input name="value" type="number" required></label>
            <label class="field"><span>Min summa</span><input name="min_total" type="number" value="0"></label>
            <label class="field"><span>Maks ishlatish</span><input name="max_uses" type="number"></label>
          </div>
          <label class="field"><span>Amal qiladi (sana)</span><input name="valid_to" type="date"></label>
          <button class="btn btn-dark" type="submit">Yaratish</button>
        </form>`);
      document.getElementById('promo-form').addEventListener('submit', async (event) => {
        event.preventDefault();
        try {
          await api('/admin/promocodes', { method: 'POST', body: formObject(event.target) });
          toast('Promokod yaratildi');
          window.NB.closeModal();
          renderPromocodes().catch(fail);
        } catch (error) { toast(error.message, 'error'); }
      });
    });

    content.querySelectorAll('[data-promo]').forEach((button) => {
      button.addEventListener('click', async () => {
        try {
          await api(`/admin/promocodes/${button.dataset.promo}`, { method: 'PATCH', body: { is_active: button.dataset.active !== '1' } });
          renderPromocodes().catch(fail);
        } catch (error) { toast(error.message, 'error'); }
      });
    });
  }

  // ---------------------------------------------------------------- reviews ---
  async function renderReviews() {
    const result = await api('/admin/reviews');
    content.innerHTML = `<div class="admin-card">
      <div class="admin-card-head"><h3>Sharhlar</h3></div>
      ${table(['Mijoz', 'Buyurtma', 'Baho', 'Sharh', 'Chop etish'], result.reviews.map((review) => `
        <tr><td><strong>${esc(review.customer_name || 'Mijoz')}</strong><br><small class="muted">${dt(review.created_at)}</small></td>
        <td>${esc(review.order_number || '—')}</td><td>${'★'.repeat(review.rating || 0)}${'☆'.repeat(5 - (review.rating || 0))}</td>
        <td style="max-width:320px"><small>${esc(review.comment || '')}</small></td>
        <td><div class="actions"><button class="mini-btn ${review.is_published ? 'danger' : 'primary'}"
          data-review="${review.id}" data-published="${review.is_published ? '1' : '0'}">${review.is_published ? 'Yashirish' : 'Chop etish'}</button></div></td></tr>`), "Sharh yo'q")}
    </div>`;

    content.querySelectorAll('[data-review]').forEach((button) => {
      button.addEventListener('click', async () => {
        try {
          await api(`/admin/reviews/${button.dataset.review}`, { method: 'PATCH', body: { is_published: button.dataset.published !== '1' } });
          renderReviews().catch(fail);
        } catch (error) { toast(error.message, 'error'); }
      });
    });
  }

  // ---------------------------------------------------------------- support ---
  async function renderSupport() {
    const result = await api('/admin/conversations');
    content.innerHTML = `<div class="admin-card">
      <div class="admin-card-head"><div><h3>Suhbatlar</h3><p>Mijoz va kuryer o'rtasidagi chat</p></div></div>
      ${table(['Buyurtma', 'Mijoz', 'Kuryer', 'Xabarlar', 'Oxirgi xabar', 'Amal'], result.conversations.map((conversation) => `
        <tr><td><strong>${esc(conversation.order_number)}</strong></td>
        <td>${esc(conversation.customer_name || '—')}</td><td>${esc(conversation.courier_name || '—')}</td>
        <td>${conversation.messages_count}</td><td><small>${dt(conversation.last_message_at)}</small></td>
        <td><div class="actions"><button class="mini-btn" data-conv="${conversation.order_id}">Ochish</button></div></td></tr>`), "Suhbat yo'q")}
    </div>`;

    content.querySelectorAll('[data-conv]').forEach((button) => {
      button.addEventListener('click', () => openConversation(button.dataset.conv).catch(fail));
    });
  }

  async function openConversation(orderId) {
    const result = await api(`/orders/${orderId}/chat`);
    const host = window.NB.openModal(`
      <h3 style="font-size:26px">Suhbat · ${esc(result.conversation.order_number || '')}</h3>
      <div id="admin-chat" style="margin-top:12px;max-height:320px;overflow:auto;display:flex;flex-direction:column;gap:8px">
        ${result.messages.map((message) => `
          <div class="chat-msg ${message.sender_id === window.NB.state.user.id ? 'me' : 'them'}">${esc(message.body)}</div>`).join('') || '<p class="muted">Xabar yo\'q</p>'}
      </div>
      <form id="admin-chat-form" style="display:flex;gap:8px;margin-top:12px">
        <input name="body" placeholder="Javob yozing..." style="flex:1;padding:10px;border:1px solid var(--line);border-radius:10px">
        <button class="btn btn-dark btn-sm" type="submit">Yuborish</button>
      </form>`);
    document.getElementById('admin-chat-form').addEventListener('submit', async (event) => {
      event.preventDefault();
      const input = event.target.querySelector('input');
      const body = input.value.trim();
      if (!body) return;
      try {
        const sent = await api(`/orders/${orderId}/chat`, { method: 'POST', body: { body } });
        input.value = '';
        const node = document.createElement('div');
        node.className = 'chat-msg me';
        node.textContent = sent.message.body;
        host.querySelector('#admin-chat').appendChild(node);
        host.querySelector('#admin-chat').scrollTop = 9999;
      } catch (error) { toast(error.message, 'error'); }
    });
  }

  // ---------------------------------------------------------------- reports ---
  async function renderReports() {
    const result = await api('/admin/reports/sales?days=14');
    const maxRevenue = Math.max(...result.series.map((row) => row.revenue), 1);
    const bars = result.series.map((row) => {
      const height = Math.max(3, Math.round((row.revenue / maxRevenue) * 100));
      return `<div class="bar" title="${row.revenue}"><span class="bar-fill" style="height:${height}%"></span>
        <span class="bar-label">${new Date(row.day).getDate()}</span></div>`;
    }).join('');
    const totalRevenue = result.series.reduce((sum, row) => sum + row.revenue, 0);
    const totalOrders = result.series.reduce((sum, row) => sum + row.orders, 0);

    content.innerHTML = `
      <div class="kpi-grid" style="grid-template-columns:repeat(3,1fr)">
        <div class="kpi-card"><span>14 kunlik tushum</span><strong>${money(totalRevenue)}</strong></div>
        <div class="kpi-card"><span>Buyurtmalar</span><strong>${totalOrders}</strong></div>
        <div class="kpi-card"><span>O'rtacha chek</span><strong>${money(totalOrders ? Math.round(totalRevenue / totalOrders) : 0)}</strong></div>
      </div>
      <div class="admin-card"><div class="admin-card-head"><h3>Savdo dinamikasi</h3></div><div class="bar-chart">${bars}</div></div>
      <div class="admin-card"><div class="admin-card-head"><h3>To'lov usullari</h3></div>
        ${table(['Usul', 'Buyurtmalar', 'Summa'], result.by_payment.map((row) => `
          <tr><td><strong>${esc(row.payment_method)}</strong></td><td>${row.count}</td><td>${money(row.total)}</td></tr>`))}
      </div>`;
  }

  // ---------------------------------------------------------- notifications ---
  async function renderNotifications() {
    const result = await api('/notifications');
    content.innerHTML = `<div class="admin-card">
      <div class="admin-card-head"><h3>Bildirishnomalar</h3>
        <button class="btn btn-outline btn-sm" id="read-all" type="button">Hammasini o'qilgan</button></div>
      ${result.notifications.length ? result.notifications.map((item) => `
        <div class="list-row" style="flex-direction:column;align-items:flex-start;gap:4px">
          <strong>${esc(item.title)}</strong>
          <span style="font-size:12px">${esc(item.body || '')}</span>
          <small class="muted">${dt(item.created_at)}</small>
        </div>`).join('') : '<p class="muted">Bildirishnoma yo\'q</p>'}
    </div>`;
    document.getElementById('read-all').addEventListener('click', async () => {
      try {
        await api('/notifications/read-all', { method: 'POST' });
        renderNotifications().catch(fail);
      } catch (error) { toast(error.message, 'error'); }
    });
  }

  // --------------------------------------------------------------- settings ---
  async function renderSettings() {
    const result = await api('/admin/settings');
    const settings = result.settings;
    const hours = settings.working_hours || { open: '10:00', close: '23:00' };
    content.innerHTML = `
      <form class="admin-card" id="settings-form">
        <div class="admin-card-head"><div><h3>Restoran sozlamalari</h3><p>Sayt, yetkazish va dispetcherlik</p></div></div>
        <div class="admin-form">
          <div class="field-row">
            <label class="field"><span>Restoran nomi</span><input name="restaurant_name" value="${esc(settings.restaurant_name)}"></label>
            <label class="field"><span>Telefon</span><input name="phone" value="${esc(settings.phone)}"></label>
          </div>
          <div class="field-row">
            <label class="field"><span>Email</span><input name="email" value="${esc(settings.email)}"></label>
            <label class="field"><span>Manzil</span><input name="address" value="${esc(settings.address)}"></label>
          </div>
          <div class="field-row-3">
            <label class="field"><span>Lat</span><input name="lat" type="number" step="0.000001" value="${settings.lat}"></label>
            <label class="field"><span>Lng</span><input name="lng" type="number" step="0.000001" value="${settings.lng}"></label>
            <label class="field"><span>Valyuta</span><input name="currency" value="${esc(settings.currency)}"></label>
          </div>
          <div class="field-row-3">
            <label class="field"><span>Ochilish</span><input name="open" type="time" value="${esc(hours.open)}"></label>
            <label class="field"><span>Yopilish</span><input name="close" type="time" value="${esc(hours.close)}"></label>
            <label class="field"><span>Standart ETA (daqiqa)</span><input name="default_eta_minutes" type="number" value="${settings.default_eta_minutes}"></label>
          </div>
          <div class="field-row-3">
            <label class="field"><span>Yetkazish narxi</span><input name="delivery_fee" type="number" value="${settings.delivery_fee}"></label>
            <label class="field"><span>Bepul yetkazish (dan)</span><input name="free_delivery_from" type="number" value="${settings.free_delivery_from}"></label>
            <label class="field"><span>Minimal buyurtma</span><input name="min_order" type="number" value="${settings.min_order}"></label>
          </div>
          <div class="field-row-3">
            <label class="field"><span>Taklif soni</span><input name="dispatch_invite_count" type="number" value="${settings.dispatch_invite_count}"></label>
            <label class="field"><span>Taklif (sekund)</span><input name="dispatch_offer_seconds" type="number" value="${settings.dispatch_offer_seconds}"></label>
            <label class="field"><span>Qayta urinish (sekund)</span><input name="dispatch_retry_seconds" type="number" value="${settings.dispatch_retry_seconds}"></label>
          </div>
          <div class="field-row-3">
            <label class="field"><span>Yetib kelish radiusi (m)</span><input name="arrival_radius_meters" type="number" value="${settings.arrival_radius_meters}"></label>
            <label class="field"><span>Kuryer tezligi (km/h)</span><input name="courier_speed_kmh" type="number" value="${settings.courier_speed_kmh}"></label>
            <label class="field"><span>Chat yopilishi (daqiqa)</span><input name="chat_close_after_delivery_minutes" type="number" value="${settings.chat_close_after_delivery_minutes}"></label>
          </div>
          <button class="btn btn-dark" type="submit">Saqlash</button>
        </div>
      </form>`;

    document.getElementById('settings-form').addEventListener('submit', async (event) => {
      event.preventDefault();
      const form = event.target;
      const get = (name) => form.querySelector(`[name="${name}"]`).value;
      const numberFields = ['lat', 'lng', 'default_eta_minutes', 'delivery_fee', 'free_delivery_from',
        'min_order', 'dispatch_invite_count', 'dispatch_offer_seconds', 'dispatch_retry_seconds',
        'arrival_radius_meters', 'courier_speed_kmh', 'chat_close_after_delivery_minutes'];
      const body = {
        restaurant_name: get('restaurant_name'), phone: get('phone'), email: get('email'),
        address: get('address'), currency: get('currency'),
        working_hours: { open: get('open'), close: get('close'), days: 'mon-sun' }
      };
      numberFields.forEach((name) => { body[name] = Number(get(name)); });
      try {
        await api('/admin/settings', { method: 'PATCH', body });
        toast('Sozlamalar saqlandi');
        renderSettings().catch(fail);
      } catch (error) { toast(error.message, 'error'); }
    });
  }

  // ------------------------------------------------------------------ zones ---
  async function renderZones() {
    const result = await api('/admin/zones');
    content.innerHTML = `<div class="admin-card">
      <div class="admin-card-head"><h3>Yetkazish zonalari</h3>
        <button class="btn btn-dark btn-sm" id="new-zone" type="button">+ Zona</button></div>
      ${table(['Nomi', 'Narx', 'Min buyurtma', 'ETA', 'Holat', 'Amal'], result.zones.map((zone) => `
        <tr><td><strong>${esc(zone.name)}</strong></td><td>${money(zone.fee)}</td>
        <td>${money(zone.min_order)}</td><td>${zone.eta_minutes} daq</td>
        <td><span class="status-pill ${zone.is_active ? 'green' : 'grey'}">${zone.is_active ? 'Faol' : 'Yopiq'}</span></td>
        <td><div class="actions"><button class="mini-btn danger" data-zone="${zone.id}">O'chirish</button></div></td></tr>`), "Zona yo'q")}
    </div>`;

    document.getElementById('new-zone').addEventListener('click', () => {
      window.NB.openModal(`
        <h3>Yangi zona</h3>
        <form class="admin-form" id="zone-form" style="margin-top:12px">
          <label class="field"><span>Nomi</span><input name="name" required></label>
          <div class="field-row-3">
            <label class="field"><span>Narx</span><input name="fee" type="number" value="12000"></label>
            <label class="field"><span>Min buyurtma</span><input name="min_order" type="number" value="25000"></label>
            <label class="field"><span>ETA</span><input name="eta_minutes" type="number" value="35"></label>
          </div>
          <button class="btn btn-dark" type="submit">Yaratish</button>
        </form>`);
      document.getElementById('zone-form').addEventListener('submit', async (event) => {
        event.preventDefault();
        try {
          await api('/admin/zones', { method: 'POST', body: formObject(event.target) });
          toast('Zona yaratildi');
          window.NB.closeModal();
          renderZones().catch(fail);
        } catch (error) { toast(error.message, 'error'); }
      });
    });

    content.querySelectorAll('[data-zone]').forEach((button) => {
      button.addEventListener('click', async () => {
        if (!window.confirm("Zonani o'chirish?")) return;
        try {
          await api(`/admin/zones/${button.dataset.zone}`, { method: 'DELETE' });
          renderZones().catch(fail);
        } catch (error) { toast(error.message, 'error'); }
      });
    });
  }

  // ------------------------------------------------------------------ audit ---
  async function renderAudit() {
    const result = await api('/admin/audit-logs');
    content.innerHTML = `<div class="admin-card">
      <div class="admin-card-head"><div><h3>Audit jurnali</h3><p>Xodimlar harakatlari</p></div></div>
      ${table(['Xodim', 'Amal', 'Obyekt', 'IP', 'Vaqt'], result.logs.map((log) => `
        <tr><td><strong>${esc(log.full_name || 'Tizim')}</strong><br><small class="muted">${esc(log.email || '')}</small></td>
        <td>${esc(log.action)}</td><td><small>${esc(log.entity || '')} ${esc(log.entity_id || '')}</small></td>
        <td><small>${esc(log.ip || '')}</small></td><td><small>${dt(log.created_at)}</small></td></tr>`), "Jurnal bo'sh")}
    </div>`;
  }

  const RENDERERS = {
    dashboard: renderDashboard,
    orders: renderOrders,
    dispatch: renderDispatch,
    live: renderLive,
    products: renderProducts,
    categories: renderCategories,
    media: renderMedia,
    customers: renderCustomers,
    couriers: renderCouriers,
    employees: renderEmployees,
    payments: renderPayments,
    transactions: renderTransactions,
    inventory: renderInventory,
    promocodes: renderPromocodes,
    reviews: renderReviews,
    support: renderSupport,
    reports: renderReports,
    notifications: renderNotifications,
    settings: renderSettings,
    zones: renderZones,
    audit: renderAudit
  };

  // ------------------------------------------------------------------- boot ---
  async function boot() {
    await window.NB.loadUser();
    if (!window.NB.state.user || !['super_admin', 'admin', 'manager'].includes(window.NB.state.user.role)) {
      window.location.href = '/staff-login.html?next=admin';
      return;
    }
    document.getElementById('admin-user').textContent = window.NB.state.user.full_name || window.NB.state.user.email || '';
    buildNav();

    const openProfile = () => window.NBStaffProfile.open({
      onSaved: (user) => { document.getElementById('admin-user').textContent = user.full_name || user.email || ''; }
    });
    document.getElementById('admin-profile-link').addEventListener('click', (event) => {
      event.preventDefault();
      document.getElementById('admin-sidebar').classList.remove('open');
      openProfile();
    });
    document.getElementById('admin-user').addEventListener('click', openProfile);
    document.getElementById('admin-user').style.cursor = 'pointer';

    document.getElementById('admin-logout').addEventListener('click', async () => {
      await api('/auth/logout', { method: 'POST' });
      window.location.href = '/staff-login.html';
    });
    document.getElementById('admin-burger').addEventListener('click', () => {
      document.getElementById('admin-sidebar').classList.toggle('open');
    });

    const initial = (window.location.hash || '').replace('#', '');
    navigate(initial || 'dashboard');

    // Live order updates keep the counter and lists honest.
    const socket = io();
    socket.on('NEW_ORDER', (payload) => {
      toast(`Yangi buyurtma ${payload.order_number || ''}`);
      if (current === 'orders' || current === 'dashboard' || current === 'dispatch') navigate(current);
    });
    socket.on('ORDER_UPDATED', () => {
      if (current === 'dispatch' || current === 'live') navigate(current);
    });
  }

  boot();
})();
