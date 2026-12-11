// /about — the old address of the "About" page (links from the app, /shared, social networks): redirects
// to the language landing page /<code>/. The language: ?lang=, otherwise the one chosen on a landing page (localStorage), otherwise the browser language.
// Other parameters (?ref=…) and the #anchor are kept. Without JS — the list of languages in about.html.
import { LANGS, detectLang } from './langs.js';

const params = new URLSearchParams(location.search);
let saved = null;
try { saved = localStorage.getItem('lang'); } catch { /* private mode */ }
const pick = [params.get('lang'), saved].find(code => LANGS.includes(code)) || detectLang();
params.delete('lang');
const rest = params.toString();
location.replace(new URL('./' + pick + '/' + (rest ? '?' + rest : '') + location.hash, location.href));
