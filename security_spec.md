# Security Spec — Ashta Chamma Online Rooms

## Data Invariants
1. Room documents live at `/rooms/{roomId}` where `roomId` matches `^[A-Z0-9]{4,6}$` and equals `data.roomCode`.
2. Rooms store **zero PII** (no email, phone, address, or Google account data)—only short display nicknames (max 16 chars), token icons, seat assignments, and board state.
3. Collection scraping (`allow list` on `/rooms`) is strictly disabled (`false`). Clients must know the exact 4–6 character room code.
4. `roomCode`, `hostRef`, and `createdAt` are immutable after creation; `createdAt` and `updatedAt` must match `request.time`.
5. Once a room reaches `status == 'closed'`, no further updates are permitted (terminal state locking).
6. Guest commands live in `/rooms/{roomId}/actions/{actionId}` with strict allowlisted keys, bounded strings, enum validation, and `exists()` verification that the parent room exists and is not closed.
7. Ghost/shadow fields are rejected on every create and update via `keys().hasAll(...) && keys().hasOnly(...)` and `affectedKeys().hasOnly(...)`.
8. `seq` must be a non-negative number and must not decrease on updates.

## Dirty Dozen Adversarial Payloads
1. List all rooms (`list /rooms`) -> `PERMISSION_DENIED`.
2. Invalid room ID (`rooms/bad!id!longstring`) -> `PERMISSION_DENIED`.
3. Create room with shadow field (`isAdmin: true`) -> `PERMISSION_DENIED`.
4. Create room with mismatched `roomCode != roomId` -> `PERMISSION_DENIED`.
5. Create room with forged `createdAt` (client timestamp != `request.time`) -> `PERMISSION_DENIED`.
6. Create room with oversized `hostRef` (> 32 chars) -> `PERMISSION_DENIED`.
7. Update room attempting to change immutable `hostRef` -> `PERMISSION_DENIED`.
8. Update room after `status == 'closed'` -> `PERMISSION_DENIED`.
9. Update room with `status: 'hacked'` -> `PERMISSION_DENIED`.
10. Create room action on non-existent room -> `PERMISSION_DENIED`.
11. Create room action with `type: 'DELETE_ALL'` or extra ghost field -> `PERMISSION_DENIED`.
12. Create room action with oversized `name` (> 16 chars) or `coinId` (> 32 chars) -> `PERMISSION_DENIED`.
