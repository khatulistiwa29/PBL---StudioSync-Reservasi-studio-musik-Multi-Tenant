const path = require('path');
const express = require('express');
const cors = require('cors');

const authRoutes = require('./routes/authRoutes');
const publicRoutes = require('./routes/publicRoutes');
const tenantRoutes = require('./routes/tenantRoutes');
const bookingRoutes = require('./routes/bookingRoutes');
const adminStudioRoutes = require('./routes/adminStudioRoutes');
const superAdminRoutes = require('./routes/superAdminRoutes');

const app = express();
const FRONTEND_DIR = path.resolve(__dirname, '../../frontend');

app.use(cors());
app.use(express.json({ limit: '1mb' }));

// API Routes
app.use('/api/auth', authRoutes);
app.use('/api/public', publicRoutes);
app.use('/api/tenants', tenantRoutes);
app.use('/api', bookingRoutes);
app.use('/api/admin/studio', adminStudioRoutes);
app.use('/api/admin/super', superAdminRoutes);

// Static assets (css, js, etc.)
app.use(express.static(FRONTEND_DIR, { index: false }));

// Clean Page Routes + Subdomain (*.studiosync.local) Tenant Routing
app.get('/', (req, res) => {
  const host = (req.hostname || '').toLowerCase();
  if (host.endsWith('.studiosync.local') && !host.startsWith('www.')) {
    return res.sendFile(path.join(FRONTEND_DIR, 'studio.html'));
  }
  return res.sendFile(path.join(FRONTEND_DIR, 'index.html'));
});

app.get('/s/:slug', (req, res) => {
  res.sendFile(path.join(FRONTEND_DIR, 'studio.html'));
});

app.get('/auth', (req, res) => {
  res.sendFile(path.join(FRONTEND_DIR, 'auth.html'));
});

app.get('/my-bookings', (req, res) => {
  res.sendFile(path.join(FRONTEND_DIR, 'my-bookings.html'));
});

app.get('/admin/studio', (req, res) => {
  res.sendFile(path.join(FRONTEND_DIR, 'admin-studio.html'));
});

app.get('/admin/super', (req, res) => {
  res.sendFile(path.join(FRONTEND_DIR, 'super-admin.html'));
});

// API 404 fallback
app.use('/api', (req, res) => {
  res.status(404).json({ message: 'Endpoint API tidak ditemukan.' });
});

// Global Error Handler
app.use((err, req, res, next) => {
  console.error('[StudioSync Error]', err);
  const status = err.status || 500;
  res.status(status).json({
    message: status === 500 ? 'Terjadi kesalahan pada server.' : err.message
  });
});

module.exports = app;
