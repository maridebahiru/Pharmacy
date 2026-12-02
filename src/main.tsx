import { createRoot } from 'react-dom/client'
import App from './App.tsx'
import './index.css'

if (typeof window !== 'undefined' && window.location.pathname !== '/' && !window.location.hash) {
  const targetHash = `#${window.location.pathname}${window.location.search}`;
  window.history.replaceState(null, '', `/${targetHash}`);
}

createRoot(document.getElementById("root")!).render(<App />);
