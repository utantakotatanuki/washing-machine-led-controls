const serviceId = 'd77a0011-ace9-45c8-a6ae-4e2aee5f6c72';
const stateId = 'd77a0012-ace9-45c8-a6ae-4e2aee5f6c72';
const el = id => document.getElementById(id);
const controls = el('controls');
const connect = el('connect');
const disconnect = el('disconnect');
const power = el('power');
const mode = el('mode');
const level = el('level');
const color = el('color');
let session;

function updateLevelLabel() {
  el('levelLabel').textContent = mode.value === 'sensor' ? '最大設定輝度' : '輝度';
  el('levelValue').textContent = level.value + '/255';
}

function showState(bytes, pending) {
  if (!('on' in pending)) power.checked = Boolean(bytes[0] & 1);
  if (!('sensor' in pending)) mode.value = bytes[0] & 2 ? 'sensor' : 'manual';
  if (!('level' in pending)) level.value = bytes[1];
  if (!('color' in pending)) {
    color.value = '#' + [...bytes.subarray(2, 5)].map(n => n.toString(16).padStart(2, '0')).join('');
  }
  updateLevelLabel();
  el('adc').textContent = bytes[5] | (bytes[6] << 8);
  el('brightness').textContent = bytes[7] + '/255';
  controls.disabled = Boolean(bytes[8]);
  el('connection').textContent = bytes[8] ? '接続済み · OTA更新中' : '接続済み';
}

async function readState(characteristic) {
  const value = await characteristic.readValue();
  if (value.byteLength !== 9) throw new Error('LEDの状態データを読み取れませんでした。');
  return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
}

function updatePacket(bytes, pending) {
  const packet = bytes.slice(0, 5);
  if ('on' in pending) packet[0] = (packet[0] & ~1) | Number(pending.on);
  if ('sensor' in pending) packet[0] = (packet[0] & ~2) | (pending.sensor ? 2 : 0);
  if ('level' in pending) packet[1] = pending.level;
  if ('color' in pending) packet.set(pending.color, 2);
  return packet;
}

function close(current, message = '未接続') {
  if (current !== session) return;
  session = undefined;
  clearTimeout(current.timer);
  if (current.device?.gatt.connected) current.device.gatt.disconnect();
  controls.disabled = true;
  disconnect.disabled = true;
  connect.disabled = false;
  el('adc').textContent = '—';
  el('brightness').textContent = '—';
  el('connection').textContent = message;
}

async function sync(current) {
  if (current !== session || current.busy || !current.characteristic) return;
  clearTimeout(current.timer);
  current.busy = true;
  try {
    let bytes = await readState(current.characteristic);
    if (current !== session) return;
    if (bytes[8]) current.pending = {};
    if (Object.keys(current.pending).length) {
      const pending = current.pending;
      current.pending = {};
      const packet = updatePacket(bytes, pending);
      await current.characteristic.writeValueWithResponse(packet);
      bytes = await readState(current.characteristic);
      if (current !== session) return;
      el('feedback').textContent = bytes.subarray(0, 5).every((n, i) => n === packet[i])
        ? '' : 'LED側の状態を読み直しました。';
    }
    showState(bytes, current.pending);
  } catch (error) {
    close(current, 'Bluetoothとの通信が中断しました。');
    el('feedback').textContent = error.message;
  } finally {
    current.busy = false;
    if (current === session) {
      current.timer = setTimeout(() => sync(current), Object.keys(current.pending).length ? 0 : 250);
    }
  }
}

function change(field, value) {
  if (!session || controls.disabled) return;
  session.pending[field] = value;
  updateLevelLabel();
  const current = session;
  if (!current.busy) {
    clearTimeout(current.timer);
    current.timer = setTimeout(() => sync(current), 45);
  }
}

connect.addEventListener('click', async () => {
  const current = {pending: {}};
  session = current;
  connect.disabled = true;
  el('feedback').textContent = '';
  el('connection').textContent = 'Bluetooth機器を検索中…';
  try {
    current.device = await navigator.bluetooth.requestDevice({
      filters: [{name: 'Washing_Machine_LED_OTA'}], optionalServices: [serviceId],
    });
    current.device.addEventListener('gattserverdisconnected', () => close(current, '切断されました。'), {once: true});
    el('connection').textContent = '接続中… ペアリングが表示されたらPINを入力してください。';
    const server = await current.device.gatt.connect();
    const service = await server.getPrimaryService(serviceId);
    current.characteristic = await service.getCharacteristic(stateId);
    disconnect.disabled = false;
    await sync(current);
  } catch (error) {
    close(current, '接続できませんでした。');
    el('feedback').textContent = error.message;
  }
});

disconnect.addEventListener('click', () => close(session));
power.addEventListener('change', () => change('on', power.checked));
mode.addEventListener('change', () => change('sensor', mode.value === 'sensor'));
level.addEventListener('input', () => change('level', Number(level.value)));
for (const event of ['input', 'change']) {
  color.addEventListener(event, () => change('color', color.value.slice(1).match(/../g).map(n => parseInt(n, 16))));
}

if (!window.isSecureContext || !navigator.bluetooth) {
  connect.disabled = true;
  el('connection').textContent = 'HTTPSで配信されたページをAndroid版Chromeで開いてください。';
}
