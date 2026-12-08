import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';

// The chat SDK bundles the Monaco code viewer; it only needs a worker for language services, which
// Curefund does not use. A no-op worker keeps Monaco quiet instead of failing to load its own.
(self as any).MonacoEnvironment = {
  getWorker: () => new Worker(URL.createObjectURL(new Blob(['self.onmessage = () => {};'], { type: 'text/javascript' }))),
};
import App from './App';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
