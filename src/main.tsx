import './ui/design.ts'; // first: sets design and mode before anything paints
import './ui/theme.css';
import './ui/app.css';
import './ui/designs.css'; // after app.css, which it overrides
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';

createRoot(document.getElementById('root')!).render(<App />);
