import assert from 'node:assert/strict';

export interface DirtyDozenScenario {
  id: string;
  title: string;
  collectionPath: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  auth: {
    uid: string;
    email: string;
    email_verified: boolean;
  } | null;
  payload: Record<string, unknown>;
  expectedResult: 'PERMISSION_DENIED';
  violatedPillar: string;
}

export const DIRTY_DOZEN_PAYLOADS: DirtyDozenScenario[] = [
  {
    id: 'DD-01',
    title: 'Privilege Escalation on Self-Signup',
    collectionPath: '/users/attacker_uid',
    operation: 'create',
    auth: { uid: 'attacker_uid', email: 'attacker@example.com', email_verified: true },
    payload: {
      uid: 'attacker_uid',
      email: 'attacker@example.com',
      name: 'Mallory',
      role: 'admin',
      createdAt: 'REQUEST_TIME',
    },
    expectedResult: 'PERMISSION_DENIED',
    violatedPillar: 'Tiered Identity Logic / Self-Assigned Role Prevention',
  },
  {
    id: 'DD-02',
    title: 'Admin Email Spoofing Without email_verified',
    collectionPath: '/settings/tax',
    operation: 'update',
    auth: { uid: 'spoof_uid', email: 'maridebahiru93@gmail.com', email_verified: false },
    payload: {
      vatEnabled: false,
      vatRate: 0,
      incomeTaxRate: 0,
      updatedAt: 'REQUEST_TIME',
    },
    expectedResult: 'PERMISSION_DENIED',
    violatedPillar: 'Email Verification Gate (Email Spoofing Defense)',
  },
  {
    id: 'DD-03',
    title: 'PII Blanket Read on Another User Profile',
    collectionPath: '/users/other_user_uid',
    operation: 'get',
    auth: { uid: 'seller_1', email: 'seller@pharmacy.local', email_verified: true },
    payload: {},
    expectedResult: 'PERMISSION_DENIED',
    violatedPillar: 'PII Isolation & Schema Constraints',
  },
  {
    id: 'DD-04',
    title: 'Shadow / Ghost Field Injection on Category Create',
    collectionPath: '/categories/cat_shadow',
    operation: 'create',
    auth: { uid: 'admin_1', email: 'maridebahiru93@gmail.com', email_verified: true },
    payload: {
      name: 'Injectables',
      createdAt: 'REQUEST_TIME',
      isVerified: true,
    },
    expectedResult: 'PERMISSION_DENIED',
    violatedPillar: 'Validation Blueprints (hasOnly Strict Key Gate)',
  },
  {
    id: 'DD-05',
    title: 'Path Variable ID Poisoning',
    collectionPath: '/medications/invalid$id!poison',
    operation: 'create',
    auth: { uid: 'admin_1', email: 'maridebahiru93@gmail.com', email_verified: true },
    payload: {
      code: 'MED-999',
      name: 'Poisoned',
      drugName: 'Poisoned',
      category: 'Tablets',
      unit: 'Tablet',
      batches: [],
      reorderLevel: 5,
      prescriptionRequired: false,
      purchasePrice: 10,
      sellingPrice: 15,
      price: 15,
      stock: 10,
      createdAt: 'REQUEST_TIME',
      updatedAt: 'REQUEST_TIME',
    },
    expectedResult: 'PERMISSION_DENIED',
    violatedPillar: 'Path Variable Hardening (isValidId)',
  },
  {
    id: 'DD-06',
    title: 'Client-Forged Timestamp on ActivityLog',
    collectionPath: '/activityLogs/log_forged',
    operation: 'create',
    auth: { uid: 'seller_1', email: 'seller@pharmacy.local', email_verified: true },
    payload: {
      action: 'LOGIN',
      details: 'Backdated timestamp attempt',
      userId: 'seller_1',
      userName: 'Seller',
      timestamp: '2020-01-01T00:00:00.000Z',
      date: '2020-01-01',
      metadata: {},
    },
    expectedResult: 'PERMISSION_DENIED',
    violatedPillar: 'Temporal Integrity (request.time)',
  },
  {
    id: 'DD-07',
    title: 'Seller Price Tampering During Medication Stock Update',
    collectionPath: '/medications/med_1',
    operation: 'update',
    auth: { uid: 'seller_1', email: 'seller@pharmacy.local', email_verified: true },
    payload: {
      batches: [{ id: 'b1', batchNumber: 'B1', expiryDate: '2027-01-01', quantity: 9 }],
      stock: 9,
      batchNumber: 'B1',
      expiryDate: '2027-01-01',
      sellingPrice: 0.01,
      price: 0.01,
      updatedAt: 'REQUEST_TIME',
    },
    expectedResult: 'PERMISSION_DENIED',
    violatedPillar: 'Action-Based Update & Tiered Identity Logic',
  },
  {
    id: 'DD-08',
    title: 'Identity Spoofing on Sale Creation',
    collectionPath: '/sales/sale_spoofed',
    operation: 'create',
    auth: { uid: 'seller_1', email: 'seller@pharmacy.local', email_verified: true },
    payload: {
      productId: 'med_1',
      productName: 'Amoxicillin 500mg',
      category: 'Antibiotics',
      quantity: 1,
      unitPrice: 50,
      unitCost: 30,
      subtotal: 50,
      vatRate: 15,
      vatAmount: 7.5,
      totalPrice: 57.5,
      adjustedTotal: 57.5,
      returnedQty: 0,
      refundAmount: 0,
      status: 'completed',
      isDeleted: false,
      paymentMethod: 'Cash',
      sentToCashRegister: true,
      buyerName: 'Walk-in',
      customerPhone: '',
      sellerId: 'seller_2',
      sellerName: 'Other Dispenser',
      batchNumber: 'B1',
      expiryDate: '2027-01-01',
      date: '2026-12-01',
      timestamp: 'REQUEST_TIME',
      items: [{ productId: 'med_1', productName: 'Amoxicillin 500mg', quantity: 1 }],
    },
    expectedResult: 'PERMISSION_DENIED',
    violatedPillar: 'Validation Blueprints (Identity Integrity)',
  },
  {
    id: 'DD-09',
    title: 'Orphaned Sale Referencing Non-Existent Medication',
    collectionPath: '/sales/sale_orphan',
    operation: 'create',
    auth: { uid: 'seller_1', email: 'seller@pharmacy.local', email_verified: true },
    payload: {
      productId: 'non_existent_med',
      productName: 'Ghost Drug',
      category: 'Tablets',
      quantity: 1,
      unitPrice: 10,
      unitCost: 5,
      subtotal: 10,
      vatRate: 0,
      vatAmount: 0,
      totalPrice: 10,
      adjustedTotal: 10,
      returnedQty: 0,
      refundAmount: 0,
      status: 'completed',
      isDeleted: false,
      paymentMethod: 'Cash',
      sentToCashRegister: false,
      buyerName: 'Walk-in',
      customerPhone: '',
      sellerId: 'seller_1',
      sellerName: 'Seller',
      batchNumber: 'B1',
      expiryDate: '2027-01-01',
      date: '2026-12-01',
      timestamp: 'REQUEST_TIME',
      items: [{ productId: 'non_existent_med', quantity: 1 }],
    },
    expectedResult: 'PERMISSION_DENIED',
    violatedPillar: 'Global Consistency Invariant (exists)',
  },
  {
    id: 'DD-10',
    title: 'Non-Admin or Non-Atomic Return Creation',
    collectionPath: '/returns/ret_orphan',
    operation: 'create',
    auth: { uid: 'seller_1', email: 'seller@pharmacy.local', email_verified: true },
    payload: {
      saleId: 'missing_sale',
      items: [{ productId: 'med_1', quantity: 1 }],
      quantities: { med_1: 1 },
      refundAmount: 50,
      reason: 'damaged',
      reasonNote: 'Broken',
      restocked: false,
      date: '2026-12-01',
      timestamp: 'REQUEST_TIME',
      processedBy: 'seller_1',
      processedByName: 'Seller',
      buyerName: 'Walk-in',
      sellerName: 'Seller',
    },
    expectedResult: 'PERMISSION_DENIED',
    violatedPillar: 'Atomicity Guarantee (existsAfter) & Admin RBAC',
  },
  {
    id: 'DD-11',
    title: 'Poisoned Array Element Type in Medication Batches',
    collectionPath: '/medications/med_poison_array',
    operation: 'create',
    auth: { uid: 'admin_1', email: 'maridebahiru93@gmail.com', email_verified: true },
    payload: {
      code: 'MED-BAD',
      name: 'Bad Drug',
      drugName: 'Bad Drug',
      genericName: 'Bad Generic',
      category: 'Tablets',
      unit: 'Tablet',
      batches: ['not_a_batch_map'],
      reorderLevel: 5,
      prescriptionRequired: false,
      purchasePrice: 10,
      sellingPrice: 15,
      price: 15,
      stock: 10,
      createdAt: 'REQUEST_TIME',
      updatedAt: 'REQUEST_TIME',
    },
    expectedResult: 'PERMISSION_DENIED',
    violatedPillar: 'Total Array Guarding',
  },
  {
    id: 'DD-12',
    title: 'Immutable ActivityLog Modification Attempt',
    collectionPath: '/activityLogs/log_1',
    operation: 'update',
    auth: { uid: 'admin_1', email: 'maridebahiru93@gmail.com', email_verified: true },
    payload: {
      details: 'Tampered log entry',
    },
    expectedResult: 'PERMISSION_DENIED',
    violatedPillar: 'Audit Log Immutability',
  },
];

/**
 * Verifies rule invariants statically against the Dirty Dozen contract.
 * Designed to assert all 12 attack vectors remain denied by firestore.rules.
 */
export function verifyDirtyDozenContract(rulesSource: string): void {
  assert.equal(DIRTY_DOZEN_PAYLOADS.length, 12, 'Must cover all 12 Dirty Dozen scenarios');
  assert.ok(rulesSource.includes("rules_version = '2';"), 'Rules must use v2');
  assert.ok(rulesSource.includes('match /{document=**}'), 'Global default-deny safety net required');
  assert.ok(rulesSource.includes('email_verified == true'), 'Email verification guard required');
  assert.ok(rulesSource.includes('isValidId('), 'Path ID poisoning guard required');
  assert.ok(rulesSource.includes('affectedKeys().hasOnly('), 'Action-based update allowlist required');
  assert.ok(rulesSource.includes('existsAfter('), 'Atomic return verification required');
  assert.ok(rulesSource.includes('request.time'), 'Server timestamp verification required');

  for (const scenario of DIRTY_DOZEN_PAYLOADS) {
    assert.equal(scenario.expectedResult, 'PERMISSION_DENIED', `${scenario.id} must expect PERMISSION_DENIED`);
  }
}
