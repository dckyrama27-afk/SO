// Security rules verification specification for PalletGrid WMS
// Covers the Dirty Dozen adversarial payloads against firestore.rules
export const dirtyDozenPayloads = [
  { name: 'Unauthenticated SO list', collection: 'so_records', auth: null, expected: 'PERMISSION_DENIED' },
  { name: 'Unverified email warehouse create', collection: 'warehouses', auth: { uid: 'u1', email_verified: false }, expected: 'PERMISSION_DENIED' },
  { name: 'Cross-user PII read', path: 'users/other_uid', auth: { uid: 'u1', email_verified: true }, expected: 'PERMISSION_DENIED' },
  { name: 'Self role escalation', path: 'users/u1', payload: { role: 'admin' }, expected: 'PERMISSION_DENIED' },
  { name: 'Shadow field injection on warehouse', path: 'warehouses/wh1', payload: { isAdmin: true }, expected: 'PERMISSION_DENIED' },
  { name: 'Orphaned SO record with fake warehouseId', path: 'so_records/rec1', payload: { warehouseId: 'nonexistent' }, expected: 'PERMISSION_DENIED' },
  { name: 'Spoofed operatorUid on SO record', path: 'so_records/rec1', payload: { operatorUid: 'other_uid' }, expected: 'PERMISSION_DENIED' },
  { name: 'Client-forged createdAt timestamp', path: 'so_records/rec1', payload: { createdAt: '2020-01-01T00:00:00Z' }, expected: 'PERMISSION_DENIED' },
  { name: 'Oversized itemName (>120 chars)', path: 'pallets/p1', payload: { itemName: 'X'.repeat(121) }, expected: 'PERMISSION_DENIED' },
  { name: 'Path injection document ID', path: 'pallets/bad$id!', expected: 'PERMISSION_DENIED' },
  { name: 'Immutable warehouseId mutation on pallet', path: 'pallets/p1', payload: { warehouseId: 'wh2' }, expected: 'PERMISSION_DENIED' },
  { name: 'Unauthorized SO record deletion', path: 'so_records/rec_other', auth: { uid: 'u1', email_verified: true }, expected: 'PERMISSION_DENIED' }
];
