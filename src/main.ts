import './style.css';
import { App, optionsFromURL } from './App';
import { Shell } from './product/Shell';
import { detectLang, setLang, t } from './product/i18n';
import { readParams } from './product/params';

declare global {
  interface Window {
    __app?: App;
    __shell?: Shell;
  }
}

const root = document.getElementById('app')!;
const params = readParams();
setLang(detectLang(params.lang));
const cover = new URLSearchParams(location.search).has('cover');

function webglAvailable(): boolean {
  try {
    const c = document.createElement('canvas');
    return !!c.getContext('webgl2');
  } catch {
    return false;
  }
}

function fatal(message: string) {
  const box = document.createElement('div');
  box.className = 'fatal';
  const p = document.createElement('p');
  p.textContent = message;
  box.append(p);
  root.append(box);
  document.getElementById('boot')?.remove();
}

let app: App | null = null;
let shell: Shell | null = null;
if (!webglAvailable()) {
  fatal(t('err.webgl'));
} else {
  try {
    app = new App(root, { ...optionsFromURL(), theme: params.theme });
    shell = new Shell(root, app, params, cover);
    app.start();
    window.__app = app; // exposed for debugging & e2e tests
    window.__shell = shell;
    requestAnimationFrame(() => document.getElementById('boot')?.classList.add('done'));
    setTimeout(() => document.getElementById('boot')?.remove(), 1200);
  } catch (err) {
    console.error('[main] start failed', err);
    fatal(t('err.webgl'));
  }
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    shell?.dispose();
    app?.dispose();
    root.innerHTML = '';
  });
}
