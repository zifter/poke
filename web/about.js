// /about — прежний адрес страницы «О приложении» (ссылки из приложения, /shared, соцсетей): перенаправляет
// на лендинг языка /<код>/. Язык: ?lang=, иначе выбранный на лендинге (localStorage), иначе язык браузера.
// Остальные параметры (?ref=…) и #якорь сохраняются. Без JS — список языков в about.html.
import { LANGS, detectLang } from './langs.js';

const params = new URLSearchParams(location.search);
let saved = null;
try { saved = localStorage.getItem('lang'); } catch { /* приватный режим */ }
const pick = [params.get('lang'), saved].find(code => LANGS.includes(code)) || detectLang();
params.delete('lang');
const rest = params.toString();
location.replace(new URL('./' + pick + '/' + (rest ? '?' + rest : '') + location.hash, location.href));
