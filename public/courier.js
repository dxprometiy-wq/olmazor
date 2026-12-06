/* NANO BURGER - courier application */
(function () {
  'use strict';

  const { t, icon, money, escapeHtml, api, state, toast } = window.NB;

  const main = document.getElementById('courier-main');
  let data = { profile: null, active_order: null, stats: {}, offers: [] };
  let view = 'home';
  let historyCache = null;

  let socket = null;
  let map = null;
  let courierMarker = null;
  let watchId = null;
  let currentPosition = null;
  let lastLocationSent = 0;

  let offer = null;
  let offerInterval = null;
  let ringTimer = null;
  let vibrationTimer = null;
  let audioContext = null;
  let accepting = false;

  const chat = { loaded: false, orderId: null };
  const call = { id: null, role: null, timer: null, startedAt: null, muted: false, peerName: '' };
  let peer = null;
  let localStream = null;
  let pendingSignals = [];

  // ----------------------------------------------------------------- audio ---
  function ensureAudio() {
    if (!audioContext) {
      try { audioContext = new (window.AudioContext || window.webkitAudioContext)(); } catch (_) { audioContext = null; }
    }
    if (audioContext && audioContext.state === 'suspended') audioContext.resume();
    return audioContext;
  }

  function chime(count) {
    const ctx = ensureAudio();
    if (!ctx) return;
    const now = ctx.currentTime;
    for (let i = 0; i < (count || 2); i += 1) {
      const oscillator = ctx.createOscillator();
      const gain = ctx.createGain();
      oscillator.type = 'triangle';
      oscillator.frequency.value = i % 2 === 0 ? 1046 : 1318;
      gain.gain.setValueAtTime(0.0001, now + i * 0.34);
      gain.gain.exponentialRampToValueAtTime(0.22, now + i * 0.34 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.34 + 0.3);
      oscillator.connect(gain).connect(ctx.destination);
      oscillator.start(now + i * 0.34);
      oscillator.stop(now + i * 0.34 + 0.32);
    }
  }

  function startRinging() {
    stopRinging();
    chime(3);
    ringTimer = setInterval(() => {
      chime(2);
      if (navigator.vibrate) navigator.vibrate([220, 120, 220]);
    }, 2000);
    if (navigator.vibrate) navigator.vibrate([220, 120, 220]);
  }

  function stopRinging() {
    clearInterval(ringTimer);
    ringTimer = null;
    clearInterval(vibrationTimer);
    vibrationTimer = null;
    if (navigator.vibrate) navigator.vibrate(0);
  }

  // ---------------------------------------------------------------- helpers ---
  function statusText(status) {
    return { online: 'Onlayn', offline: 'Oflayn', busy: 'Band' }[status] || status;
  }

  function statusOf(order) {
    return {
      COURIER_ASSIGNED: 'Qabul qilindi',
      AT_RESTAURANT: 'Restoranda',
      PICKED_UP: "Yo'lda",
      ARRIVED: 'Manzilda',
      DELIVERED: 'Yetkazildi'
    }[order.status] || order.status;
  }

  function mapsLink(lat, lng) {
    return `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;
  }

  // ------------------------------------------------------------------ views ---
  function renderHome() {
    const profile = data.profile || {};
    const stats = data.stats || {};
    const active = data.active_order;
    const online = profile.status === 'online' || profile.status === 'busy';

    main.innerHTML = `
      <section class="courier-hero">
        <div>
          <p class="courier-greeting">NANO BURGER · kuryer</p>
          <h2>${escapeHtml((profile.full_name || '').split(' ')[0] || 'Salom')}</h2>
        </div>
        <div class="online-switch">
          <div>
            <strong>${online ? 'Ishga tayyorsiz' : 'Ishlamayapsiz'}</strong>
            <small>${online ? 'Buyurtmalar keladi' : 'Onlayn bo‘ling va buyurtma oling'}</small>
          </div>
          <label class="switch">
            <input type="checkbox" id="online-toggle" ${online ? 'checked' : ''}>
            <span></span>
          </label>
        </div>
        <div class="stat-grid">
          <div><strong>${stats.today || 0}</strong><span>Bugun</span></div>
          <div><strong>${stats.week || 0}</strong><span>Hafta</span></div>
          <div><strong>${Number(profile.rating || 0).toFixed(1)}</strong><span>Reyting</span></div>
          <div><strong>${stats.total || 0}</strong><span>Jami</span></div>
        </div>
      </section>

      <section class="courier-panel">
        <h3>Faol yetkazish</h3>
        ${active ? activeOrderCard(active) : `<div class="courier-empty">
          <span class="empty-icon">${icon('scooter', 26)}</span>
          <p>Hozircha faol buyurtma yo‘q</p>
        </div>`}
      </section>

      ${data.offers && data.offers.length ? `
        <section class="courier-panel">
          <h3>Kutilayotgan takliflar</h3>
          <div class="active-order-card">
            ${data.offers.map((item) => `
              <div class="row-between" style="border-bottom:1px solid var(--line-soft);padding-bottom:10px">
                <div><strong>${escapeHtml(item.order_number)}</strong>
                  <div class="addr-line">${icon('pin', 13)} ${escapeHtml(item.address || '')}</div>
                </div>
                <button class="btn btn-primary btn-sm" data-open-offer="${item.order_id}">Ochish</button>
              </div>`).join('')}
          </div>
        </section>` : ''}`;

    const toggle = document.getElementById('online-toggle');
    if (toggle) toggle.addEventListener('change', () => setOnline(toggle.checked));

    main.querySelectorAll('[data-open-offer]').forEach((button) => {
      button.addEventListener('click', () => {
        const pending = data.offers.find((item) => item.order_id === button.dataset.openOffer);
        if (pending) showOffer({ ...pending, order_id: pending.order_id, order_number: pending.order_number });
      });
    });

    main.querySelectorAll('[data-go-active]').forEach((button) => {
      button.addEventListener('click', () => switchView('active'));
    });
  }

  function activeOrderCard(order) {
    return `
      <div class="active-order-card">
        <div class="active-order-top">
          <strong>${escapeHtml(order.order_number)}</strong>
          <span class="pill">${statusOf(order)}</span>
        </div>
        <div class="addr-line">${icon('pin', 14)} ${escapeHtml(order.address || '')}</div>
        <div class="addr-line">${icon('clock', 14)} ${order.eta_minutes ? `${order.eta_minutes} daqiqa` : ''} · ${money(order.total)}</div>
        <button class="btn btn-dark btn-sm" data-go-active type="button">Davom ettirish</button>
      </div>`;
  }

  function renderActive() {
    const order = data.active_order;
    if (!order) {
      main.innerHTML = `
        <div class="courier-empty" style="padding-top:60px">
          <span class="empty-icon">${icon('box', 26)}</span>
          <h3>${t('cart.empty')}</h3>
          <p>Faol yetkazish yo‘q. Onlayn bo‘lib buyurtma kuting.</p>
          <button class="btn btn-dark mt-16" data-home>Asosiy sahifa</button>
        </div>`;
      const button = main.querySelector('[data-home]');
      if (button) button.addEventListener('click', () => switchView('home'));
      return;
    }

    const pickup = order.status === 'COURIER_ASSIGNED' || order.status === 'AT_RESTAURANT';
    const steps = [];
    if (order.status === 'COURIER_ASSIGNED') {
      steps.push({ action: 'at-restaurant', label: 'RESTORANGA YETIB KELDIM' });
    } else if (order.status === 'AT_RESTAURANT') {
      if (order.pickup_confirmed) steps.push({ action: 'picked-up', label: 'BUYURTMANI OLDIM' });
      else steps.push({ action: 'picked-up', label: 'OSHXONA TASDIQLASHINI KUTING', disabled: true });
    } else if (order.status === 'PICKED_UP') {
      steps.push({ action: 'arrived', label: 'YETIB KELDIM' });
    } else if (order.status === 'ARRIVED') {
      steps.push({ action: 'delivered', label: 'TOPShIRDIM' });
    }

    const rest = order.restaurant || { name: 'NANO BURGER', lat: 41.311081, lng: 69.240562, address: 'Toshkent' };
    const lat = rest.lat || 41.311081;
    const lng = rest.lng || 69.240562;

    main.innerHTML = `
      <div class="delivery-head">
        <div>
          <h2>${escapeHtml(order.order_number)}</h2>
          <p>${order.pickup_confirmed && order.status === 'AT_RESTAURANT' ? 'Oshxona topshirdi — taomni oldingizmi?' : statusOf(order)}</p>
        </div>
        <span class="pill">${statusOf(order)}</span>
      </div>

      <div class="delivery-map" id="delivery-map"></div>

      <div class="delivery-place">
        <small>OLIB KETISH · ${pickup ? 'HOZIR' : 'BAJARILDI'}</small>
        <strong>NANO BURGER</strong>
        <p>${escapeHtml(rest.address || '')}</p>
        <div class="place-actions">
          <a class="btn btn-outline btn-sm" href="${mapsLink(lat, lng)}" target="_blank" rel="noopener">${icon('location', 15)} Navigatsiya</a>
          <a class="btn btn-outline btn-sm" href="tel:+998900000000">${icon('phone', 15)} Restoran</a>
        </div>
      </div>

      <div class="delivery-place">
        <small>YETKAZIB BERISH</small>
        <strong>${escapeHtml(order.customer_name || order.customer_full_name || 'Mijoz')}</strong>
        <p>${escapeHtml(order.address || '')}${order.house ? `, ${order.house}` : ''}${order.apartment ? `, ${order.apartment}` : ''}</p>
        ${order.delivery_note ? `<div class="delivery-note">${escapeHtml(order.delivery_note)}</div>` : ''}
        <div class="place-actions">
          ${order.lat && order.lng ? `<a class="btn btn-outline btn-sm" href="${mapsLink(order.lat, order.lng)}" target="_blank" rel="noopener">${icon('location', 15)} Navigatsiya</a>` : ''}
          ${order.customer_phone ? `<a class="btn btn-outline btn-sm" href="tel:${escapeHtml(order.customer_phone)}">${icon('phone', 15)} Qo‘ng‘iroq</a>` : ''}
          <button class="btn btn-outline btn-sm" type="button" id="delivery-chat">${icon('chat', 15)} Chat</button>
          <button class="btn btn-outline btn-sm" type="button" id="delivery-call">${icon('phone', 15)} Aloqa</button>
        </div>
      </div>

      <div class="delivery-actions">
        ${steps.map((step) => `<button class="btn ${step.disabled ? 'btn-outline' : 'btn-primary'}" data-step="${step.action}" ${step.disabled ? 'disabled' : ''}>${step.label}</button>`).join('')}
      </div>

      <p class="muted" style="font-size:11px;text-align:center;margin-top:14px">
        ${icon('shield', 12)} GPS faqat faol yetkazish vaqtida yuboriladi
      </p>`;

    main.querySelectorAll('[data-step]').forEach((button) => {
      button.addEventListener('click', () => runStep(button.dataset.step));
    });
    const chatButton = document.getElementById('delivery-chat');
    if (chatButton) chatButton.addEventListener('click', () => openChat(order));
    const callButton = document.getElementById('delivery-call');
    if (callButton) callButton.addEventListener('click', startCall);

    initDeliveryMap(order, { lat, lng });
  }

  function renderHistory() {
    const rows = (historyCache || []).map((order) => {
      const date = new Date(order.created_at).toLocaleString('uz-UZ', { dateStyle: 'short', timeStyle: 'short' });
      return `
        <div class="history-item">
          <div><strong>${escapeHtml(order.order_number)}</strong><small>${date} · ${escapeHtml(order.address || '')}</small></div>
          <span class="amount">${money(order.total)}</span>
        </div>`;
    }).join('');

    main.innerHTML = `
      <div class="courier-panel" style="margin-top:0">
        <h3>Yetkazish tarixi</h3>
        ${rows || `<div class="courier-empty"><span class="empty-icon">${icon('list', 24)}</span><p>Hali yetkazish yo‘q</p></div>`}
      </div>`;
  }

  function renderProfile() {
    const profile = data.profile || {};
    const stats = data.stats || {};
    main.innerHTML = `
      <section class="courier-hero" style="align-items:center;text-align:center">
        <div class="call-avatar" style="margin:0 auto 8px">${escapeHtml((profile.full_name || 'K').charAt(0))}</div>
        <div>
          <h2 style="font-size:22px">${escapeHtml(profile.full_name || '')}</h2>
          <p style="font-size:12px;color:rgba(255,253,247,.6)">${escapeHtml(profile.phone || '')}</p>
        </div>
      </section>
      <div class="courier-panel">
        <h3>Ma’lumotlar</h3>
        <div class="profile-rows">
          <div class="profile-row"><span>Holat</span><strong>${statusText(profile.status)}</strong></div>
          <div class="profile-row"><span>Transport</span><strong>${escapeHtml(profile.vehicle_type || 'bike')}</strong></div>
          <div class="profile-row"><span>Davlat raqami</span><strong>${escapeHtml(profile.plate_number || '—')}</strong></div>
          <div class="profile-row"><span>Reyting</span><strong>${Number(profile.rating || 0).toFixed(1)} / 5</strong></div>
          <div class="profile-row"><span>Yetkazilgan</span><strong>${profile.completed_deliveries || 0}</strong></div>
          <div class="profile-row"><span>Tasdiqlangan</span><strong>${profile.is_approved ? 'Ha' : 'Yo‘q'}</strong></div>
        </div>
        <div style="display:flex;gap:10px;flex-wrap:wrap" class="mt-24">
          <button class="btn btn-dark btn-sm" id="courier-edit-profile" type="button">Tahrirlash</button>
          <button class="btn btn-danger btn-sm" id="courier-logout" type="button">Chiqish</button>
        </div>
      </div>`;

    document.getElementById('courier-edit-profile').addEventListener('click', () => {
      window.NBStaffProfile.open({
        onSaved: (user) => {
          data.profile = { ...data.profile, full_name: user.full_name, phone: user.phone };
          render();
        }
      });
    });

    document.getElementById('courier-logout').addEventListener('click', async () => {
      stopGeo();
      await api('/auth/logout', { method: 'POST' });
      window.location.href = '/staff-login.html?next=courier';
    });
  }

  function render() {
    const profile = data.profile || {};
    const dot = document.getElementById('status-dot');
    const text = document.getElementById('status-text');
    dot.className = `status-dot ${profile.status === 'busy' ? 'busy' : profile.status === 'online' ? 'online' : ''}`;
    text.textContent = statusText(profile.status);

    if (view === 'home') renderHome();
    else if (view === 'active') renderActive();
    else if (view === 'history') renderHistory();
    else renderProfile();

    document.querySelectorAll('.courier-tabbar button').forEach((button) => {
      button.classList.toggle('active', button.dataset.view === view);
    });
  }

  // ------------------------------------------------------------------ data ---
  async function load() {
    try {
      data = await api('/courier/me');
      if (data.profile && (data.profile.status === 'online' || data.active_order)) startGeo();
      if (data.active_order && view === 'active') render();
      else render();
      updateBell(0);
    } catch (error) {
      if (error.status === 401 || error.status === 403) {
        window.location.href = '/staff-login.html?next=courier';
        return;
      }
      toast(error.message, 'error');
    }
  }

  async function loadHistory() {
    if (historyCache) return;
    try {
      const result = await api('/courier/orders?limit=50');
      historyCache = result.orders || [];
    } catch (_) {
      historyCache = [];
    }
  }

  function switchView(next) {
    view = next;
    if (next === 'history') {
      loadHistory().then(render);
      return;
    }
    render();
    if (next === 'active' && data.active_order) {
      // Re-render already initialises the map.
    }
  }

  async function setOnline(online) {
    try {
      const result = await api('/courier/status', {
        method: 'POST',
        body: {
          status: online ? 'online' : 'offline',
          lat: currentPosition ? currentPosition.lat : null,
          lng: currentPosition ? currentPosition.lng : null
        }
      });
      data.profile = { ...data.profile, ...result.profile };
      if (online) {
        startGeo();
        toast('Onlayn — buyurtmalar keladi');
      } else {
        stopGeo();
        toast('Oflayn');
      }
      render();
    } catch (error) {
      toast(error.message, 'error');
      render();
    }
  }

  // -------------------------------------------------------------- geolocation ---
  function startGeo() {
    if (watchId !== null || !navigator.geolocation) return;
    watchId = navigator.geolocation.watchPosition((position) => {
      currentPosition = {
        lat: position.coords.latitude,
        lng: position.coords.longitude,
        accuracy: position.coords.accuracy
      };
      updateMapPosition();
      if (data.active_order && socket && socket.connected && Date.now() - lastLocationSent > 8000) {
        socket.emit('courier:location', currentPosition);
        lastLocationSent = Date.now();
      }
    }, (error) => {
      console.warn('geolocation:', error.message);
    }, { enableHighAccuracy: true, maximumAge: 10000, timeout: 20000 });
  }

  function stopGeo() {
    if (watchId !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchId);
      watchId = null;
    }
  }

  // ------------------------------------------------------------------- maps ---
  function pin(kind) {
    return L.divIcon({ className: `map-pin map-pin-${kind}`, html: '<span></span>', iconSize: [16, 16], iconAnchor: [8, 8] });
  }

  function initDeliveryMap(order, rest) {
    const host = document.getElementById('delivery-map');
    if (!host) return;
    if (typeof L === 'undefined') {
      host.innerHTML = '<div class="map-fallback">Xarita yuklanmadi</div>';
      return;
    }
    if (map) { map.remove(); map = null; courierMarker = null; }
    map = L.map(host, { zoomControl: false, scrollWheelZoom: false })
      .setView([rest.lat, rest.lng], 14);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19, attribution: '&copy; OpenStreetMap'
    }).addTo(map);

    L.marker([rest.lat, rest.lng], { icon: pin('restaurant') }).addTo(map).bindPopup('NANO BURGER');
    if (order.lat && order.lng) {
      L.marker([Number(order.lat), Number(order.lng)], { icon: pin('customer') }).addTo(map).bindPopup(escapeHtml(order.address || ''));
    }
    if (currentPosition) {
      courierMarker = L.marker([currentPosition.lat, currentPosition.lng], { icon: pin('courier') }).addTo(map);
    }
    setTimeout(() => map && map.invalidateSize(), 200);
  }

  function updateMapPosition() {
    if (!map || !currentPosition) return;
    const latlng = [currentPosition.lat, currentPosition.lng];
    if (!courierMarker) {
      courierMarker = L.marker(latlng, { icon: pin('courier') }).addTo(map);
    } else {
      courierMarker.setLatLng(latlng);
    }
  }

  // ------------------------------------------------------------- offers flow ---
  function showOffer(payload) {
    if (!payload || !payload.order_id) return;
    if (offer && offer.order_id === payload.order_id) return;
    if (accepting) return;

    offer = payload;
    const overlay = document.getElementById('offer-overlay');
    overlay.hidden = false;
    document.body.style.overflow = 'hidden';

    document.getElementById('offer-number').textContent = payload.order_number || '';
    document.getElementById('offer-sub').textContent = `${payload.items_count || ''} taom · ${money(payload.total || 0)}`;
    document.getElementById('offer-restaurant').textContent = (payload.restaurant && payload.restaurant.name) || 'NANO BURGER';
    document.getElementById('offer-pickup-distance').textContent = payload.pickup_distance_km != null ? `${payload.pickup_distance_km} km` : '';
    document.getElementById('offer-address').textContent = (payload.customer && payload.customer.address) || '';
    document.getElementById('offer-delivery-distance').textContent = payload.delivery_distance_km != null ? `${payload.delivery_distance_km} km` : '';
    document.getElementById('offer-total').textContent = money(payload.total || 0);
    document.getElementById('offer-payment').textContent = { cash: 'Naqd', click: 'Click', payme: 'Payme', uzum: 'Uzum' }[payload.payment_method] || payload.payment_method || '';
    document.getElementById('offer-items').textContent = payload.items_count || '';
    const note = document.getElementById('offer-note');
    note.hidden = !payload.note;
    note.textContent = payload.note || '';

    const expiresAt = payload.expires_at ? new Date(payload.expires_at).getTime() : Date.now() + 45000;
    const countdown = document.getElementById('offer-countdown');
    clearInterval(offerInterval);
    offerInterval = setInterval(() => {
      const remaining = Math.max(0, expiresAt - Date.now());
      countdown.textContent = `${String(Math.floor(remaining / 1000)).padStart(2, '0')}`;
      countdown.classList.toggle('urgent', remaining < 12000);
      if (remaining <= 0) {
        hideOffer('expired');
        toast('Taklif muddati tugadi', 'error');
      }
    }, 250);
    countdown.textContent = String(Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000)));

    setupSwipe();
    startRinging();
    document.getElementById('offer-accept-btn').focus();
  }

  function hideOffer(reason) {
    stopRinging();
    clearInterval(offerInterval);
    offerInterval = null;
    const overlay = document.getElementById('offer-overlay');
    overlay.hidden = true;
    document.body.style.overflow = '';
    const knob = document.getElementById('swipe-knob');
    if (knob) { knob.style.transform = ''; knob.classList.remove('ready'); }
    offer = null;
    if (reason === 'assigned') load();
  }

  async function acceptOffer() {
    if (!offer || accepting) return;
    accepting = true;
    const orderId = offer.order_id;
    try {
      await api(`/courier/offers/${orderId}/accept`, { method: 'POST' });
      stopRinging();
      clearInterval(offerInterval);
      document.getElementById('offer-overlay').hidden = true;
      document.body.style.overflow = '';
      offer = null;
      chime(1);
      toast('Buyurtma sizga biriktirildi');
      view = 'active';
      await load();
    } catch (error) {
      toast(error.code === 'ORDER_ALREADY_ASSIGNED'
        ? 'Buyurtma allaqachon boshqa kuryerga biriktirilgan'
        : error.message, 'error');
      hideOffer('failed');
      load();
    } finally {
      accepting = false;
    }
  }

  function setupSwipe() {
    const track = document.getElementById('swipe-track');
    const knob = document.getElementById('swipe-knob');
    let dragging = false;
    let startX = 0;
    let maxX = Math.max(80, track.clientWidth - knob.offsetWidth - 10);
    let done = false;

    knob.onpointerdown = (event) => {
      if (done) return;
      dragging = true;
      startX = event.clientX;
      maxX = Math.max(80, track.clientWidth - knob.offsetWidth - 10);
      knob.setPointerCapture(event.pointerId);
    };
    knob.onpointermove = (event) => {
      if (!dragging || done) return;
      const delta = Math.max(0, Math.min(maxX, event.clientX - startX));
      knob.style.transform = `translateX(${delta}px)`;
      knob.classList.toggle('ready', delta > maxX * 0.7);
      if (delta >= maxX * 0.9) {
        done = true;
        dragging = false;
        knob.style.transform = `translateX(${maxX}px)`;
        acceptOffer();
      }
    };
    const reset = () => {
      dragging = false;
      if (!done) {
        knob.style.transform = '';
        knob.classList.remove('ready');
      }
    };
    knob.onpointerup = reset;
    knob.onpointercancel = reset;

    const acceptButton = document.getElementById('offer-accept-btn');
    acceptButton.onclick = acceptOffer;
    const declineButton = document.getElementById('offer-decline');
    declineButton.onclick = async () => {
      if (!offer) return;
      try { await api(`/courier/offers/${offer.order_id}/decline`, { method: 'POST' }); } catch (_) { /* ignore */ }
      hideOffer('declined');
    };
  }

  // ------------------------------------------------------------ delivery steps ---
  async function runStep(action) {
    const order = data.active_order;
    if (!order) return;
    const body = {};
    if (action === 'arrived') {
      if (currentPosition) {
        body.lat = currentPosition.lat;
        body.lng = currentPosition.lng;
        body.accuracy = currentPosition.accuracy;
      } else {
        toast('GPS joylashuv aniqlanmadi. Ruxsatni tekshiring.', 'error');
        return;
      }
    }
    try {
      await api(`/courier/orders/${order.id}/${action}`, { method: 'POST', body });
      if (action === 'delivered') {
        toast('Buyurtma topshirildi');
        historyCache = null;
        view = 'home';
      } else if (action === 'at-restaurant') {
        toast('Oshxona topshirishni tasdiqlashi kerak');
      } else if (action === 'picked-up') {
        toast("Yo'lga chiqdingiz");
      } else if (action === 'arrived') {
        toast('Mijozga xabar yuborildi');
      }
      await load();
    } catch (error) {
      if (error.code === 'TOO_FAR' && error.details) {
        toast(`Manzilga ${error.details.distance_m} m qoldi`, 'error');
      } else {
        toast(error.message, 'error');
      }
    }
  }

  // ------------------------------------------------------------------- chat ---
  async function openChat(order) {
    if (!order) return;
    chat.orderId = order.id;
    const drawer = document.getElementById('chat-drawer');
    drawer.hidden = false;
    requestAnimationFrame(() => drawer.classList.add('open'));
    document.getElementById('chat-peer').textContent = order.customer_name || 'Mijoz';
    const host = document.getElementById('chat-messages');
    host.innerHTML = `<span class="spinner"></span>`;

    try {
      const result = await api(`/orders/${order.id}/chat`);
      host.innerHTML = '';
      result.messages.forEach((message) => appendChat(message, false));
      host.scrollTop = host.scrollHeight;
      chat.loaded = true;
      if (socket) socket.emit('chat:join', order.id);
    } catch (error) {
      host.innerHTML = `<p class="muted" style="text-align:center;font-size:12px">${escapeHtml(error.message)}</p>`;
    }
    setTimeout(() => document.getElementById('chat-input').focus(), 250);
  }

  function appendChat(message, scroll) {
    const host = document.getElementById('chat-messages');
    const mine = message.sender_id === state.user.id;
    const node = document.createElement('div');
    node.className = `chat-msg ${mine ? 'me' : 'them'}`;
    const time = new Date(message.created_at).toLocaleTimeString('uz-UZ', { hour: '2-digit', minute: '2-digit' });
    node.innerHTML = `${escapeHtml(message.body)}<time>${time}</time>`;
    host.appendChild(node);
    if (scroll !== false) host.scrollTop = host.scrollHeight;
  }

  function sendChat(event) {
    event.preventDefault();
    const input = document.getElementById('chat-input');
    const body = input.value.trim();
    if (!body || !chat.orderId) return;
    input.value = '';
    if (socket && socket.connected) {
      socket.emit('chat:message', { orderId: chat.orderId, body }, (response) => {
        if (response && response.ok && response.message) {
          appendChat(response.message);
        } else {
          api(`/orders/${chat.orderId}/chat`, { method: 'POST', body: { body } })
            .then((result) => appendChat(result.message))
            .catch((error) => toast(error.message, 'error'));
        }
      });
    } else {
      api(`/orders/${chat.orderId}/chat`, { method: 'POST', body: { body } })
        .then((result) => appendChat(result.message))
        .catch((error) => toast(error.message, 'error'));
    }
  }

  // -------------------------------------------------------------- voice call ---
  function iceServers() {
    if (state.config && state.config.webrtc && state.config.webrtc.iceServers) return state.config.webrtc.iceServers;
    return [{ urls: 'stun:stun.l.google.com:19302' }];
  }

  function renderCall(mode) {
    const overlay = document.getElementById('call-overlay');
    overlay.hidden = false;
    document.getElementById('call-name').textContent = call.peerName || (data.active_order && data.active_order.customer_name) || 'Mijoz';
    document.getElementById('call-avatar').textContent = (call.peerName || 'M').charAt(0).toUpperCase();
    const actions = document.getElementById('call-actions');
    const timer = document.getElementById('call-timer');
    const label = document.getElementById('call-state-label');

    if (mode === 'incoming') {
      label.textContent = 'KIRUVCHI QO‘NG‘IROQ';
      timer.textContent = '';
      actions.innerHTML = `
        <button class="call-btn accept" id="call-accept">${icon('phone', 24)}</button>
        <button class="call-btn end" id="call-reject">${icon('phone-off', 24)}</button>`;
      document.getElementById('call-accept').onclick = acceptCall;
      document.getElementById('call-reject').onclick = rejectCall;
    } else if (mode === 'calling') {
      label.textContent = 'QO‘NG‘IROQ QILINMOQDA';
      timer.textContent = '';
      actions.innerHTML = `<button class="call-btn end" id="call-end">${icon('phone-off', 24)}</button>`;
      document.getElementById('call-end').onclick = endCall;
    } else {
      label.textContent = 'ALOQADA';
      timer.textContent = '00:00';
      actions.innerHTML = `
        <button class="call-btn ${call.muted ? 'muted' : ''}" id="call-mute">${icon('mic', 22)}</button>
        <button class="call-btn end" id="call-end">${icon('phone-off', 24)}</button>`;
      document.getElementById('call-end').onclick = endCall;
      document.getElementById('call-mute').onclick = toggleMute;
    }
  }

  async function startCall() {
    const order = data.active_order;
    if (!order) return;
    try {
      localStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (_) {
      return toast(t('call.failed'), 'error');
    }
    call.peerName = order.customer_name || 'Mijoz';
    socket.emit('voice:call', { orderId: order.id }, (response) => {
      if (!response || !response.ok) {
        cleanupCall();
        return toast(t('call.failed'), 'error');
      }
      call.id = response.call.id;
      call.role = 'caller';
      renderCall('calling');
    });
  }

  async function createPeer(isCaller) {
    if (peer) return;
    peer = new RTCPeerConnection({ iceServers: iceServers() });
    localStream.getTracks().forEach((track) => peer.addTrack(track, localStream));
    peer.ontrack = (event) => {
      const audio = document.getElementById('call-audio');
      audio.srcObject = event.streams[0];
      audio.play().catch(() => {});
    };
    peer.onicecandidate = (event) => {
      if (event.candidate && socket) {
        socket.emit('webrtc:signal', { callId: call.id, signal: { type: 'candidate', candidate: event.candidate } });
      }
    };
    for (const signal of pendingSignals.splice(0)) applySignal(signal);
    if (isCaller) {
      const offer = await peer.createOffer();
      await peer.setLocalDescription(offer);
      socket.emit('webrtc:signal', { callId: call.id, signal: { type: 'offer', sdp: offer.sdp } });
    }
  }

  async function applySignal(signal) {
    if (!peer) { pendingSignals.push(signal); return; }
    try {
      if (signal.type === 'offer') {
        await peer.setRemoteDescription({ type: 'offer', sdp: signal.sdp });
        const answer = await peer.createAnswer();
        await peer.setLocalDescription(answer);
        socket.emit('webrtc:signal', { callId: call.id, signal: { type: 'answer', sdp: answer.sdp } });
      } else if (signal.type === 'answer') {
        await peer.setRemoteDescription({ type: 'answer', sdp: signal.sdp });
      } else if (signal.type === 'candidate') {
        await peer.addIceCandidate(new RTCIceCandidate(signal.candidate));
      }
    } catch (error) {
      console.warn('signal error', error);
    }
  }

  async function acceptCall() {
    socket.emit('voice:accept', { callId: call.id }, async (response) => {
      if (!response || !response.ok) return cleanupCall();
      try {
        if (!localStream) localStream = await navigator.mediaDevices.getUserMedia({ audio: true });
        await createPeer(false);
        renderCall('active');
        startCallTimer();
      } catch (_) {
        cleanupCall();
      }
    });
  }

  function rejectCall() {
    if (call.id) socket.emit('voice:reject', { callId: call.id });
    cleanupCall();
  }

  function endCall() {
    if (call.id) socket.emit('voice:end', { callId: call.id });
    cleanupCall();
  }

  function toggleMute() {
    if (!localStream) return;
    call.muted = !call.muted;
    localStream.getAudioTracks().forEach((track) => { track.enabled = !call.muted; });
    renderCall('active');
    if (call.startedAt) startCallTimer(true);
  }

  function startCallTimer(keep) {
    if (!keep) call.startedAt = Date.now();
    clearInterval(call.timer);
    call.timer = setInterval(() => {
      const seconds = Math.floor((Date.now() - call.startedAt) / 1000);
      const node = document.getElementById('call-timer');
      if (node) node.textContent = `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
    }, 500);
  }

  function cleanupCall() {
    clearInterval(call.timer);
    call.timer = null;
    call.startedAt = null;
    call.id = null;
    call.role = null;
    call.muted = false;
    pendingSignals = [];
    if (peer) { try { peer.close(); } catch (_) { /* closed */ } peer = null; }
    if (localStream) {
      localStream.getTracks().forEach((track) => track.stop());
      localStream = null;
    }
    const audio = document.getElementById('call-audio');
    if (audio) audio.srcObject = null;
    document.getElementById('call-overlay').hidden = true;
  }

  // ---------------------------------------------------------------- socket ---
  function connect() {
    socket = io({ transports: ['websocket', 'polling'] });

    socket.on('COURIER_OFFER_RECEIVED', (payload) => {
      // Already has an active delivery? The server never sends one, but guard.
      if (data.active_order) return;
      showOffer(payload);
      load();
    });

    socket.on('COURIER_RING', (payload) => {
      if (data.active_order) return;
      showOffer(payload);
    });

    socket.on('COURIER_OFFER_CLOSED', (payload) => {
      if (offer && (!payload || payload.order_id === offer.order_id)) {
        hideOffer('assigned');
        toast('Buyurtma boshqa kuryerga biriktirildi');
      }
    });

    socket.on('COURIER_OFFER_EXPIRED', (payload) => {
      if (offer && payload && payload.order_id === offer.order_id) hideOffer('expired');
    });

    ['ORDER_UPDATED', 'PICKUP_CONFIRMED', 'COURIER_ASSIGNMENT_CANCELLED'].forEach((eventName) => {
      socket.on(eventName, (payload) => {
        if (eventName === 'COURIER_ASSIGNMENT_CANCELLED') toast('Buyurtma biriktirilishi bekor qilindi');
        load();
      });
    });

    socket.on('NEW_CHAT_MESSAGE', (message) => {
      if (message.sender_id === state.user.id) return;
      const drawer = document.getElementById('chat-drawer');
      if (!drawer.hidden && chat.orderId === message.order_id) {
        appendChat(message);
      } else {
        toast(`${message.sender_name || 'Mijoz'}: ${message.body}`);
      }
    });

    socket.on('INCOMING_VOICE_CALL', (payload) => {
      if (call.id) return;
      call.id = payload.call_id;
      call.role = 'callee';
      call.peerName = payload.caller_name || 'Mijoz';
      renderCall('incoming');
    });

    socket.on('VOICE_CALL_ACCEPTED', async (payload) => {
      if (!call.id || payload.call_id !== call.id) return;
      if (call.role === 'caller') {
        renderCall('active');
        startCallTimer();
        await createPeer(true);
      }
    });

    socket.on('VOICE_CALL_REJECTED', () => cleanupCall());
    socket.on('VOICE_CALL_ENDED', () => cleanupCall());
    socket.on('WEBRTC_SIGNAL', (payload) => {
      if (!call.id || payload.call_id !== call.id) return;
      applySignal(payload.signal);
    });
    socket.on('NOTIFICATION', (payload) => {
      if (payload && payload.title) toast(payload.title);
    });
    socket.on('connect', () => load());
  }

  // ------------------------------------------------------------ notifications ---
  function updateBell(count) {
    const node = document.getElementById('bell-count');
    if (!node) return;
    node.hidden = !count;
    node.textContent = String(count);
  }

  async function openNotifications() {
    try {
      const result = await api('/notifications');
      window.NB.openModal(`
        <h3 style="font-size:24px;margin-bottom:14px">Bildirishnomalar</h3>
        ${result.notifications.length ? result.notifications.map((item) => `
          <div style="padding:12px 0;border-bottom:1px solid var(--line-soft)">
            <strong style="font-size:13.5px">${escapeHtml(item.title)}</strong>
            <p class="muted" style="font-size:12px">${escapeHtml(item.body || '')}</p>
            <small class="muted" style="font-size:10.5px">${new Date(item.created_at).toLocaleString('uz-UZ')}</small>
          </div>`).join('') : '<p class="muted">Bildirishnoma yo‘q</p>'}`);
      await api('/notifications/read-all', { method: 'POST' });
      updateBell(0);
    } catch (error) {
      toast(error.message, 'error');
    }
  }

  // ------------------------------------------------------------------ boot ---
  async function boot() {
    await window.NB.loadUser();
    await window.NB.loadConfig();
    if (!state.user || state.user.role !== 'courier') {
      window.location.href = '/staff-login.html?next=courier';
      return;
    }

    document.querySelectorAll('.courier-tabbar button').forEach((button) => {
      button.addEventListener('click', () => switchView(button.dataset.view));
    });

    document.getElementById('chat-close').addEventListener('click', () => {
      const drawer = document.getElementById('chat-drawer');
      drawer.classList.remove('open');
      setTimeout(() => { drawer.hidden = true; }, 250);
    });
    document.getElementById('chat-form').addEventListener('submit', sendChat);
    document.getElementById('bell-btn').addEventListener('click', openNotifications);
    document.addEventListener('click', ensureAudio, { once: true });
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && offer) {
        event.preventDefault();
        acceptOffer();
      }
      if (event.key === 'Escape' && offer) {
        event.preventDefault();
        hideOffer('dismissed');
      }
    });

    await load();
    connect();
    setInterval(() => {
      if (data.active_order && socket && socket.connected) {
        socket.emit('courier:heartbeat');
        if (currentPosition && Date.now() - lastLocationSent > 8000) {
          socket.emit('courier:location', currentPosition);
          lastLocationSent = Date.now();
        }
      }
    }, 15000);
  }

  boot();
})();
