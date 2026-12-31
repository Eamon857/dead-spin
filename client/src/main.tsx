import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/theme.css';
import './styles/lobby.css';
import './styles/cards.css';
import './styles/revolver.css';
import './styles/table.css';
import './styles/market.css';
import './styles/settlement.css';
import { App } from './App.js';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
