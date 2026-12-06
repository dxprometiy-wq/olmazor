'use strict';

/**
 * NANO BURGER - end-to-end workflow test.
 *
 * Drives the running server over HTTP and Socket.IO exactly like the browser
 * clients do: customer OTP login, ordering, kitchen flow, courier dispatch with
 * a real simultaneous-acceptance race, pickup, live location, arrival, chat,
 * voice-call signaling, delivery and review.
 *
 *   node tests/e2e.js            (server must be running on BASE_URL)
 */

const { io } = require('socket.io-client');
const { Client } = require('pg');

const BASE_URL = process.env.TEST_BASE_URL || 'http://127.0.0.1:3000';
const DATABASE_URL = process.env.DATABASE_URL || 'postgres://postgres@127.0.0.1:5433/nano_burger';

let passed = 0;
let failed = 0;
const failures = [];

function check(condition, label) {
  if (condition) {
    passed += 1;
    console.log(`  PASS  ${label}`);
  } else {
    failed += 1;
    failures.push(label);
    console.log(`  FAIL  ${label}`);
  }
}

function section(title) {
  console.log(`\n== ${title} ==`);
}

class HttpClient {
  constructor(base) {
    this.base = base;
    this.cookies = {};
  }

  cookieHeader() {
    return Object.entries(this.cookies).map(([key, value]) => `${key}=${value}`).join('; ');
  }

  async request(method, path, body) {
    const headers = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const cookie = this.cookieHeader();
    if (cookie) headers.Cookie = cookie;

    const response = await fetch(`${this.base}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: 'manual'
    });

    const setCookies = typeof response.headers.getSetCookie === 'function'
      ? response.headers.getSetCookie()
      : [];
    for (const raw of setCookies) {
      const pair = raw.split(';')[0];
      const index = pair.indexOf('=');
      if (index > 0) this.cookies[pair.slice(0, index)] = pair.slice(index + 1);
    }

    const text = await response.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch (_) { data = text; }
    return { status: response.status, data };
  }

  get(path) { return this.request('GET', path); }
  post(path, body) { return this.request('POST', path, body === undefined ? {} : body); }
  patch(path, body) { return this.request('PATCH', path, body); }
  del(path) { return this.request('DELETE', path); }
}

function waitForEvent(socket, event, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      reject(new Error(`timeout waiting for ${event}`));
    }, timeoutMs);
    function handler(payload) {
      clearTimeout(timer);
      socket.off(event, handler);
      resolve(payload);
    }
    socket.on(event, handler);
  });
}

function connectSocket(client) {
  return new Promise((resolve, reject) => {
    const socket = io(BASE_URL, {
      transports: ['websocket'],
      extraHeaders: { Cookie: client.cookieHeader() },
      reconnection: false,
      timeout: 8000
    });
    const timer = setTimeout(() => reject(new Error('socket connect timeout')), 9000);
    socket.on('CONNECTED', () => {
      clearTimeout(timer);
      resolve(socket);
    });
    socket.on('connect_error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

function emitAck(socket, event, payload, timeoutMs = 5000) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve({ ok: false, error: 'ack_timeout' }), timeoutMs);
    socket.emit(event, payload, (response) => {
      clearTimeout(timer);
      resolve(response || { ok: false });
    });
  });
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function main() {
  const suffix = Date.now().toString().slice(-6);
  const tail = String(Date.now()).slice(-7);
  const courierAPhone = `+99890${tail}`;
  const courierBPhone = `+99891${tail}`;
  const db = new Client({ connectionString: DATABASE_URL });
  await db.connect();

  const customer = new HttpClient(BASE_URL);
  const chef = new HttpClient(BASE_URL);
  const admin = new HttpClient(BASE_URL);
  const courierA = new HttpClient(BASE_URL);
  const courierB = new HttpClient(BASE_URL);

  const sockets = [];
  const closeAll = () => sockets.forEach((socket) => socket.close());

  try {
    // ------------------------------------------------------------------ health
    section('Health & catalog');
    const health = await customer.get('/health');
    check(health.status === 200 && health.data.status === 'ok', 'server health endpoint responds');

    const products = await customer.get('/api/catalog/products?limit=100');
    check(products.status === 200 && products.data.products.length >= 40, `catalog returns products (${products.data && products.data.products && products.data.products.length})`);
    const categories = await customer.get('/api/catalog/categories');
    check(categories.data.categories.length === 9, 'nine menu categories are seeded');
    const burger = products.data.products.find((product) => product.slug === 'nano-classic-burger');
    check(Boolean(burger), 'Nano Classic Burger exists');

    // ------------------------------------------------------------------- admin
    section('Admin bootstrap & staff creation');
    const adminLogin = await admin.post('/api/auth/staff/login', {
      email: process.env.ADMIN_EMAIL || 'admin@nanoburger.uz',
      password: process.env.ADMIN_PASSWORD || 'ChangeMe123!'
    });
    check(adminLogin.status === 200 && adminLogin.data.user.role === 'super_admin', 'super admin can sign in');

    const chefEmail = `chef-${suffix}@nanoburger.uz`;
    const chefCreate = await admin.post('/api/admin/employees', {
      full_name: 'Test Oshpaz',
      email: chefEmail,
      password: 'ChefPass123!',
      role: 'chef',
      position: 'Chef'
    });
    check(chefCreate.status === 201, 'admin creates a chef account');

    const courierAEmail = `courier-a-${suffix}@nanoburger.uz`;
    const courierBEmail = `courier-b-${suffix}@nanoburger.uz`;
    const createA = await admin.post('/api/admin/employees', {
      full_name: 'Kuryer Aziz',
      email: courierAEmail,
      phone: courierAPhone,
      password: 'CourierPass123!',
      role: 'courier',
      vehicle_type: 'bike',
      approved: true
    });
    const createB = await admin.post('/api/admin/employees', {
      full_name: 'Kuryer Bekzod',
      email: courierBEmail,
      phone: courierBPhone,
      password: 'CourierPass123!',
      role: 'courier',
      vehicle_type: 'bike',
      approved: true
    });
    check(createA.status === 201 && createB.status === 201, 'admin creates two approved couriers');

    const staffLogin = await chef.post('/api/auth/staff/login', { email: chefEmail, password: 'ChefPass123!' });
    check(staffLogin.status === 200 && staffLogin.data.user.role === 'chef', 'chef signs in and is routed to the kitchen');

    const loginA = await courierA.post('/api/auth/staff/login', { email: courierAEmail, password: 'CourierPass123!' });
    const loginB = await courierB.post('/api/auth/staff/login', { email: courierBEmail, password: 'CourierPass123!' });
    check(loginA.status === 200 && loginB.status === 200, 'both couriers sign in');

    // Customer accounts must never reach staff dashboards.
    const anonymousAdmin = await customer.get('/api/admin/stats');
    check(anonymousAdmin.status === 401, 'admin API rejects anonymous requests');

    // ---------------------------------------------------------------- customer
    section('Customer OTP registration');
    const phone = `+99893${tail}`;
    const otpRequest = await customer.post('/api/auth/otp/request', { phone });
    check(otpRequest.status === 200 && otpRequest.data.dev_code, 'OTP is generated (development delivery)');
    const code = otpRequest.data.dev_code;

    const wrongOtp = await customer.post('/api/auth/otp/verify', { phone, code: '000000' === code ? '111111' : '000000' });
    check(wrongOtp.status === 400 && wrongOtp.data.error === 'INVALID_CODE', 'wrong OTP is rejected');

    const verify = await customer.post('/api/auth/otp/verify', { phone, code, full_name: 'Test Mijoz' });
    check(verify.status === 200 && verify.data.user.role === 'customer', 'correct OTP logs the customer in');

    const me = await customer.get('/api/auth/me');
    check(me.status === 200 && me.data.user.phone === phone, 'session cookie keeps the customer logged in');

    const staffArea = await customer.get('/api/admin/stats');
    check(staffArea.status === 403, 'customer cannot access the admin API');

    // -------------------------------------------------------------------- cart
    section('Cart & checkout');
    const addCart = await customer.post('/api/cart/items', { product_id: burger.id, quantity: 2, options: [] });
    check(addCart.status === 201 && addCart.data.item_count === 2, 'product is added to the server cart');

    const address = {
      customer_name: 'Test Mijoz',
      phone,
      address: 'Toshkent, Amir Temur ko‘chasi 1',
      house: '12',
      entrance: '2',
      floor: '3',
      apartment: '15',
      delivery_note: 'Domofon ishlamaydi, qo‘ng‘iroq qiling',
      lat: 41.311081,
      lng: 69.240562,
      payment_method: 'cash'
    };
    const orderResponse = await customer.post('/api/orders', address);
    check(orderResponse.status === 201 && orderResponse.data.order.status === 'NEW', 'order is created with status NEW');
    const orderId = orderResponse.data.order.id;
    const orderNumber = orderResponse.data.order.order_number;

    const cartAfter = await customer.get('/api/cart');
    check(cartAfter.data.item_count === 0, 'cart is emptied after checkout');

    const storedOrder = await db.query(
      'SELECT * FROM orders WHERE id = $1',
      [orderId]
    );
    check(Boolean(storedOrder.rows[0]), 'order is persisted in PostgreSQL');
    check(storedOrder.rows[0].total === burger.price * 2 + 12000, 'order total comes from server-side prices');

    const orderEvents = await db.query('SELECT type FROM order_events WHERE order_id = $1', [orderId]);
    check(orderEvents.rows.some((row) => row.type === 'ORDER_CREATED'), 'order event history is recorded');

    // -------------------------------------------------------------- realtime
    section('Kitchen receives the order in real time');
    const chefSocket = await connectSocket(chef);
    sockets.push(chefSocket);
    const newOrderPromise = waitForEvent(chefSocket, 'NEW_ORDER', 5000);

    const secondAdd = await customer.post('/api/orders', {
      ...address,
      items: [{ product_id: burger.id, quantity: 1, options: [] }]
    });
    check(secondAdd.status === 201, 'a second order can be placed');
    const secondOrderId = secondAdd.data.order.id;

    const kitchenPush = await newOrderPromise.catch(() => null);
    check(kitchenPush && kitchenPush.id === secondOrderId, 'chef socket receives NEW_ORDER instantly');

    const chefOrders = await chef.get('/api/chef/orders');
    check(chefOrders.data.orders.some((order) => order.id === orderId), 'chef dashboard lists the order');

    // ------------------------------------------------------------------ kitchen
    section('Kitchen flow');
    const accept = await chef.post(`/api/chef/orders/${orderId}/accept`);
    check(accept.status === 200, 'chef accepts the order');
    const cooking = await chef.post(`/api/chef/orders/${orderId}/cooking`);
    check(cooking.status === 200, 'chef starts cooking');
    const ready = await chef.post(`/api/chef/orders/${orderId}/ready`);
    check(ready.status === 200, 'chef marks the food ready');

    const stockAfter = await db.query("SELECT stock FROM ingredients WHERE name_uz = 'Mol go‘shti'");
    check(Number(stockAfter.rows[0].stock) < 25000, 'recipe ingredients are deducted from inventory');

    // -------------------------------------------------------------- dispatch
    section('Courier dispatch (KURYERGA TOPSHIRISH)');
    await courierA.post('/api/courier/status', { status: 'online', lat: 41.3115, lng: 69.2405 });
    await courierB.post('/api/courier/status', { status: 'online', lat: 41.3120, lng: 69.2410 });

    const socketA = await connectSocket(courierA);
    const socketB = await connectSocket(courierB);
    sockets.push(socketA, socketB);

    const offerAPromise = waitForEvent(socketA, 'COURIER_OFFER_RECEIVED', 6000).catch(() => null);
    const offerBPromise = waitForEvent(socketB, 'COURIER_OFFER_RECEIVED', 6000).catch(() => null);
    // Subscribe before the race: the losing courier is notified immediately.
    const closedAPromise = waitForEvent(socketA, 'COURIER_OFFER_CLOSED', 8000).catch(() => null);
    const closedBPromise = waitForEvent(socketB, 'COURIER_OFFER_CLOSED', 8000).catch(() => null);

    const handover = await chef.post(`/api/chef/orders/${orderId}/handover`);
    check(handover.status === 200 && handover.data.invited.length === 2, 'handover invites two couriers simultaneously');

    const offerA = await offerAPromise;
    const offerB = await offerBPromise;
    check(Boolean(offerA) && Boolean(offerB), 'both online couriers receive the ringing offer');
    check(offerA && offerA.order_id === orderId, 'offer payload carries the order');
    check(offerA && offerA.expires_at && offerA.restaurant && offerA.customer, 'offer has countdown, pickup and drop-off data');

    const afterHandover = await db.query('SELECT status FROM orders WHERE id = $1', [orderId]);
    check(afterHandover.rows[0].status === 'READY_FOR_PICKUP', 'order moves to READY_FOR_PICKUP');

    // --------------------------------------------------------- race condition
    section('Simultaneous acceptance race');
    const [acceptA, acceptB] = await Promise.all([
      courierA.post(`/api/courier/offers/${orderId}/accept`),
      courierB.post(`/api/courier/offers/${orderId}/accept`)
    ]);
    const successes = [acceptA, acceptB].filter((response) => response.status === 200);
    const rejected = [acceptA, acceptB].filter((response) => response.status === 409);
    check(successes.length === 1, `exactly one courier wins the order (got ${successes.length})`);
    check(rejected.length === 1, 'the losing courier is rejected gracefully with 409');

    const assignment = await db.query(
      "SELECT * FROM courier_assignments WHERE order_id = $1 AND status = 'active'",
      [orderId]
    );
    check(assignment.rowCount === 1, 'database holds exactly one active assignment');

    const assignedOrder = await db.query('SELECT courier_id, status FROM orders WHERE id = $1', [orderId]);
    check(assignedOrder.rows[0].status === 'COURIER_ASSIGNED', 'order status is COURIER_ASSIGNED');
    check(Boolean(assignedOrder.rows[0].courier_id), 'order has exactly one courier_id');

    const dispatchRows = await db.query(
      'SELECT status, count(*)::int AS count FROM courier_dispatch_requests WHERE order_id = $1 GROUP BY status',
      [orderId]
    );
    const acceptedOffers = dispatchRows.rows.find((row) => row.status === 'accepted');
    const supersededOffers = dispatchRows.rows.find((row) => row.status === 'superseded');
    check(acceptedOffers && acceptedOffers.count === 1, 'one offer is accepted');
    check(supersededOffers && supersededOffers.count === 1, 'the other offer is superseded');

    const winnerIsA = acceptA.status === 200;
    const winner = winnerIsA ? courierA : courierB;
    const winnerSocket = winnerIsA ? socketA : socketB;
    const winnerName = winnerIsA ? 'Kuryer Aziz' : 'Kuryer Bekzod';

    const loserNotified = await (winnerIsA ? closedBPromise : closedAPromise);
    check(Boolean(loserNotified), 'losing courier is told the order was already assigned');

    // ------------------------------------------------------------- pickup flow
    section('Restaurant pickup');
    const atRestaurant = await winner.post(`/api/courier/orders/${orderId}/at-restaurant`);
    check(atRestaurant.status === 200, 'courier marks arrival at the restaurant');

    const pickupTooEarly = await winner.post(`/api/courier/orders/${orderId}/picked-up`);
    check(pickupTooEarly.status === 409, 'pickup is blocked until the kitchen confirms handover');

    const confirmPickup = await chef.post(`/api/chef/orders/${orderId}/confirm-pickup`);
    check(confirmPickup.status === 200, 'chef confirms the food was handed over');

    const pickedUp = await winner.post(`/api/courier/orders/${orderId}/picked-up`);
    check(pickedUp.status === 200, 'courier marks the order as picked up');

    // ------------------------------------------------------------ live tracking
    section('Live tracking');
    const customerSocket = await connectSocket(customer);
    sockets.push(customerSocket);
    await emitAck(customerSocket, 'order:subscribe', orderId);

    const locationPromise = waitForEvent(customerSocket, 'COURIER_LOCATION_UPDATED', 5000).catch(() => null);
    const locationAck = await emitAck(winnerSocket, 'courier:location', { lat: 41.3115, lng: 69.2406, accuracy: 10 });
    check(locationAck && locationAck.ok, 'courier location update is accepted during an active delivery');
    const locationEvent = await locationPromise;
    check(locationEvent && locationEvent.order_id === orderId, 'customer receives the live courier location');

    const tracking = await customer.get(`/api/orders/${orderId}/tracking`);
    check(tracking.status === 200 && tracking.data.order.courier !== undefined, 'customer tracking exposes the courier');
    check(tracking.data.order.courier_position && tracking.data.order.courier_position.lat === 41.3115, 'tracking shows the last known GPS position');

    const strangerSocket = io(BASE_URL, { transports: ['websocket'], reconnection: false });
    const strangerResult = await emitAck(strangerSocket, 'order:subscribe', orderId).catch(() => ({ ok: false }));
    check(!strangerResult || strangerResult.ok !== true, 'unauthenticated clients cannot subscribe to an order');
    strangerSocket.close();

    // ----------------------------------------------------------------- arrival
    section('Arrival at the customer');
    const farArrival = await winner.post(`/api/courier/orders/${orderId}/arrived`, { lat: 41.40, lng: 69.40, accuracy: 10 });
    check(farArrival.status === 409 && farArrival.data.error === 'TOO_FAR', 'arrival is blocked when GPS is too far away');

    const arrival = await winner.post(`/api/courier/orders/${orderId}/arrived`, { lat: 41.31109, lng: 69.24057, accuracy: 8 });
    check(arrival.status === 200, 'courier presses YETIB KELDIM inside the radius');

    const customerArrivalNotice = await db.query(
      `SELECT * FROM notifications WHERE user_id = (SELECT id FROM users WHERE phone = $1) AND type = 'COURIER_ARRIVED'`,
      [phone]
    );
    check(customerArrivalNotice.rowCount >= 1, 'customer is notified that the courier arrived');

    const arrivedOrder = await db.query('SELECT status, arrived_at FROM orders WHERE id = $1', [orderId]);
    check(arrivedOrder.rows[0].status === 'ARRIVED' && arrivedOrder.rows[0].arrived_at, 'arrival event is stored');

    // ------------------------------------------------------------------- chat
    section('Chat & voice call');
    const chatOpen = await customer.get(`/api/orders/${orderId}/chat`);
    check(chatOpen.status === 200 && chatOpen.data.conversation.status === 'open', 'chat conversation exists for the order');

    const chatEventPromise = waitForEvent(winnerSocket, 'NEW_CHAT_MESSAGE', 5000).catch(() => null);
    const sent = await customer.post(`/api/orders/${orderId}/chat`, { body: 'Domofon oldida kutaman' });
    check(sent.status === 201, 'customer can send a chat message');
    const chatEvent = await chatEventPromise;
    check(chatEvent && chatEvent.body === 'Domofon oldida kutaman', 'courier receives the message over the socket');

    const courierReply = await winner.post(`/api/orders/${orderId}/chat`, { body: 'Ikki daqiqada yetib kelaman' });
    check(courierReply.status === 201, 'courier can reply');

    const incomingCallPromise = waitForEvent(winnerSocket, 'INCOMING_VOICE_CALL', 5000).catch(() => null);
    const callStart = await emitAck(customerSocket, 'voice:call', { orderId });
    check(callStart && callStart.ok, 'customer can start a WebRTC call');
    const incomingCall = await incomingCallPromise;
    check(Boolean(incomingCall) && incomingCall.caller_name === 'Test Mijoz', 'courier receives the incoming call');

    const acceptedCallPromise = waitForEvent(customerSocket, 'VOICE_CALL_ACCEPTED', 5000).catch(() => null);
    await emitAck(winnerSocket, 'voice:accept', { callId: incomingCall.call_id });
    const acceptedCall = await acceptedCallPromise;
    check(Boolean(acceptedCall), 'customer is notified when the call is accepted');

    const signalPromise = waitForEvent(winnerSocket, 'WEBRTC_SIGNAL', 5000).catch(() => null);
    await emitAck(customerSocket, 'webrtc:signal', { callId: incomingCall.call_id, signal: { type: 'offer', sdp: 'test-sdp' } });
    const signal = await signalPromise;
    check(signal && signal.signal.type === 'offer', 'WebRTC offer is relayed to the courier');

    const endedPromise = waitForEvent(winnerSocket, 'VOICE_CALL_ENDED', 5000).catch(() => null);
    await emitAck(customerSocket, 'voice:end', { callId: incomingCall.call_id });
    const ended = await endedPromise;
    check(Boolean(ended), 'either side can end the call');

    // ---------------------------------------------------------------- delivery
    section('Delivery & completion');
    const delivered = await winner.post(`/api/courier/orders/${orderId}/delivered`);
    check(delivered.status === 200, 'courier confirms delivery');

    const finalOrder = await db.query('SELECT status, payment_status, delivered_at FROM orders WHERE id = $1', [orderId]);
    check(finalOrder.rows[0].status === 'DELIVERED', 'order is marked DELIVERED');
    check(finalOrder.rows[0].payment_status === 'paid', 'cash payment is settled on delivery');

    const activeAfter = await db.query(
      "SELECT count(*)::int AS count FROM courier_assignments WHERE order_id = $1 AND status = 'active'",
      [orderId]
    );
    check(activeAfter.rows[0].count === 0, 'active assignment is closed');

    const courierProfile = await db.query(
      'SELECT status, completed_deliveries FROM courier_profiles WHERE user_id = (SELECT courier_id FROM orders WHERE id = $1)',
      [orderId]
    );
    check(courierProfile.rows[0].status === 'online', 'courier becomes available again');
    check(courierProfile.rows[0].completed_deliveries >= 1, 'courier delivery counter increases');

    const lateLocation = await emitAck(winnerSocket, 'courier:location', { lat: 41.32, lng: 69.25 });
    check(!lateLocation || lateLocation.ok === false, 'GPS updates stop after delivery');

    const closedChat = await db.query('SELECT status FROM chat_conversations WHERE order_id = $1', [orderId]);
    check(closedChat.rows[0].status === 'open', 'chat stays open during the support window');

    const review = await customer.post(`/api/orders/${orderId}/review`, { rating: 5, comment: 'Ajoyib xizmat!' });
    check(review.status === 201, 'customer can rate the delivered order');

    const rating = await db.query(
      'SELECT rating FROM courier_profiles WHERE user_id = (SELECT courier_id FROM orders WHERE id = $1)',
      [orderId]
    );
    check(Number(rating.rows[0].rating) === 5, 'courier rating is recalculated from reviews');

    // ------------------------------------------------------- no courier online
    section('No courier online (order must never be lost)');
    await courierA.post('/api/courier/status', { status: 'offline' });
    await courierB.post('/api/courier/status', { status: 'offline' });

    const waitingOrder = await customer.post('/api/orders', {
      ...address,
      items: [{ product_id: burger.id, quantity: 1, options: [] }]
    });
    const waitingId = waitingOrder.data.order.id;
    await chef.post(`/api/chef/orders/${waitingId}/accept`);
    await chef.post(`/api/chef/orders/${waitingId}/cooking`);
    await chef.post(`/api/chef/orders/${waitingId}/ready`);

    const noCourier = await chef.post(`/api/chef/orders/${waitingId}/handover`);
    check(noCourier.status === 200 && noCourier.data.waiting === true, 'handover keeps the order waiting when nobody is online');

    const queued = await db.query('SELECT status, courier_id FROM orders WHERE id = $1', [waitingId]);
    check(queued.rows[0].status === 'READY_FOR_PICKUP' && queued.rows[0].courier_id === null, 'order stays in the dispatch queue');

    const adminNotified = await db.query(
      "SELECT count(*)::int AS count FROM notifications WHERE type = 'DISPATCH_WAITING'"
    );
    check(adminNotified.rows[0].count >= 1, 'admin receives a dispatch notification');

    const dispatchMonitor = await admin.get('/api/admin/dispatch');
    check(dispatchMonitor.status === 200 && dispatchMonitor.data.waiting.some((row) => row.id === waitingId), 'dispatch monitor shows the waiting order');

    const manualAssign = await admin.post(`/api/admin/orders/${waitingId}/assign`, {
      courier_id: (await db.query('SELECT user_id FROM courier_profiles ORDER BY created_at LIMIT 2 OFFSET 0')).rows[0].user_id
    });
    check(manualAssign.status === 200, 'admin can assign a courier manually');

    // --------------------------------------------------------- offline courier
    section('Courier disconnect keeps the delivery assigned');
    winnerSocket.close();
    await sleep(400);
    const stillAssigned = await db.query('SELECT courier_id, status FROM orders WHERE id = $1', [orderId]);
    check(stillAssigned.rows[0].courier_id !== null, 'delivery remains assigned after the courier disconnects');

    // --------------------------------------------------------------- reporting
    section('Admin reporting');
    const stats = await admin.get('/api/admin/stats');
    check(stats.status === 200 && stats.data.today.orders_today >= 2, 'dashboard reports today\'s orders');

    const couriers = await admin.get('/api/admin/couriers');
    check(couriers.data.couriers.length >= 2, 'courier management lists couriers');

    const customers = await admin.get('/api/admin/customers');
    check(customers.data.customers.some((row) => row.phone === phone), 'customer management lists the new customer');

    const payments = await admin.get('/api/admin/payments');
    check(payments.status === 200 && payments.data.payments.length >= 1, 'payments are listed');

    const audit = await admin.get('/api/admin/audit-logs');
    check(audit.status === 200 && audit.data.logs.length > 0, 'security audit log is written');

    // --------------------------------------------------- cross-customer access
    section('Authorization boundaries');
    const otherCustomer = new HttpClient(BASE_URL);
    const otherPhone = `+99895${tail}`;
    const otherOtp = await otherCustomer.post('/api/auth/otp/request', { phone: otherPhone });
    await otherCustomer.post('/api/auth/otp/verify', { phone: otherPhone, code: otherOtp.data.dev_code });
    const stolen = await otherCustomer.get(`/api/orders/${orderId}`);
    check(stolen.status === 403, 'another customer cannot read the order');

    const courierAdminAttempt = await winner.get('/api/admin/stats');
    check(courierAdminAttempt.status === 403, 'courier cannot access admin routes');
  } finally {
    closeAll();
    await db.end();
  }

  console.log(`\n${'='.repeat(60)}`);
  console.log(`PASSED: ${passed}   FAILED: ${failed}`);
  if (failures.length) {
    console.log('\nFailures:');
    failures.forEach((failure) => console.log(` - ${failure}`));
  }
  console.log('='.repeat(60));
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((error) => {
  console.error('\nFATAL:', error);
  process.exit(1);
});
