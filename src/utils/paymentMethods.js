const VALID_PAYMENT_METHODS = {
  qris: {
    code: 'qris',
    label: 'QRIS (Semua E-Wallet & Mobile Banking)',
    shortLabel: 'QRIS',
    accountNumber: 'ID1020304050607',
    accountName: 'StudioSync Indonesia'
  },
  bca: {
    code: 'bca',
    label: 'Transfer Bank BCA',
    shortLabel: 'Bank BCA',
    accountNumber: '5420-8812-90',
    accountName: 'PT StudioSync Musik Indonesia'
  },
  mandiri: {
    code: 'mandiri',
    label: 'Transfer Bank Mandiri',
    shortLabel: 'Bank Mandiri',
    accountNumber: '1240-0098-4412-1',
    accountName: 'PT StudioSync Musik Indonesia'
  },
  bni: {
    code: 'bni',
    label: 'Transfer Bank BNI',
    shortLabel: 'Bank BNI',
    accountNumber: '0884-2219-55',
    accountName: 'PT StudioSync Musik Indonesia'
  },
  bri: {
    code: 'bri',
    label: 'Transfer Bank BRI',
    shortLabel: 'Bank BRI',
    accountNumber: '0341-0100-7721-503',
    accountName: 'PT StudioSync Musik Indonesia'
  }
};

function normalizePaymentMethod(method) {
  if (!method) return 'qris';
  const clean = String(method).trim().toLowerCase();
  return VALID_PAYMENT_METHODS[clean] ? clean : null;
}

module.exports = {
  VALID_PAYMENT_METHODS,
  normalizePaymentMethod
};
