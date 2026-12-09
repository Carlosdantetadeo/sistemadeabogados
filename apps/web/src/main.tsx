import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import {BrowserRouter} from 'react-router-dom';
import '@fontsource/dm-sans/400.css';
import '@fontsource/dm-sans/500.css';
import '@fontsource/dm-sans/600.css';
import '@fontsource/dm-sans/700.css';
import '@fontsource/playfair-display/600.css';
import '@fontsource/playfair-display/700.css';
import './styles/base.css';
import './styles/app.css';
import {App} from './App';
import {SessionProvider} from './auth/session';
import {ToastProvider} from './ui';

createRoot(document.getElementById('root')!).render(<StrictMode>
  <BrowserRouter>
    <SessionProvider><ToastProvider><App /></ToastProvider></SessionProvider>
  </BrowserRouter>
</StrictMode>);
