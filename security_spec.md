# Security Specification — PalletGrid WMS

## 1. Data Invariants
1. **Verified Identity**: Only authenticated users with `request.auth.token.email_verified == true` can access or mutate operational data.
2. **PII Isolation**: User emails and personal profile records in `/users/{userId}` are strictly readable and writable only by the owner (`request.auth.uid == userId`) or a verified admin. Operational collections (`/pallets`, `/so_records`) never store email addresses.
3. **Referential Integrity**: No pallet state (`/pallets/{palletDocId}`) or Stock Opname log (`/so_records/{recordId}`) may be created unless its referenced `warehouseId` exists in `/warehouses/{warehouseId}`.
4. **Immutability**: `createdAt`, `ownerId`/`operatorUid`, `warehouseId`, and `palletNo` are immutable after creation; `createdAt` must equal `request.time` on creation and `updatedAt` must equal `request.time` on updates.
5. **Strict Key & Size Boundaries**: Every write validates exact required and allowed keys (`hasAll` + `hasOnly`), preventing shadow fields and oversized payload poisoning.

## 2. The "Dirty Dozen" Adversarial Payloads
1. Unauthenticated read/list on `/so_records` -> `PERMISSION_DENIED`
2. Unverified email token creating a warehouse -> `PERMISSION_DENIED`
3. Reading another user's `/users/{otherUid}` PII document -> `PERMISSION_DENIED`
4. Self-escalating `role` to `'admin'` on `/users/{uid}` -> `PERMISSION_DENIED`
5. Shadow field injection (`isAdmin: true`) in `/warehouses/{id}` -> `PERMISSION_DENIED`
6. Orphaned SO record referencing non-existent `warehouseId: "fake_wh"` -> `PERMISSION_DENIED`
7. Spoofed `operatorUid` belonging to another user on `/so_records` -> `PERMISSION_DENIED`
8. Client-forged `createdAt` timestamp not equal to `request.time` -> `PERMISSION_DENIED`
9. Oversized `itemName` (> 120 chars) on `/pallets/{id}` -> `PERMISSION_DENIED`
10. Invalid document ID containing path-injection characters -> `PERMISSION_DENIED`
11. Mutating `warehouseId` or `palletNo` during `/pallets` update -> `PERMISSION_DENIED`
12. Deleting another operator's SO record without admin privilege -> `PERMISSION_DENIED`
