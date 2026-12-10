import '../../styles/theme.css';
import '../../styles/global.css';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { PortableApp } from './PortableApp';
import { startScreen } from './portableScreen';
import type { Archive } from './portableModel';

const root = document.getElementById('root')!;
const backup = document.getElementById('backup');
if (backup) {
  const data = JSON.parse(backup.textContent) as Archive;
  backup.remove();
  createRoot(root).render(<MemoryRouter><PortableApp data={data} /></MemoryRouter>);
} else startScreen(root);
