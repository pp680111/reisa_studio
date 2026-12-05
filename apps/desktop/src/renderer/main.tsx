import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@reisa/ui/styles.css';
import { DesktopPetIcon } from './desktop-pet/DesktopPetIcon';
import { DesktopPopoverShell } from './desktop-pet/DesktopPopoverShell';
import { AppShell } from './shell/AppShell';

const view = new URLSearchParams(window.location.search).get('view');

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {view === 'pet' ? (
      <DesktopPetIcon />
    ) : view === 'popover' ? (
      <DesktopPopoverShell />
    ) : (
      <AppShell />
    )}
  </StrictMode>,
);
