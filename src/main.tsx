import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/atkinson-hyperlegible/400.css';
import '@fontsource/atkinson-hyperlegible/700.css';
import '@fontsource/literata/400.css';
import '@fontsource/literata/500.css';
import './styles.css';
import App from './App';
import { requestPersistentStorage } from './db/db';

// Pede ao Android para não apagar os dados do app quando faltar espaço.
requestPersistentStorage();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
