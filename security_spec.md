# Security Specification & Red Team Audit (`PHARMACY Management`)

## 1. Data Invariants & Master Source of Truth (Phase 2)

1. **Identity & Role Authority (`/users/{userId}`)**:
   - Every user profile document ID MUST strictly match `request.auth.uid` (`data.uid == userId == request.auth.uid` for self-service).
   - PII (`email`) is strictly isolated: `get` is restricted to `isOwner(userId) || isAdmin()`, and `list` is restricted to `isBootstrappedAdmin() || resource.data.uid == request.auth.uid`.
   - Self-registration (`SignUp.tsx`) MUST NOT self-assign `'admin'` or `'temporary'`; non-admin creators can only create `role == 'seller'`. Only `isAdmin()` can assign or mutate `role`.
2. **Inventory Integrity (`/medications/{medicationId}` & `/categories/{categoryId}`)**:
   - All medication documents MUST have a bounded `batches` list (`size() <= 50`) and non-negative numeric prices/stock.
   - Only `isAdmin()` can create, delete, or modify prices/metadata of medications and manage categories.
   - Staff (`isStaff()`) may ONLY update `['batches', 'stock', 'batchNumber', 'expiryDate', 'updatedAt']` on `/medications/{medicationId}` during FEFO checkout (with `stock >= 0` and `updatedAt == request.time`).
3. **Dispensing & Returns Atomicity (`/sales/{saleId}`, `/returns/{returnId}`)**:
   - A `/sales/{saleId}` record MUST reference an existing medication (`exists(/databases/$(database)/documents/medications/$(incoming().productId))`), enforce `sellerId == request.auth.uid` on creation, set `status == 'completed'`, `isDeleted == false`, and `timestamp == request.time`.
   - A `/returns/{returnId}` record can ONLY be created by `isAdmin()`, MUST verify `existsAfter(/databases/$(database)/documents/sales/$(incoming().saleId))` in the same atomic transaction, enforce `processedBy == request.auth.uid`, `timestamp == request.time`, and bounded `items` (`size() <= 50`). Returns are immutable audit records (`allow update, delete: if false;`).
   - Soft-deleted or fully returned sales reach a terminal state locked against further non-admin tampering.
4. **Financial Liabilities & Receivables (`/expenses/{expenseId}`, `/payables/{payableId}`, `/receivables/{receivableId}`)**:
   - Expenses require `userId == request.auth.uid` and `createdAt == request.time`; listing/reading/deleting expenses is restricted to the creator (`resource.data.userId == request.auth.uid`) or Admin.
   - Payables are Admin-only; once `status == 'Paid'`, non-admin modifications are blocked and `paidAt == request.time` is enforced when settling bills.
   - Receivables created at POS checkout require `sellerId == request.auth.uid`, bounded `paymentHistory` (`size() <= 100`), and `createdAt == request.time`; installment updates are Admin-only with `lastPaymentDate == request.time`.
5. **Immutable Audit Logs & Settings (`/activityLogs/{logId}`, `/settings/{settingId}`)**:
   - Activity logs MUST enforce `userId == request.auth.uid` and `timestamp == request.time` on creation and are permanently immutable (`allow update, delete: if false;`).
   - Settings (`settings/tax`) are readable via `get` by authenticated staff for POS VAT calculations and writable only by `isAdmin()`.

---

## 2. The "Dirty Dozen" Attack Payloads (Phase 0)

All 12 adversarial payloads below MUST evaluate to `PERMISSION_DENIED`:

1. **DD-01 (Privilege Escalation on Signup)**: Unprivileged user creates `/users/attacker_uid` with `role: "admin"`.
   ```json
   { "uid": "attacker_uid", "email": "attacker@example.com", "name": "Mallory", "role": "admin", "createdAt": "SERVER_TIME" }
   ```
2. **DD-02 (Admin Email Spoofing without `email_verified`)**: Token has `email: "maridebahiru93@gmail.com"` and `email_verified: false` writing to `/settings/tax`.
   ```json
   { "vatEnabled": false, "vatRate": 0, "incomeTaxRate": 0, "updatedAt": "SERVER_TIME" }
   ```
3. **DD-03 (PII Blanket Read)**: Seller `seller_1` performs `get` on `/users/other_user_uid` to scrape email PII.
   ```json
   { "targetPath": "/users/other_user_uid", "operation": "get", "actorUid": "seller_1" }
   ```
4. **DD-04 (Shadow / Ghost Field Injection)**: Admin creates `/categories/cat_1` with an extra unallowed field `isVerified: true`.
   ```json
   { "name": "Injectables", "createdAt": "SERVER_TIME", "isVerified": true }
   ```
5. **DD-05 (Path Variable ID Poisoning)**: Actor attempts `create` at `/medications/invalid$id!with*bad&chars` or a 200-char ID.
   ```json
   { "targetPath": "/medications/invalid$id!", "code": "MED-999", "name": "Test" }
   ```
6. **DD-06 (Client-Forged Timestamp)**: Seller creates `/activityLogs/log_1` with a backdated client timestamp (`2020-01-01T00:00:00Z`) instead of `request.time`.
   ```json
   { "action": "LOGIN", "details": "Backdated", "userId": "seller_1", "userName": "Seller", "timestamp": "2020-01-01T00:00:00Z", "date": "2020-01-01", "metadata": {} }
   ```
7. **DD-07 (Seller Price Tampering on Medication Update)**: Seller attempts to modify `sellingPrice` and `price` during POS stock deduction.
   ```json
   { "stock": 9, "batches": [], "sellingPrice": 0.01, "price": 0.01, "updatedAt": "SERVER_TIME" }
   ```
8. **DD-08 (Identity Spoofing on Sale Creation)**: `seller_1` creates `/sales/sale_1` claiming `sellerId: "seller_2"` to frame another dispenser.
   ```json
   { "productId": "med_1", "productName": "Amoxicillin", "category": "Antibiotics", "quantity": 1, "unitPrice": 50, "unitCost": 30, "subtotal": 50, "vatRate": 15, "vatAmount": 7.5, "totalPrice": 57.5, "adjustedTotal": 57.5, "returnedQty": 0, "refundAmount": 0, "status": "completed", "isDeleted": false, "paymentMethod": "Cash", "sentToCashRegister": true, "buyerName": "Walk-in", "customerPhone": "", "sellerId": "seller_2", "sellerName": "Victim", "batchNumber": "B1", "expiryDate": "2027-01-01", "date": "2026-12-01", "timestamp": "SERVER_TIME", "items": [{"productId": "med_1"}] }
   ```
9. **DD-09 (Orphaned Sale / Non-existent Medication)**: `seller_1` creates `/sales/sale_orphan` referencing non-existent `productId: "non_existent_med"`.
   ```json
   { "productId": "non_existent_med", "sellerId": "seller_1", "status": "completed", "isDeleted": false }
   ```
10. **DD-10 (Orphaned Return without Atomic Sale Update)**: Non-admin or orphan `/returns/ret_1` write referencing a non-existent `saleId` (or non-admin user).
    ```json
    { "saleId": "missing_sale", "items": [{"productId": "med_1"}], "quantities": {"med_1": 1}, "refundAmount": 50, "reason": "damaged", "reasonNote": "Broken", "restocked": false, "date": "2026-12-01", "timestamp": "SERVER_TIME", "processedBy": "seller_1", "processedByName": "Seller", "buyerName": "Walk-in", "sellerName": "Seller" }
    ```
11. **DD-11 (Unbounded / Poisoned Array on Medication Batches)**: Admin creates `/medications/med_big` with `batches` containing 51 items or `batches[0]` as a string `"poison"` instead of a map.
    ```json
    { "code": "M1", "name": "Drug", "drugName": "Drug", "category": "Tablets", "unit": "Tablet", "batches": ["poison"], "reorderLevel": 10, "prescriptionRequired": false, "purchasePrice": 10, "sellingPrice": 20, "price": 20, "stock": 10, "createdAt": "SERVER_TIME", "updatedAt": "SERVER_TIME" }
    ```
12. **DD-12 (Immutable Audit Log Tampering & Terminal State Override)**: Any user attempts `update` or `delete` on `/activityLogs/log_1` or a seller attempts to `update` `/sales/sale_1` after `status: "deleted"`.
    ```json
    { "targetPath": "/activityLogs/log_1", "operation": "update", "details": "Erased trace" }
    ```

---

## 3. Red Team Conflict Report (Phase 5)

| Collection | Identity Spoofing | State Shortcutting / Tampering | Resource Poisoning | Shadow Update | Email Spoofing | PII Blanket / Query Trust | Result |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `/users/{userId}` | Blocked (`data.uid == userId`; non-admin create locked to `role == 'seller'`) | Blocked (`role` update restricted to `isAdmin()`; `createdAt`/`uid` immutable) | Blocked (`isValidId(userId)`, `.size()` on `name`, `email`) | Blocked (`hasAll` + `hasOnly` + `affectedKeys().hasOnly()`) | Blocked (`email_verified == true` enforced) | Blocked (`get` owner/admin only; `list` bootstrapped admin or own `uid`) | PASS |
| `/medications/{medicationId}` | Blocked (price/meta edits Admin-only) | Blocked (`stock >= 0`, seller branch limited to `['batches', 'stock', 'batchNumber', 'expiryDate', 'updatedAt']`) | Blocked (`isValidId`, `.size()` on all strings, `batches.size() <= 50 && batches[0] is map`) | Blocked (`hasAll` + `hasOnly` + `affectedKeys().hasOnly()`) | Blocked (`isVerified()` enforced) | Non-PII inventory catalog; `list` enforces `isBootstrappedAdmin() \|\| (existing().stock is number && existing().stock >= 0)` without `get()`/`exists()` | PASS |
| `/categories/{categoryId}` | Blocked (`isAdmin()` writes only) | Blocked (`updatedAt == request.time`, `createdAt` immutable) | Blocked (`isValidId`, `name.size() <= 100`) | Blocked (`hasAll` + `hasOnly` + `affectedKeys().hasOnly()`) | Blocked (`isVerified()`) | Non-PII taxonomy; `list` validates `existing().name is string` | PASS |
| `/sales/{saleId}` | Blocked (`sellerId == request.auth.uid` on create, immutable on update) | Blocked (starts `completed` & `!isDeleted`; terminal lock when `existing().isDeleted \|\| existing().status in ['fully_returned', 'deleted']`; returns/soft-delete Admin-only) | Blocked (`isValidId`, `.size()` on all strings, `items.size() <= 50 && items[0] is map`) | Blocked (`hasAll` + `hasOnly` + action `affectedKeys().hasOnly()`) | Blocked (`isVerified()`) | Blocked (`get` restricted to `sellerId == uid \|\| isAdmin()`; `list` restricted to `isBootstrappedAdmin() \|\| existing().sellerId == request.auth.uid`) | PASS |
| `/returns/{returnId}` | Blocked (`processedBy == request.auth.uid`, Admin-only) | Blocked (immutable audit record; `existsAfter` verifies atomic `/sales/{saleId}` update) | Blocked (`isValidId`, `.size()` on strings, `items.size() <= 50`) | Blocked (`hasAll` + `hasOnly`; `update, delete: if false`) | Blocked (`isVerified()`) | Blocked (`get` Admin-only; `list` restricted to `isBootstrappedAdmin() \|\| existing().processedBy == request.auth.uid`) | PASS |
| `/expenses/{expenseId}` | Blocked (`userId == request.auth.uid` on create) | Blocked (`createdAt == request.time`, immutable after creation except Admin delete) | Blocked (`isValidId`, `.size()` on description/category/date/createdBy) | Blocked (`hasAll` + `hasOnly`) | Blocked (`isVerified()`) | Blocked (`get`/`delete` owner or Admin; `list` `isBootstrappedAdmin() \|\| existing().userId == request.auth.uid`) | PASS |
| `/payables/{payableId}` | Blocked (`isAdmin()` only) | Blocked (terminal lock once `existing().status == 'Paid'`; `paidAt == request.time`) | Blocked (`isValidId`, `.size()` on supplier/invoice/productName) | Blocked (`hasAll` + `hasOnly` + `affectedKeys().hasOnly()`) | Blocked (`isVerified()`) | Blocked (`list` `isBootstrappedAdmin()`; `get` `isAdmin()`) | PASS |
| `/receivables/{receivableId}` | Blocked (`sellerId == request.auth.uid` on create) | Blocked (terminal lock once `existing().status == 'Paid'`; `lastPaymentDate == request.time`) | Blocked (`isValidId`, `.size()` on strings, `paymentHistory.size() <= 100`) | Blocked (`hasAll` + `hasOnly` + `affectedKeys().hasOnly()`) | Blocked (`isVerified()`) | Blocked (`get` owner/Admin; `list` `isBootstrappedAdmin() \|\| existing().sellerId == request.auth.uid`) | PASS |
| `/activityLogs/{logId}` | Blocked (`userId == request.auth.uid` on create) | Blocked (immutable: `allow update, delete: if false;`, `timestamp == request.time`) | Blocked (`isValidId`, `.size()` on action/details/userName/date) | Blocked (`hasAll` + `hasOnly`) | Blocked (`isVerified()`) | Blocked (`get` owner/Admin; `list` `isBootstrappedAdmin() \|\| existing().userId == request.auth.uid`) | PASS |
| `/settings/{settingId}` | Blocked (`isAdmin()` writes only) | Blocked (`updatedAt == request.time`) | Blocked (`isValidId(settingId)`) | Blocked (`hasAll` + `hasOnly`) | Blocked (`isVerified()`) | Blocked (`get` `isSignedIn()`; `list` `isBootstrappedAdmin()`) | PASS |
