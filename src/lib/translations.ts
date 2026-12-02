export type Language = 'en' | 'am';

export const translations: Record<Language, Record<string, string>> = {
  en: {
    appTitle: 'PHARMACY',
    dashboard: 'Dashboard',
    products: 'Medications',
    sales: 'Dispensing POS',
    accounting: 'Accounting',
    reports: 'Reports',
    returns: 'Returns & Refunds',
    users: 'Staff & Users',
    settings: 'Settings',
    logout: 'Sign Out',
    language: 'Language',
  },
  am: {
    appTitle: 'ፋርማሲ',
    dashboard: 'ዳሽቦርድ',
    products: 'መድኃኒቶች',
    sales: 'መድኃኒት መሸጫ (POS)',
    accounting: 'ሂሳብ አያያዝ',
    reports: 'ሪፖርቶች',
    returns: 'ተመላሽ እና ገንዘብ',
    users: 'ሰራተኞች',
    settings: 'ቅንብሮች',
    logout: 'ውጣ',
    language: 'ቋንቋ',
  },
};
