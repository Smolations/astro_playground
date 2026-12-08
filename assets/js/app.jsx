import 'semantic-ui-css/semantic.min.css';
import '../scss/app.scss';

import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';

import AppRoutes from './routes';
import { load as loadPreferences } from './lib/preferences';

// Fetch the saved settings (#30). Non-blocking: views start from the cached
// copy and pick up the server's values when they arrive.
loadPreferences();

const container = document.getElementById('react-app');
const root = createRoot(container);

root.render(
  <BrowserRouter>
    <AppRoutes />
  </BrowserRouter>
);
