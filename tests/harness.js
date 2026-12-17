
// ---- test harness: appended after onepp.js; overrides OS primitives ----
const TESTPB = $.NSPasteboard.pasteboardWithName($('com.heat1024.onepp.test'));
const TARGET = {pid: 4242, bundle: 'com.example.editor', name: 'Editor'};
const OTHER = {pid: 999, bundle: 'com.example.chat', name: 'Chat'};
const ALFRED = {pid: 1, bundle: 'com.runningwithcrayons.Alfred', name: 'Alfred'};
const SECRETS = ['DUMMY-PASS-2', 'DUMMYOTP2', '012345', 'DUMMY-PASS-1', 'DUMMY-PIN-9', 'DUMMYOTPSECRET', '123456', 'DUMMY-NOTE', 'DUMMY-CRED-A', 'DUMMY-CRED-B', 'DUMMY-PASSPHRASE', 'DUMMY-SUDO', 'DUMMY-OPENSSH', 'DUMMY-PKCS8', 'DUMMY-OLD-PASS', 'DUMMY-SSH-NOTE', 'DUMMYPUB', 'DUMMYFP'];
const LOGIN = 'ACC1:V1:itemlogin1';
const API = 'ACC1:V2:itemapi1';
const SSH = 'ACC1:V2:itemssh1';
const LEGACY = 'ACC1:V1:itemlogin2';
const [CAPS, SHIFT, CTRL, ALT, CMD, FN] = [16, 17, 18, 19, 20, 23].map(n => 1 << n);
let FRONT_SEQ = [TARGET];
let FLAGS_SEQ = [0];
let LOG = [];
const RESULTS = [];
let CHOICE = -1;
let ASKED = [];
let HUDS = [];
let TRIGGERS = [];
let SCREENS = [];
let FRONT_WINDOW = null;
let MOUSE = {x: 10, y: 10, w: 1, h: 1};

function generalPasteboard() { return TESTPB; }
function frontmost() { LOG.push(['front']); return FRONT_SEQ.length > 1 ? FRONT_SEQ.shift() : FRONT_SEQ[0]; }
function modifierFlags() {
  const flags = FLAGS_SEQ.length > 1 ? FLAGS_SEQ.shift() : FLAGS_SEQ[0];
  if (flags) LOG.push(['flags', flags, pbText()]);
  return flags;
}
function pump(seconds) { LOG.push(['pump', seconds]); }
function restoreDelay() { LOG.push(['wait']); return 0.05; }
function activate(pid) { LOG.push(['activate', pid]); }
function spawnSelf(args) { LOG.push(['spawn', args.join(' '), args]); }
function presentHud(image, seconds, area) { HUDS.push({w: Number(image.size.width), h: Number(image.size.height), seconds, x: area.origin.x}); }
function allScreens() { return SCREENS; }
function frontWindow(pid) { return pid === TARGET.pid ? FRONT_WINDOW : null; }
function mouseRect() { return MOUSE; }
function rect(x, y, w, h) { return {origin: {x, y}, size: {width: w, height: h}}; }
function dones() { return LOG.filter(l => l[0] === 'spawn' && l[2][0] === 'done').map(l => l[2].slice(1)); }
function runTrigger(name, argument) {
  if (name !== 'choose') { TRIGGERS.push([name, argument]); return; }
  const c = JSON.parse(argument);
  ASKED.push({name, nonce: c.n, title: c.t, verb: c.v, titles: c.o.map(o => o.t), kinds: c.o.map(o => o.k), raw: argument});
  if (CHOICE !== -1) { setEnv({pp_choice: String(CHOICE)}); pickChoice(c.n); }
}
function systemEvents() {
  return {
    quitDelay: () => LOG.push(['wake']),
    keystroke: (text, opts) => LOG.push(['keystroke', text, opts ? opts.using : null, pbText()]),
    keyCode: code => LOG.push(['keyCode', code]),
  };
}

function pbText() { const s = TESTPB.stringForType($(STRING_TYPE)); return s.isNil() ? null : s.js; }
function pbTypes() { return ObjC.deepUnwrap(TESTPB.types) || []; }
function setClip(text) { TESTPB.clearContents; TESTPB.setStringForType($(text), $(STRING_TYPE)); }
function check(name, cond, detail) { RESULTS.push({name, ok: !!cond, detail: cond ? '' : String(detail)}); }
function attempt(fn) { try { return {value: fn()}; } catch (e) { return {error: e.message}; } }
function setEnv(o) { Object.keys(o).forEach(k => { ENV[k] = o[k]; }); }
function leaked(s) { return SECRETS.filter(x => String(s).includes(x)); }
function strokes() { return LOG.filter(l => l[0] === 'keystroke'); }
function order() { return LOG.map(l => l[0] === 'spawn' ? l[2][0] : l[0]).join(' '); }
function opLog() {
  const s = $.NSString.stringWithContentsOfFileEncodingError($(ENV.FAKE_OP_STATE + '/op.log'), $.NSUTF8StringEncoding, null);
  return s.isNil() ? [] : s.js.trim().split('\n').filter(Boolean);
}
function state(name, on) {
  const path = $(`${ENV.FAKE_OP_STATE}/${name}`);
  if (on) $('').writeToFileAtomicallyEncodingError(path, true, $.NSUTF8StringEncoding, null);
  else fm.removeItemAtPathError(path, null);
}
// One run of the search. session holds the variables Alfred passes back in, age how long ago the last run was.
function look(query, session, age) {
  const before = Object.assign({pp_opened: '', pp_since: '', pp_query: '', pp_time: ''}, session);
  if (age) ['pp_time', 'pp_since'].forEach(k => { if (before[k]) before[k] = String(before[k] - age * 1000); });
  setEnv(before);
  TRIGGERS = []; resetOpLog();
  const out = JSON.parse(search(query));
  setEnv({pp_opened: '', pp_since: '', pp_query: '', pp_time: ''});
  return Object.assign(out, {quiet: !TRIGGERS.length && !opLog().length, first: out.items[0]});
}
function resetOpLog() { $('').writeToFileAtomicallyEncodingError($(ENV.FAKE_OP_STATE + '/op.log'), true, $.NSUTF8StringEncoding, null); }
function reset(clip, front, choice) {
  if (clip !== null) setClip(clip);
  LOG = []; ASKED = []; FRONT_SEQ = front || [TARGET]; CHOICE = choice === undefined ? -1 : choice; resetOpLog();
}
function act(a, field) { setEnv({pp_act: a, pp_field: field, pp_title: 'GitHub (work)'}); }

function run() {
  resetOpLog();
  check('refresh: message', /^5 件/.test(refresh('')), 'unexpected message');
  check('refresh: keeps the sign-in address of each account', JSON.stringify(loadItems().hosts) === '{"ACC1":"example.1password.com"}', JSON.stringify(loadItems().hosts));

  // search
  let s = JSON.parse(search('git'));
  check('search: git -> GitHub first', s.items[0].title === 'GitHub (work)' && s.items[0].arg === LOGIN, JSON.stringify(s.items.map(i => i.title)));
  check('search: 6 mods', JSON.stringify(Object.keys(s.items[0].mods).sort()) === '["alt","cmd","cmd+shift","ctrl","fn","shift"]', Object.keys(s.items[0].mods));
  check('search: mods carry arg+vars', Object.values(s.items[0].mods).every(m => m.arg === LOGIN && m.variables.pp_title === 'GitHub (work)'), 'mods incomplete');
  const linkMod = s.items[0].mods['cmd+shift'];
  check('search: ⌘⇧ pastes the private link', linkMod.variables.pp_act === 'paste' && linkMod.variables.pp_field === 'link', JSON.stringify(linkMod));
  check('search: subtitle', s.items[0].subtitle === 'Employee  ·  taro  ·  github.com', s.items[0].subtitle);
  s = JSON.parse(search('サーバー'));
  check('search: NFKC (full-width query vs half-width title)', s.items.length === 1 && s.items[0].title === 'ｻｰﾊﾞｰ管理 admin01', JSON.stringify(s.items.map(i => i.title)));
  s = JSON.parse(search('dmin0'));
  check('search: substring inside a word', s.items.length === 1, JSON.stringify(s.items.map(i => i.title)));
  s = JSON.parse(search('infra root'));
  check('search: AND across vault and username', s.items.length === 1 && s.items[0].title.includes('admin01'), JSON.stringify(s.items.map(i => i.title)));
  s = JSON.parse(search('SECRET-NOTE'));
  check('search: secure note text is not cached', s.items.length === 1 && s.items[0].variables.pp_act === 'refresh', JSON.stringify(s.items.map(i => i.title)));
  s = JSON.parse(search(''));
  check('search: empty query without history -> refresh only', s.items.length === 1 && s.items[0].variables.pp_act === 'refresh', JSON.stringify(s.items.map(i => i.title)));

  // paste password
  reset('PREVIOUS-CLIP'); act('paste', 'password');
  let r = attempt(() => action(LOGIN));
  check('paste: no error', !r.error, r.error);
  check('paste: exactly one cmd+v', strokes().length === 1 && strokes()[0][1] === 'v' && strokes()[0][2] === 'command down', JSON.stringify(strokes().map(k => k[2])));
  check('paste: clipboard held the secret at paste time', strokes().length && strokes()[0][3] === 'DUMMY-PASS-1', 'clipboard mismatch at paste');
  check('paste: previous clipboard restored', pbText() === 'PREVIOUS-CLIP' && !pbTypes().includes(MARKER_TYPES[0]), JSON.stringify(pbTypes()));
  check('paste: no notification text', r.value === '', r.value);
  check('paste: item get uses --reveal', opLog().some(l => /^item get itemlogin1 --vault V1 --account ACC1 --reveal/.test(l)), opLog().join(' | '));
  check('paste: recent updated', loadRecent()[0] === LOGIN, JSON.stringify(loadRecent()));
  check('paste: completion message names the item and field, no value',
    JSON.stringify(dones()) === JSON.stringify([['貼り付けました', 'GitHub (work)', 'パスワード', '4242']]) && !leaked(JSON.stringify(dones())).length, JSON.stringify(dones()));

  check('paste: System Events is awake before the app check, completion message before the wait', order() === 'front wake wake pump front pump front keystroke done wait', order());
  let ran = 0;
  r = attempt(() => op(['whoami'], false, () => { ran += 1; throw new Error('ignored'); }));
  check('op: work done while it runs cannot break it', ran === 1 && r.value && r.value.url, r.error || ran);

  s = JSON.parse(search(''));
  check('search: empty query -> recent first, refresh last', s.items[0].arg === LOGIN && s.items[s.items.length - 1].variables.pp_act === 'refresh', JSON.stringify(s.items.map(i => i.title)));
  s = JSON.parse(search('m'));
  check('search: ranking (prefix > word start > inside > other fields, then recent)',
    JSON.stringify(s.items.map(i => i.title)) === JSON.stringify(['Multi secret', 'Server memo', 'ｻｰﾊﾞｰ管理 admin01', 'GitHub (work)', 'Wifi']),
    JSON.stringify(s.items.map(i => i.title)));

  // copy
  reset('PREV'); act('copy', 'password');
  r = attempt(() => action(LOGIN));
  check('copy: secret on clipboard', pbText() === 'DUMMY-PASS-1', 'clipboard mismatch');
  check('copy: concealed + transient markers', MARKER_TYPES.every(t => pbTypes().includes(t)), JSON.stringify(pbTypes()));
  const spawned = LOG.filter(l => l[0] === 'spawn');
  check('copy: clear job scheduled with changeCount', spawned.length === 1 && spawned[0][1] === `clear 30 ${TESTPB.changeCount}`, JSON.stringify(spawned));
  check('copy: message names item, no secret', r.value && r.value.includes('GitHub (work)') && !leaked(r.value).length, r.value || r.error);
  check('copy: no keystrokes', !strokes().length, 'keystroke happened');
  check('copy: needs neither the app check nor System Events', order() === 'clear', order());
  check('copy: notification instead of the completion message', !dones().length, JSON.stringify(dones()));

  const cc = TESTPB.changeCount;
  clearLater(0, cc);
  check('clear: clears when clipboard unchanged', pbText() === null, 'not cleared');
  setClip('USER-COPIED');
  clearLater(0, cc);
  check('clear: keeps clipboard changed by the user', pbText() === 'USER-COPIED', pbText());

  // combo / type / other fields
  reset('PREV2'); act('combo', '');
  r = attempt(() => action(LOGIN));
  const seq = LOG.filter(l => l[0] === 'keystroke' || l[0] === 'keyCode').map(l => l[0] === 'keystroke' ? `v:${l[3]}` : `key:${l[1]}`);
  check('combo: username, tab, password', JSON.stringify(seq) === JSON.stringify(['v:taro', 'key:48', 'v:DUMMY-PASS-1']), JSON.stringify(seq));
  check('combo: clipboard restored', pbText() === 'PREV2', pbText());
  check('combo: app check before every key, completion message only after the last paste',
    order() === 'front wake wake pump front pump front keystroke wait pump front keyCode pump front keystroke done wait', order());
  check('combo: completion message names both fields', JSON.stringify(dones()) === JSON.stringify([['貼り付けました', 'GitHub (work)', 'ユーザー名 ⇥ パスワード', '4242']]), JSON.stringify(dones()));

  reset('PREV3'); act('type', 'password');
  r = attempt(() => action(LOGIN));
  check('type: keystrokes the value, clipboard untouched', strokes().length === 1 && strokes()[0][1] === 'DUMMY-PASS-1' && strokes()[0][2] === null && pbText() === 'PREV3', r.error || 'mismatch');
  check('type: System Events is awake before the app check', order() === 'front wake wake pump front keystroke done', order());
  check('type: completion message', JSON.stringify(dones()) === JSON.stringify([['キー入力しました', 'GitHub (work)', 'パスワード', '4242']]), JSON.stringify(dones()));

  setEnv({hud_seconds: '0'}); reset('PREV30'); act('paste', 'password');
  r = attempt(() => action(LOGIN));
  setEnv({hud_seconds: ''});
  check('hud_seconds=0: pastes without a completion message', strokes().length === 1 && !dones().length, r.error || JSON.stringify(dones()));

  reset('PREV4'); act('combo-type', '');
  r = attempt(() => action(LOGIN));
  const tseq = LOG.filter(l => l[0] === 'keystroke' || l[0] === 'keyCode').map(l => l[0] === 'keystroke' ? `t:${l[1]}` : `key:${l[1]}`);
  check('combo-type: username, tab, password', JSON.stringify(tseq) === JSON.stringify(['t:taro', 'key:48', 't:DUMMY-PASS-1']), JSON.stringify(tseq));

  reset('PREV5'); act('type', JSON.stringify({s: '', id: 'notesPlain'}));
  r = attempt(() => action(LOGIN));
  check('type: multi-line value refused', r.error && r.error.includes('改行') && !strokes().length, r.error || 'typed');

  reset('PREV6'); act('paste', 'otp');
  r = attempt(() => action(LOGIN));
  check('otp: pastes the current code, not the otpauth secret', strokes().length === 1 && strokes()[0][3] === '123456', r.error || JSON.stringify(strokes().map(k => k[3] === '123456')));

  reset('PREV7'); act('paste', JSON.stringify({s: 'add more', id: 'pin1'}));
  r = attempt(() => action(LOGIN));
  check('field spec: custom field in a section', strokes().length === 1 && strokes()[0][3] === 'DUMMY-PIN-9', r.error || 'mismatch');

  reset('PREV8'); act('paste', JSON.stringify({url: 0}));
  r = attempt(() => action(LOGIN));
  check('field spec: url', strokes().length === 1 && strokes()[0][3] === 'https://github.com/login', r.error || 'mismatch');

  // private link
  const LINK = 'https://start.1password.com/open/i?a=ACC1&h=example.1password.com&i=itemlogin1&v=V1';
  reset('PREV40'); act('paste', 'link');
  r = attempt(() => action(LOGIN));
  check('link: pastes the link built from the item list', strokes().length === 1 && strokes()[0][3] === LINK, r.error || JSON.stringify(strokes().map(k => k[3])));
  check('link: no op call, so no Touch ID', !opLog().length, opLog().join(' | '));
  check('link: System Events is awake before the app check although op does not run', order() === 'front wake pump front pump front keystroke done wait', order());
  check('link: previous clipboard restored', pbText() === 'PREV40', pbText());
  check('link: completion message names the item and the link', JSON.stringify(dones()) === JSON.stringify([['貼り付けました', 'GitHub (work)', 'プライベートリンク', '4242']]), JSON.stringify(dones()));

  const withHosts = loadItems();
  writePrivateJson(ITEMS_FILE, Object.assign({}, withHosts, {hosts: undefined}));
  reset('PREV41'); act('paste', 'link');
  r = attempt(() => action(LOGIN));
  check('link: item list from an older version -> op --share-link',
    strokes().length === 1 && strokes()[0][3] === LINK && JSON.stringify(opLog()) === JSON.stringify(['item get itemlogin1 --vault V1 --account ACC1 --share-link']),
    r.error || opLog().join(' | '));
  r = attempt(() => refresh('--if-stale'));
  check('link: item list from an older version counts as stale', /件/.test(r.value || '') && JSON.stringify(loadItems().hosts) === JSON.stringify(withHosts.hosts), r.error || JSON.stringify(loadItems().hosts));
  writePrivateJson(ITEMS_FILE, withHosts);

  // no single password field: ask which field to use
  reset('PREV9', null, -1); act('paste', 'password');
  r = attempt(() => action(API));
  check('ambiguous: cancel -> nothing pasted, clipboard untouched', ASKED.length === 1 && r.value === '' && !strokes().length && pbText() === 'PREV9', r.error || r.value || 'pasted');
  check('ambiguous: cancel does not touch recent', !loadRecent().includes(API), JSON.stringify(loadRecent()));
  check('ambiguous: cancel shows no completion message', !dones().length, JSON.stringify(dones()));

  reset('PREV20', null, 1); act('paste', 'password');
  r = attempt(() => action(SSH));
  check('ambiguous: asks once in Alfred with the item title', ASKED.length === 1 && ASKED[0].name === 'choose' && ASKED[0].title === 'id_rsa_dummy' && ASKED[0].verb === '貼り付け', JSON.stringify(ASKED.map(a => [a.name, a.title, a.verb])));
  check('ambiguous: secrets first, empty fields hidden',
    JSON.stringify(ASKED[0] && ASKED[0].titles) === JSON.stringify(['鍵パスフレーズ', 'sudo パスワード', 'public key', 'fingerprint', 'private key', 'key type', 'メモ']) &&
    JSON.stringify(ASKED[0].kinds) === JSON.stringify(['秘匿フィールド', '秘匿フィールド', 'テキスト', 'テキスト', 'SSH 鍵', 'テキスト', 'メモ']),
    JSON.stringify(ASKED[0] && [ASKED[0].titles, ASKED[0].kinds]));
  check('ambiguous: choices carry no values', !leaked(JSON.stringify(ASKED)).length, leaked(JSON.stringify(ASKED)));
  check('ambiguous: pastes the chosen field and restores the clipboard', strokes().length === 1 && strokes()[0][3] === 'DUMMY-SUDO' && pbText() === 'PREV20', r.error || 'mismatch');
  check('ambiguous: one item get only', opLog().filter(l => l.startsWith('item get')).length === 1, opLog().join(' | '));
  check('ambiguous: recent updated', loadRecent()[0] === SSH, JSON.stringify(loadRecent()));
  check('ambiguous: choice file removed after use', ASKED[0] && !fm.fileExistsAtPath($(choiceFile(ASKED[0].nonce))), 'choice file left');
  check('ambiguous: completion message names the chosen field', JSON.stringify(dones()) === JSON.stringify([['貼り付けました', 'id_rsa_dummy', 'sudo パスワード', '4242']]), JSON.stringify(dones()));

  const OLD = '0123ABCD-0000-4000-8000-0000000000AA';
  const FRESH = '0123ABCD-0000-4000-8000-0000000000BB';
  writePrivateJson(choiceFile(OLD), {i: 0});
  fm.setAttributesOfItemAtPathError($({NSFileModificationDate: $.NSDate.dateWithTimeIntervalSinceNow(-3600)}), $(choiceFile(OLD)), null);
  writePrivateJson(choiceFile(FRESH), {i: 0});
  reset('PREV29', null, 0); act('paste', 'password');
  r = attempt(() => action(SSH));
  check('stale choice files are removed, recent ones kept', !fm.fileExistsAtPath($(choiceFile(OLD))) && fm.fileExistsAtPath($(choiceFile(FRESH))) && strokes().length === 1, r.error || 'mismatch');
  fm.removeItemAtPathError($(choiceFile(FRESH)), null);

  reset('PREV28', null, 99); act('paste', 'password');
  r = attempt(() => action(SSH));
  check('ambiguous: out-of-range choice -> nothing pasted', r.value === '' && !strokes().length && pbText() === 'PREV28', r.error || r.value || 'pasted');

  reset('PREV21', null, 0); act('copy', 'password');
  r = attempt(() => action(SSH));
  check('ambiguous copy: copies the chosen field', ASKED.length === 1 && ASKED[0].verb === 'コピー' && pbText() === 'DUMMY-PASSPHRASE' && r.value && r.value.includes('鍵パスフレーズ') && !leaked(r.value).length, r.value || r.error);

  reset('PREV22', null, 4); act('type', 'password');
  r = attempt(() => action(SSH));
  check('ambiguous type: multi-line private key refused', r.error && r.error.includes('改行') && !strokes().length, r.error || 'typed');

  reset('PREV23', [TARGET, OTHER, TARGET], 1); act('paste', 'password');
  r = attempt(() => action(SSH));
  check('ambiguous: refocuses the target after the dialog', strokes().length === 1 && strokes()[0][3] === 'DUMMY-SUDO' && LOG.some(l => l[0] === 'activate' && l[1] === TARGET.pid), r.error || JSON.stringify(LOG));

  reset('PREV24', null, 1); act('combo', '');
  r = attempt(() => action(API));
  const aseq = LOG.filter(l => l[0] === 'keystroke' || l[0] === 'keyCode').map(l => l[0] === 'keystroke' ? `v:${l[3]}` : `key:${l[1]}`);
  check('combo with ambiguous password: asks for the password only', ASKED.length === 1 && ASKED[0].verb === 'パスワードとして使用' && JSON.stringify(aseq) === JSON.stringify(['v:apiuser', 'key:48', 'v:DUMMY-CRED-B']), r.error || JSON.stringify(aseq));

  reset('PREV25', null, 0); act('paste', 'password');
  r = attempt(() => action(LEGACY));
  check('empty password field: asks, empty field not offered', ASKED.length === 1 && JSON.stringify(ASKED[0].titles) === JSON.stringify(['Old › 旧パスワード', 'ユーザー名']) && strokes().length === 1 && strokes()[0][3] === 'DUMMY-OLD-PASS', r.error || JSON.stringify(ASKED[0] && ASKED[0].titles));

  reset('PREV26'); act('paste', JSON.stringify({s: '', id: 'private_key'}));
  r = attempt(() => action(SSH));
  check('ssh key: pastes the OpenSSH format', strokes().length === 1 && strokes()[0][3].includes('DUMMY-OPENSSH') && !strokes()[0][3].includes('DUMMY-PKCS8'), r.error || 'mismatch');

  reset('PREV27'); act('paste', 'password');
  r = attempt(() => action(LOGIN));
  check('clear password field: no dialog', !ASKED.length && strokes().length === 1 && strokes()[0][3] === 'DUMMY-PASS-1', r.error || 'asked');

  reset('PREV10'); act('paste', 'username');
  r = attempt(() => action(API));
  check('username: falls back to field id "username"', strokes().length === 1 && strokes()[0][3] === 'apiuser', r.error || 'mismatch');

  reset('PREV16'); act('paste', 'otp');
  r = attempt(() => action('ACC1:V1:itemotp2'));
  check('otp fallback: raw op --otp keeps the leading zero', strokes().length === 1 && strokes()[0][3] === '012345' && opLog().some(l => / --otp$/.test(l)), r.error || opLog().join(' | '));
  reset('PREV17'); act('paste', 'otp');
  r = attempt(() => action('ACC1:V1:itemotp3'));
  check('otp fallback: refused when several OTP fields', r.error && !strokes().length && !opLog().some(l => / --otp$/.test(l)), r.error || 'pasted');

  // focus safety
  reset('PREV11', [TARGET, OTHER]); act('paste', 'password');
  r = attempt(() => action(LOGIN));
  check('refocus fails: copies instead of pasting', r.value && r.value.startsWith('Editor に戻れなかったため') && pbText() === 'DUMMY-PASS-1' && !strokes().length, r.value || r.error);
  check('refocus fails: tried to activate the target', LOG.some(l => l[0] === 'activate' && l[1] === TARGET.pid), JSON.stringify(LOG));
  check('refocus fails: notification only, no completion message', !dones().length, JSON.stringify(dones()));

  reset('PREV12', [TARGET, OTHER]); act('combo', '');
  r = attempt(() => action(LOGIN));
  check('refocus fails (combo): aborted, clipboard untouched', r.error && r.error.includes('中止') && pbText() === 'PREV12' && !strokes().length, r.error || r.value);

  reset('PREV13', [TARGET, TARGET, OTHER]); act('paste', 'password');
  r = attempt(() => action(LOGIN));
  check('focus lost before cmd+v: aborted and restored', r.error && r.error.includes('中止') && pbText() === 'PREV13' && !strokes().length, (r.error || r.value) + ' / ' + pbText());
  check('focus lost before cmd+v: no completion message', !dones().length, JSON.stringify(dones()));

  reset('PREV53', [TARGET, TARGET, TARGET, TARGET, OTHER]); act('combo', '');
  r = attempt(() => action(LOGIN));
  check('focus lost before the password of a combo: aborted and restored, no completion message',
    r.error && r.error.includes('中止') && pbText() === 'PREV53' && strokes().length === 1 && strokes()[0][3] === 'taro' && !dones().length, (r.error || r.value) + ' / ' + order());

  // keys still held after ↩
  const holding = (clip, flags, what, field) => {
    reset(clip); FLAGS_SEQ = flags; act(what, field);
    const result = attempt(() => action(LOGIN));
    FLAGS_SEQ = [0];
    return result;
  };
  r = holding('PREV60', [CMD | SHIFT, CMD | SHIFT, SHIFT, 0], 'paste', 'link');
  check('keys held: waits until all are released, then pastes', strokes().length === 1 && strokes()[0][3] === LINK && r.value === ''
    && order() === 'front wake flags pump flags pump flags pump pump front pump front keystroke done wait', r.error || r.value + order());
  check('keys held: the clipboard is not used while waiting', LOG.filter(l => l[0] === 'flags').every(l => l[2] === 'PREV60') && pbText() === 'PREV60', JSON.stringify(LOG.filter(l => l[0] === 'flags')));
  for (const [name, key] of Object.entries({CMD, SHIFT, CTRL, ALT, FN})) {
    r = holding('PREV61', [0, key, 0], 'paste', 'password');
    check(`keys held: waits for ${name}`, strokes().length === 1 && order().includes('flags pump pump front'), r.error || r.value + order());
  }
  r = holding('PREV62', [CAPS], 'paste', 'password');
  check('keys held: caps lock does not count', strokes().length === 1 && r.value === '', r.error || r.value);
  r = holding('PREV63', [0, 0, 0, CMD, CMD, 0], 'combo', '');
  check('keys held: checked before every key', order() === 'front wake wake pump front pump front keystroke wait flags pump flags pump pump front keyCode pump front keystroke done wait', r.error || order());
  r = holding('PREV64', [0, ALT, 0], 'type', 'password');
  check('keys held (type): waits, then types', strokes().length === 1 && strokes()[0][1] === 'DUMMY-PASS-1' && order() === 'front wake wake flags pump pump front keystroke done', r.error || order());
  r = holding('PREV68', [CMD, 0], 'paste', 'password');
  check('keys held: the slow first look is taken while op runs', order() === 'front wake flags wake pump front pump front keystroke done wait', r.error || order());
  r = holding('PREV65', [CMD | SHIFT], 'paste', 'link');
  const waited = LOG.filter(l => l[0] === 'pump').reduce((sum, l) => sum + l[1], 0);
  check('keys held too long: copies instead of pasting', r.value && r.value.startsWith('⌘ や ⇧ などのキーが押されたままのため、') && pbText() === LINK && !strokes().length && !dones().length, r.error || r.value);
  check('keys held too long: gives up after 3 seconds', Math.abs(waited - 3) < 0.05, waited);
  r = holding('PREV66', [CMD], 'combo', '');
  check('keys held too long (combo): aborted, clipboard untouched', r.error && r.error.includes('中止') && pbText() === 'PREV66' && !strokes().length, r.error || r.value);
  r = holding('PREV67', [ALT], 'type', 'password');
  check('keys held too long (type): nothing is typed', r.error && r.error.includes('中止') && !strokes().length && !dones().length, r.error || r.value);

  reset('PREV14', [ALFRED]); act('paste', 'password');
  r = attempt(() => action(LOGIN));
  check('Alfred still frontmost: refused before calling op', r.error && r.error.includes('特定できません') && !opLog().length, r.error || opLog().join(' | '));

  // refresh --if-stale, which Alfred starts after an action
  resetOpLog();
  r = attempt(() => refresh('--if-stale'));
  check('refresh --if-stale: a recent list is kept without calling op', r.value === '' && !opLog().length, r.error || r.value + opLog().join(' | '));
  const cache = loadItems();
  cache.updated = Date.now() - 13 * 3600 * 1000;
  writePrivateJson(ITEMS_FILE, cache);
  reset('PREV15'); act('paste', 'password');
  r = attempt(() => action(LOGIN));
  check('stale cache: the action leaves the refresh to Alfred', !r.error && !LOG.some(l => l[0] === 'spawn' && l[2][0] === 'refresh') && !opLog().some(l => l.startsWith('item list')), r.error || order());

  for (const option of ['--if-stale', '--if-authorized']) {
    state('whoami-fail', true);
    resetOpLog();
    r = attempt(() => refresh(option));
    check(`refresh ${option}: skipped when not signed in`, r.value === '' && !opLog().some(l => l.startsWith('item list')), r.error || opLog().join(' | '));
    state('whoami-fail', false);
    resetOpLog();
    r = attempt(() => refresh(option));
    check(`refresh ${option}: refreshes when signed in`, /件/.test(r.value || '') && opLog().some(l => l.startsWith('item list')), r.error || opLog().join(' | '));
  }
  state('two-accounts', true); state('whoami-fail-ACC2', true); resetOpLog();
  const single = JSON.stringify(loadItems());
  r = attempt(() => refresh('--if-authorized'));
  check('refresh in the background: never asks for a second account', r.value === '' && !opLog().some(l => l.startsWith('item list')) && JSON.stringify(loadItems()) === single, r.error || opLog().join(' | '));
  state('whoami-fail-ACC2', false);
  r = attempt(() => refresh('--if-authorized'));
  check('refresh in the background: both accounts authorized -> both lists', /^10 件/.test(r.value || '') && loadItems().accounts === 2, r.error || r.value);
  state('two-accounts', false); refresh('');

  // opened with the keyword: the search is open at once, the check follows when typing pauses
  const unchanged = seconds => look('git', {pp_query: 'git', pp_time: String(Date.now())}, seconds);
  const rest = (rerun, most) => rerun <= most && rerun > most - 0.3;
  let v = look('');
  check('keyword: results come at once without op', v.quiet && v.first.arg === LOGIN && rest(v.rerun, TYPING_PAUSE), JSON.stringify([v.rerun, TRIGGERS, opLog()]));
  v = look('git', v.variables, 0.1);
  check('keyword: nothing is asked while typing', v.quiet && v.first.title === 'GitHub (work)' && rest(v.rerun, TYPING_PAUSE), JSON.stringify([v.rerun, TRIGGERS, opLog()]));
  v = unchanged(0.2);
  check('keyword: a run with the same text before the pause is over asks nothing', v.quiet && rest(v.rerun, TYPING_PAUSE - 0.2), JSON.stringify([v.rerun, TRIGGERS, opLog()]));
  check('keyword: the next run comes no sooner than Alfred allows', unchanged(TYPING_PAUSE - 0.09).rerun === 0.1, unchanged(TYPING_PAUSE - 0.09).rerun);
  v = look('git', v.variables, 0.3);
  check('keyword: the pause counts from the last change of the text', !v.quiet && TRIGGERS.length === 1, JSON.stringify([v.rerun, TRIGGERS, opLog()]));
  v = unchanged(0.5);
  check('keyword: pause while signed in -> new item list in the background, results stay', JSON.stringify(TRIGGERS) === '[["update","git"]]' && v.first.title === 'GitHub (work)' && v.rerun === 0.5, JSON.stringify([v.rerun, TRIGGERS]));
  const leaveOpen = () => {
    const calls = [];
    let session = {};
    for (let n = 0; n < 8; n++) {
      session = look('git', session, 0.5).variables;
      calls.push(...TRIGGERS.map(t => t[0]));
    }
    return calls.join(' ');
  };
  let calls = leaveOpen();
  check('keyword: a search that stays open is checked only once', calls === 'update', calls);
  state('whoami-fail', true);
  v = unchanged(0.5);
  check('keyword: short pause while not signed in -> the search stays open', !TRIGGERS.length && v.first.title === 'GitHub (work)' && rest(v.rerun, PROMPT_PAUSE - 0.5), JSON.stringify([v.rerun, TRIGGERS, v.first.title]));
  const paused = v.variables;
  v = look('gith', paused, 0.6);
  check('keyword: typing on after a short pause starts the pause again', v.quiet && rest(v.rerun, TYPING_PAUSE), JSON.stringify([v.rerun, TRIGGERS, opLog()]));
  state('whoami-fail', false);
  v = look('git', paused, 0.6);
  check('keyword: signed in by then -> no Touch ID', JSON.stringify(TRIGGERS) === '[["update","git"]]' && v.first.title === 'GitHub (work)', JSON.stringify([v.rerun, TRIGGERS]));
  state('whoami-fail', true);
  v = look('git', paused, 0.6);
  check('keyword: pause while not signed in -> Touch ID, then the search opens again with the same text',
    JSON.stringify(TRIGGERS) === '[["open","git"]]' && v.items.length === 1 && v.first.valid === false && v.first.title.includes('認証') && !v.rerun, JSON.stringify([v.rerun, TRIGGERS, v.items]));
  v = look('gith', v.variables);
  check('keyword: typing on after the prompt searches again', v.quiet && v.first.title === 'GitHub (work)', JSON.stringify([TRIGGERS, opLog()]));
  calls = leaveOpen();
  check('keyword: Touch ID is asked for only once per search', calls === 'open', calls);

  // opened with the hotkey, or again after Touch ID: Alfred has already run authorize and started the update
  writePrivateJson(ITEMS_FILE, Object.assign({}, loadItems(), {updated: Date.now() - 3600 * 1000}));
  v = look('', {pp_opened: '1'});
  check('opened by Alfred: asks nothing, also when Touch ID was refused', v.quiet && v.first.arg === LOGIN && !v.rerun, JSON.stringify([v.rerun, TRIGGERS, opLog()]));
  state('whoami-fail', false);
  const opened = v.variables;
  v = look('nothing-like-this', opened, 1);
  check('while the list is updated: no match is not final', v.first.valid === false && v.first.subtitle.includes('更新しています') && v.rerun === 0.5, JSON.stringify([v.rerun, v.first]));
  v = look('nothing-like-this', opened, UPDATE_WAIT + 1);
  check('list not updated in time: no match offers a refresh', v.first.valid === true && v.first.variables.pp_act === 'refresh' && !v.rerun, JSON.stringify([v.rerun, v.first]));
  refresh('');
  v = look('nothing-like-this', opened);
  check('list updated: no match offers a refresh', v.first.valid === true && v.first.variables.pp_act === 'refresh' && !v.rerun, JSON.stringify([v.rerun, v.first]));
  const list = loadItems();
  fm.removeItemAtPathError($(ITEMS_FILE), null);
  v = look('', {pp_opened: '1'});
  check('first use: the new list appears by itself', v.items.length === 1 && v.first.title === 'アイテム一覧を作成' && v.rerun === 0.5, JSON.stringify([v.rerun, v.first]));
  writePrivateJson(ITEMS_FILE, list);

  // authorize
  const timed = fn => { const t = Date.now(); const a = attempt(fn); return Object.assign(a, {seconds: (Date.now() - t) / 1000}); };
  reset(null);
  r = timed(authorize);
  check('authorize: asks nothing when signed in', r.value === '' && opLog().every(l => l.startsWith('whoami')) && !LOG.length, r.error || opLog().join(' | ') + order());
  state('whoami-fail', true); reset(null, [TARGET, OTHER, OTHER, TARGET]);
  r = timed(authorize);
  check('authorize: asks for the account of the item used last', loadRecent()[0] === LOGIN && opLog().every(l => l.includes('--account ACC1')), opLog().join(' | '));
  const closes = LOG.findIndex(l => l[0] === 'pump' && l[1] === PROMPT_CLOSES);
  check('authorize: lets the prompt close, then waits for the app that was in front', closes > 0 && LOG.slice(closes).filter(l => l[0] === 'front').length === 3
    && LOG.slice(closes).some(l => l[0] === 'activate' && l[1] === TARGET.pid), JSON.stringify(LOG.slice(closes)));
  check('authorize: returns on approval, before op has its answer', r.value === '' && signedIn() && opLog().filter(l => l.startsWith('vault')).length === 1 && r.seconds > 0.4 && r.seconds < 1.5, r.error || r.seconds + ' s, ' + opLog().join(' | '));
  state('whoami-fail', true); state('refuse', true); reset(null);
  r = timed(authorize);
  check('authorize: returns without an error when refused', r.value === '' && !signedIn() && opLog().filter(l => l.startsWith('vault')).length === 1 && r.seconds < 1.5, r.error || r.seconds + ' s, ' + opLog().join(' | '));
  state('whoami-fail', false); state('refuse', false);

  // completion message process (drawing only; presentHud is replaced)
  const S0 = {frame: rect(0, 0, 1512, 982), visibleFrame: rect(0, 0, 1512, 949), backingScaleFactor: 2};
  const S1 = {frame: rect(1512, 46, 2560, 1440), visibleFrame: rect(1512, 135, 2560, 1351), backingScaleFactor: 2};
  SCREENS = [S0, S1];
  HUDS = [];
  showDone('貼り付けました', 'GitHub (work)', 'パスワード', TARGET.pid);
  check('done: one message for hud_seconds', HUDS.length === 1 && HUDS[0].seconds === 1.5 && HUDS[0].w >= 200 && HUDS[0].h >= 48, JSON.stringify(HUDS));
  const LONG = 'とても長いアイテム名の例 '.repeat(12);
  showDone('キー入力しました', LONG, 'パスワード', TARGET.pid);
  check('done: a long title fits the maximum width', HUDS.length === 2 && HUDS[1].w <= HUD_TEXT_WIDTH + 70, JSON.stringify(HUDS));
  const line = detailLine(LONG, 'パスワード', textStyle($.NSFont.systemFontOfSize(12), $.NSColor.whiteColor));
  check('done: the title is cut, the field name stays', line.endsWith('…  ·  パスワード') && line.length < LONG.length, line);
  setEnv({hud_seconds: '0'});
  showDone('貼り付けました', 'GitHub (work)', 'パスワード', TARGET.pid);
  setEnv({hud_seconds: ''});
  check('done: hud_seconds=0 shows nothing', HUDS.length === 2, JSON.stringify(HUDS));
  const shownAt = (win, mouse) => {
    FRONT_WINDOW = win;
    MOUSE = mouse || {x: 10, y: 10, w: 1, h: 1};
    showDone('貼り付けました', 'x', 'y', TARGET.pid);
    return HUDS[HUDS.length - 1].x;
  };
  check('done: on the screen of the window that was pasted into', shownAt({X: 1886, Y: -363, Width: 2019, Height: 1004}) === 1512, JSON.stringify(HUDS));
  check('done: a window across two screens -> the screen with the larger part', shownAt({X: 1000, Y: 100, Width: 800, Height: 600}) === 0, JSON.stringify(HUDS));
  check('done: no window -> the screen under the mouse', shownAt(null, {x: 2000, y: 500, w: 1, h: 1}) === 1512, JSON.stringify(HUDS));
  check('done: nothing matches -> the primary screen', shownAt(null, {x: -5000, y: 0, w: 1, h: 1}) === 0, JSON.stringify(HUDS));
  SCREENS = [S1];
  check('done: a single screen is used as it is', shownAt(null) === 1512, JSON.stringify(HUDS));

  // Alfred side of the field choice
  const N = '0123ABCD-0000-4000-8000-00000000ABCD';
  const cj = JSON.parse(choices(JSON.stringify({n: N, t: 'id_rsa_dummy', v: '貼り付け',
    o: [{t: '鍵パスフレーズ', k: '秘匿フィールド', i: 'a.icns'}, {t: 'メモ', k: 'メモ', i: 'b.icns'}]})));
  check('choices: one row per option, arg is the nonce', cj.items.length === 2 && cj.items.every(i => i.arg === N) && cj.items[1].variables.pp_choice === '1' && cj.items[0].subtitle === '秘匿フィールド  ·  ↩ 貼り付け  ·  id_rsa_dummy', JSON.stringify(cj.items));
  r = attempt(() => choices('{"n":"../x","o":[]}'));
  check('choices: rejects a malformed request', r.error && r.error.includes('選択肢'), r.error || r.value);
  r = attempt(() => pickChoice('../../x'));
  check('pick: rejects a malformed nonce', r.error && r.error.includes('受け付けられません'), r.error || 'accepted');

  // fields
  resetOpLog();
  let f = JSON.parse(fields(LOGIN));
  let f2;
  check('fields: order', JSON.stringify(f.items.map(i => i.title)) === JSON.stringify(['ユーザー名 ⇥ パスワード', 'ユーザー名', 'パスワード', 'one-time password', 'PIN', 'メモ', 'website']), JSON.stringify(f.items.map(i => i.title)));
  check('fields: no secret values in output', !leaked(JSON.stringify(f)).length, leaked(JSON.stringify(f)));
  check('fields: item get without --reveal', opLog().length === 1 && !opLog()[0].includes('--reveal'), opLog().join(' | '));
  check('fields: username preview, section label', f.items[1].subtitle === 'taro' && f.items[3].subtitle === 'Security  ·  ワンタイムパスワード', `${f.items[1].subtitle} / ${f.items[3].subtitle}`);
  f = JSON.parse(fields(API));
  f2 = JSON.parse(fields(SSH));
  check('fields (ssh): secrets first, empty hidden, no combo', JSON.stringify(f2.items.map(i => i.title)) === JSON.stringify(['鍵パスフレーズ', 'sudo パスワード', 'public key', 'fingerprint', 'private key', 'key type', 'メモ']), JSON.stringify(f2.items.map(i => i.title)));
  check('fields (ssh): no values in output', !leaked(JSON.stringify(f2)).length, leaked(JSON.stringify(f2)));
  f2 = JSON.parse(fields(LEGACY));
  check('fields: no combo when the password is empty', JSON.stringify(f2.items.map(i => i.title)) === JSON.stringify(['ユーザー名', '旧パスワード']), JSON.stringify(f2.items.map(i => i.title)));
  check('fields: no combo when the password is ambiguous', JSON.stringify(f.items.map(i => i.title)) === JSON.stringify(['ユーザー名', 'credential', 'secondary']), JSON.stringify(f.items.map(i => i.title)));

  TESTPB.releaseGlobally;
  return JSON.stringify(RESULTS);
}
