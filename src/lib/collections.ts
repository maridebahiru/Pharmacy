export const COLLECTIONS = {
  USERS: 'users',
  USER_INVITES: 'userInvites',
  MEDICATIONS: 'medications',
  CATEGORIES: 'categories',
  SALES: 'sales',
  RETURNS: 'returns',
  EXPENSES: 'expenses',
  PAYABLES: 'payables',
  RECEIVABLES: 'receivables',
  ACTIVITY_LOGS: 'activityLogs',
  SETTINGS: 'settings',
} as const;

export const STORAGE_KEYS = {
  SIDEBAR_COLLAPSED: 'pharmacy_sidebar_collapsed',
  USER_PROFILE: 'pharmacy_user_profile',
  DARK_MODE: 'pharmacy_dark_mode',
  CURRENCY: 'pharmacy_currency',
  LANGUAGE: 'pharmacy_language',
  AUTO_BACKUP_CONFIG: 'pharmacy_auto_backup_config',
  TAX_SETTINGS: 'pharmacy_tax_settings',
} as const;

export function getInviteDocId(email: string): string {
  return email
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '_')
    .slice(0, 128);
}
