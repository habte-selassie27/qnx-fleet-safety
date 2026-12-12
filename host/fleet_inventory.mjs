const get = id => document.getElementById(id);

let inventoryKey = '';
export function renderInventory(packageRecords, capacity, formatTime, locationText, focusPackage) {
  const counts = {};
  for (const parcel of packageRecords) counts[parcel.state] = (counts[parcel.state] ?? 0) + 1;
  const reserved = counts.Reserved ?? 0;
  const stored = counts.Stored ?? 0;
  get('floor-count').textContent = 'On floor ' + ((counts.Available ?? 0) + reserved);
  get('cargo-count').textContent = 'Carrying ' + (counts.Carrying ?? 0);
  get('stored-count').textContent = 'Stored ' + stored;
  get('reserved-count').textContent = 'Reserved ' + reserved;
  get('storage-capacity').textContent = 'Capacity ' + stored + ' / ' + capacity +
    ' · Total ' + packageRecords.length;
  const key = JSON.stringify(packageRecords.map(({id, state, robot, slot, position, pickedUp, storedAt}) =>
    [id, state, robot, slot, state === 'Carrying' ? null : position, pickedUp, storedAt]));
  if (key === inventoryKey) {
    for (const [index, parcel] of packageRecords.entries()) {
      if (parcel.state === 'Carrying') get('inventory-list').rows[index].cells[3].textContent = locationText(parcel.position);
    }
    return;
  }
  inventoryKey = key;
  const body = get('inventory-list');
  body.replaceChildren();
  for (const parcel of packageRecords) {
    const row = body.insertRow();
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = parcel.id;
    button.addEventListener('click', () => focusPackage(parcel.id));
    row.insertCell().append(button);
    for (const value of [parcel.state, parcel.robot == null ? '—' : 'R' + String(parcel.robot + 1).padStart(2, '0'),
      locationText(parcel.position), parcel.slot ?? '—',
      parcel.pickedUp == null ? '—' : formatTime(parcel.pickedUp),
      parcel.storedAt == null ? '—' : formatTime(parcel.storedAt)]) row.insertCell().textContent = value;
  }
}
