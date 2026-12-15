const vehicleList = document.querySelector('#vehicle-list');
const bookingList = document.querySelector('#booking-list');
const bookingForm = document.querySelector('#booking-form');
const startInput = document.querySelector('#start-at');
const endInput = document.querySelector('#end-at');
const message = document.querySelector('#form-message');
const submitButton = bookingForm.querySelector('button[type="submit"]');

let vehicles = [];
let selectedVehicleId = null;
let refreshTimer;
let managerAuthenticated = false;
let managerBookings = [];
let managerFilter = 'requested';

const loginDialog = document.querySelector('#login-dialog');
const loginForm = document.querySelector('#login-form');
const loginMessage = document.querySelector('#login-message');
const managerAccessButton = document.querySelector('#manager-access');

function toLocalInputValue(date) {
  const localDate = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return localDate.toISOString().slice(0, 16);
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]);
}

function formatDate(value, options) {
  return new Intl.DateTimeFormat('de-AT', { timeZone: 'Europe/Vienna', ...options }).format(new Date(value));
}

function getWindow() {
  if (!startInput.value || !endInput.value) return null;
  const start = new Date(startInput.value);
  const end = new Date(endInput.value);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || start >= end) return null;
  return { start: start.toISOString(), end: end.toISOString() };
}

function setMessage(text, kind = '') {
  message.textContent = text;
  message.className = `form-message ${kind}`.trim();
}

function renderVehicles() {
  if (!vehicles.length) {
    vehicleList.innerHTML = '<p class="empty-state">Derzeit sind keine Fahrzeuge hinterlegt.</p>';
    return;
  }

  vehicleList.innerHTML = vehicles.map((vehicle) => {
    const isSelected = Number(vehicle.id) === Number(selectedVehicleId);
    const isUnavailable = !vehicle.available;
    return `<label class="vehicle-option ${isSelected ? 'selected' : ''} ${isUnavailable ? 'unavailable' : ''}">
      <input type="radio" name="vehicle_id" value="${Number(vehicle.id)}" ${isSelected ? 'checked' : ''} ${isUnavailable ? 'disabled' : ''}>
      <span class="radio-mark" aria-hidden="true"></span>
      <span class="vehicle-details">
        <strong class="vehicle-call">${escapeHtml(vehicle.call_sign)}</strong>
        <span class="vehicle-name">${escapeHtml(vehicle.name)}</span>
        <span class="vehicle-meta">${escapeHtml(vehicle.category)} · ${escapeHtml(vehicle.model)} · ${escapeHtml(vehicle.license_plate)}</span>
      </span>
      <span class="vehicle-state">${isUnavailable ? 'BELEGT' : 'FREI'}</span>
    </label>`;
  }).join('');

  vehicleList.querySelectorAll('input[name="vehicle_id"]').forEach((input) => {
    input.addEventListener('change', () => {
      selectedVehicleId = Number(input.value);
      renderVehicles();
    });
  });
}

function renderBookings(bookings) {
  document.querySelector('#booking-count').textContent = bookings.length;
  if (!bookings.length) {
    bookingList.innerHTML = '<p class="empty-state">Keine anstehenden Reservierungen.</p>';
    return;
  }

  bookingList.innerHTML = bookings.map((booking) => {
    const start = new Date(booking.start_at);
    return `<article class="booking-row">
      <div class="booking-date"><strong>${formatDate(start, { day: '2-digit' })}</strong>${formatDate(start, { month: 'short' })}</div>
      <div class="booking-info">
        <strong class="booking-vehicle">${escapeHtml(booking.call_sign)}</strong>
        <p class="booking-purpose">${escapeHtml(booking.purpose)}</p>
        <div class="booking-meta">${formatDate(start, { hour: '2-digit', minute: '2-digit' })}–${formatDate(booking.end_at, { hour: '2-digit', minute: '2-digit' })} · ${escapeHtml(booking.requested_by)}</div>
      </div>
    </article>`;
  }).join('');
}

function renderManagerBookings() {
  const visibleBookings = managerBookings.filter((booking) => booking.status === managerFilter);
  document.querySelector('#pending-count').textContent = managerBookings.filter((booking) => booking.status === 'requested').length;
  document.querySelector('#approved-count').textContent = managerBookings.filter((booking) => booking.status === 'approved').length;

  if (!visibleBookings.length) {
    const emptyText = managerFilter === 'requested' ? 'Keine offenen Anfragen.' : 'Keine genehmigten Buchungen.';
    document.querySelector('#manager-booking-list').innerHTML = `<p class="empty-state">${emptyText}</p>`;
    return;
  }

  document.querySelector('#manager-booking-list').innerHTML = visibleBookings.map((booking) => {
    const start = new Date(booking.start_at);
    const isRequested = booking.status === 'requested';
    return `<article class="manager-booking-row">
      <div class="manager-booking-date"><strong>${formatDate(start, { day: '2-digit' })}</strong>${formatDate(start, { month: 'short' })}</div>
      <div class="manager-booking-content">
        <div class="manager-booking-topline"><strong>${escapeHtml(booking.call_sign)} · ${escapeHtml(booking.vehicle_name)}</strong><span class="request-state ${booking.status}">${isRequested ? 'ANGEFRAGT' : 'GENEHMIGT'}</span></div>
        <p>${escapeHtml(booking.purpose)}</p>
        <div class="manager-booking-details">${escapeHtml(booking.requested_by)} · ${formatDate(start, { hour: '2-digit', minute: '2-digit' })}–${formatDate(booking.end_at, { hour: '2-digit', minute: '2-digit' })} · ${escapeHtml(booking.category)} · ${escapeHtml(booking.license_plate)}</div>
      </div>
      ${isRequested ? `<div class="decision-actions"><button class="decision-button reject" type="button" data-decision="rejected" data-booking-id="${Number(booking.id)}">ABLEHNEN</button><button class="decision-button approve" type="button" data-decision="approved" data-booking-id="${Number(booking.id)}">GENEHMIGEN</button></div>` : '<span class="approved-mark" aria-label="Genehmigt">✓</span>'}
    </article>`;
  }).join('');
}

async function loadManagerBookings() {
  const response = await fetch('/api/manager/bookings');
  if (response.status === 401) {
    managerAuthenticated = false;
    managerAccessButton.textContent = 'MANAGER-LOGIN ↗';
    document.querySelector('#manager-view').hidden = true;
    document.querySelector('#booking-view').hidden = false;
    throw new Error('Sitzung abgelaufen. Bitte erneut anmelden.');
  }
  if (!response.ok) throw new Error('Anfragen konnten nicht geladen werden.');
  managerBookings = await response.json();
  renderManagerBookings();
}

async function openManagerView() {
  document.querySelector('#booking-view').hidden = true;
  document.querySelector('#manager-view').hidden = false;
  try {
    await loadManagerBookings();
  } catch (error) {
    document.querySelector('#manager-booking-list').innerHTML = `<p class="empty-state">${escapeHtml(error.message)}</p>`;
  }
}

async function checkManagerSession() {
  try {
    const response = await fetch('/api/auth/session');
    const session = await response.json();
    managerAuthenticated = session.authenticated;
    if (managerAuthenticated) managerAccessButton.innerHTML = 'FREIGABECENTER <span aria-hidden="true">↗</span>';
  } catch {
    managerAuthenticated = false;
  }
}

async function loadVehicles() {
  const range = getWindow();
  if (!range) {
    vehicles = [];
    renderVehicles();
    document.querySelector('#available-count').textContent = '–';
    return;
  }

  const params = new URLSearchParams({ start_at: range.start, end_at: range.end });
  const response = await fetch(`/api/vehicles?${params}`);
  if (!response.ok) throw new Error('Fahrzeugverfügbarkeit konnte nicht geladen werden.');
  vehicles = await response.json();
  if (!vehicles.some((vehicle) => Number(vehicle.id) === Number(selectedVehicleId) && vehicle.available)) {
    selectedVehicleId = vehicles.find((vehicle) => vehicle.available)?.id ?? null;
  }
  document.querySelector('#vehicle-count').textContent = vehicles.length;
  document.querySelector('#available-count').textContent = vehicles.filter((vehicle) => vehicle.available).length;
  renderVehicles();
}

async function loadBookings() {
  const response = await fetch('/api/bookings');
  if (!response.ok) throw new Error('Reservierungen konnten nicht geladen werden.');
  renderBookings(await response.json());
}

async function reloadData() {
  try {
    await Promise.all([loadVehicles(), loadBookings()]);
  } catch (error) {
    setMessage(error.message);
  }
}

function scheduleVehicleRefresh() {
  window.clearTimeout(refreshTimer);
  refreshTimer = window.setTimeout(async () => {
    try {
      await loadVehicles();
      setMessage('');
    } catch (error) {
      setMessage(error.message);
    }
  }, 250);
}

bookingForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const range = getWindow();
  if (!range) {
    setMessage('Bitte einen gültigen Zeitraum auswählen.');
    return;
  }
  if (!selectedVehicleId) {
    setMessage('Bitte ein verfügbares Fahrzeug auswählen.');
    return;
  }

  submitButton.disabled = true;
  setMessage('Buchung wird gespeichert …');
  try {
    const response = await fetch('/api/bookings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        vehicle_id: selectedVehicleId,
        requested_by: document.querySelector('#requested-by').value,
        purpose: document.querySelector('#purpose').value,
        start_at: range.start,
        end_at: range.end,
      }),
    });
    const result = response.status === 204 ? null : await response.json();
    if (!response.ok) throw new Error(result?.error ?? 'Buchung konnte nicht gespeichert werden.');
    bookingForm.reset();
    const nextStart = new Date(Date.now() + 30 * 60000);
    nextStart.setSeconds(0, 0);
    nextStart.setMinutes(Math.ceil(nextStart.getMinutes() / 15) * 15);
    startInput.value = toLocalInputValue(nextStart);
    endInput.value = toLocalInputValue(new Date(nextStart.getTime() + 60 * 60000));
    selectedVehicleId = null;
    setMessage('Anfrage übermittelt. Sie wird vom Fuhrparkmanager geprüft.', 'success');
    await reloadData();
  } catch (error) {
    setMessage(error.message);
  } finally {
    submitButton.disabled = false;
  }
});

managerAccessButton.addEventListener('click', () => {
  if (managerAuthenticated) openManagerView();
  else {
    loginMessage.textContent = '';
    loginDialog.showModal();
  }
});

document.querySelector('#login-close').addEventListener('click', () => loginDialog.close());

loginForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const submit = loginForm.querySelector('button[type="submit"]');
  submit.disabled = true;
  loginMessage.textContent = 'Anmeldung wird geprüft …';
  try {
    const response = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.fromEntries(new FormData(loginForm))),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error ?? 'Anmeldung fehlgeschlagen.');
    managerAuthenticated = true;
    managerAccessButton.innerHTML = 'FREIGABECENTER <span aria-hidden="true">↗</span>';
    document.querySelector('#manager-identity').textContent = result.username;
    loginForm.reset();
    loginDialog.close();
    await openManagerView();
  } catch (error) {
    loginMessage.textContent = error.message;
  } finally {
    submit.disabled = false;
  }
});

document.querySelector('#manager-booking-list').addEventListener('click', async (event) => {
  const button = event.target.closest('[data-decision]');
  if (!button) return;
  button.disabled = true;
  try {
    const response = await fetch(`/api/manager/bookings/${button.dataset.bookingId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: button.dataset.decision }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error ?? 'Entscheidung konnte nicht gespeichert werden.');
    await loadManagerBookings();
    await reloadData();
  } catch (error) {
    setMessage(error.message);
    button.disabled = false;
  }
});

document.querySelector('.manager-filters').addEventListener('click', (event) => {
  const button = event.target.closest('[data-filter]');
  if (!button) return;
  managerFilter = button.dataset.filter;
  document.querySelectorAll('.filter-button').forEach((filterButton) => {
    filterButton.classList.toggle('active', filterButton === button);
  });
  renderManagerBookings();
});

document.querySelector('#back-to-booking').addEventListener('click', () => {
  document.querySelector('#manager-view').hidden = true;
  document.querySelector('#booking-view').hidden = false;
});

document.querySelector('#manager-logout').addEventListener('click', async () => {
  await fetch('/api/auth/logout', { method: 'POST' });
  managerAuthenticated = false;
  managerBookings = [];
  managerAccessButton.innerHTML = 'MANAGER-LOGIN <span aria-hidden="true">↗</span>';
  document.querySelector('#manager-view').hidden = true;
  document.querySelector('#booking-view').hidden = false;
});

startInput.addEventListener('input', scheduleVehicleRefresh);
endInput.addEventListener('input', scheduleVehicleRefresh);

const now = new Date();
const initialStart = new Date(now.getTime() + 30 * 60000);
initialStart.setSeconds(0, 0);
initialStart.setMinutes(Math.ceil(initialStart.getMinutes() / 15) * 15);
startInput.value = toLocalInputValue(initialStart);
endInput.value = toLocalInputValue(new Date(initialStart.getTime() + 60 * 60000));
document.querySelector('#today-label').textContent = formatDate(now, { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' });

checkManagerSession();
reloadData();