/* NANO BURGER - order tracking */
(function () {
  'use strict';

  const { t, icon, money, escapeHtml, api, state, toast } = window.NB;
  const orderId = new URLSearchParams(window.location.search).get('id');

  let order = null;
  let socket = null;
  let map = null;
  let restaurantMarker = null;
  let customerMarker = null;
  let courierMarker = null;
  let routeLine = null;
  let refreshTimer = null;
  let chatLoaded = false;

  const call = { id: null, role: null, timer: null, startedAt: null, muted: false, peerName: '' };
  let peer = null;
  let localStream = null;
  let pendingSignals = [];

  const STEPS = [
    { status: 'NEW', label: 'Buyurtma qabul qilindi' },
    { status: 'COOKING', label: 'Tayyorlanmoqda' },
    { status: 'READY_FOR_PICKUP', label: 'Kuryer qidirilmoqda' },
    { status: 'COURIER_ASSIGNED', label: 'Kuryer biriktirildi' },
    { status: 'PICKED_UP', label: "Yo'lda" },
    { status: 'ARRIVED', label: 'Kuryer yetib keldi' },
    { status: 'DELIVERED', label: 'Yetkazildi' }
  ];

  const STATUS_INDEX = {
    NEW: 0, ACCEPTED: 0, COOKING: 1, READY: 1, READY_FOR_PICKUP: 2,
    COURIER_ASSIGNED: 3, AT_RESTAURANT: 3, PICKED_UP: 4, ARRIVED: 5, DELIVERED: 6, CANCELLED: -1
  };

  const STATUS_LABEL = {
    NEW: 'Yangi buyurtma', ACCEPTED: 'Qabul qilindi', COOKING: 'Tayyorlanmoqda', READY: 'Tayyor',
    READY_FOR_PICKUP: 'Kuryer qidirilmoqda', COURIER_ASSIGNED: 'Kuryer biriktirildi',
    AT_RESTAURANT: 'Kuryer restoranda', PICKED_UP: "Yo'lda", ARRIVED: 'Yetib keldi',
    DELIVERED: 'Yetkazildi', CANCELLED: 'Bekor qilindi'
  };

  function timeOf(value) {
    if (!value) return '';
    return new Date(value).toLocaleTimeString(state.lang === 'ru' ? 'ru-RU' : 'uz-UZ', { hour: '2-digit', minute: '2-digit' });
  }

  function dateOf(value) {
    if (!value) return '';
    return new Date(value).toLocaleString(state.lang === 'ru' ? 'ru-RU' : 'uz-UZ', { dateStyle: 'short', timeStyle: 'short' });
  }

  // ------------------------------------------------------------- rendering ---
  function renderShell() {
    const stepIndex = STATUS_INDEX[order.status] ?? 0;
    const progress = Math.max(0, Math.min(100, (Math.max(stepIndex, 0) / (STEPS.length - 1)) * 100));
    const arrived = order.status === 'ARRIVED';
    const items = (order.items || []).map((item) => `
      <div class="order-summary-item">
        <span>${item.quantity} × ${escapeHtml(state.lang === 'ru' ? item.name_ru : item.name_uz)}</span>
        <strong>${money(item.line_total)}</strong>
      </div>`).join('');

    document.getElementById('order-title').textContent = order.order_number;
    document.getElementById('order-subtitle').textContent = `${dateOf(order.created_at)} · ${order.address || ''}`;
    document.getElementById('order-status-chip').innerHTML =
      `<span class="status-chip ${order.status === 'DELIVERED' ? 'delivered' : order.status === 'CANCELLED' ? 'cancelled' : ''}">${STATUS_LABEL[order.status] || order.status}</span>`;

    document.getElementById('tracking-root').innerHTML = `
      <div class="tracking-layout">
        <div class="tracking-main">
          <div class="panel tracking-head">
            <div class="row-between">
              <div>
                <p class="eyebrow">${t('tracking.status')}</p>
                <h3>${STATUS_LABEL[order.status] || order.status}</h3>
                <p class="muted" style="font-size:12.5px;margin-top:4px">
                  ${order.eta_minutes ? `${t('tracking.eta')}: ~${order.eta_minutes} ${t('common.min')}` : ''}
                </p>
              </div>
              ${order.status === 'DELIVERED' && !order.review
                ? `<button class="btn btn-primary btn-sm" id="review-open">${t('tracking.rate')}</button>` : ''}
            </div>
            <div class="progress-track"><span style="width:${progress}%"></span></div>
            ${arrived ? `
              <div class="arrived-banner">
                <span class="arrived-icon">${icon('pin', 21)}</span>
                <div>
                  <strong>${t('tracking.arrived')}</strong>
                  <p style="font-size:12px;margin-top:2px">${escapeHtml(order.courier ? order.courier.full_name : '')}</p>
                </div>
              </div>` : ''}
            <div class="courier-actions" style="grid-template-columns:1fr 1fr">
              <button class="btn btn-outline btn-sm" id="chat-open">${icon('chat', 16)} ${t('tracking.chat')}</button>
              <button class="btn btn-dark btn-sm" id="call-start" ${order.status === 'DELIVERED' || order.status === 'CANCELLED' ? 'disabled' : ''}>
                ${icon('phone', 16)} ${t('tracking.call')}
              </button>
            </div>
          </div>

          <div class="panel">
            <h3 style="font-size:22px">${t('tracking.status')}</h3>
            <ul class="timeline-list mt-16">
              ${STEPS.map((step, index) => {
                const stateClass = index < stepIndex ? 'done' : index === stepIndex ? 'current' : '';
                const stamp = [
                  order.created_at, order.cooking_at, order.handover_at, order.assigned_at,
                  order.picked_up_at, order.arrived_at, order.delivered_at
                ][index];
                return `<li class="timeline-item ${stateClass}">
                  <strong>${step.label}</strong>
                  ${stamp ? `<time>${timeOf(stamp)}</time>` : ''}
                </li>`;
              }).join('')}
            </ul>
          </div>

          <div class="panel">
            <h3 style="font-size:22px">${t('cart.title')}</h3>
            <div class="order-summary-list">${items}</div>
            <div class="summary-row" style="margin-top:14px;border-top:1px solid var(--line);padding-top:14px">
              <span>${t('cart.subtotal')}</span><strong>${money(order.subtotal)}</strong>
            </div>
            <div class="summary-row"><span>${t('cart.delivery')}</span><strong>${order.delivery_fee ? money(order.delivery_fee) : t('cart.free')}</strong></div>
            ${order.discount ? `<div class="summary-row"><span>${t('cart.discount')}</span><strong>- ${money(order.discount)}</strong></div>` : ''}
            <div class="summary-row summary-total"><span>${t('cart.total')}</span><strong>${money(order.total)}</strong></div>
          </div>
        </div>

        <aside class="tracking-side">
          <div class="tracking-map-wrap">
            <div id="tracking-map"></div>
            <div class="map-overlay" id="map-status">${order.courier_position
              ? `${t('tracking.lastUpdate')}: ${timeOf(order.courier_position.recorded_at)}`
              : t('tracking.eta') + ': —'}</div>
          </div>
          <div class="panel courier-card" id="courier-card">${courierCard()}</div>
        </aside>
      </div>`;

    bindActions();
    initMap();
  }

  function courierCard() {
    if (!order.courier) {
      return `<p class="eyebrow">${t('tracking.courier')}</p>
        <p class="muted">Kuryer biriktirilmoqda...</p>`;
    }
    const courier = order.courier;
    const initial = (courier.full_name || 'K').charAt(0).toUpperCase();
    return `
      <p class="eyebrow">${t('tracking.courier')}</p>
      <div class="courier-top">
        <span class="courier-photo">${courier.photo_url ? `<img src="${escapeHtml(courier.photo_url)}" alt="">` : escapeHtml(initial)}</span>
        <div>
          <strong>${escapeHtml(courier.full_name || 'Kuryer')}</strong>
          <small>${icon('star', 12)} ${Number(courier.rating || 0).toFixed(1)} · ${escapeHtml(courier.vehicle_type || 'bike')}</small>
        </div>
      </div>
      <div class="courier-actions">
        <button class="btn btn-outline btn-sm" id="courier-chat">${icon('chat', 15)} ${t('tracking.chat')}</button>
        <button class="btn btn-dark btn-sm" id="courier-call" ${order.status === 'DELIVERED' || order.status === 'CANCELLED' ? 'disabled' : ''}>
          ${icon('phone', 15)} ${t('tracking.call')}
        </button>
      </div>`;
  }

  function bindActions() {
    const chatButton = document.getElementById('chat-open');
    if (chatButton) chatButton.addEventListener('click', openChat);
    const courierChat = document.getElementById('courier-chat');
    if (courierChat) courierChat.addEventListener('click', openChat);
    const callButton = document.getElementById('call-start');
    if (callButton) callButton.addEventListener('click', startCall);
    const courierCall = document.getElementById('courier-call');
    if (courierCall) courierCall.addEventListener('click', startCall);
    const reviewButton = document.getElementById('review-open');
    if (reviewButton) reviewButton.addEventListener('click', openReview);
  }

  // ------------------------------------------------------------------- map ---
  function pinIcon(kind) {
    return L.divIcon({ className: `map-pin map-pin-${kind}`, html: '<span></span>', iconSize: [16, 16], iconAnchor: [8, 8] });
  }

  function initMap() {
    const host = document.getElementById('tracking-map');
    if (!host) return;
    if (typeof L === 'undefined') {
      host.innerHTML = `<div class="map-fallback">${icon('pin', 26)}<span>${escapeHtml(order.restaurant.address)}</span></div>`;
      return;
    }

    const rest = order.restaurant;
    if (!map) {
      map = L.map(host, { zoomControl: true, scrollWheelZoom: false })
        .setView([rest.lat, rest.lng], 14);
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '&copy; OpenStreetMap'
      }).addTo(map);
    }

    if (!restaurantMarker) {
      restaurantMarker = L.marker([rest.lat, rest.lng], { icon: pinIcon('restaurant') })
        .addTo(map).bindPopup(escapeHtml(rest.name));
    }
    if (order.lat && order.lng) {
      if (!customerMarker) {
        customerMarker = L.marker([Number(order.lat), Number(order.lng)], { icon: pinIcon('customer') })
          .addTo(map).bindPopup(escapeHtml(order.address || 'Manzil'));
      }
      if (!routeLine) {
        routeLine = L.polyline([[rest.lat, rest.lng], [Number(order.lat), Number(order.lng)]], {
          color: '#A7B47B', weight: 3, dashArray: '6 8'
        }).addTo(map);
      }
    }
    if (order.courier_position) updateCourierMarker(order.courier_position);

    const points = [[rest.lat, rest.lng]];
    if (order.lat && order.lng) points.push([Number(order.lat), Number(order.lng)]);
    if (order.courier_position) points.push([order.courier_position.lat, order.courier_position.lng]);
    if (points.length > 1) map.fitBounds(points, { padding: [40, 40], maxZoom: 15 });
    setTimeout(() => map && map.invalidateSize(), 200);
  }

  function updateCourierMarker(position) {
    if (typeof L === 'undefined' || !map) return;
    const latlng = [Number(position.lat), Number(position.lng)];
    if (!courierMarker) {
      courierMarker = L.marker(latlng, { icon: pinIcon('courier') }).addTo(map).bindPopup('Kuryer');
    } else {
      courierMarker.setLatLng(latlng);
    }
    const status = document.getElementById('map-status');
    if (status) status.textContent = `${t('tracking.lastUpdate')}: ${timeOf(position.recorded_at)}`;
  }

  // ------------------------------------------------------------------ chat ---
  function appendMessage(message, scroll) {
    const host = document.getElementById('chat-messages');
    if (!host) return;
    const mine = message.sender_id === state.user.id;
    const node = document.createElement('div');
    node.className = `chat-msg ${mine ? 'me' : 'them'}`;
    node.innerHTML = `${escapeHtml(message.body)}<time>${timeOf(message.created_at)}</time>`;
    host.appendChild(node);
    if (scroll !== false) host.scrollTop = host.scrollHeight;
  }

  async function openChat() {
    if (!order.chat) return toast('Chat hali ochilmagan');
    const drawer = document.getElementById('chat-drawer');
    drawer.hidden = false;
    requestAnimationFrame(() => drawer.classList.add('open'));
    document.getElementById('chat-peer').textContent = order.courier ? order.courier.full_name : '';

    if (!chatLoaded) {
      try {
        const data = await api(`/orders/${order.id}/chat`);
        const host = document.getElementById('chat-messages');
        host.innerHTML = '';
        if (!data.messages.length) {
          host.innerHTML = `<p class="muted" style="text-align:center;font-size:12.5px">${t('chat.empty')}</p>`;
        }
        data.messages.forEach((message) => appendMessage(message, false));
        host.scrollTop = host.scrollHeight;
        chatLoaded = true;
        if (socket && socket.connected) socket.emit('chat:join', order.id);
      } catch (error) {
        toast(error.message, 'error');
      }
    }
    setTimeout(() => document.getElementById('chat-input').focus(), 250);
  }

  function closeChat() {
    const drawer = document.getElementById('chat-drawer');
    drawer.classList.remove('open');
    setTimeout(() => { drawer.hidden = true; }, 250);
  }

  async function sendChat(event) {
    event.preventDefault();
    const input = document.getElementById('chat-input');
    const body = input.value.trim();
    if (!body) return;
    input.value = '';

    if (socket && socket.connected) {
      socket.emit('chat:message', { orderId: order.id, body }, (response) => {
        if (!response || !response.ok) {
          api(`/orders/${order.id}/chat`, { method: 'POST', body: { body } })
            .then((data) => { appendMessage(data.message); chatLoaded = true; })
            .catch((error) => toast(error.message, 'error'));
        }
      });
    } else {
      try {
        const data = await api(`/orders/${order.id}/chat`, { method: 'POST', body: { body } });
        appendMessage(data.message);
      } catch (error) {
        toast(error.message, 'error');
      }
    }
  }

  // ------------------------------------------------------------ review flow ---
  function openReview() {
    let rating = 5;
    const host = window.NB.openModal(`
      <h3 style="font-size:26px">${t('tracking.rate')}</h3>
      <p class="muted" style="margin-top:6px">${t('tracking.review')}</p>
      <div class="review-stars" id="review-stars">
        ${[1, 2, 3, 4, 5].map((value) => `<button type="button" data-star="${value}" class="${value <= rating ? 'active' : ''}" aria-label="${value}">${icon('star', 28)}</button>`).join('')}
      </div>
      <form id="review-form">
        <label class="field"><span>${t('tracking.review')}</span>
          <textarea name="comment" rows="3" maxlength="800" placeholder="Taom, xizmat, kuryer..."></textarea>
        </label>
        <button class="btn btn-dark btn-block" type="submit">${t('tracking.submit')}</button>
      </form>`);

    host.querySelectorAll('[data-star]').forEach((button) => {
      button.addEventListener('click', () => {
        rating = Number(button.dataset.star);
        host.querySelectorAll('[data-star]').forEach((node) => {
          node.classList.toggle('active', Number(node.dataset.star) <= rating);
        });
      });
    });

    host.querySelector('#review-form').addEventListener('submit', async (event) => {
      event.preventDefault();
      const comment = new FormData(event.target).get('comment');
      try {
        await api(`/orders/${order.id}/review`, { method: 'POST', body: { rating, comment } });
        window.NB.closeModal();
        toast(t('profile.save'));
        refresh();
      } catch (error) {
        toast(error.message, 'error');
      }
    });
  }

  // ------------------------------------------------------------- voice call ---
  function iceServers() {
    const config = state.config;
    if (config && config.webrtc && config.webrtc.iceServers) return config.webrtc.iceServers;
    return [{ urls: 'stun:stun.l.google.com:19302' }];
  }

  function renderCallOverlay(mode) {
    const overlay = document.getElementById('call-overlay');
    const actions = document.getElementById('call-actions');
    const timer = document.getElementById('call-timer');
    const stateLabel = document.getElementById('call-state');
    overlay.hidden = false;
    document.getElementById('call-name').textContent = call.peerName || (order.courier && order.courier.full_name) || 'Kuryer';
    document.getElementById('call-avatar').textContent = (call.peerName || 'K').charAt(0).toUpperCase();

    if (mode === 'incoming') {
      stateLabel.textContent = t('call.incoming');
      timer.textContent = '';
      actions.innerHTML = `
        <button class="call-btn accept" id="call-accept" aria-label="${t('call.accept')}">${icon('phone', 24)}</button>
        <button class="call-btn end" id="call-reject" aria-label="${t('call.reject')}">${icon('phone-off', 24)}</button>`;
      document.getElementById('call-accept').addEventListener('click', acceptCall);
      document.getElementById('call-reject').addEventListener('click', rejectCall);
    } else if (mode === 'calling') {
      stateLabel.textContent = t('call.calling');
      timer.textContent = '';
      actions.innerHTML = `<button class="call-btn end" id="call-end" aria-label="${t('call.end')}">${icon('phone-off', 24)}</button>`;
      document.getElementById('call-end').addEventListener('click', endCall);
    } else {
      stateLabel.textContent = 'Aloqada';
      timer.textContent = '00:00';
      actions.innerHTML = `
        <button class="call-btn ${call.muted ? 'muted' : ''}" id="call-mute" aria-label="${t('call.mute')}">${icon('mic', 22)}</button>
        <button class="call-btn end" id="call-end" aria-label="${t('call.end')}">${icon('phone-off', 24)}</button>`;
      document.getElementById('call-end').addEventListener('click', endCall);
      document.getElementById('call-mute').addEventListener('click', toggleMute);
    }
  }

  async function startCall() {
    if (!order.chat || order.chat.status !== 'open') return toast(t('chat.closed'), 'error');
    if (call.id) return;
    if (!navigator.mediaDevices || !window.RTCPeerConnection) {
      return toast(t('call.failed'), 'error');
    }
    try {
      localStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (error) {
      return toast(t('call.failed'), 'error');
    }

    call.peerName = order.courier ? order.courier.full_name : '';
    socket.emit('voice:call', { orderId: order.id }, (response) => {
      if (!response || !response.ok) {
        cleanupCall();
        toast(t('call.failed'), 'error');
        return;
      }
      call.id = response.call.id;
      call.role = 'caller';
      renderCallOverlay('calling');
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
    if (!peer) {
      pendingSignals.push(signal);
      return;
    }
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
      console.warn('WebRTC signal error', error);
    }
  }

  async function acceptCall() {
    socket.emit('voice:accept', { callId: call.id }, async (response) => {
      if (!response || !response.ok) {
        cleanupCall();
        return;
      }
      try {
        if (!localStream) localStream = await navigator.mediaDevices.getUserMedia({ audio: true });
        await createPeer(false);
        renderCallOverlay('active');
        startTimer();
      } catch (error) {
        toast(t('call.failed'), 'error');
        endCall();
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
    toast(t('tracking.call') + ' — ' + t('call.end').toLowerCase());
  }

  function toggleMute() {
    if (!localStream) return;
    call.muted = !call.muted;
    localStream.getAudioTracks().forEach((track) => { track.enabled = !call.muted; });
    renderCallOverlay('active');
    if (call.startedAt) startTimer(true);
  }

  function startTimer(keep) {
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
    if (peer) { try { peer.close(); } catch (_) { /* already closed */ } peer = null; }
    if (localStream) {
      localStream.getTracks().forEach((track) => track.stop());
      localStream = null;
    }
    const audio = document.getElementById('call-audio');
    if (audio) audio.srcObject = null;
    const overlay = document.getElementById('call-overlay');
    if (overlay) overlay.hidden = true;
  }

  // ----------------------------------------------------------------- socket ---
  function connect() {
    if (typeof io === 'undefined') return;
    socket = io({ transports: ['websocket', 'polling'] });

    socket.on('connect', () => {
      if (order) socket.emit('order:subscribe', order.id);
      if (chatLoaded) socket.emit('chat:join', order.id);
    });

    socket.on('COURIER_LOCATION_UPDATED', (payload) => {
      if (!payload || payload.order_id !== order.id) return;
      updateCourierMarker({ lat: payload.lat, lng: payload.lng, recorded_at: payload.recorded_at });
      if (order) order.courier_position = payload;
    });

    const refreshEvents = [
      'ORDER_UPDATED', 'COURIER_ASSIGNED', 'COURIER_AT_RESTAURANT', 'ORDER_PICKED_UP',
      'COURIER_ARRIVED', 'ORDER_DELIVERED', 'ORDER_CANCELLED', 'PICKUP_CONFIRMED', 'ORDER_READY'
    ];
    refreshEvents.forEach((eventName) => {
      socket.on(eventName, () => scheduleRefresh());
    });

    socket.on('NEW_CHAT_MESSAGE', (message) => {
      if (!order || message.order_id !== order.id) return;
      if (message.sender_id === state.user.id) {
        appendMessage(message);
        return;
      }
      const drawer = document.getElementById('chat-drawer');
      if (drawer.hidden) {
        toast(`${message.sender_name || t('tracking.courier')}: ${message.body}`, '');
      } else {
        appendMessage(message);
        socket.emit('chat:read', { orderId: order.id });
      }
    });

    socket.on('INCOMING_VOICE_CALL', (payload) => {
      if (call.id) return;
      call.id = payload.call_id;
      call.role = 'callee';
      call.peerName = payload.caller_name || '';
      renderCallOverlay('incoming');
    });

    socket.on('VOICE_CALL_ACCEPTED', async (payload) => {
      if (!call.id || payload.call_id !== call.id) return;
      if (call.role === 'caller') {
        renderCallOverlay('active');
        startTimer();
        await createPeer(true);
      }
    });

    socket.on('VOICE_CALL_REJECTED', () => {
      cleanupCall();
      toast(t('call.failed'), 'error');
    });

    socket.on('VOICE_CALL_ENDED', () => cleanupCall());

    socket.on('WEBRTC_SIGNAL', (payload) => {
      if (!call.id || payload.call_id !== call.id) return;
      applySignal(payload.signal);
    });
  }

  function scheduleRefresh() {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(refresh, 400);
  }

  // ------------------------------------------------------------------ load ---
  function loginView() {
    document.getElementById('tracking-root').innerHTML = `
      <div class="empty-state">
        <span class="empty-icon">${icon('user', 28)}</span>
        <h3>${t('profile.loginTitle')}</h3>
        <p>${t('profile.loginText')}</p>
        <button class="btn btn-dark" id="tracking-login">${t('common.login')}</button>
      </div>`;
    document.getElementById('tracking-login').addEventListener('click', () => {
      window.NB.openAuthModal({ onSuccess: () => load() });
    });
  }

  async function refresh() {
    if (!state.user) return;
    try {
      const data = await api(`/orders/${orderId}/tracking`);
      order = data.order;
      renderShell();
      if (order.status === 'DELIVERED') {
        const callButton = document.getElementById('call-start');
        if (callButton) callButton.disabled = true;
        const drawer = document.getElementById('chat-drawer');
        if (order.chat && order.chat.status === 'closed' && drawer) {
          document.getElementById('chat-input').disabled = true;
        }
      }
    } catch (error) {
      toast(error.message, 'error');
    }
  }

  async function load() {
    if (!orderId) {
      document.getElementById('tracking-root').innerHTML = `<div class="tracking-empty"><h3>${t('tracking.notFound')}</h3></div>`;
      return;
    }
    await window.NB.loadUser();
    await window.NB.loadConfig();
    window.NB.mountFooter();

    if (!state.user) return loginView();

    try {
      const data = await api(`/orders/${orderId}/tracking`);
      order = data.order;
      renderShell();
      connect();
      if (new URLSearchParams(window.location.search).get('new') === '1') {
        toast(`${order.order_number} — ${t('auth.codeSent')}`);
      }
      if (window.location.hash === '#review' && order.status === 'DELIVERED') openReview();
    } catch (error) {
      document.getElementById('tracking-root').innerHTML = `
        <div class="tracking-empty">
          <h3>${t('tracking.notFound')}</h3>
          <p class="muted">${escapeHtml(error.message)}</p>
          <a class="btn btn-dark mt-16" href="/profile.html?tab=orders">${t('profile.orders')}</a>
        </div>`;
    }

    document.getElementById('chat-close').addEventListener('click', closeChat);
    document.getElementById('chat-form').addEventListener('submit', sendChat);
  }

  document.addEventListener('nb:lang', () => {
    if (order) renderShell();
  });

  load();
})();
