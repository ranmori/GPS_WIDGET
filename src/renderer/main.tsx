import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
// Bundled locally: no network request for fonts.
import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import './styles.css';

const container = document.getElementById('root');
if (!container) throw new Error('root element missing');
createRoot(container).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
