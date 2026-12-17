ObjC.import('Foundation');
ObjC.import('AppKit');

const ENV = ObjC.deepUnwrap($.NSProcessInfo.processInfo.environment);
const HOME = ENV.HOME;
const CACHE_DIR = conf('alfred_workflow_cache', `${HOME}/Library/Caches/1PassPaster`);
const DATA_DIR = conf('alfred_workflow_data', `${HOME}/Library/Application Support/1PassPaster`);
const ITEMS_FILE = `${CACHE_DIR}/items.json`;
const RECENT_FILE = `${DATA_DIR}/recent.json`;
const CORE_ICONS = '/System/Library/CoreServices/CoreTypes.bundle/Contents/Resources/';
const ALFRED_ID = 'com.runningwithcrayons.Alfred';
const STRING_TYPE = 'public.utf8-plain-text';
const MARKER_TYPES = ['org.nspasteboard.ConcealedType', 'org.nspasteboard.TransientType'];
const LINK_BASE = 'https://start.1password.com/open/i';
const TAB = {tab: true};
const MAX_RESULTS = 50;
const MAX_RECENT = 10;
const CHOICE_WAIT = 60;
const HUD_TEXT_WIDTH = 440;
const STATUS_WINDOW_LEVEL = 25;
const FOCUS_TRIES = 40;
const RELEASE_TRIES = 150;
const MODIFIER_KEYS = 0x9e0000; // ⇧ ⌃ ⌥ ⌘ fn
// 1Password holds the keyboard for 0.12 s after the approval; a window opened in that time could lose it.
const PROMPT_CLOSES = 0.2;
const TYPING_PAUSE = 0.4;
// Longer, because Touch ID closes the search: what is typed after that goes to the app in front.
const PROMPT_PAUSE = 1;
const UPDATE_WAIT = 10;
// additional_information is the username for these categories; for notes it can be note text.
const INFO_CATEGORIES = ['LOGIN', 'SERVER', 'DATABASE', 'EMAIL_ACCOUNT', 'API_CREDENTIAL'];
const PURPOSE_LABELS = {USERNAME: 'ユーザー名', PASSWORD: 'パスワード', NOTES: 'メモ'};
const SPEC_LABELS = {password: 'パスワード', username: 'ユーザー名', otp: 'ワンタイムパスワード', link: 'プライベートリンク'};
const VERBS = {paste: '貼り付け', copy: 'コピー', type: 'キー入力', combo: 'パスワードとして使用', 'combo-type': 'パスワードとして使用'};
const DONE = {paste: '貼り付けました', combo: '貼り付けました', type: 'キー入力しました', 'combo-type': 'キー入力しました'};
const TYPE_LABELS = {
  CONCEALED: '秘匿フィールド', OTP: 'ワンタイムパスワード', STRING: 'テキスト', EMAIL: 'メール',
  URL: 'URL', PHONE: '電話番号', DATE: '日付', MONTH_YEAR: '年月', MENU: '選択肢', SSHKEY: 'SSH 鍵',
  CREDIT_CARD_NUMBER: 'カード番号', CREDIT_CARD_TYPE: 'カード種別',
};
const fm = $.NSFileManager.defaultManager;

class UserError extends Error {}

function run(argv) {
  const [cmd, arg] = argv;
  try {
    switch (cmd) {
      case 'search': return search(arg || '');
      case 'fields': return fields(conf('pp_ref', ''));
      case 'action': return action(arg || '');
      case 'authorize': return authorize();
      case 'refresh': return refresh(arg || '');
      case 'clear': return clearLater(argv[1], argv[2]);
      case 'done': return showDone(argv[1] || '', argv[2] || '', argv[3] || '', Number(argv[4]) || 0);
      case 'choices': return choices(conf('pp_choose', ''));
      case 'pick': return pickChoice(arg || '');
      default: return `unknown command: ${cmd}`;
    }
  } catch (e) {
    const message = e instanceof UserError ? e.message : `1PassPaster: ${e.message}`;
    if (!['search', 'fields', 'choices'].includes(cmd)) return message;
    return alfred([{title: message, subtitle: 'Alfred のワークフローデバッガで詳細を確認できます', valid: false,
      icon: {path: CORE_ICONS + 'AlertStopIcon.icns'}}]);
  }
}

function conf(name, fallback) {
  const v = ENV[name];
  return v === undefined || v === '' ? fallback : v;
}

function confNumber(name, fallback) {
  const n = Number(conf(name, ''));
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function clearSeconds() { return confNumber('clear_seconds', 30); }
function restoreDelay() { return confNumber('restore_delay', 0.5); }

function hudSeconds() {
  const n = Number(conf('hud_seconds', '1.5'));
  return Number.isFinite(n) && n >= 0 ? n : 1.5;
}

// ---- 1Password CLI ----

function opPath() {
  const configured = conf('op_path', '');
  const candidates = configured ? [configured] : ['/opt/homebrew/bin/op', '/usr/local/bin/op'];
  const found = candidates.find(p => fm.isExecutableFileAtPath($(p)));
  if (!found) throw new UserError('op コマンドが見つかりません（brew install 1password-cli）');
  return found;
}

function startOp(args, out, err) {
  const task = $.NSTask.alloc.init;
  task.setExecutableURL($.NSURL.fileURLWithPath($(opPath())));
  task.setArguments($(args));
  task.setStandardInput($.NSFileHandle.fileHandleWithNullDevice);
  task.setStandardOutput(out);
  task.setStandardError(err);
  if (!task.launchAndReturnError(null)) throw new UserError('op を起動できませんでした');
  return task;
}

function op(args, raw, meanwhile) {
  const out = $.NSPipe.pipe;
  const err = $.NSPipe.pipe;
  const task = startOp(raw ? args : args.concat(['--format', 'json']), out, err);
  if (meanwhile) {
    try { meanwhile(); } catch (e) {}
  }
  const stdout = out.fileHandleForReading.readDataToEndOfFile;
  const stderr = err.fileHandleForReading.readDataToEndOfFile;
  task.waitUntilExit;
  if (Number(task.terminationStatus) !== 0) throw new UserError(opError(utf8(stderr)));
  const text = utf8(stdout);
  return raw ? text.trim() : JSON.parse(text);
}

function utf8(data) {
  return $.NSString.alloc.initWithDataEncoding(data, $.NSUTF8StringEncoding).js || '';
}

function opError(stderr) {
  const lines = stderr.split('\n')
    .map(l => l.replace(/^\[ERROR\]\s+\S+\s+\S+\s+/, '').trim())
    .filter(Boolean);
  return `1Password: ${lines.pop() || 'op がエラーで終了しました'}`;
}

function getItem(ref, reveal, meanwhile) {
  const [account, vault, id] = splitRef(ref);
  return op(['item', 'get', id, '--vault', vault, '--account', account].concat(reveal ? ['--reveal'] : []), false, meanwhile);
}

function splitRef(ref) {
  const parts = String(ref || '').split(':');
  if (parts.length !== 3 || parts.some(p => !p)) throw new UserError('アイテムが指定されていません');
  return parts;
}

function signedIn(account) {
  try { op(['whoami'].concat(account ? ['--account', account] : [])); } catch (e) { return false; }
  return true;
}

// op is authorized per account. With several accounts, the item used last decides which one is asked for.
function lastAccount() {
  return String(loadRecent()[0] || '').split(':')[0];
}

// Asks for Touch ID and returns once it is approved or refused; the op command that asks would take two more seconds.
function authorize() {
  const account = lastAccount();
  if (signedIn(account)) return '';
  const target = frontmost();
  const nul = $.NSFileHandle.fileHandleWithNullDevice;
  const task = startOp(['vault', 'list'].concat(account ? ['--account', account] : []), nul, nul);
  while (task.isRunning && !signedIn(account)) pump(0.1);
  pump(PROMPT_CLOSES);
  if (target) focus(target);
  return '';
}

// ---- item list cache (titles and other non-secret metadata only) ----

// In the background Alfred has to start this: op treats a process whose parent has exited as not signed in.
function refresh(condition) {
  if (condition === '--if-stale' && !isStale(loadItems())) return '';
  const accounts = op(['account', 'list']);
  if (condition && !accounts.every(a => signedIn(a.account_uuid))) return '';
  const hosts = {};
  const items = [];
  for (const account of accounts) {
    hosts[account.account_uuid] = account.url || '';
    const label = String(account.url || '').split('.')[0];
    for (const it of op(['item', 'list', '--account', account.account_uuid])) {
      items.push({
        a: account.account_uuid,
        al: label,
        v: it.vault.id,
        vn: it.vault.name || '',
        i: it.id,
        t: it.title || '',
        c: it.category || '',
        u: INFO_CATEGORIES.includes(it.category) ? (it.additional_information || '') : '',
        h: primaryUrl(it.urls),
        tg: (it.tags || []).join(' '),
      });
    }
  }
  writePrivateJson(ITEMS_FILE, {updated: Date.now(), accounts: accounts.length, hosts, items});
  return `${items.length} 件のアイテム名を取得しました`;
}

function primaryUrl(urls) {
  if (!urls || !urls.length) return '';
  return (urls.find(u => u.primary) || urls[0]).href || '';
}

function loadItems() {
  const cache = readJson(ITEMS_FILE);
  return cache && Array.isArray(cache.items) ? cache : null;
}

// A list from before 1.3.0 has no sign-in addresses for private links.
function isStale(cache) {
  return !cache || !cache.hosts || Date.now() - cache.updated > confNumber('cache_hours', 12) * 3600 * 1000;
}

function loadRecent() {
  const recent = readJson(RECENT_FILE);
  return Array.isArray(recent) ? recent : [];
}

function touchRecent(ref) {
  writePrivateJson(RECENT_FILE, [ref].concat(loadRecent().filter(r => r !== ref)).slice(0, MAX_RECENT));
}

function readJson(path) {
  const s = $.NSString.stringWithContentsOfFileEncodingError($(path), $.NSUTF8StringEncoding, null);
  if (s.isNil()) return null;
  try { return JSON.parse(s.js); } catch (e) { return null; }
}

function writePrivateJson(path, value) {
  const dir = path.replace(/\/[^/]*$/, '');
  fm.createDirectoryAtPathWithIntermediateDirectoriesAttributesError($(dir), true, $({NSFilePosixPermissions: 0o700}), null);
  fm.setAttributesOfItemAtPathError($({NSFilePosixPermissions: 0o700}), $(dir), null);
  if (!$(JSON.stringify(value)).writeToFileAtomicallyEncodingError($(path), true, $.NSUTF8StringEncoding, null)) {
    throw new Error(`cannot write ${path}`);
  }
  fm.setAttributesOfItemAtPathError($({NSFilePosixPermissions: 0o600}), $(path), null);
}

// ---- Script Filter: item search ----

function search(query) {
  const cache = loadItems();
  const {variables, rerun, waiting, since} = openSearch(query);
  const updating = since > (cache ? cache.updated : 0) && Date.now() - since < UPDATE_WAIT * 1000;
  const show = items => alfred(items, {variables, rerun: updating && (query || !cache) ? 0.5 : rerun});
  if (waiting) return alfred([waitingResult()], {variables});
  if (!cache) return show([refreshResult(null)]);
  const recent = loadRecent();
  const multi = cache.accounts > 1;
  const words = norm(query).split(/\s+/).filter(Boolean);
  if (!words.length) {
    const byRef = new Map(cache.items.map(e => [refOf(e), e]));
    const results = recent.map(r => byRef.get(r)).filter(Boolean).map(e => itemResult(e, multi));
    return show(results.concat([refreshResult(cache)]));
  }
  const recentRank = new Map(recent.map((r, n) => [r, n]));
  const scored = [];
  for (const e of cache.items) {
    const s = score(e, words);
    if (s === null) continue;
    const rank = recentRank.has(refOf(e)) ? recentRank.get(refOf(e)) : MAX_RECENT;
    scored.push([s, rank, e]);
  }
  scored.sort((x, y) => x[0] - y[0] || x[1] - y[1] || x[2].t.localeCompare(y[2].t));
  const results = scored.slice(0, MAX_RESULTS).map(([, , e]) => itemResult(e, multi));
  return show(results.length ? results : [notFoundResult(query, cache, updating)]);
}

// Authorizes op if needed and gets a new item list. For the hotkey, Alfred does this before the search opens (pp_opened).
// For the keyword the search is already open and has to close for Touch ID, so this waits for a pause in typing.
function openSearch(query) {
  const now = Date.now();
  const since = Number(conf('pp_since', 0)) || (conf('pp_opened', '') ? now : 0);
  if (since) return {since, variables: {pp_since: String(since)}};
  const typed = conf('pp_query', '') === query ? Number(conf('pp_time', now)) : now;
  const paused = () => (Date.now() - typed) / 1000;
  const later = pause => ({since: 0, variables: {pp_query: query, pp_time: String(typed)}, rerun: Math.max(0.1, pause - paused())});
  if (paused() < TYPING_PAUSE) return later(TYPING_PAUSE);
  const authorized = signedIn(lastAccount());
  if (!authorized && paused() < PROMPT_PAUSE) return later(PROMPT_PAUSE);
  let waiting = !authorized;
  try { runTrigger(authorized ? 'update' : 'open', query); } catch (e) { waiting = false; }
  return {since: now, variables: {pp_since: String(now)}, waiting};
}

function waitingResult() {
  return {
    title: '1Password の認証を待っています',
    subtitle: 'Touch ID で認証すると、検索を続けられます',
    valid: false,
    icon: {path: CORE_ICONS + 'LockedIcon.icns'},
  };
}

function norm(s) {
  return String(s || '').normalize('NFKC').toLowerCase();
}

// Every word must appear somewhere; matches near the start of the title rank first.
function score(e, words) {
  const title = norm(e.t);
  const rest = norm([e.u, e.h, e.vn, e.al, e.tg].join(' '));
  let total = 0;
  for (const w of words) {
    if (title.startsWith(w)) continue;
    const at = title.indexOf(w);
    if (at > 0) {
      total += /[\s\-_.\/@:()（）]/.test(title[at - 1]) ? 1 : 2;
    } else if (rest.includes(w)) {
      total += 3;
    } else {
      return null;
    }
  }
  return total;
}

function refOf(e) {
  return `${e.a}:${e.v}:${e.i}`;
}

function itemResult(e, multi) {
  const ref = refOf(e);
  const vars = (act, field) => ({pp_act: act, pp_field: field, pp_title: e.t});
  const mod = (subtitle, act, field) => ({valid: true, arg: ref, subtitle, variables: vars(act, field)});
  return {
    uid: ref,
    title: e.t,
    subtitle: [multi ? `${e.al} / ${e.vn}` : e.vn, e.u, hostOf(e.h)].filter(Boolean).join('  ·  '),
    arg: ref,
    autocomplete: e.t,
    icon: {path: categoryIcon(e.c)},
    text: {copy: e.t, largetype: e.t},
    variables: vars('paste', 'password'),
    mods: {
      cmd: mod(`⌘↩ パスワードをコピー（${clearSeconds()} 秒後に消去）`, 'copy', 'password'),
      alt: mod('⌥↩ パスワードをキー入力（貼り付けできない画面用）', 'type', 'password'),
      ctrl: mod('⌃↩ ワンタイムパスワードを貼り付け', 'paste', 'otp'),
      fn: mod('fn↩ ユーザー名 ⇥ パスワードを貼り付け', 'combo', ''),
      shift: mod('⇧↩ フィールドを選んで貼り付け', 'fields', ''),
      'cmd+shift': mod('⌘⇧↩ プライベートリンクを貼り付け（アクセス権のある人だけが開けるリンク）', 'paste', 'link'),
    },
  };
}

function hostOf(url) {
  const m = /^[a-z][a-z0-9+.-]*:\/\/([^\/?#:]+)/i.exec(url || '');
  return m ? m[1] : String(url || '').split('/')[0];
}

function categoryIcon(category) {
  const icons = {PASSWORD: 'LockedIcon.icns', SECURE_NOTE: 'GenericDocumentIcon.icns',
    SSH_KEY: 'FileVaultIcon.icns', API_CREDENTIAL: 'FileVaultIcon.icns'};
  return icons[category] ? CORE_ICONS + icons[category] : 'icon.png';
}

function refreshResult(cache) {
  return {
    title: cache ? 'アイテム一覧を更新' : 'アイテム一覧を作成',
    subtitle: cache
      ? `${cache.items.length} 件  ·  ${ago(cache.updated)}に取得  ·  ↩ で op から取り直します`
      : '↩ op からアイテム名を取得します（Touch ID）。パスワードは保存しません',
    arg: '',
    icon: {path: CORE_ICONS + 'Sync.icns'},
    variables: {pp_act: 'refresh', pp_field: '', pp_title: ''},
    mods: {shift: {valid: false}},
  };
}

function notFoundResult(query, cache, updating) {
  return Object.assign(refreshResult(cache), {
    title: `「${query}」に一致するアイテムはありません`,
    subtitle: updating ? 'アイテム一覧を更新しています…'
      : `↩ アイテム一覧を更新します（${cache.items.length} 件  ·  ${ago(cache.updated)}に取得）`,
    valid: !updating,
  });
}

function ago(ms) {
  const min = Math.max(0, Math.round((Date.now() - ms) / 60000));
  if (min < 60) return `${min} 分前`;
  if (min < 60 * 24) return `${Math.round(min / 60)} 時間前`;
  return `${Math.round(min / 1440)} 日前`;
}

function alfred(items, session) {
  return JSON.stringify(Object.assign({items}, session));
}

// ---- Script Filter: fields of one item (values are never output) ----

function fields(ref) {
  const item = getItem(ref, false);
  const title = item.title || conf('pp_title', '');
  const list = item.fields || [];
  const vars = (act, field) => ({pp_act: act, pp_field: field, pp_title: title});
  const results = [];
  if (findUsername(list) && findPassword(list)) {
    results.push({
      title: 'ユーザー名 ⇥ パスワード',
      subtitle: '↩ 貼り付け  ·  ⌥↩ キー入力',
      arg: ref,
      match: 'username password ユーザー名 パスワード',
      icon: {path: 'icon.png'},
      variables: vars('combo', ''),
      mods: {
        alt: {valid: true, arg: ref, subtitle: '⌥↩ ユーザー名 ⇥ パスワードをキー入力', variables: vars('combo-type', '')},
        cmd: {valid: false, subtitle: 'この項目はコピーできません'},
      },
    });
  }
  const rank = f => isUsername(f) ? 0 : f.purpose === 'PASSWORD' ? 1 : f.type === 'OTP' ? 2 : f.type === 'CONCEALED' ? 3 : 4;
  for (const f of sortBy(list.filter(usable), rank)) {
    results.push(fieldResult(ref, label(f), describe(f), fieldIcon(f), JSON.stringify({s: sectionId(f), id: f.id}), vars));
  }
  (item.urls || []).forEach((u, n) => {
    if (u.href) results.push(fieldResult(ref, u.label || 'URL', u.href, CORE_ICONS + 'GenericURLIcon.icns', JSON.stringify({url: n}), vars));
  });
  return alfred(results.length ? results : [{title: '貼り付けられるフィールドがありません', valid: false}]);
}

function fieldResult(ref, title, subtitle, icon, spec, vars) {
  return {
    title,
    subtitle,
    arg: ref,
    match: `${title} ${subtitle}`,
    icon: {path: icon},
    variables: vars('paste', spec),
    mods: {
      cmd: {valid: true, arg: ref, subtitle: `⌘↩ コピー（${clearSeconds()} 秒後に消去）`, variables: vars('copy', spec)},
      alt: {valid: true, arg: ref, subtitle: '⌥↩ キー入力（貼り付けできない画面用）', variables: vars('type', spec)},
    },
  };
}

// Even without --reveal, op includes `value` only for fields that are not empty.
function filled(f) {
  return typeof f.value === 'string' && f.value !== '';
}

function usable(f) {
  return filled(f) || f.type === 'OTP';
}

function sortBy(list, rank) {
  return list.map((f, n) => [rank(f), n, f]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(x => x[2]);
}

function isUsername(f) {
  return f.purpose === 'USERNAME' || f.id === 'username';
}

function label(f) {
  if (f.label && f.label !== f.id) return f.label;
  if (isUsername(f)) return PURPOSE_LABELS.USERNAME;
  return PURPOSE_LABELS[f.purpose] || f.label || f.id;
}

function describe(f) {
  const section = f.section && f.section.label ? `${f.section.label}  ·  ` : '';
  if (isUsername(f) || f.type === 'EMAIL' || f.type === 'URL') return section + f.value;
  return section + kindLabel(f);
}

function kindLabel(f) {
  if (isUsername(f)) return PURPOSE_LABELS.USERNAME;
  if (f.purpose === 'NOTES') return PURPOSE_LABELS.NOTES;
  return TYPE_LABELS[f.type] || f.type;
}

function fieldIcon(f) {
  if (isUsername(f) || f.type === 'EMAIL') return CORE_ICONS + 'UserIcon.icns';
  if (f.type === 'OTP') return CORE_ICONS + 'Clock.icns';
  if (f.type === 'CONCEALED' || f.type === 'SSHKEY') return CORE_ICONS + 'LockedIcon.icns';
  if (f.type === 'URL') return CORE_ICONS + 'GenericURLIcon.icns';
  if (f.purpose === 'NOTES') return CORE_ICONS + 'GenericDocumentIcon.icns';
  return CORE_ICONS + 'ToolbarInfo.icns';
}

function sectionId(f) {
  return (f.section && f.section.id) || '';
}

function findPassword(list) {
  const byPurpose = list.find(f => f.purpose === 'PASSWORD');
  if (byPurpose) return filled(byPurpose) ? byPurpose : null;
  const concealed = list.filter(f => f.type === 'CONCEALED' && filled(f));
  return concealed.length === 1 ? concealed[0] : null;
}

function findUsername(list) {
  return list.find(f => f.purpose === 'USERNAME') || list.find(f => f.id === 'username') || null;
}

// Kept as raw text: JSON parsing would drop the leading zero of a code like 012345.
function otpCode(ref, item, f) {
  if (typeof f.totp === 'string' && f.totp) return f.totp;
  if ((item.fields || []).filter(x => x.type === 'OTP').length !== 1) return '';
  const [account, vault, id] = splitRef(ref);
  return op(['item', 'get', id, '--vault', vault, '--account', account, '--otp'], true);
}

function pick(item, spec, ref, verb) {
  const list = item.fields || [];
  let f;
  if (spec === 'password') {
    f = findPassword(list);
    if (!f) return choose(item, ref, verb);
  } else if (spec === 'username') {
    f = findUsername(list);
  } else if (spec === 'otp') {
    f = list.find(x => x.type === 'OTP');
  } else {
    const s = JSON.parse(spec);
    if (s.url !== undefined) return urlValue(item, s.url);
    f = list.find(x => x.id === s.id && sectionId(x) === s.s);
  }
  if (!f) throw new UserError(`${SPEC_LABELS[spec] || 'フィールド'}が見つかりません。⇧↩ で選んでください`);
  return fieldValue(item, ref, f);
}

function fieldValue(item, ref, f) {
  let value = f.value;
  if (f.type === 'OTP') value = otpCode(ref, item, f);
  if (f.type === 'SSHKEY') value = sshPrivateKey(f);
  if (typeof value !== 'string' || value === '') throw new UserError(`「${label(f)}」は空か、貼り付けできない形式です`);
  return {label: label(f), value};
}

function sshPrivateKey(f) {
  const openssh = f.ssh_formats && f.ssh_formats.openssh;
  return openssh && typeof openssh.value === 'string' && openssh.value ? openssh.value : f.value;
}

function urlValue(item, n) {
  const u = (item.urls || [])[n];
  if (!u || !u.href) throw new UserError('URL が見つかりません');
  return {label: u.label || 'URL', value: u.href};
}

// Same link as `op item get --share-link`, built from the item list so that no Touch ID is needed.
function privateLink(ref) {
  const [account, vault, id] = splitRef(ref);
  const cache = loadItems();
  const host = cache && cache.hosts ? cache.hosts[account] : '';
  if (!host) return {label: SPEC_LABELS.link, value: op(['item', 'get', id, '--vault', vault, '--account', account, '--share-link'], true)};
  const query = {a: account, h: host, i: id, v: vault};
  return {label: SPEC_LABELS.link, value: `${LINK_BASE}?${Object.keys(query).map(k => `${k}=${encodeURIComponent(query[k])}`).join('&')}`};
}

// No single password field: ask instead of guessing from labels. Returns null when cancelled.
function choose(item, ref, verb) {
  const rank = f => f.type === 'CONCEALED' ? 0 : f.type === 'OTP' ? 1 : isUsername(f) ? 2 : 3;
  const options = sortBy((item.fields || []).filter(usable), rank).map(f => ({
    t: (f.section && f.section.label ? `${f.section.label} › ` : '') + label(f),
    k: kindLabel(f), i: fieldIcon(f), get: () => fieldValue(item, ref, f),
  }));
  (item.urls || []).forEach((u, n) => {
    if (u.href) options.push({t: u.label || 'URL', k: 'URL', i: CORE_ICONS + 'GenericURLIcon.icns', get: () => urlValue(item, n)});
  });
  if (!options.length) throw new UserError('貼り付けられるフィールドがありません');
  const seen = {};
  for (const o of options) {
    seen[o.t] = (seen[o.t] || 0) + 1;
    if (seen[o.t] > 1) o.t += ` (${seen[o.t]})`;
  }
  const index = askChoice(item.title || '', verb, options.map(({t, k, i}) => ({t, k, i})));
  return index < 0 ? null : options[index].get();
}

// Asked in Alfred, not in a dialog: macOS does not let this script take focus from the frontmost app.
// The item stays in this process, so op runs only once.
function askChoice(title, verb, options) {
  const wait = confNumber('choice_wait', CHOICE_WAIT);
  removeStaleChoices(wait);
  const nonce = $.NSUUID.UUID.UUIDString.js;
  const file = choiceFile(nonce);
  try {
    runTrigger('choose', JSON.stringify({n: nonce, t: title, v: verb, o: options}));
  } catch (e) {
    throw new UserError(`フィールドの選択画面を開けませんでした（${e.message}）`);
  }
  for (let n = 0; n < wait * 10; n++) {
    const picked = readJson(file);
    if (picked) {
      fm.removeItemAtPathError($(file), null);
      return Number.isInteger(picked.i) && picked.i >= 0 && picked.i < options.length ? picked.i : -1;
    }
    delay(0.1);
  }
  return -1;
}

function choices(json) {
  let c = null;
  try { c = JSON.parse(json); } catch (e) {}
  if (!c || !isNonce(c.n) || !Array.isArray(c.o)) throw new UserError('選択肢がありません');
  return alfred(c.o.map((o, n) => ({
    title: o.t,
    subtitle: `${o.k}  ·  ↩ ${c.v}  ·  ${c.t}`,
    arg: c.n,
    match: `${o.t} ${o.k}`,
    icon: {path: o.i},
    variables: {pp_choice: String(n)},
  })));
}

function pickChoice(nonce) {
  if (!isNonce(nonce)) throw new UserError('選択を受け付けられませんでした');
  writePrivateJson(choiceFile(nonce), {i: Number(conf('pp_choice', '-1'))});
  return '';
}

function isNonce(s) {
  return /^[0-9A-F]{8}(-[0-9A-F]{4}){3}-[0-9A-F]{12}$/.test(String(s));
}

function choiceFile(nonce) {
  return `${CACHE_DIR}/choice-${nonce}.json`;
}

// A choice made after the wait has nobody left to read it.
function removeStaleChoices(maxAge) {
  const names = ObjC.deepUnwrap(fm.contentsOfDirectoryAtPathError($(CACHE_DIR), null)) || [];
  for (const name of names.filter(n => /^choice-.+\.json$/.test(n))) {
    const path = `${CACHE_DIR}/${name}`;
    const attrs = fm.attributesOfItemAtPathError($(path), null);
    if (!attrs.isNil() && -Number(attrs.fileModificationDate.timeIntervalSinceNow) > maxAge) fm.removeItemAtPathError($(path), null);
  }
}

// ---- Run Script: paste / type / copy ----

function action(ref) {
  const act = conf('pp_act', 'paste');
  if (act === 'refresh') return refresh(false);
  if (!VERBS[act]) throw new UserError(`不明な操作です: ${act}`);
  const field = conf('pp_field', 'password');
  const target = act === 'copy' ? null : waitForTarget();
  let item = null;
  const prepare = () => {
    wakeSystemEvents();
    modifierFlags(); // the first call takes 25 ms
  };
  const get = spec => {
    if (spec === 'link') return privateLink(ref);
    item = item || getItem(ref, true, target && prepare);
    return pick(item, spec, ref, VERBS[act]);
  };
  const steps = act.startsWith('combo') ? [get('username'), TAB, get('password')] : [get(field)];
  if (steps.includes(null)) return '';
  const title = (item && item.title) || conf('pp_title', '');
  const done = () => {
    if (hudSeconds() > 0) spawnSelf(['done', DONE[act], title, steps.filter(s => s !== TAB).map(s => s.label).join(' ⇥ '), String(target.pid)]);
  };
  let message = '';
  if (act === 'copy') {
    message = copy(steps[0], title, '');
  } else if (act === 'paste' || act === 'combo') {
    message = paste(target, steps, title, act === 'paste', done);
  } else {
    type(target, steps);
    done();
  }
  touchRecent(ref);
  return message;
}

function waitForTarget() {
  for (let n = 0; n < FOCUS_TRIES; n++) {
    const p = frontmost();
    if (p && !String(p.bundle).startsWith(ALFRED_ID)) return p;
    pump(0.05);
  }
  throw new UserError('貼り付け先のアプリを特定できませんでした');
}

// The Touch ID prompt can take focus; never paste or type into a different app than the one we started from.
function focus(target) {
  for (let n = 0; n < FOCUS_TRIES; n++) {
    pump(n ? 0.05 : 0.01);
    const p = frontmost();
    if (p && p.pid === target.pid) return true;
    if (n % 20 === 0) activate(target.pid);
  }
  return false;
}

// Says why no key may be sent now, or returns '' once one may.
// System Events adds the modifier keys that are still held: sent right after ⌘⇧↩, ⌘V would arrive as ⌘⇧V.
function blocked(target) {
  for (let n = 0; modifierFlags() & MODIFIER_KEYS; n++) {
    if (n === RELEASE_TRIES) return '⌘ や ⇧ などのキーが押されたままのため';
    pump(0.02);
  }
  return focus(target) ? '' : `${target.name} に戻れなかったため`;
}

// Its slow start must not fall between a focus check and a keystroke; while op runs it costs nothing.
// quitDelay() has to come from System Events itself, while JXA answers name() without starting it.
function wakeSystemEvents() {
  systemEvents().quitDelay();
}

function paste(target, steps, title, fallbackToCopy, done) {
  wakeSystemEvents();
  let reason = blocked(target);
  if (reason && fallbackToCopy) return copy(steps[0], title, `${reason}、`);
  if (reason) throw new UserError(`${reason}中止しました`);
  const pb = generalPasteboard();
  const saved = snapshot(pb);
  let mine = -1;
  try {
    for (const step of steps) {
      if (step !== TAB) mine = putSecret(pb, step.value);
      reason = blocked(target);
      if (reason) throw new UserError(`${reason}中止しました`);
      if (step === TAB) {
        pressTab();
        continue;
      }
      systemEvents().keystroke('v', {using: 'command down'});
      if (step === steps[steps.length - 1]) done();
      delay(restoreDelay());
    }
  } finally {
    if (mine !== -1 && changeCount(pb) === mine) restore(pb, saved);
  }
  return '';
}

function type(target, steps) {
  if (steps.some(s => s !== TAB && /[\r\n]/.test(s.value))) throw new UserError('改行を含む値はキー入力できません');
  wakeSystemEvents();
  for (const step of steps) {
    const reason = blocked(target);
    if (reason) throw new UserError(`${reason}中止しました`);
    if (step === TAB) {
      pressTab();
    } else {
      systemEvents().keystroke(step.value);
      delay(0.1);
    }
  }
}

function copy(picked, title, prefix) {
  const mine = putSecret(generalPasteboard(), picked.value);
  spawnSelf(['clear', String(clearSeconds()), String(mine)]);
  return `${prefix}${title} の ${picked.label} をコピーしました（${clearSeconds()} 秒後に消去）`;
}

function clearLater(seconds, expected) {
  delay(Number(seconds));
  const pb = generalPasteboard();
  if (changeCount(pb) === Number(expected)) pb.clearContents;
  return '';
}

function pressTab() {
  systemEvents().keyCode(48);
  delay(0.2);
}

// ---- completion message (its own process, started after pasting or typing) ----

function showDone(headline, title, fields, pid) {
  const seconds = hudSeconds();
  const screen = headline && seconds > 0 ? hudScreen(pid) : null;
  if (screen) presentHud(hudImage(headline, title, fields, Number(screen.backingScaleFactor) || 2), seconds, screen.visibleFrame);
  return '';
}

// The screen with the window that was pasted into; NSScreen.mainScreen stays on the primary display here.
function hudScreen(pid) {
  const screens = allScreens();
  if (screens.length < 2) return screens[0] || null;
  const frames = screens.map(s => s.frame);
  const win = frontWindow(pid);
  let n = win ? largestOverlap(frames, cocoaRect(win, frames[0])) : -1;
  if (n < 0) n = largestOverlap(frames, mouseRect());
  return screens[Math.max(n, 0)];
}

// Window bounds start at the top left of the primary display; screen frames start at its bottom left.
function cocoaRect(b, primary) {
  return {x: b.X, y: primary.size.height - b.Y - b.Height, w: b.Width, h: b.Height};
}

function largestOverlap(frames, r) {
  let best = -1;
  let most = 0;
  frames.forEach((f, n) => {
    const w = Math.min(r.x + r.w, f.origin.x + f.size.width) - Math.max(r.x, f.origin.x);
    const h = Math.min(r.y + r.h, f.origin.y + f.size.height) - Math.max(r.y, f.origin.y);
    if (w > 0 && h > 0 && w * h > most) {
      best = n;
      most = w * h;
    }
  });
  return best;
}

function hudImage(headline, title, fields, scale) {
  const headStyle = textStyle($.NSFont.boldSystemFontOfSize(15), $.NSColor.whiteColor);
  const subStyle = textStyle($.NSFont.systemFontOfSize(12), $.NSColor.colorWithWhiteAlpha(1, 0.72));
  const sub = detailLine(title, fields, subStyle);
  const hs = $(headline).sizeWithAttributes(headStyle);
  const ss = sub ? $(sub).sizeWithAttributes(subStyle) : {width: 0, height: 0};
  const icon = 24, padX = 16, padY = 12, gap = 12, lineGap = 2;
  const textH = Math.ceil(hs.height + (sub ? lineGap + ss.height : 0));
  const w = Math.max(200, padX + icon + gap + Math.ceil(Math.max(hs.width, ss.width)) + padX + 2);
  const h = padY * 2 + Math.max(icon, textH);
  const rep = $.NSBitmapImageRep.alloc.initWithBitmapDataPlanesPixelsWidePixelsHighBitsPerSampleSamplesPerPixelHasAlphaIsPlanarColorSpaceNameBytesPerRowBitsPerPixel(
    null, Math.round(w * scale), Math.round(h * scale), 8, 4, true, false, $.NSCalibratedRGBColorSpace, 0, 0);
  $.NSGraphicsContext.saveGraphicsState;
  $.NSGraphicsContext.setCurrentContext($.NSGraphicsContext.graphicsContextWithBitmapImageRep(rep));
  const xf = $.NSAffineTransform.transform;
  xf.scaleBy(scale);
  xf.concat;
  const bg = $.NSBezierPath.bezierPathWithRoundedRectXRadiusYRadius($.NSMakeRect(0.5, 0.5, w - 1, h - 1), 12, 12);
  $.NSColor.colorWithCalibratedRedGreenBlueAlpha(0.12, 0.12, 0.13, 0.94).setFill;
  bg.fill;
  $.NSColor.colorWithWhiteAlpha(1, 0.16).setStroke;
  bg.stroke;
  const cy = h / 2;
  $.NSColor.colorWithCalibratedRedGreenBlueAlpha(0.19, 0.82, 0.35, 1).setFill;
  $.NSBezierPath.bezierPathWithOvalInRect($.NSMakeRect(padX, cy - icon / 2, icon, icon)).fill;
  const check = $.NSBezierPath.bezierPath;
  check.moveToPoint($.NSMakePoint(padX + 6.5, cy + 0.5));
  check.lineToPoint($.NSMakePoint(padX + 10.5, cy - 3.5));
  check.lineToPoint($.NSMakePoint(padX + 17.5, cy + 4.5));
  check.setLineWidth(2.4);
  check.setLineCapStyle($.NSLineCapStyleRound);
  check.setLineJoinStyle($.NSLineJoinStyleRound);
  $.NSColor.whiteColor.setStroke;
  check.stroke;
  const tx = padX + icon + gap;
  const top = cy + textH / 2;
  $(headline).drawAtPointWithAttributes($.NSMakePoint(tx, top - hs.height), headStyle);
  if (sub) $(sub).drawAtPointWithAttributes($.NSMakePoint(tx, top - hs.height - lineGap - ss.height), subStyle);
  $.NSGraphicsContext.restoreGraphicsState;
  rep.setSize($.NSMakeSize(w, h));
  const image = $.NSImage.alloc.initWithSize($.NSMakeSize(w, h));
  image.addRepresentation(rep);
  return image;
}

function detailLine(title, fields, style) {
  const room = HUD_TEXT_WIDTH - (fields ? $(`  ·  ${fields}`).sizeWithAttributes(style).width : 0);
  const shortTitle = title ? fitText(title, style, Math.max(60, room)) : '';
  return fitText([shortTitle, fields].filter(Boolean).join('  ·  '), style, HUD_TEXT_WIDTH);
}

function fitText(text, style, maxWidth) {
  const chars = Array.from(text);
  let s = text;
  while (chars.length && $(s).sizeWithAttributes(style).width > maxWidth) {
    chars.pop();
    s = chars.join('').trimEnd() + '…';
  }
  return s;
}

function textStyle(font, color) {
  return $.NSDictionary.dictionaryWithObjectsForKeys($([font, color]), $([$.NSFontAttributeName, $.NSForegroundColorAttributeName]));
}

// ---- OS primitives ----

let SE = null;
function systemEvents() {
  return SE || (SE = Application('System Events'));
}

// NSWorkspace notices an app switch only while the run loop turns: pump() before asking again.
function frontmost() {
  const app = $.NSWorkspace.sharedWorkspace.frontmostApplication;
  if (app.isNil()) return null;
  return {pid: Number(app.processIdentifier), bundle: app.bundleIdentifier.js || '', name: app.localizedName.js || ''};
}

function activate(pid) {
  try { systemEvents().processes.whose({unixId: pid})[0].frontmost = true; } catch (e) {}
}

function modifierFlags() {
  return Number($.NSEvent.modifierFlags);
}

function runTrigger(name, argument) {
  Application(ALFRED_ID).runTrigger(name, {inWorkflow: conf('alfred_workflow_bundleid', 'com.heat1024.1passpaster'), withArgument: argument});
}

function generalPasteboard() {
  return $.NSPasteboard.generalPasteboard;
}

// Never key, never active and click-through, so typing keeps going to the app that was pasted into.
function presentHud(image, seconds, area) {
  $.NSApplication.sharedApplication.setActivationPolicy($.NSApplicationActivationPolicyAccessory);
  const size = image.size;
  const panel = $.NSPanel.alloc.initWithContentRectStyleMaskBackingDefer(
    $.NSMakeRect(area.origin.x + Math.round((area.size.width - size.width) / 2), area.origin.y + Math.round(area.size.height * 0.2), size.width, size.height),
    $.NSWindowStyleMaskBorderless | $.NSWindowStyleMaskNonactivatingPanel, $.NSBackingStoreBuffered, false);
  panel.setOpaque(false);
  panel.setBackgroundColor($.NSColor.clearColor);
  panel.setHasShadow(true);
  panel.setLevel(STATUS_WINDOW_LEVEL);
  panel.setIgnoresMouseEvents(true);
  panel.setHidesOnDeactivate(false);
  panel.setCollectionBehavior($.NSWindowCollectionBehaviorCanJoinAllSpaces | $.NSWindowCollectionBehaviorStationary |
    $.NSWindowCollectionBehaviorIgnoresCycle | $.NSWindowCollectionBehaviorFullScreenAuxiliary);
  panel.setContentView($.NSImageView.imageViewWithImage(image));
  panel.orderFrontRegardless;
  pump(seconds);
  for (const alpha of [0.75, 0.5, 0.25]) {
    panel.setAlphaValue(alpha);
    pump(0.05);
  }
  panel.orderOut(null);
}

function pump(seconds) {
  const end = Date.now() + seconds * 1000;
  while (Date.now() < end) $.NSRunLoop.currentRunLoop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(Math.min(0.05, (end - Date.now()) / 1000)));
}

function allScreens() {
  const list = $.NSScreen.screens;
  return Array.from({length: Number(list.count)}, (_, n) => list.objectAtIndex(n));
}

// Bounds need no screen recording permission; only window titles do.
function frontWindow(pid) {
  if (!pid) return null;
  ObjC.import('CoreGraphics');
  const list = ObjC.deepUnwrap(ObjC.castRefToObject(
    $.CGWindowListCopyWindowInfo($.kCGWindowListOptionOnScreenOnly | $.kCGWindowListExcludeDesktopElements, 0))) || [];
  const w = list.find(x => x.kCGWindowOwnerPID === pid && x.kCGWindowLayer < STATUS_WINDOW_LEVEL && x.kCGWindowAlpha > 0 &&
    x.kCGWindowBounds.Width >= 100 && x.kCGWindowBounds.Height >= 50);
  return w ? w.kCGWindowBounds : null;
}

function mouseRect() {
  const p = $.NSEvent.mouseLocation;
  return {x: p.x - 0.5, y: p.y - 0.5, w: 1, h: 1};
}

// JXA bridges NSInteger as a string.
function changeCount(pb) {
  return Number(pb.changeCount);
}

// Concealed/Transient markers ask clipboard managers not to record the value;
// current-host-only keeps it off Universal Clipboard.
function putSecret(pb, text) {
  pb.prepareForNewContentsWithOptions($.NSPasteboardContentsCurrentHostOnly);
  pb.setStringForType($(text), $(STRING_TYPE));
  for (const t of MARKER_TYPES) pb.setDataForType($.NSData.data, $(t));
  return changeCount(pb);
}

function snapshot(pb) {
  const saved = [];
  const items = pb.pasteboardItems;
  if (!items || items.isNil()) return saved;
  for (let n = 0; n < Number(items.count); n++) {
    const item = items.objectAtIndex(n);
    const types = item.types;
    const entry = [];
    for (let k = 0; k < Number(types.count); k++) {
      const t = types.objectAtIndex(k);
      const d = item.dataForType(t);
      if (!d.isNil()) entry.push([t, d]);
    }
    saved.push(entry);
  }
  return saved;
}

function restore(pb, saved) {
  pb.clearContents;
  if (!saved.length) return;
  const objects = $.NSMutableArray.array;
  for (const entry of saved) {
    const item = $.NSPasteboardItem.alloc.init;
    for (const [t, d] of entry) item.setDataForType(d, t);
    objects.addObject(item);
  }
  pb.writeObjects(objects);
}

function spawnSelf(args) {
  const task = $.NSTask.alloc.init;
  const devnull = $.NSFileHandle.fileHandleWithNullDevice;
  task.setExecutableURL($.NSURL.fileURLWithPath('/usr/bin/osascript'));
  task.setArguments($(['-l', 'JavaScript', scriptPath()].concat(args)));
  task.setStandardInput(devnull);
  task.setStandardOutput(devnull);
  task.setStandardError(devnull);
  task.launchAndReturnError(null);
}

function scriptPath() {
  const path = ObjC.deepUnwrap($.NSProcessInfo.processInfo.arguments).find(a => /\.js$/.test(a));
  return path.startsWith('/') ? path : `${fm.currentDirectoryPath.js}/${path}`;
}
