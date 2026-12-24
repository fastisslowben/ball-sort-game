import './ui/styles.css';
import { App } from './ui/app';

const root = document.getElementById('app') as HTMLElement;
const app = new App(root);
(window as unknown as { __cbs: App }).__cbs = app;
window.addEventListener('error', (e) => app.errors.push(String(e.message)));
window.addEventListener('unhandledrejection', (e) => app.errors.push(String(e.reason)));
void app.boot();
