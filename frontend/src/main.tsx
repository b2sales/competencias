import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import { loadConfig } from './config';
import './index.css';

async function bootstrap() {
  const root = ReactDOM.createRoot(document.getElementById('root')!);
  try {
    await loadConfig();
    root.render(
      <React.StrictMode>
        <BrowserRouter>
          <App />
        </BrowserRouter>
      </React.StrictMode>,
    );
  } catch (error) {
    root.render(
      <div className="p-8 text-rose-700">
        No se pudo iniciar la aplicación: {error instanceof Error ? error.message : 'error desconocido'}
      </div>,
    );
  }
}

bootstrap();
