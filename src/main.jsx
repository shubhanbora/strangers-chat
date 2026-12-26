import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './styles.css';

// Same build serves both sites:
//  - yourdomain.com / omegle-1e1db.web.app  -> main app
//  - admin.yourdomain.com (any host starting with "admin.") -> admin panel only
//  - /admin path also opens the admin panel (works before subdomain setup)
const adminOnly = location.hostname.startsWith('admin.') || location.pathname.startsWith('/admin');
createRoot(document.getElementById('root')).render(
  <React.StrictMode><App adminOnly={adminOnly} /></React.StrictMode>
);
