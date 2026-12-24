import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import Mobile from './Mobile';
import './mobile.css';

const root = document.getElementById('root');
if (root) createRoot(root).render(<StrictMode><Mobile /></StrictMode>);
